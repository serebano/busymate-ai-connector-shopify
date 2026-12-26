/**
 * Ops: park shops of ours that no check uses, or bring them back (app/lib/parkShop.ts).
 *
 *   npm run shops:park -- [--apply] [--back] [--with-plan] <shop.myshopify.com> ...
 *
 * PREVIEW by default: one JSON line per shop, nothing changes without --apply. Shops are
 * always named one by one; there is no "all". A shop with a paid plan is refused unless
 * --with-plan. Stops at the first failure and exits 1. Never uninstalls, never erases.
 */
import prisma from "../app/db.server";
import { parkShop, unparkShop } from "../app/bmai.server";

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a.startsWith("--") && !["--apply", "--back", "--with-plan"].includes(a));
  const shops = args.filter((a) => !a.startsWith("--")).map((s) => s.trim().toLowerCase());
  if (unknown.length || !shops.length) throw new Error(unknown.length ? `unknown option ${unknown[0]}` : "name at least one shop");
  const apply = args.includes("--apply");
  const back = args.includes("--back");
  for (const shop of shops) {
    const out = back ? await unparkShop(shop, { apply }) : await parkShop(shop, { apply, withPlan: args.includes("--with-plan") });
    console.log(JSON.stringify({ shop, action: back ? "back" : "park", ...out }));
    if (!out.ok && apply) return 1;
  }
  return 0;
}

main().then(
  async (code) => { await prisma.$disconnect(); process.exit(code); },
  async (err) => {
    console.error(`[shops:park] ${err instanceof Error ? err.message : String(err)}`);
    await prisma.$disconnect().catch(() => {});
    process.exit(1);
  },
);
