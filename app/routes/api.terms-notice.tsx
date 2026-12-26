import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { parseTermsNoticeEvent } from "../lib/termsNotice";

/**
 * `POST /api/terms-notice` — the admin page says that the notice about the changed terms is on screen
 * ("shown") or was closed ("closed"). Session token required; the shop comes from the session, never the
 * body. Each day is written once: a later "shown" never moves the start of the 30 days.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const { session } = await authenticate.admin(request);
  const event = parseTermsNoticeEvent(await request.json().catch(() => null));
  if (!event) return Response.json({ ok: false, error: "event must be shown or closed" }, { status: 400 });
  const now = new Date();
  await prisma.shopTenant.updateMany({ where: { shop: session.shop, termsNoticeShownAt: null }, data: { termsNoticeShownAt: now } });
  if (event === "closed") {
    await prisma.shopTenant.updateMany({ where: { shop: session.shop, termsNoticeClosedAt: null }, data: { termsNoticeClosedAt: now } });
  }
  return Response.json({ ok: true });
};
