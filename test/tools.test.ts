import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TOOLS, toolByName } from "../app/mcp/tools/registry";
import type { ToolContext, ToolResult } from "../app/mcp/tools/types";

/**
 * Per-tool integration proof: every connector tool issues a REAL Admin GraphQL
 * operation and maps the response to a concrete payload — no leftover TODO stub
 * text, and a structured result Busymate AI can act on. The Admin client is a canned
 * responder keyed by operation, so this runs with no live shop.
 */

// A responder that dispatches on the GraphQL operation name in the query string.
function mockAdmin(shop = "acme.myshopify.com") {
  const seen: Array<{ query: string; vars: Record<string, unknown> }> = [];
  const graphql = async (query: string, vars?: Record<string, unknown>) => {
    seen.push({ query, vars: vars ?? {} });
    const has = (op: string) => query.includes(op);

    if (has("SearchProducts"))
      return {
        products: {
          nodes: [
            {
              id: "gid://shopify/Product/1",
              title: "Aurora Tee",
              handle: "aurora-tee",
              status: "ACTIVE",
              onlineStoreUrl: "https://acme.example/products/aurora-tee",
              totalInventory: 12,
              featuredImage: { url: "https://cdn/x.png" },
              priceRangeV2: { minVariantPrice: { amount: "29.00", currencyCode: "USD" } },
            },
          ],
        },
      };
    if (has("GetProduct"))
      return {
        productByHandle: {
          id: "gid://shopify/Product/1",
          title: "Aurora Tee",
          handle: "aurora-tee",
          status: "ACTIVE",
          descriptionHtml: "<p>Soft <b>organic</b> cotton.</p>",
          onlineStoreUrl: "https://acme.example/products/aurora-tee",
          priceRangeV2: { minVariantPrice: { amount: "29.00", currencyCode: "USD" } },
          variants: {
            nodes: [{ id: "gid://shopify/ProductVariant/9", title: "M", price: "29.00", availableForSale: true, inventoryQuantity: 5, sku: "AT-M" }],
          },
        },
      };
    if (has("Collections"))
      return { collections: { nodes: [{ id: "gid://shopify/Collection/1", title: "Summer", handle: "summer", productsCount: { count: 8 } }] } };

    if (has("CustomerOrders"))
      return {
        customer: {
          orders: {
            nodes: [
              {
                id: "gid://shopify/Order/555",
                name: "#1001",
                processedAt: "2026-08-01T00:00:00Z",
                cancelledAt: null,
                displayFulfillmentStatus: "IN_TRANSIT",
                displayFinancialStatus: "PAID",
                totalPriceSet: { presentmentMoney: { amount: "58.00", currencyCode: "USD" } },
                fulfillments: [
                  { status: "SUCCESS", deliveredAt: null, estimatedDeliveryAt: "2026-08-10T00:00:00Z", trackingInfo: [{ number: "1Z999", url: "https://track/1Z999", company: "UPS" }] },
                ],
                lineItems: { nodes: [{ id: "gid://shopify/LineItem/1", title: "Aurora Tee", quantity: 2 }] },
              },
            ],
          },
        },
      };
    if (has("OrderTransactions"))
      return { order: { transactions: [{ id: "gid://shopify/OrderTransaction/7", kind: "SALE", status: "SUCCESS", gateway: "shopify_payments" }] } };
    if (has("RefundCreate"))
      return { refundCreate: { refund: { id: "gid://shopify/Refund/3", totalRefundedSet: { presentmentMoney: { amount: "10.00", currencyCode: "USD" } } }, userErrors: [] } };
    if (has("Returnable"))
      return { order: { returnableFulfillments: { nodes: [{ returnableFulfillmentLineItems: { nodes: [{ fulfillmentLineItem: { id: "gid://shopify/FulfillmentLineItem/2" }, quantity: 1 }] } }] } } };
    if (has("ReturnCreate"))
      return { returnCreate: { return: { id: "gid://shopify/Return/4", name: "#1001-R1", status: "OPEN" }, userErrors: [] } };
    if (has("OrderCancel")) return { orderCancel: { job: { id: "gid://shopify/Job/1" }, orderCancelUserErrors: [] } };
    if (has("OrderUpdate")) return { orderUpdate: { order: { id: "gid://shopify/Order/555" }, userErrors: [] } };
    if (has("DiscountByCode")) return { codeDiscountNodeByCode: { id: "gid://shopify/DiscountCodeNode/1", codeDiscount: { title: "SAVE10", status: "ACTIVE", summary: "10% off" } } };
    if (has("DraftOrderCreate"))
      return { draftOrderCreate: { draftOrder: { id: "gid://shopify/DraftOrder/2", name: "#D2", invoiceUrl: "https://acme.example/invoices/2", totalPriceSet: { presentmentMoney: { amount: "29.00", currencyCode: "USD" } } }, userErrors: [] } };
    return {};
  };
  return { admin: { shop, graphql }, seen };
}

