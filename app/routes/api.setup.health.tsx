import prisma from "../db.server";

/**
 * GET /api/setup/health: can a new shop finish its setup right now? 503 when the shared
 * Busymate AI credential was refused, a renewal has stayed interrupted for 10 minutes, or
 * an installed shop's setup failed or hangs. Counts only: no shop, no token, no error text.
 */
export const loader = async () => {
  const headers = { "cache-control": "no-store" };
  try {
    const [row] = await prisma.$queryRaw<Array<{ refused: boolean; interrupted: boolean; failedShops: number; stuckShops: number }>>`
      SELECT
      EXISTS(SELECT 1 FROM "BmaiCredential" WHERE "id"='mgmt' AND "refreshRefusedAt" IS NOT NULL) AS refused,
      EXISTS(SELECT 1 FROM "BmaiCredential" WHERE "id"='mgmt' AND "refreshPendingAt"<clock_timestamp()-interval '10 minutes') AS interrupted,
      (SELECT count(*)::int FROM "ShopTenant" WHERE "inactiveAt" IS NULL AND "provisionState"='error') AS "failedShops",
      (SELECT count(*)::int FROM "ShopTenant" WHERE "inactiveAt" IS NULL AND "provisionState"='provisioning' AND "updatedAt"<(clock_timestamp() AT TIME ZONE 'UTC')-interval '15 minutes') AS "stuckShops"`;
    if (!row) throw new Error("no row");
    const { refused, interrupted, failedShops, stuckShops } = row;
    const credential = refused ? "needs_restoring" : interrupted ? "interrupted" : "ok";
    const ok = credential === "ok" && failedShops === 0 && stuckShops === 0;
    return Response.json({ ok, credential, failedShops, stuckShops }, { status: ok ? 200 : 503, headers });
  } catch {
    return Response.json({ ok: false, error: "setup_health_unavailable" }, { status: 503, headers });
  }
};
