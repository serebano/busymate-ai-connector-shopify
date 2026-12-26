/**
 * PARK a shop of ours that no check uses: the app stays installed and keeps its token,
 * its row and its data, but the shop costs nothing and counts nowhere. Uninstalling is
 * not a substitute: Shopify then sends shop/redact and the workspace is erased.
 *
 * Parked = `inactiveAt` set with reason `parked` (knowledge jobs, meter, billing alarm and
 * health all skip inactive rows) + the workspace archived on the platform (suspend_tenant).
 * Back = provisioning again, which reactivates the archived workspace. Opening the app in
 * that shop's admin does the same through afterAuth.
 */
export const PARKED = "parked";

export interface ParkRow {
  provisionState: string | null;
  bmaiTenantId: string | null;
  inactiveAt: Date | null;
  inactiveReason: string | null;
  billing?: { plan: string; status: string } | null;
}

/** Why this shop must not be parked now, or null. A paid plan needs its own explicit yes. */
export function parkRefusal(row: ParkRow | null, opts: { withPlan?: boolean } = {}): string | null {
  if (!row) return "no such shop";
  // A park whose platform half failed is finished by running it again.
  if (row.inactiveAt && row.inactiveReason !== PARKED) return `already inactive (${row.inactiveReason ?? "unknown"})`;
  if (!row.inactiveAt && row.provisionState !== "published") return `not published (${row.provisionState ?? "none"})`;
  if (!row.bmaiTenantId) return "no workspace";
  if (row.billing && row.billing.plan !== "free" && row.billing.status === "active" && !opts.withPlan) return `has a paid plan (${row.billing.plan})`;
  return null;
}

/** Why this shop cannot be brought back from parking, or null. Never wakes an uninstalled shop. */
export function unparkRefusal(row: ParkRow | null): string | null {
  if (!row) return "no such shop";
  return row.inactiveAt && row.inactiveReason === PARKED ? null : "not parked";
}

/**
 * Is the app installed on this shop now? A parked shop is. An uninstalled one, and a store
 * deleted at Shopify, are not; rows from before `inactiveAt` say it with `suspended` alone.
 */
export function isInstalled(row: Pick<ParkRow, "provisionState" | "inactiveAt" | "inactiveReason">): boolean {
  if (row.inactiveAt) return row.inactiveReason === PARKED;
  return row.provisionState !== "suspended";
}