function ctx(overrides: Partial<ToolContext> = {}): ToolContext {
  const { admin } = mockAdmin();
  return { shop: "acme.myshopify.com", customerId: "42", confirmed: true, admin, ...overrides };
}

async function run(name: string, args: Record<string, unknown>, overrides: Partial<ToolContext> = {}): Promise<ToolResult> {
  const tool = toolByName(name);
  if (!tool) throw new Error(`no such tool ${name}`);
  return tool.handler(args, ctx(overrides));
}

function text(r: ToolResult): string {
  return r.content.map((c) => c.text).join(" ");
}

// The exact args each tool is exercised with — one entry per registered tool.
const CASES: Record<string, Record<string, unknown>> = {
  search_products: { query: "tee" },
  get_product: { handle: "aurora-tee" },
  list_collections: {},
  get_order_status: { order_number: "1001" },
  track_fulfillment: { order_number: "1001" },
  list_my_orders: {},
  update_shipping_address: { order_number: "1001", address: { address1: "1 New St", address2: "", company: "", phone: "", city: "Denver", zip: "80014", countryCode: "US" } },
  cancel_order: { order_number: "1001", reason: "customer" },
};

describe("connector tools — real payloads, no TODO stubs", () => {
  it("every registered tool returns a non-error result with NO TODO text", async () => {
    for (const [name, args] of Object.entries(CASES)) {
      const r = await run(name, args);
      const t = text(r);
      expect(t, `${name} still returns TODO stub text`).not.toMatch(/TODO/i);
      expect(r.isError, `${name} unexpectedly errored: ${t}`).not.toBe(true);
    }
  });

  it("no tool SOURCE file still carries a TODO(P#) stub", () => {
    const dir = join(process.cwd(), "app", "mcp", "tools");
    for (const f of ["products.ts", "orders.ts", "returns.ts"]) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src, `${f} still contains a TODO(P#) stub`).not.toMatch(/TODO\(P\d/);
    }
  });

  it("search_products maps GraphQL nodes to concise results", async () => {
    const r = await run("search_products", { query: "tee" });
    const sc = r.structuredContent as { products: Array<{ title: string; price: string; available: boolean }> };
    expect(sc.products[0]).toMatchObject({ title: "Aurora Tee", price: "29.00 USD", available: true });
    expect(text(r)).toContain("Aurora Tee");
  });

  it("get_order_status is customer-scoped WISMO with tracking", async () => {
    const r = await run("get_order_status", { order_number: "1001" });
    const sc = r.structuredContent as { order: { name: string; tracking: Array<{ number: string }> } };
    expect(sc.order.name).toBe("#1001");
    expect(sc.order.tracking[0].number).toBe("1Z999");
    expect(text(r)).toMatch(/#1001/);
  });

  it("get_order_status refuses a guest (no customer subject) — never a store-wide read", async () => {
    const r = await run("get_order_status", { order_number: "1001" }, { customerId: null });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/signed in/i);
  });

  it("L10: no refund, discount or draft-order tool is exposed (no scope, not listed)", () => {
    for (const n of ["create_refund", "apply_discount", "create_draft_order"]) expect(toolByName(n), n).toBeUndefined();
    expect(TOOLS.filter((t) => t.tier === "delegated").map((t) => t.name).sort()).toEqual(["cancel_order", "update_shipping_address"]);
  });
});

