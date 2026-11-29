export interface ShopifyAdminClient {
  shop: string;
  /** `apiVersion` pins ONE call to a newer Admin API version than the app's default. */
  graphql(query: string, variables?: Record<string, unknown>, opts?: { apiVersion?: string }): Promise<unknown>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A GraphQL document is read-only unless it contains a mutation operation. Only reads are ever retried. */
export function isReadOnlyQuery(query: string): boolean {
  const body = query.replace(/#[^\n]*/g, "");
  return !/(^|[\s}])mutation\b/.test(body) && !/(^|[\s}])subscription\b/.test(body);
}

/** Transient transport failure (no response / reset / timeout / gateway error) — NEVER a 4xx or a user error. */
export function isTransientTransportError(err: unknown): boolean {
  const e = err as { message?: string; code?: string; cause?: { code?: string; message?: string }; response?: { code?: number } };
  const msg = `${e?.message ?? ""} ${e?.cause?.message ?? ""}`;
  const code = e?.code ?? e?.cause?.code ?? "";
  if (/^(ECONNRESET|ETIMEDOUT|EPIPE|ECONNREFUSED|EAI_AGAIN|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT)$/.test(code)) return true;
  if (/fetch failed|no response available|ECONNRESET|ETIMEDOUT|socket hang up|other side closed|EAI_AGAIN/i.test(msg)) return true;
  if (/^Shopify Admin (502|503|504)$/.test(msg.trim())) return true;
  return false;
}

function throttledWaitMs(errors: unknown): number | null {
  if (!Array.isArray(errors)) return null;
  const hit = errors.some((x) => (x as { extensions?: { code?: string } })?.extensions?.code === "THROTTLED");
  return hit ? 400 : null;
}

const RETRY_BUDGET_MS = 4000; // total wall-clock spent retrying
const MAX_RETRIES = 2;

/** Run `attempt` with up to 2 retries (read-only only), jittered 150-350ms backoff, bounded by RETRY_BUDGET_MS. */
export async function withReadRetry<T>(shop: string, readOnly: boolean, attempt: () => Promise<T>): Promise<T> {
  const started = Date.now();
  for (let n = 0; ; n++) {
    try {
      return await attempt();
    } catch (err) {
      const throttled = err instanceof Error && (err as { throttleMs?: number }).throttleMs;
      const retryable = readOnly && n < MAX_RETRIES && (throttled || isTransientTransportError(err));
      const wait = (throttled ? Number(throttled) : 150 + Math.random() * 200) as number;
      if (!retryable || Date.now() - started + wait > RETRY_BUDGET_MS) throw err;
      console.warn(`[shopify-admin] transient read failure for ${shop}, retry ${n + 1}/${MAX_RETRIES}: ${(err as Error).message?.slice(0, 120)}`);
      await sleep(wait);
    }
  }
}

/**
 * Resolve the shop's OFFLINE session through the library — which loads it via the
 * encrypting session storage and, under expiring offline tokens (#2110), REFRESHES
 * it when it is within 5 minutes of expiry and stores the new one. Every
 * background Admin call (MCP connector tools, KB ingest, billing reconcile, usage
 * metering) therefore never presents a stale token.
 *
 * The Shopify app module is imported lazily: importing this client (from
 * ingest/billing/tool modules) must not boot `shopifyApp()` — which validates the
 * env and polls the Session table — at module load, so those modules stay
 * unit-testable without a configured app.
 */
async function resolveAdmin(shop: string) {
  const { unauthenticated } = await import("../shopify.server");
  try {
    return await unauthenticated.admin(shop);
  } catch (err) {
    if (err instanceof Error && err.name === "SessionNotFoundError") {
      throw new Error(`no offline token for ${shop} — reinstall required`);
    }
    throw err;
  }
}

/**
 * An Admin GraphQL client bound to ONE shop's offline session. Fails eagerly when
 * the shop has no session (the MCP transport turns that into a clean tool error),
 * and re-resolves the session on EVERY call so a refreshed token is always used —
 * the client object may outlive a token's 1-hour lifetime.
 */
export async function adminForShop(shop: string): Promise<ShopifyAdminClient> {
  await resolveAdmin(shop);
  return {
    shop,
    async graphql(query, variables, opts) {
      return withReadRetry(shop, isReadOnlyQuery(query), async () => {
        const { admin } = await resolveAdmin(shop);
        const res = await admin.graphql(query, {
          variables: variables ?? {},
          ...(opts?.apiVersion ? { apiVersion: opts.apiVersion as never } : {}),
        });
        if (!res.ok) throw new Error(`Shopify Admin ${res.status}`);
        const json = (await res.json()) as { data?: unknown; errors?: unknown };
        if (json.errors) {
          const err = new Error(`Shopify Admin GraphQL errors: ${JSON.stringify(json.errors)}`) as Error & { throttleMs?: number };
          const w = throttledWaitMs(json.errors);
          if (w) err.throttleMs = w;
          throw err;
        }
        return json.data;
      });
    },
  };
}
