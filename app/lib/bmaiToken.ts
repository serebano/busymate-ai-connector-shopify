/**
 * The app's DURABLE bmai provisioning credential.
 *
 * The Busymate AI MCP surface (busymate.ai/mcp) authenticates every `tools/call` with a
 * short-lived (1h) OAuth 2.1 access token. A headless server cannot re-run the
 * browser consent every hour, so the durable credential is an OAuth REFRESH TOKEN
 * (rotating) obtained ONCE via the DCR + PKCE authorization-code flow. This provider
 * mints a fresh access token from that refresh token, caches it until just before
 * expiry, and PERSISTS each rotated refresh token (the edge rotates on every
 * refresh — the previous one is revoked) so a restart survives.
 *
 * Env (set on the app host, value-blind):
 *   BMAI_MGMT_CLIENT_ID           — the DCR client_id the refresh token belongs to
 *   BMAI_MGMT_REFRESH_TOKEN       — the SEED refresh token (used once, then the
 *                                   rotated value is read from the store)
 *   BMAI_MGMT_TOKEN               — OPTIONAL static access token (bootstrap/testing);
 *                                   used only when no refresh credential is set
 *
 * A `TokenStore` (Prisma-backed in prod) persists the rotating refresh token; the
 * store ALWAYS wins over the env seed once populated, so the (now-stale) seed is a
 * one-time bootstrap. Secrets are value-blind: never logged or returned.
 *
 * INTERRUPTED RENEWAL (incident 2026-12-07: one 502 stopped every setup for 19 days).
 * A renewal without a saved answer is repeated with the SAME stored token, under the
 * same cross-process lock. That is safe because of the platform's rotation rules
 * (busymate-ai-src supabase/functions/_shared/mcp/refreshRotation.ts):
 *   - the token never arrived there       -> a normal renewal;
 *   - it was spent, the answer was lost   -> the identical pair again for 60 s, and one
 *     recovery within 24 h while the lost pair was never used (we never expose it unsaved);
 *   - spent longer ago, revoked, expired  -> refused. Only then a person has to restore the
 *     credential: the refusal is recorded and that token is never presented again.
 *
 * ONE ACCESS TOKEN FOR ALL PROCESSES. The store keeps the current access token next to the
 * refresh token, so a new process (every training is one) uses it instead of renewing: on
 * 2026-12-26 thirty trainings made 31 renewals in three minutes, each a chance to be cut.
 * It is only an aid: missing, unreadable, near expiry, rejected with a 401, or next to an
 * unfinished renewal it is ignored, and the process renews as before.
 */

export interface StoredRefresh {
  clientId: string;
  refreshToken: string;
}

export interface AccessToken {
  token: string;
  expMs: number;
}

/** What the store holds; `access` only while another process may use it. */
export interface StoredCredential extends StoredRefresh {
  access?: AccessToken;
}

/** Durable store for the rotating refresh token (Prisma in prod; memory in tests). */
export interface TokenStore {
  load: () => Promise<StoredCredential | null>;
  save: (v: StoredCredential) => Promise<void>;
  /** Commit an attempt marker before the remote grant; save clears it on success. */
  beginRefresh?: (credential: StoredRefresh) => Promise<void>;
  /** Record that the sign-in server refused the stored token; load then throws `refused`. */
  markRefused?: () => Promise<void>;
  /** Serialize reload → refresh → save across processes; resolves after commit. */
  withLock?: <T>(run: (store: TokenStore) => Promise<T>) => Promise<T>;
}

export interface TokenProviderDeps {
  /** The MCP base URL (OAuth /token lives at `${mcpUrl}/token`). */
  mcpUrl: string;
  /** OPTIONAL static access token — bootstrap only, when no refresh creds are set. */
  staticToken?: string;
  /** Seed refresh credential from env (used until the store is populated). */
  seedClientId?: string;
  seedRefreshToken?: string;
  /** Durable rotation store. */
  store?: TokenStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Wait between tries inside one renewal (injectable for tests). */
  sleep?: (ms: number) => Promise<void>;
  /** Seconds of head-room before expiry to pre-refresh (default 120). */
  skewSeconds?: number;
}