describe("#2624 — update_shipping_address accepts a real address", () => {
  it("the address schema names every field the handler copies (was an empty closed object)", async () => {
    const { toolByName } = await import("../app/mcp/tools/registry");
    const schema = toolByName("update_shipping_address")!.inputSchema as { properties: { address: { properties: Record<string, unknown>; required: string[] } } };
    const props = Object.keys(schema.properties.address.properties);
    for (const k of ["address1", "address2", "city", "country", "countryCode", "province", "provinceCode", "zip"]) expect(props).toContain(k);
    // A part of the address may change alone (#161); the handler asks for what a new street leaves open.
    expect(schema.properties.address.required ?? []).toEqual([]);
  });

  it("the schema says which lines another line makes necessary, so they are asked for before the card (src#12129)", async () => {
    const { toolByName } = await import("../app/mcp/tools/registry");
    const tool = toolByName("update_shipping_address")!;
    const { address } = (tool.inputSchema as { properties: { address: { properties: Record<string, { title?: string }>; dependentRequired: Record<string, string[]> } } }).properties;
    expect(address.dependentRequired).toEqual({ address1: ["city", "zip", "address2", "company", "phone"], city: ["zip"], zip: ["city"] });
    for (const line of ["address1", ...address.dependentRequired.address1]) expect(address.properties[line].title).toBeTruthy();
  });
});

// Shopify dev dashboard action item (2026-10-26): orderUpdate (shipping address) was
// called on 2026-07 and flagged deprecated; from 2026-10 it recalculates taxes.
describe("update_shipping_address runs on 2026-10 and says when the total changed", () => {
  function addressAdmin(totalAfter: string) {
    const calls: Array<{ query: string; opts?: { apiVersion?: string } }> = [];
    const base = mockAdmin().admin;
    const graphql = async (query: string, vars?: Record<string, unknown>, opts?: { apiVersion?: string }) => {
      calls.push({ query, opts });
      if (query.includes("OrderUpdate")) {
        return { orderUpdate: { order: { id: "gid://shopify/Order/555", totalPriceSet: { presentmentMoney: { amount: totalAfter, currencyCode: "USD" } }, totalOutstandingSet: { presentmentMoney: { amount: totalAfter === "58.00" ? "0.0" : "3.50", currencyCode: "USD" } } }, userErrors: [] } };
      }
      return base.graphql(query, vars);
    };
    return { admin: { shop: "acme.myshopify.com", graphql }, calls };
  }
  const args = { order_number: "1001", address: { address1: "1 New St", address2: "", company: "", phone: "", city: "Denver", zip: "80014", countryCode: "US" } };

  it("pins the address mutation to Admin API 2026-10 (and only that call)", async () => {
    const { admin, calls } = addressAdmin("58.00");
    const r = await toolByName("update_shipping_address")!.handler(args, ctx({ admin }));
    expect(text(r)).toBe("Updated the shipping address on #1001.");
    const update = calls.find((c) => c.query.includes("OrderUpdate"));
    expect(update?.opts?.apiVersion).toBe("2026-10");
    expect(calls.filter((c) => !c.query.includes("OrderUpdate")).every((c) => c.opts?.apiVersion === undefined)).toBe(true);
  });

  it("tells the shopper the new total when the tax changed, and charges nothing", async () => {
    const { admin, calls } = addressAdmin("61.50");
    const r = await toolByName("update_shipping_address")!.handler(args, ctx({ admin }));
    expect(text(r)).toContain("the order total is now 61.50 USD (was 58.00 USD)");
    expect(text(r)).toContain("The store's team will follow up about the difference.");
    expect(calls.some((c) => /orderMarkAsPaid|refundCreate|orderInvoiceSend/.test(c.query))).toBe(false);
  });
});

