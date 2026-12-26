/**
 * The notice about the changed terms (terms.md: "For shops that installed the App before this date,
 * the changes in Part B, sections 2 and 3, apply 30 days after we announce them in the App").
 * Shown to shops installed before the change until somebody closes it. Closing is NOT an agreement:
 * it only hides the notice; the 30 days count from the first time it was shown.
 */
export const TERMS_URL = "https://store.busymate.ai/legal/shopify-terms";
export const PRIVACY_URL = "https://store.busymate.ai/legal/shopify-privacy";
/** End of the day the new terms were published (27 Dec 2026); a shop created later agreed to the new words. */
export const TERMS_CHANGED_BEFORE = new Date("2026-12-28T00:00:00Z");
export const NOTICE_DAYS = 30;
const DAY_MS = 86_400_000;

export interface TermsNoticeRow { createdAt: Date; termsNoticeShownAt: Date | null; termsNoticeClosedAt: Date | null }
/** `applies`: the ISO day the changes start for this shop. `shown`: already recorded. */
export interface TermsNotice { applies: string; shown: boolean }

/** The notice for this shop, or null when it must not be shown (new shop, or closed). */
export function termsNoticeFor(row: TermsNoticeRow | null, now: Date): TermsNotice | null {
  if (!row || row.createdAt >= TERMS_CHANGED_BEFORE || row.termsNoticeClosedAt) return null;
  const from = row.termsNoticeShownAt ?? now;
  return { applies: new Date(from.getTime() + NOTICE_DAYS * DAY_MS).toISOString(), shown: row.termsNoticeShownAt !== null };
}

export type TermsNoticeEvent = "shown" | "closed";
/** Fails closed: anything but `{"event":"shown"|"closed"}` is null. */
export function parseTermsNoticeEvent(body: unknown): TermsNoticeEvent | null {
  const event = (body as { event?: unknown } | null)?.event;
  return event === "shown" || event === "closed" ? event : null;
}
