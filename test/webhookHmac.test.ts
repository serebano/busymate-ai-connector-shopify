import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyAppProxyHmac } from "../app/lib/storefrontIdentity";

// Shopify App Proxy HMAC verification — the signed request the theme extension
// makes to /identity, which we MUST verify before trusting logged_in_customer_id.
// Same HMAC-SHA256 primitive Shopify uses for webhook signing; a regression here
// would let anyone impersonate any customer.

// Synthetic HMAC key — NOT a real Shopify shared secret. verifyAppProxyHmac treats
// it as an opaque string, so any value works; a non-credential-shaped literal keeps
// secret scanners quiet on this public repo.
const SECRET = "example-app-proxy-shared-secret-not-real";

const now = () => String(Math.floor(Date.now() / 1000));

function signedUrl(
  params: Record<string, string>,
  secret = SECRET,
): URL {
  const sorted = Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("");
  const signature = crypto.createHmac("sha256", secret).update(sorted).digest("hex");
  const url = new URL("https://shopify.busymate.ai/identity");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("signature", signature);
  return url;
}

describe("App Proxy HMAC verification", () => {
  it("accepts a correctly signed request", async () => {
    const url = signedUrl({ shop: "acme.myshopify.com", logged_in_customer_id: "42", timestamp: now() });
    expect(await verifyAppProxyHmac(url, SECRET)).toBe(true);
  });

  it("rejects a tampered param (signature no longer matches)", async () => {
    const url = signedUrl({ shop: "acme.myshopify.com", logged_in_customer_id: "42", timestamp: now() });
    url.searchParams.set("logged_in_customer_id", "99"); // tamper after signing
    expect(await verifyAppProxyHmac(url, SECRET)).toBe(false);
  });

  it("rejects a wrong secret", async () => {
    const url = signedUrl({ shop: "acme.myshopify.com", logged_in_customer_id: "42", timestamp: now() });
    expect(await verifyAppProxyHmac(url, "wrong_secret")).toBe(false);
  });

  it("fails closed with no signature present", async () => {
    const url = new URL("https://shopify.busymate.ai/identity?shop=acme.myshopify.com");
    expect(await verifyAppProxyHmac(url, SECRET)).toBe(false);
  });

  it("fails closed with an empty secret", async () => {
    const url = signedUrl({ shop: "acme.myshopify.com", timestamp: now() });
    expect(await verifyAppProxyHmac(url, "")).toBe(false);
  });

  it("accepts a guest and an extra parameter from the shop's page", async () => {
    expect(await verifyAppProxyHmac(signedUrl({ shop: "acme.myshopify.com", logged_in_customer_id: "", path_prefix: "/apps/x", lang: "de", timestamp: now() }), SECRET)).toBe(true);
  });
});
