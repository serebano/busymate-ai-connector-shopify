import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `shopify app security check` (CLI 5.1.0, app-security-rules@5.1.0) is the
 * scanner Shopify's App Store review and AI self-review point at. On d4868ac it
 * reported 4 High groups (8 occurrences), all false positives. These tests keep
 * the code in the shape that scanner can verify, so a regression shows in
 * `npm test` and not in a reviewer's report:
 *
 *  - UNSAFE_INNERHTML: every `dangerouslySetInnerHTML` gets a string LITERAL with
 *    no `${}` interpolation (a constant at the sink), never a variable.
 *  - UNAUTHENTICATED_ENDPOINT: a route loader/action that touches the database
 *    directly must `await authenticate.*` first. Routes with their own explicit
 *    check (webhook HMAC, the meter shared secret) keep data access in a
 *    `.server.ts` module and run the check before calling it.
 *  - CREDENTIAL_BROWSER_LEAKAGE: credential-reading modules are `.server.ts`
 *    (React Router refuses to bundle them for the browser); the Partner API
 *    config is covered in partnerApi.test.ts.
 */

const ROOT = join(__dirname, "..");
const APP = join(ROOT, "app");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(?:ts|tsx|js|jsx|mjs)$/.test(name) ? [path] : [];
  });
}

/** Blank comments and string/template contents (as the scanner does) so prose never counts as code. */
function stripCommentsAndStrings(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1")
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\$]|\\.|\$(?!\{))*`/g, '""');
}

const files = walk(APP).map((path) => ({ path: relative(ROOT, path), text: readFileSync(path, "utf8") }));

describe("shopify app security check shape", () => {
  it("dangerouslySetInnerHTML only ever receives a constant string literal", () => {
    const offenders: string[] = [];
    for (const { path, text } of files) {
      for (const m of text.matchAll(/dangerouslySetInnerHTML\s*=\s*\{\s*\{\s*__html\s*:\s*([\s\S]{0,1})/g)) {
        const open = m[1];
        if (open !== "`" && open !== '"' && open !== "'") {
          offenders.push(`${path}: non-literal __html`);
          continue;
        }
        const start = (m.index ?? 0) + m[0].length;
        const end = text.indexOf(open, start);
        if (end < 0 || text.slice(start, end).includes("${")) offenders.push(`${path}: interpolated __html`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no route touches the database without an awaited authenticate.* barrier", () => {
    const offenders: string[] = [];
    for (const { path, text } of files) {
      if (!path.startsWith("app/routes/") || /auth[._/-]?(?:login|callback)/i.test(path)) continue;
      // Per handler, like the scanner: from `export … loader|action` to the next top-level export.
      const code = stripCommentsAndStrings(text);
      for (const m of code.matchAll(/export\s+(?:async\s+)?(?:function\s+|const\s+)(loader|action)\b/g)) {
        const start = m.index ?? 0;
        const next = code.indexOf("\nexport ", start + 1);
        const handler = code.slice(start, next < 0 ? code.length : next);
        const usesData = /\b(?:admin\.graphql|prisma\.|db\.|session\.|metafields?Set|unauthenticated\.admin)\b/.test(handler);
        const barrier = /\bawait\s+authenticate\.(?:admin|public\.[A-Za-z_$][\w$]*|webhook)\s*\(/.test(handler);
        if (usesData && !barrier) offenders.push(`${path} ${m[1]}`);
      }
    }
    // Every route that does it has a barrier; these three use explicit checks + .server modules.
    expect(offenders).toEqual([]);
    for (const route of ["api.billing.health.tsx", "api.billing.meter.tsx", "webhooks.app.scopes_update.tsx"]) {
      expect(readFileSync(join(APP, "routes", route), "utf8")).not.toMatch(/from "\.\.\/db\.server"/);
    }
  });

  it("the meter route checks its shared secret before it reads any shop", () => {
    const text = readFileSync(join(APP, "routes", "api.billing.meter.tsx"), "utf8");
    const check = text.indexOf("meterRequestAuthorized(");
    const denied = text.indexOf('auth === "denied"');
    const read = text.indexOf("listMeterShops(new URL");
    expect(check).toBeGreaterThan(0);
    expect(denied).toBeGreaterThan(check);
    expect(read).toBeGreaterThan(denied);
  });

  it("the scopes_update webhook verifies the HMAC before it writes the session scope", () => {
    const text = readFileSync(join(APP, "routes", "webhooks.app.scopes_update.tsx"), "utf8");
    const hmac = text.indexOf("await authenticateWebhookWithoutSession(request)");
    const write = text.indexOf("writeOfflineSessionScope(shop");
    expect(hmac).toBeGreaterThan(0);
    expect(write).toBeGreaterThan(hmac);
  });

  it("the Partner API credential reader is a server-only module", () => {
    expect(files.some((f) => f.path === "app/lib/partnerApi.server.ts")).toBe(true);
    expect(files.some((f) => f.path === "app/lib/partnerApi.ts")).toBe(false);
  });
});
