import prisma from "../db.server";

/**
 * app/scopes_update: write the granted scope set onto the shop's stored OFFLINE
 * session row by its deterministic id (`offline_<shop>`), never loading it (the
 * library's loader would refresh an expired token first and answer 500).
 * `updateMany` so a shop with no session row is a no-op, never a throw. Called
 * only after the webhook route verified the delivery's HMAC.
 */
export async function writeOfflineSessionScope(shop: string, sessionId: string, scope: string): Promise<void> {
  await prisma.session.updateMany({ where: { id: sessionId, shop, isOnline: false }, data: { scope } });
}
