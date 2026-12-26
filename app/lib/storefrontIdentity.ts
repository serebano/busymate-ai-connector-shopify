import "@shopify/shopify-api/adapters/node";
import { ApiVersion, LogSeverity, shopifyApi } from "@shopify/shopify-api";

/**
 * Verify a storefront caller and extract the logged-in customer.
 *
 * The theme app extension calls /identity through the Shopify App Proxy, which
 * appends `logged_in_customer_id`, `shop`, `timestamp`, and an HMAC `signature`
 * (keyed by the app SECRET). We MUST verify that
 * signature before trusting the customer id — otherwise anyone could claim any
 * customer. Guests arrive with an empty `logged_in_customer_id`.
 *
 * Docs: https://shopify.dev/docs/apps/build/online-store/app-proxies
 */
export interface VerifiedCustomer {
  shop: string;
  customerId: string;
}

const APP_SECRET = process.env.SHOPIFY_API_SECRET || "";

/** One library instance per secret. Only its signature check is used, so the other values are never sent. */
const checkers = new Map<string, ReturnType<typeof shopifyApi>["utils"]>();
function checker(secret: string) {
  let utils = checkers.get(secret);
  if (!utils) {
    utils = shopifyApi({
      apiKey: "app-proxy-check", apiSecretKey: secret, apiVersion: ApiVersion.July26,
      hostName: "store.busymate.ai", isEmbeddedApp: true, logger: { level: LogSeverity.Error },
    }).utils;
    checkers.set(secret, utils);
  }
  return utils;
}

/**
 * Verify a Shopify App Proxy signature with Shopify's own check. A missing
 * signature or secret fails closed.
 */
export async function verifyAppProxyHmac(url: URL, secret: string): Promise<boolean> {
  if (!secret) return false;
  try {
    return await checker(secret).validateHmac(url.searchParams, { signator: "appProxy" });
  } catch {
    return false;
  }
}

export async function verifyStorefrontCustomer(request: Request): Promise<VerifiedCustomer | null> {
  const url = new URL(request.url);
  if (!(await verifyAppProxyHmac(url, APP_SECRET))) return null; // fail-closed
  const shop = url.searchParams.get("shop");
  const customerId = url.searchParams.get("logged_in_customer_id");
  if (!shop || !customerId) return null; // guest or unauthenticated
  return { shop, customerId };
}
