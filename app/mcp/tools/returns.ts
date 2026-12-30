import type { ToolContext, ToolResult } from "./types";
import { errorResult, textResult } from "./types";
import { findCustomerOrder } from "./orderLookup";

/**
 * Delegated + confirm WRITE tools (Admin GraphQL 2026-07). The transport enforces
 * confirm before dispatch and every write is gated on the identified customer +
 * a verified Busymate AI actor token, so these run scoped to ONE customer's own order.
 */
const USER_ERRORS = `userErrors { field message }`;

function firstError(errors?: Array<{ message?: string }> | null): string | null {
  const msg = errors?.find((e) => e.message)?.message;
  return msg ?? null;
}

function guardCustomer(ctx: ToolContext, verb: string): ToolResult | null {
  if (!ctx.customerId) return errorResult(`Sign in required to ${verb} your order.`);
  return null;
}

function orderNotFound(orderNumber: unknown): ToolResult {
  return textResult(
    `I couldn't find order ${String(orderNumber ?? "")} on your account, so I can't act on it.`,
    { order: null },
  );
}

function orderReason(input: unknown): string {
  const allowed = new Set(["CUSTOMER", "DECLINED", "FRAUD", "INVENTORY", "OTHER", "STAFF"]);
  const r = String(input ?? "").toUpperCase();
  return allowed.has(r) ? r : "CUSTOMER";
}

export async function cancelOrder(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const guard = guardCustomer(ctx, "cancel");
  if (guard) return guard;
  const order = await findCustomerOrder(ctx, args.order_number);
  if (!order) return orderNotFound(args.order_number);
  if (order.cancelledAt) {
    return textResult(`${order.name} is already cancelled.`, { order: order.name, cancelled: true });
  }
  if (order.displayFulfillmentStatus === "FULFILLED") {
    return errorResult(
      `${order.name} has already shipped, so I can't cancel it — but I can help you start a return instead.`,
    );
  }

  const data = (await ctx.admin.graphql(
    `#graphql
    mutation OrderCancel($orderId: ID!, $reason: OrderCancelReason!, $refund: Boolean!, $restock: Boolean!, $notifyCustomer: Boolean) {
      orderCancel(orderId: $orderId, reason: $reason, refund: $refund, restock: $restock, notifyCustomer: $notifyCustomer) {
        job { id }
        orderCancelUserErrors { field message }
      }
    }`,
    {
      orderId: order.id,
      reason: orderReason(args.reason),
      refund: true,
      restock: true,
      notifyCustomer: true,
    },
  )) as {
    orderCancel?: { job?: { id: string } | null; orderCancelUserErrors?: Array<{ message?: string }> };
  };

  const err = firstError(data.orderCancel?.orderCancelUserErrors);
  if (err) return errorResult(`I couldn't cancel ${order.name}: ${err}.`);
  return textResult(
    `Cancelled ${order.name} and started your refund. You'll get a confirmation email shortly.`,
    { order: order.name, jobId: data.orderCancel?.job?.id ?? null },
  );
}

const ADDRESS_FIELDS = [
  "address1",
  "address2",
  "city",
  "company",
  "country",
  "countryCode",
  "firstName",
  "lastName",
  "phone",
  "province",
  "provinceCode",
  "zip",
] as const;

const CLEARABLE_FIELDS = ["address2", "company", "phone"] as const;
const LINE_NAMES = { address1: "street", address2: "apartment", company: "company", phone: "phone", city: "city", zip: "postal code" } as const;

/**
 * The address lines to save, exactly as the call states them. Shopify's orderUpdate keeps
 * every line it is not sent, so a line left out here is not changed. The apartment line, the
 * company and the phone are removed only by an explicit empty value.
 */