export interface TokenProvider {
  /** Return a valid OAuth access token, minting/refreshing as needed. */
  getAccessToken: () => Promise<string>;
  /**
   * Drop the cached access token (call on a 401 to force a re-mint). Pass the
   * token that was rejected so a fresher one minted meanwhile is kept.
   */
  invalidate: (staleToken?: string) => void;
}

/** `temporary`: trying again can work. `refused`: a person must restore the credential. */
export class BmaiCredentialError extends Error {
  constructor(message: string, readonly kind: "temporary" | "refused" | "config" = "config") {
    super(message);
  }
}

export const RENEWAL_TEMPORARY = "Busymate AI could not be reached to finish this step. Please try again in a minute.";
export const RENEWAL_REFUSED = "This app's access to Busymate AI has to be restored by our team. Please email hi@busymate.ai.";

/** OAuth answers that mean "this token will never work again" (RFC 6749 section 5.2). */
const REFUSED_CODES = new Set(["invalid_grant", "invalid_client", "unauthorized_client"]);

/** Waits before the 2nd and 3rd try. With the request limit, one renewal stays under the store's 30 s lock. */
const RETRY_DELAYS_MS = [1_000, 3_000];
const REQUEST_TIMEOUT_MS = 7_000;
/** After a failed renewal this process stays quiet: 10 s, 20 s, 40 s, then 60 s. */
const backoffMs = (failures: number) => Math.min(60_000, 10_000 * 2 ** (failures - 1));

const tokenEndpoint = (mcpUrl: string) => `${mcpUrl.replace(/\/+$/, "")}/token`;

