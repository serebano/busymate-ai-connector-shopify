import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../app/db.server", () => ({ default: {} }));
vi.mock("../app/lib/ingest", () => ({ retrainNow: vi.fn() }));

import { probeShop } from "../app/lib/kbFreshness.server";
import { classifyReachability } from "../app/lib/kbFreshness";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("anonymous GraphQL reachability", () => {
  it("probes without credentials and preserves live-store classification", async () => {
    vi.stubEnv("SHOPIFY_API_VERSION", "2026-07");
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response("unauthorized", { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 302 }));
    vi.stubGlobal("fetch", fetcher);

    const result = await probeShop("example.myshopify.com");

    expect(classifyReachability(result)).toBe("reachable");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://example.myshopify.com/admin/api/2026-07/graphql.json",
      "https://example.myshopify.com/",
    ]);
    for (const [, options] of fetcher.mock.calls) {
      expect(options).toMatchObject({ method: "HEAD", redirect: "manual" });
      expect(options.headers).toBeUndefined();
      expect(options.body).toBeUndefined();
      expect(options.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("retains double-404 deletion detection and the configured API version", async () => {
    vi.stubEnv("SHOPIFY_API_VERSION", "2026-10");
    const fetcher = vi.fn().mockImplementation(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetcher);

    expect(classifyReachability(await probeShop("deleted.myshopify.com"))).toBe("gone");
    expect(fetcher.mock.calls[0][0]).toBe("https://deleted.myshopify.com/admin/api/2026-10/graphql.json");
  });

  it("never marks a shop gone when the admin request fails", async () => {
    const fetcher = vi.fn()
      .mockRejectedValueOnce(new Error("network unavailable"))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetcher);

    const result = await probeShop("uncertain.myshopify.com");
    expect(result).toEqual({ admin: null, storefront: 404 });
    expect(classifyReachability(result)).toBe("unknown");
  });
});
