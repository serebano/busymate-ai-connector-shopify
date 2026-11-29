import type { LoaderFunctionArgs } from "react-router";
import { listOpenMeterAlerts } from "../lib/billingState.server";
import { BILLING_METER_HEADER, meterRequestAuthorized } from "../lib/meterAuth.server";

/**
 * GET /api/billing/health — usage-metering alerts (docs/BILLING.md "Holds and alerts").
 * FAIL-CLOSED: 200 only when no installed shop has an open usage-meter alert (a replay hold
 * longer than 2 runs, a Shopify server error that must not be resent, a reconciliation stop,
 * or our reported units disagreeing with Shopify's meter for more than 2 runs); 503 otherwise,
 * and 503 when the table cannot be read. Built for the same external dead-man as /api/kb/health.
 *
 * AUTH: public by design for the counts (a dead-man probe carries no credential); shop
 * domains + alert text only when the timing-safe host meter secret check passes.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const operator = meterRequestAuthorized(request.headers.get(BILLING_METER_HEADER)) === "ok";
  try {
    const open = await listOpenMeterAlerts();
    const ok = open.length === 0;
    return Response.json(
      { ok, checkedAt: new Date().toISOString(), openAlerts: open.length, ...(operator ? { alerts: open } : {}) },
      { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } },
    );
  } catch {
    return Response.json({ ok: false, checkedAt: new Date().toISOString(), error: "billing state unreadable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
};