export function createTokenProvider(deps: TokenProviderDeps): TokenProvider {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const skewMs = (deps.skewSeconds ?? 120) * 1000;

  let cached: AccessToken | null = null;
  /** The token a caller got a 401 on: never taken from the store again. */
  let rejected: string | null = null;
  const usable = (access: AccessToken | null | undefined): access is AccessToken => !!access && access.expMs - skewMs > now();
  // Only used without a durable store. A shared store is read on EVERY refresh.
  let current: StoredRefresh | null =
    deps.seedClientId && deps.seedRefreshToken
      ? { clientId: deps.seedClientId, refreshToken: deps.seedRefreshToken }
      : null;
  let hasStoredCredential = false;
  let failures = 0;
  let quietUntil = 0;

  /** One POST. The log line carries the status and the OAuth code only, never a token. */
  async function refreshOnce(credential: StoredRefresh) {
    let res: Response;
    let json: { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
    try {
      res = await fetchImpl(tokenEndpoint(deps.mcpUrl), {
        method: "POST",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: credential.refreshToken,
          client_id: credential.clientId,
        }).toString(),
      });
      json = ((await res.json().catch(() => null)) ?? {}) as typeof json;
    } catch (err) {
      console.warn(`[credential] renewal got no answer (${err instanceof Error ? err.name : "error"})`);
      throw new BmaiCredentialError(RENEWAL_TEMPORARY, "temporary");
    }
    if (!res.ok || typeof json.access_token !== "string" || !json.access_token.trim()
      || typeof json.refresh_token !== "string" || !json.refresh_token.trim()) {
      const refused = res.status >= 400 && res.status < 500 && REFUSED_CODES.has(json.error ?? "");
      console.warn(`[credential] renewal ${refused ? "refused" : "failed"} (HTTP ${res.status}${refused ? ` ${json.error}` : ""})`);
      throw refused ? new BmaiCredentialError(RENEWAL_REFUSED, "refused") : new BmaiCredentialError(RENEWAL_TEMPORARY, "temporary");
    }
    const ttlMs = (json.expires_in ?? 3600) * 1000;
    return {
      credential: { clientId: credential.clientId, refreshToken: json.refresh_token },
      access: { token: json.access_token, expMs: now() + ttlMs },
    };
  }

  /** Up to three tries with the same token; a refusal is final at once. */
  async function refresh(credential: StoredRefresh) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await refreshOnce(credential);
      } catch (err) {
        const final = !(err instanceof BmaiCredentialError) || err.kind !== "temporary";
        if (final || attempt >= RETRY_DELAYS_MS.length) throw err;
        await sleep(RETRY_DELAYS_MS[attempt]);
      }
    }
  }

  // SINGLE-FLIGHT refresh. The refresh token ROTATES on every grant and the edge
  // treats a second POST of the same token as replay → it REVOKES THE WHOLE TOKEN
  // FAMILY (incident 2026-09-13: two `Promise.all` MCP calls on a cold cache each
  // refreshed independently and killed the shared "mgmt" credential app-wide).
  // Every concurrent caller therefore awaits ONE shared in-flight promise; the
  // grant is posted exactly once per cold/expired cache.
  let inFlight: Promise<string> | null = null;

  async function mint(): Promise<string> {
    if (now() < quietUntil) throw new BmaiCredentialError(RENEWAL_TEMPORARY, "temporary");
    let grantCompleted = false;
    const run = async (store?: TokenStore) => {
      // Never swallow a failed read and fall back to an already-consumed env seed.
      const stored = store ? await store.load() : null;
      if (stored) hasStoredCredential = true;
      if (store && hasStoredCredential && !stored) {
        throw new BmaiCredentialError("Busymate AI stored credential is missing; restore the connection before retrying");
      }
      const credential = stored ?? current;
      if (!credential) {
        if (deps.staticToken) return { token: deps.staticToken, expMs: now() + 60_000 };
        throw new BmaiCredentialError("no Busymate AI credential configured (refresh credential or bootstrap token required)");
      }
      // Another process renewed already. The lock made us wait for it if it was still at work.
      if (usable(stored?.access) && stored.access.token !== rejected) return stored.access;
      // This marker survives a crash or rollback of the separate advisory-lock transaction.
      await store?.beginRefresh?.(credential);
      let renewed: Awaited<ReturnType<typeof refreshOnce>>;
      try {
        renewed = await refresh(credential);
      } catch (err) {
        if (err instanceof BmaiCredentialError && err.kind === "refused") await store?.markRefused?.();
        throw err;
      }
      grantCompleted = true;
      // The previous credential has been consumed. Persist BEFORE exposing access.
      if (store) await store.save({ ...renewed.credential, access: renewed.access });
      else current = renewed.credential;
      return renewed.access;
    };
    try {
      const access = deps.store?.withLock
        ? await deps.store.withLock(run)
        : await run(deps.store);
      if (deps.store && grantCompleted) hasStoredCredential = true;
      // A transaction can fail at commit after save resolves; cache only after it commits.
      cached = access;
      failures = 0;
      return access.token;
    } catch (err) {
      if (grantCompleted) {
        // The answer was not saved, so it is not exposed. The next try presents the stored
        // token again and the platform repeats the same pair (see the module comment).
        console.warn("[credential] renewed credential could not be saved; the next try repeats the renewal");
      }
      // A refused token or a missing credential stops in the store, without a request.
      if (grantCompleted || (err instanceof BmaiCredentialError && err.kind === "temporary")) {
        quietUntil = now() + backoffMs(++failures);
        throw new BmaiCredentialError(RENEWAL_TEMPORARY, "temporary");
      }
      throw err;
    }
  }

  return {
    invalidate(staleToken?: string) {
      // Token-aware: a caller that got a 401 on token T drops the cache only if T
      // is STILL the cached token — never a fresher one another caller just minted
      // (which would force a needless extra rotation).
      rejected = staleToken ?? cached?.token ?? rejected;
      if (staleToken === undefined || cached?.token === staleToken) cached = null;
    },
    async getAccessToken() {
      if (usable(cached)) return cached.token;
      if (!inFlight) {
        inFlight = mint().finally(() => {
          inFlight = null;
        });
      }
      return inFlight;
    },
  };
}