function mailingAddressInput(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ADDRESS_FIELDS) {
    const value = typeof src[k] === "string" ? src[k].trim() : src[k];
    if (value != null && value !== "") out[k] = value;
    else if (value !== undefined && (CLEARABLE_FIELDS as readonly string[]).includes(k)) out[k] = "";
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Which address lines another line makes necessary (JSON Schema `dependentRequired`). The tool's schema carries
 * it, so the assistant asks for them BEFORE the approval card (busymate-ai-src#12129); the check below repeats it.
 * A city and its postal code only change together: one alone would keep the other's old value.
 */
export const ADDRESS_LINES_NEEDED = {
  address1: ["city", "zip", ...CLEARABLE_FIELDS],
  city: ["zip"],
  zip: ["city"],
} as const;

/**
 * What a new street, or removing a line, leaves open. Both silent answers are wrong: keeping sends the parcel to
 * the old "Apt 4", clearing loses it (#161). The order's own lines are not read for this:
 * the shopper is asked, and nothing is written until every line is stated. The approval card
 * leaves empty lines out, so a removal needs the whole address to be seen there.
 */
function unstatedLines(address: Record<string, unknown>): string[] {
  const removes = Object.values(address).includes("");
  const needed = removes
    ? (["address1", ...ADDRESS_LINES_NEEDED.address1] as const)
    : (["address1", "city", "zip"] as const).filter((k) => address[k] !== undefined).flatMap((k) => ADDRESS_LINES_NEEDED[k]);
  return [...new Set(needed)].filter((k) => address[k] === undefined).map((k) => LINE_NAMES[k]);
}

export async function updateShippingAddress(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const guard = guardCustomer(ctx, "update the shipping address on");
  if (guard) return guard;
  const order = await findCustomerOrder(ctx, args.order_number);
  if (!order) return orderNotFound(args.order_number);
  if (order.displayFulfillmentStatus === "FULFILLED") {
    return errorResult(`${order.name} has already shipped, so its address can no longer be changed.`);
  }

  const shippingAddress = mailingAddressInput(args.address);
  if (!shippingAddress) {
    return errorResult("Give me the new shipping address (street, city, postal code, country) and I'll update it.");
  }
  const unstated = unstatedLines(shippingAddress);
  if (unstated.length) {
    return errorResult(
      `Nothing was changed on ${order.name} yet. Ask the shopper about: ${unstated.join(", ")}. Ask about the state or province and the country too if they may differ: left out, the old ones stay. Then call again with these lines stated: a value, or empty to remove the apartment, company or phone.`,
    );
  }

  // Shopify dev dashboard action item (2026-10-26): `orderUpdate` with a shipping
  // address was called on 2026-07, flagged deprecated ("update by Jul 1"). From
  // 2026-10 the same call recalculates the order's taxes for the new destination
  // (changelog "updating-an-orders-shipping-address-returns-accurate-financial-data"),
  // so it runs on ADDRESS_UPDATE_API_VERSION and reads the total before and after: a
  // changed total is said plainly and left to the store's team (orders/edited tells
  // the merchant), never charged or refunded by the assistant.
  const data = (await ctx.admin.graphql(
    `#graphql
    mutation OrderUpdate($input: OrderInput!) {
      orderUpdate(input: $input) {
        order { id ${ORDER_TOTALS} }
        ${USER_ERRORS}
      }
    }`,
    { input: { id: order.id, shippingAddress } },
    { apiVersion: ADDRESS_UPDATE_API_VERSION },
  )) as { orderUpdate?: { order?: ({ id: string } & OrderTotals) | null; userErrors?: Array<{ message?: string }> } };

  const err = firstError(data.orderUpdate?.userErrors);
  if (err || !data.orderUpdate?.order) {
    return errorResult(`I couldn't update the address on ${order.name}: ${err ?? "the update was rejected"}.`);
  }
  const before = moneyOf({ presentmentMoney: order.totalPrice ?? null });
  const after = moneyOf(data.orderUpdate.order.totalPriceSet);
  const outstanding = moneyOf(data.orderUpdate.order.totalOutstandingSet);
  const totalChanged = before !== null && after !== null && before.amount !== after.amount;
  const note = totalChanged
    ? ` The new address changes the tax, so the order total is now ${after.amount} ${after.currency} (was ${before.amount} ${before.currency}). The store's team will follow up about the difference.`
    : "";
  return textResult(`Updated the shipping address on ${order.name}.${note}`, {
    order: order.name,
    updated: Object.keys(shippingAddress),
    ...(totalChanged ? { total_before: before, total_after: after } : {}),
    ...(outstanding && Number(outstanding.amount) !== 0 ? { outstanding } : {}),
  });
}

/** The Admin API version the address change runs on (see updateShippingAddress). */
export const ADDRESS_UPDATE_API_VERSION = "2026-10";

const ORDER_TOTALS = `totalPriceSet { presentmentMoney { amount currencyCode } } totalOutstandingSet { presentmentMoney { amount currencyCode } }`;

interface MoneyBag { presentmentMoney?: { amount?: string | null; currencyCode?: string | null } | null }
interface OrderTotals { totalPriceSet?: MoneyBag | null; totalOutstandingSet?: MoneyBag | null }

function moneyOf(bag: MoneyBag | null | undefined): { amount: string; currency: string } | null {
  const m = bag?.presentmentMoney;
  if (!m || typeof m.amount !== "string" || !m.amount) return null;
  return { amount: m.amount, currency: m.currencyCode ?? "" };
}

