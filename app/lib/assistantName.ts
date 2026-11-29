/**
 * What a store's assistant is CALLED — one rule for the merchant's Settings form,
 * the provisioning default and what shoppers see in the chat.
 *
 * Busymate AI's platform naming (busymate-ai-src docs/architecture/bmai.md, naming):
 * "your mate" is the public name of the PLATFORM's own assistant (busymate.ai).
 * A white-label store is NOT the platform, so the platform renders a store whose
 * assistant name is unset — or still the platform's persona phrase "your mate"
 * (or its retired spellings "mate" / "bro") — as "<Store display name> AI"
 * (`supportAssistantDisplayName`, busymate-devtools#3929). This module mirrors
 * that rule so the merchant sees exactly the name the shopper sees
 * (busymate-ai-src#2618 follow-up: Settings showed "your mate" while the
 * storefront greeted shoppers as "Tony Stark AI").
 */

/** The platform persona spellings the platform treats as "unset" on a store. */
const PLATFORM_PERSONA_NAMES = new Set(["your mate", "mate", "bro"]);

/** True when `name` is the platform's own persona phrase (never a store's name). */
export function isPlatformPersonaName(name: string | null | undefined): boolean {
  return PLATFORM_PERSONA_NAMES.has((name ?? "").trim().toLowerCase());
}

/** "<Store> AI" — a store name that already ends in "AI" is used as-is (no "AI AI"). */
export function brandedAssistantName(productName: string): string {
  const name = productName.trim() || "Store";
  return /\bai$/i.test(name) ? name : `${name} AI`;
}

/** The name shoppers actually see for (assistantName, productName). */
export function effectiveAssistantName(assistantName: string | null | undefined, productName: string): string {
  const configured = (assistantName ?? "").trim();
  return configured && !isPlatformPersonaName(configured) ? configured : brandedAssistantName(productName);
}

/** A store's display name from its myshopify domain (fallback when the shop name is unknown). */
export function displayNameFromShop(shop: string): string {
  return shop.replace(/\.myshopify\.com$/i, "");
}

/**
 * True when a store's saved branding is still the LEGACY install default — the
 * shop's handle (or raw myshopify domain, or nothing) as the store name, and no
 * assistant name of the merchant's own. Stores installed before the shop-name
 * default (#2618 follow-up, 2026-10-23) greet shoppers with their handle
 * ("Hi, I'm your busymate-ai-demo-store mate"); a re-install / re-auth re-seeds
 * those (and only those) with the real shop name. A merchant's own rename never
 * matches, so it is never overwritten (#2132 C).
 */
export function isLegacyDefaultBranding(
  branding: { productName?: string | null; assistantName?: string | null } | null | undefined,
  shop: string,
): boolean {
  if (!branding) return false;
  const handle = displayNameFromShop(shop).trim().toLowerCase();
  const domain = shop.trim().toLowerCase();
  const product = (branding.productName ?? "").trim().toLowerCase();
  if (product !== "" && product !== handle && product !== domain) return false;
  const assistant = (branding.assistantName ?? "").trim();
  if (assistant === "" || isPlatformPersonaName(assistant)) return true;
  const a = assistant.toLowerCase();
  return a === brandedAssistantName(handle).toLowerCase() || a === brandedAssistantName(domain).toLowerCase();
}
