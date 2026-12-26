import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TERMS_CHANGED_BEFORE, parseTermsNoticeEvent, termsNoticeFor } from "../app/lib/termsNotice";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const old = { createdAt: new Date("2026-10-01T00:00:00Z"), termsNoticeShownAt: null, termsNoticeClosedAt: null };
const now = new Date("2026-12-29T10:00:00Z");

describe("the notice about the changed terms", () => {
  it("a shop installed before the change sees it, 30 days from the first time it was shown", () => {
    expect(termsNoticeFor(old, now)).toEqual({ applies: "2027-01-28T10:00:00.000Z", shown: false });
    const shown = { ...old, termsNoticeShownAt: new Date("2026-12-29T10:00:00Z") };
    expect(termsNoticeFor(shown, new Date("2027-01-10T00:00:00Z"))).toEqual({ applies: "2027-01-28T10:00:00.000Z", shown: true });
  });
  it("a new shop, a closed notice and a missing row show nothing", () => {
    expect(termsNoticeFor({ ...old, createdAt: TERMS_CHANGED_BEFORE }, now)).toBeNull();
    expect(termsNoticeFor({ ...old, termsNoticeShownAt: now, termsNoticeClosedAt: now }, now)).toBeNull();
    expect(termsNoticeFor(null, now)).toBeNull();
  });
  it("the endpoint takes only shown/closed, the shop from the session, and writes each day once", () => {
    expect(parseTermsNoticeEvent({ event: "shown" })).toBe("shown");
    expect(parseTermsNoticeEvent({ event: "closed" })).toBe("closed");
    for (const bad of [null, undefined, "shown", {}, { event: "accepted" }, { event: true }]) expect(parseTermsNoticeEvent(bad)).toBeNull();
    const route = read("app/routes/api.terms-notice.tsx");
    expect(route).toMatch(/authenticate\.admin\(request\)/);
    expect(route).toMatch(/shop: session\.shop, termsNoticeShownAt: null/);
    expect(route).toMatch(/shop: session\.shop, termsNoticeClosedAt: null/);
  });
  it("the terms promise these 30 days, and the terms are linked at setup and on every admin page", () => {
    expect(read("docs/legal/terms.md")).toContain("apply 30 days after we announce them in the App");
    expect(read("app/routes/app._index.tsx")).toContain("<Link url={TERMS_URL} external>");
    expect(read("app/routes/app.tsx")).toContain("<PLink url={TERMS_URL} external>");
  });
});