// #161: a shopper who changed only the street could lose the apartment, the company or the
// phone (cleared silently), or keep the old "Apt 4" (kept silently). Now it is asked.
describe("update_shipping_address never drops or keeps a line silently (#161)", () => {
  async function change(address: Record<string, unknown>) {
    const base = mockAdmin().admin;
    const sent: Array<Record<string, unknown>> = [];
    const queries: string[] = [];
    const graphql = async (q: string, v?: Record<string, unknown>) => {
      queries.push(q);
      if (q.includes("OrderUpdate")) sent.push((v as { input: { shippingAddress: Record<string, unknown> } }).input.shippingAddress);
      return base.graphql(q, v);
    };
    const result = await toolByName("update_shipping_address")!.handler(
      { order_number: "1001", address },
      ctx({ admin: { shop: "acme.myshopify.com", graphql } }),
    );
    return { result, sent, queries };
  }
  const street = { address1: "48 Oak Avenue", city: "Seattle", zip: "98101" };

  it("order with apartment 4, change only the street: asked, nothing written", async () => {
    const { result, sent } = await change(street);
    expect(sent).toEqual([]);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("Nothing was changed on #1001 yet");
    expect(text(result)).toContain("Ask the shopper about: apartment, company, phone.");
  });

  it("asks only for the lines that are missing, the city and postal code included", async () => {
    const { result, sent } = await change({ address1: "48 Oak Avenue", address2: "4", phone: "" });
    expect(sent).toEqual([]);
    expect(text(result)).toContain("Ask the shopper about: city, postal code, company.");
  });

  it("the same with apartment 4 stated: kept", async () => {
    const { sent } = await change({ ...street, address2: "4", company: "", phone: "+12065550100" });
    expect(sent).toEqual([{ ...street, address2: "4", company: "", phone: "+12065550100" }]);
  });

  it.each([["empty", ""], ["null", null], ["blank", "  "]])("the same with an %s apartment: cleared", async (_name, address2) => {
    const { sent } = await change({ ...street, address2, company: "", phone: "" });
    expect(sent).toEqual([{ ...street, address2: "", company: "", phone: "" }]);
  });

  it("only the city changes: apartment, company and phone stay", async () => {
    const { result, sent } = await change({ city: "Tacoma", zip: "98402" });
    expect(result.isError).toBeFalsy();
    expect(sent).toEqual([{ city: "Tacoma", zip: "98402" }]);
  });

  it.each([
    ["city without its postal code", { city: "Tacoma" }, "postal code"],
    ["postal code without its city", { zip: "98402" }, "city"],
  ])("a new %s: asked, nothing written", async (_name, address, missing) => {
    const { result, sent } = await change(address);
    expect(sent).toEqual([]);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(`Ask the shopper about: ${missing}.`);
  });

  it("the question says that a state or country left out stays", async () => {
    const { result } = await change(street);
    expect(text(result)).toContain("Ask about the state or province and the country too");
  });

  it("removing only the apartment needs the whole address, so that the approval card shows it", async () => {
    const { result, sent } = await change({ address2: "" });
    expect(sent).toEqual([]);
    expect(text(result)).toContain("Ask the shopper about: street, city, postal code, company, phone.");
  });

  it("the saved address equals the one the shopper approved", async () => {
    const approved = { ...street, address2: "Apt 2", company: "Acme", phone: "+12065550100", countryCode: "US" };
    const { sent } = await change(approved);
    expect(sent).toEqual([approved]);
  });

  it("does not read the order's old address", async () => {
    const { queries } = await change(street);
    expect(queries.some((q) => /shippingAddress\s*\{/.test(q))).toBe(false);
  });
});
