/**
 * Connector tool registry — the tool list Busymate AI sees + their gates.
 *
 * Tiers map 1:1 onto the bmai published tool boundary
 * (mcp_connector_support_policies): public → identified → delegated → confirm.
 *   - public:    no store-data writes, anonymous callers.
 *   - identified: scoped to the launch-JWT customer subject (own orders/WISMO).
 *   - delegated: needs a runtime actor grant (identified customer).
 *   - confirm:   Busymate AI surfaces the payload + a confirm turn before running.
 *   - adminOnly: kept off the free-text LLM path (highest-risk writes).
 *
 */
import type { ToolContext, ToolResult } from "./types";
import { searchProducts, getProduct, listCollections } from "./products";
import { getOrderStatus, trackFulfillment, listMyOrders } from "./orders";
import { ADDRESS_LINES_NEEDED, cancelOrder, updateShippingAddress } from "./returns";

export type Tier = "public" | "identified" | "delegated";

export interface ToolDef {
  name: string;
  description: string;
  tier: Tier;
  confirm: boolean;
  adminOnly: boolean;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
}

const str = (description: string) => ({ type: "string", description });
const obj = (props: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties: props,
  required,
  additionalProperties: false,
});

export const TOOLS: ToolDef[] = [
  // ── public ────────────────────────────────────────────────────────────────
  {
    name: "search_products",
    description: "Search the store catalog by keyword. Returns titles, prices (with the compare-at \"was\" price when on sale), availability and the lowest/highest-priced match. For \"what is on sale\" questions set on_sale: true (query may be empty or a product type). For cheapest / most expensive / price-ordered questions set sort: \"price_asc\" or \"price_desc\" — the whole matching catalog is ordered by numeric price and the cheapest is named in the result; quote it, never re-rank prices yourself. For a price condition set under_price (\"under / less than / below $700\" → 700), max_price (\"up to / at most $700\"), min_price (\"from / at least $500\") — the whole catalog is filtered in code and the result states the exact count; quote that count, never filter or count prices yourself.",
    tier: "public",
    confirm: false,
    adminOnly: false,
    inputSchema: obj({ query: str("Search terms (may be empty with on_sale)"), first: { type: "number" }, on_sale: { type: "boolean", description: "Only products whose compare-at price is above their price" }, sort: { type: "string", enum: ["relevance", "price_asc", "price_desc"], description: "Result order: relevance (default), price_asc (cheapest first) or price_desc (most expensive first)" }, under_price: { type: "number", description: "Only products priced strictly below this amount, in the shop currency (\"under $700\" → 700)" }, max_price: { type: "number", description: "Only products priced at or below this amount, in the shop currency (\"up to $700\")" }, min_price: { type: "number", description: "Only products priced at or above this amount, in the shop currency (\"from $500\")" } }, []),
    handler: searchProducts,
  },
  {
    name: "get_product",
    description: "Get one product's details (variants, price, inventory, description).",
    tier: "public",
    confirm: false,
    adminOnly: false,
    inputSchema: obj({ handle: str("Product handle or id") }, ["handle"]),
    handler: getProduct,
  },
  {
    name: "list_collections",
    description: "List storefront collections.",
    tier: "public",
    confirm: false,
    adminOnly: false,
    inputSchema: obj({ first: { type: "number" } }),
    handler: listCollections,
  },
  // ── identified (scoped to the launch-JWT customer) ─────────────────────────
  {
    name: "get_order_status",
    description: "Get the status of the signed-in customer's order (WISMO). Leave order_number out to get their most recent order (the result also lists their other recent orders).",
    tier: "identified",
    confirm: false,
    adminOnly: false,
    // src#2624 review S1 — optional: a signed-in shopper is never asked to type a number we can read.
    inputSchema: obj({ order_number: str("Order name/number, e.g. #1001. Omit for the most recent order.") }),
    handler: getOrderStatus,
  },
  {
    name: "track_fulfillment",
    description: "Get tracking numbers/links for the signed-in customer's order. Leave order_number out for their most recent order (the result also lists their other recent orders).",
    tier: "identified",
    confirm: false,
    adminOnly: false,
    inputSchema: obj({ order_number: str("Order name/number, e.g. #1002. Omit for the most recent order.") }),
    handler: trackFulfillment,
  },
  {
    name: "list_my_orders",
    description: "List recent orders belonging to the identified customer.",
    tier: "identified",
    confirm: false,
    adminOnly: false,
    inputSchema: obj({ first: { type: "number" } }),
    handler: listMyOrders,
  },
  // ── delegated + confirm (writes; exactly the two proven + listed: cancel, address) ──
  {
    name: "update_shipping_address",
    description: "Change the shipping address on an unfulfilled order (confirm required). Lines you leave out are not changed, the state or province and the country included. State a city and its postal code together. For a new street, or to remove a line, state street, city, postal code, apartment, company and phone: a value, or empty to remove the apartment, company or phone. Ask the shopper when you don't know.",
    tier: "delegated",
    confirm: true,
    adminOnly: false,
    inputSchema: obj(
      {
        order_number: str("Order name/number"),
        // #2624 walk — was `obj({})` with additionalProperties:false, so EVERY address the
        // model sent was rejected by input validation ("tool rejected the input twice") and
        // a signed-in shopper could never change an address. Spell out the Shopify
        // MailingAddressInput fields the handler copies (returns.ts ADDRESS_FIELDS).
        address: {
          ...obj({
            address1: { ...str("Street address"), title: "Street" },
            address2: { ...str("Apartment, suite, etc. Empty removes it."), title: "Apartment" },
            city: { ...str("City"), title: "City" },
            company: { ...str("Company. Empty removes it."), title: "Company" },
            country: str("Country name"),
            countryCode: str("ISO 3166-1 alpha-2 country code, e.g. US"),
            firstName: str("Recipient first name"),
            lastName: str("Recipient last name"),
            phone: { ...str("Phone. Empty removes it."), title: "Phone" },
            province: str("State/province name"),
            provinceCode: str("State/province code, e.g. IL"),
            zip: { ...str("Postal/ZIP code"), title: "Postal code" },
          }),
          // A new street needs the other lines too: asked before the approval card, not refused after it.
          dependentRequired: ADDRESS_LINES_NEEDED,
        },
      },
      ["order_number", "address"],
    ),
    handler: updateShippingAddress,
  },
  {
    name: "cancel_order",
    description: "Cancel the identified customer's order (confirm + adminOnly).",
    tier: "delegated",
    confirm: true,
    adminOnly: true,
    inputSchema: obj({ order_number: str("Order name/number"), reason: str("Reason") }, ["order_number"]),
    handler: cancelOrder,
  },
];

export function toolByName(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name);
}

export function publicToolNames(): string[] {
  return TOOLS.filter((t) => t.tier === "public").map((t) => t.name);
}
