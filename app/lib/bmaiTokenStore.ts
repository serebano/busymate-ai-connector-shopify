import type { Prisma, PrismaClient } from "@prisma/client";
import { BmaiCredentialError, RENEWAL_REFUSED, RENEWAL_TEMPORARY, type AccessToken, type TokenStore } from "./bmaiToken";

type CredentialDatabase = Pick<Prisma.TransactionClient, "bmaiCredential">;
type Database = Pick<PrismaClient, "bmaiCredential" | "$transaction">;
interface Cipher {
  encrypt: (value: string) => string;
  decrypt: (value: string) => string;
}

/** The shared access token, or nothing: a value that cannot be read only costs one renewal. */
function sharedAccess(row: { accessToken: string | null; accessExpiresAt: Date | null; refreshPendingAt: Date | null }, cipher: Cipher): AccessToken | undefined {
  // Next to an unfinished renewal it is not used, so that renewal is finished now.
  if (!row.accessToken || !row.accessExpiresAt || row.refreshPendingAt) return undefined;
  try {
    return { token: cipher.decrypt(row.accessToken), expMs: row.accessExpiresAt.getTime() };
  } catch {
    return undefined;
  }
}

/** App-owned Postgres only. Each web/worker process shares the same credential lock. */
export function createPrismaTokenStore(db: Database, id: string, cipher: Cipher): TokenStore {
  const scoped = (client: CredentialDatabase): TokenStore => {
    let loadedCiphertext: string | null = null;
    let active = false;
    // The stored token is the identity of an attempt: a credential replaced meanwhile
    // (by a restore, or by a process that finished first) no longer matches.
    const own = () => ({ id, refreshToken: loadedCiphertext! });
    return {
      load: async () => {
        const row = await client.bmaiCredential.findUnique({ where: { id } });
        if (row?.refreshRefusedAt) throw new BmaiCredentialError(RENEWAL_REFUSED, "refused");
        // A pending marker is an interrupted renewal. The caller holds the lock, so nobody
        // is still working on it: take it over with the same token.
        loadedCiphertext = row?.refreshToken ?? null;
        return row ? { clientId: row.clientId, refreshToken: cipher.decrypt(row.refreshToken), access: sharedAccess(row, cipher) } : null;
      },
      save: async (value) => {
        if (!active || !loadedCiphertext) throw new BmaiCredentialError("Busymate AI credential renewal has no active attempt");
        const refreshToken = cipher.encrypt(value.refreshToken);
        const saved = await client.bmaiCredential.updateMany({
          where: { ...own(), clientId: value.clientId, refreshPendingAt: { not: null } },
          data: {
            refreshToken, refreshPendingAt: null,
            accessToken: value.access ? cipher.encrypt(value.access.token) : null,
            accessExpiresAt: value.access ? new Date(value.access.expMs) : null,
          },
        });
        if (saved.count !== 1) throw new BmaiCredentialError(RENEWAL_TEMPORARY, "temporary");
      },
      beginRefresh: async (value) => {
        if (loadedCiphertext) {
          const where = { ...own(), clientId: value.clientId };
          // Keep the FIRST marker's time: its age is what the health check alarms on.
          await client.bmaiCredential.updateMany({ where: { ...where, refreshPendingAt: null }, data: { refreshPendingAt: new Date() } });
          const marked = await client.bmaiCredential.count({ where: { ...where, refreshPendingAt: { not: null } } });
          if (marked !== 1) throw new BmaiCredentialError(RENEWAL_TEMPORARY, "temporary");
        } else {
          const refreshToken = cipher.encrypt(value.refreshToken);
          await client.bmaiCredential.create({ data: { id, clientId: value.clientId, refreshToken, refreshPendingAt: new Date() } });
          loadedCiphertext = refreshToken;
        }
        active = true;
      },
      markRefused: async () => {
        if (!active || !loadedCiphertext) return;
        await client.bmaiCredential.updateMany({ where: own(), data: { refreshRefusedAt: new Date(), accessToken: null, accessExpiresAt: null } });
      },
    };
  };
  return {
    ...scoped(db),
    withLock: (run) => db.$transaction(async (tx) => {
      // The lock wait (10 s) and one renewal (three tries, 25 s at most, bmaiToken) fit in the
      // 45 s transaction. xact locks release on commit, rollback or connection loss,
      // including process exit.
      await tx.$executeRaw`SET LOCAL lock_timeout = '10000ms'`;
      try {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`busymate-ai-shopify:oauth:${id}`}, 0))::text`;
      } catch (err) {
        // 55P03: another process is still renewing. Its result is there on the next try.
        if (String((err as { meta?: { code?: unknown } }).meta?.code) === "55P03") throw new BmaiCredentialError(RENEWAL_TEMPORARY, "temporary");
        throw err;
      }
      // Deliberately use a separate app-DB connection: the attempt marker must
      // COMMIT before OAuth consumes the token and survive rollback/process exit.
      // The advisory transaction owns only the lock, never the credential writes.
      return run(scoped(db));
    }, { maxWait: 10_000, timeout: 45_000 }),
  };
}
