import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BusymateMark } from "../app/components/BusymateMark";

/**
 * Static assets (#2110): /favicon.ico and /robots.txt were the two most
 * frequent "No route matches" errors in the host journal (135 + 84 per week)
 * and rendered the framework's dev-style error page. Serve real files.
 */
const pub = join(__dirname, "..", "public");

describe("public/favicon.ico", () => {
  it("is a real ICO (reserved 0, type 1, ≥1 image)", () => {
    const b = readFileSync(join(pub, "favicon.ico"));
    expect(b.readUInt16LE(0)).toBe(0);
    expect(b.readUInt16LE(2)).toBe(1);
    expect(b.readUInt16LE(4)).toBeGreaterThanOrEqual(1);
    expect(b.length).toBeGreaterThan(200);
  });
});

describe("public/robots.txt", () => {
  const txt = readFileSync(join(pub, "robots.txt"), "utf8");

  it("keeps crawlers out of the app, auth, webhook, connector and identity surfaces", () => {
    for (const p of ["/app", "/auth", "/webhooks", "/mcp", "/identity", "/api"]) {
      expect(txt).toMatch(new RegExp(`^Disallow: ${p.replace("/", "\\/")}`, "m"));
    }
  });

  it("applies to all agents and allows the public root", () => {
    expect(txt).toMatch(/^User-agent: \*/m);
    expect(txt).toMatch(/^Allow: \/\$?$/m);
  });
});

describe("the Busymate AI icon", () => {
  const listing = join(__dirname, "..", "listing", "assets");

  it("the listing icon is a 1200 px square PNG without transparency", () => {
    const b = readFileSync(join(listing, "icon-1200.png"));
    expect(b.subarray(1, 4).toString()).toBe("PNG");
    expect([b.readUInt32BE(16), b.readUInt32BE(20)]).toEqual([1200, 1200]);
    expect(b[25]).toBe(2); // colour type RGB: no alpha channel
  });

  it("the listing icon and the start page draw the same letters, never the old green bubble", () => {
    const icon = readFileSync(join(listing, "icon.svg"), "utf8");
    const mark = renderToStaticMarkup(createElement(BusymateMark));
    const letters = (svg: string) => [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
    expect(letters(mark)).toHaveLength(5);
    expect(letters(mark)).toEqual(letters(icon));
    expect(mark).toContain('stroke="currentColor"');
    expect((icon + mark).toLowerCase()).not.toContain("#3ecf8e");
  });
});
