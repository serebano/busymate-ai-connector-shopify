import { describe, expect, it, vi } from "vitest";
import { createPrismaTokenStore } from "../app/lib/bmaiTokenStore";
import { createTokenProvider, BmaiCredentialError, RENEWAL_REFUSED, RENEWAL_TEMPORARY, type StoredRefresh, type TokenStore } from "../app/lib/bmaiToken";

// The durable provisioning credential: a rotating OAuth refresh token minted into a
// short-lived access token, cached until near-expiry, with each rotation persisted.

function memStore(initial: StoredRefresh | null = null): TokenStore & { value: StoredRefresh | null } {
  let value = initial;
  return {
    get value() { return value; },
    load: async () => value,
    save: async (v) => { value = v; },
  };
}

function tokenResponse(access: string, refresh: string, expires_in = 3600) {
  return { ok: true, status: 200, json: async () => ({ access_token: access, refresh_token: refresh, expires_in, token_type: "Bearer" }) } as unknown as Response;
}

const noSleep = async () => {};

/** The platform's rotation rules, 60 s part: the just-spent token gets the identical pair again. */
function platform(first = "refresh-1") {
  let live = first;
  let last: { spent: string; access: string; next: string } | null = null;
  let n = 0;
  const presented: string[] = [];
  /** One entry per coming request: what goes wrong on the way. */
  const faults: Array<"edge-502" | "timeout" | "answer-lost"> = [];
  const fetchImpl = vi.fn(async (_url: unknown, init: RequestInit) => {
    const token = new URLSearchParams(String(init.body)).get("refresh_token")!;
    const fault = faults.shift();
    if (fault === "edge-502") return { ok: false, status: 502, json: async () => { throw new Error("html"); } } as unknown as Response;
    if (fault === "timeout") throw new DOMException("timed out", "TimeoutError");
    presented.push(token);
    if (token === live) {
      n++;
      last = { spent: token, access: `access-${n}`, next: `rotated-${n}` };
      live = last.next;
    } else if (token !== last?.spent) {
      return { ok: false, status: 400, json: async () => ({ error: "invalid_grant", error_description: "secret detail" }) } as unknown as Response;
    }
    if (fault === "answer-lost") throw new TypeError("terminated");
    return tokenResponse(last!.access, last!.next);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls: fetchImpl, presented, faults, revoke: () => { live = "none"; last = null; }, get live() { return live; } };
}

describe("an interrupted renewal heals by itself", () => {
  const make = (srv: ReturnType<typeof platform>, store: TokenStore, clock = { t: 0 }) => ({
    clock,
    p: createTokenProvider({ mcpUrl: "https://busymate.ai/mcp", store, fetchImpl: srv.fetchImpl, sleep: noSleep, now: () => clock.t }),
  });

  it.each(["edge-502", "timeout", "answer-lost"] as const)("one %s is bridged inside the same call", async (fault) => {
    const srv = platform();
    srv.faults.push(fault);
    const store = memStore({ clientId: "cid", refreshToken: "refresh-1" });
    expect(await make(srv, store).p.getAccessToken()).toBe("access-1");
    expect(store.value?.refreshToken).toBe(srv.live);
  });

  it("a dead edge gets three requests, then quiet; the next try after the pause works", async () => {
    const srv = platform();
    srv.faults.push("edge-502", "edge-502", "edge-502");
    const store = memStore({ clientId: "cid", refreshToken: "refresh-1" });
    const { p, clock } = make(srv, store);
    await expect(p.getAccessToken()).rejects.toMatchObject({ kind: "temporary", message: RENEWAL_TEMPORARY });
    for (let i = 0; i < 40; i++) await expect(p.getAccessToken()).rejects.toThrow(RENEWAL_TEMPORARY);
    expect(srv.calls).toHaveBeenCalledTimes(3);
    clock.t += 10_000;
    expect(await p.getAccessToken()).toBe("access-1");
  });

  it("the pause doubles and stops at 60 s", async () => {
    const srv = platform();
    srv.faults.push(...Array<"edge-502">(3 * 6).fill("edge-502"));
    const { p, clock } = make(srv, memStore({ clientId: "cid", refreshToken: "refresh-1" }));
    for (const pause of [10, 20, 40, 60, 60, 60]) {
      await expect(p.getAccessToken()).rejects.toThrow(RENEWAL_TEMPORARY);
      const before = srv.calls.mock.calls.length;
      clock.t += pause * 1000 - 1;
      await expect(p.getAccessToken()).rejects.toThrow(RENEWAL_TEMPORARY);
      expect(srv.calls).toHaveBeenCalledTimes(before);
      clock.t += 1;
    }
    expect(await p.getAccessToken()).toBe("access-1");
  });

  it("a refused token is recorded, asked once, and says what to do without the server's detail", async () => {
    const srv = platform();
    srv.revoke();
    const store = memStore({ clientId: "cid", refreshToken: "refresh-1" });
    store.markRefused = vi.fn(async () => {});
    await expect(make(srv, store).p.getAccessToken()).rejects.toMatchObject({ kind: "refused", message: RENEWAL_REFUSED });
    expect(srv.calls).toHaveBeenCalledTimes(1);
    expect(store.markRefused).toHaveBeenCalledTimes(1);
  });
});

describe("one access token for all processes", () => {
  const setup = (access?: { token: string; expMs: number }) => {
    const srv = platform();
    const store = memStore({ clientId: "cid", refreshToken: "refresh-1", ...(access ? { access } : {}) } as StoredRefresh);
    const clock = { t: 0 };
    const process = () => createTokenProvider({ mcpUrl: "https://busymate.ai/mcp", store, fetchImpl: srv.fetchImpl, sleep: noSleep, now: () => clock.t });
    return { srv, store, clock, process };
  };

  it("thirty new processes make one renewal", async () => {
    const { srv, process } = setup();
    for (let i = 0; i < 30; i++) expect(await process().getAccessToken()).toBe("access-1");
    expect(srv.calls).toHaveBeenCalledTimes(1);
  });

  it("is stored through the cipher, and one that cannot be decrypted is left out", async () => {
    const row = { id: "mgmt", clientId: "cid", refreshToken: "enc:r", accessToken: "broken", accessExpiresAt: new Date(3_600_000), refreshPendingAt: null, refreshRefusedAt: null };
    const updateMany = vi.fn(async (_args: { data: Record<string, unknown> }) => ({ count: 1 }));
    const db = { bmaiCredential: { findUnique: async () => row, updateMany, count: async () => 1 } } as unknown as Parameters<typeof createPrismaTokenStore>[0];
    const store = createPrismaTokenStore(db, "mgmt", {
      encrypt: (v) => `enc:${v}`,
      decrypt: (v) => { if (!v.startsWith("enc:")) throw new Error("bad key"); return v.slice(4); },
    });
    expect(await store.load()).toEqual({ clientId: "cid", refreshToken: "r", access: undefined });
    await store.beginRefresh!({ clientId: "cid", refreshToken: "r" });
    await store.save({ clientId: "cid", refreshToken: "r2", access: { token: "secret-access", expMs: 5 } });
    expect(updateMany.mock.lastCall![0].data).toEqual({ refreshToken: "enc:r2", refreshPendingAt: null, accessToken: "enc:secret-access", accessExpiresAt: new Date(5) });
  });

  it("near its end it is renewed once, and the others take the new one", async () => {
    const { srv, clock, process } = setup();
    const [a, b] = [process(), process()];
    await a.getAccessToken();
    await b.getAccessToken();
    clock.t = 3_600_000 - 120_000;
    expect([await a.getAccessToken(), await b.getAccessToken()]).toEqual(["access-2", "access-2"]);
    expect(srv.calls).toHaveBeenCalledTimes(2);
  });

  it("a token that got a 401 is not taken from the store again; the others take its successor", async () => {
    const { srv, process } = setup();
    const [a, b] = [process(), process()];
    const dead = await a.getAccessToken();
    await b.getAccessToken();
    a.invalidate(dead);
    expect(await a.getAccessToken()).toBe("access-2");
    b.invalidate(dead);
    expect(await b.getAccessToken()).toBe("access-2");
    expect(srv.calls).toHaveBeenCalledTimes(2);
  });
});

describe("bmai durable token provider", () => {
  it("mints via refresh_token grant, caches until near expiry, then re-refreshes", async () => {
    let t = 1_000_000;
    const now = () => t;
    const fetchImpl = vi.fn(async () => tokenResponse("access-1", "refresh-2", 3600));
    const p = createTokenProvider({
      mcpUrl: "https://busymate.ai/mcp",
      seedClientId: "cid", seedRefreshToken: "refresh-1",
      fetchImpl: fetchImpl as unknown as typeof fetch, now, skewSeconds: 120,
    });
    expect(await p.getAccessToken()).toBe("access-1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    // within TTL - skew: served from cache (no new fetch)
    t += 3000 * 1000; // +3000s < 3600-120
    expect(await p.getAccessToken()).toBe("access-1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    // past the skew window: re-refresh
    t += 500 * 1000;
    await p.getAccessToken();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // the token endpoint + grant were correct
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://busymate.ai/mcp/token");
    expect(String(init.body)).toContain("grant_type=refresh_token");
    expect(String(init.body)).toContain("refresh_token=refresh-1");
  });

  it("PERSISTS the rotated refresh token to the store (store wins over the seed)", async () => {
    const store = memStore(null);
    let calls = 0;
    const fetchImpl = vi.fn(async () => { calls++; return tokenResponse(`access-${calls}`, `refresh-next-${calls}`, 3600); });
    let t = 0;
    const p = createTokenProvider({
      mcpUrl: "https://busymate.ai/mcp/",
      seedClientId: "cid", seedRefreshToken: "refresh-seed",
      store, fetchImpl: fetchImpl as unknown as typeof fetch, now: () => t, skewSeconds: 0,
    });
    await p.getAccessToken();
    expect(store.value).toMatchObject({ clientId: "cid", refreshToken: "refresh-next-1" });
    // next refresh uses the STORED (rotated) token, not the seed
    t += 4000 * 1000;
    await p.getAccessToken();
    const [, init2] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(String(init2.body)).toContain("refresh_token=refresh-next-1");
  });

  it("a populated store OVERRIDES a stale env seed", async () => {
    const store = memStore({ clientId: "cid", refreshToken: "stored-rt" });
    const fetchImpl = vi.fn(async () => tokenResponse("a", "b"));
    const p = createTokenProvider({
      mcpUrl: "https://busymate.ai/mcp",
      seedClientId: "cid", seedRefreshToken: "stale-seed-rt",
      store, fetchImpl: fetchImpl as unknown as typeof fetch, now: () => 0,
    });
    await p.getAccessToken();
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(init.body)).toContain("refresh_token=stored-rt");
  });

  it("reloads another process's rotation before the next grant", async () => {
    const store = memStore({ clientId: "cid", refreshToken: "refresh-1" });
    const fetchImpl = vi.fn(async () => tokenResponse("access", "refresh-2"));
    const p = createTokenProvider({ mcpUrl: "https://busymate.ai/mcp", store, fetchImpl: fetchImpl as typeof fetch });
    await p.getAccessToken();
    await store.save({ clientId: "cid", refreshToken: "worker-rotated" });
    p.invalidate();
    await p.getAccessToken();
    const [, init] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(new URLSearchParams(String(init.body)).get("refresh_token")).toBe("worker-rotated");
  });

  it("does not use the env seed when the durable read fails", async () => {
    const fetchImpl = vi.fn();
    const store = { load: vi.fn().mockRejectedValue(new Error("database unavailable")), save: vi.fn() };
    const p = createTokenProvider({ mcpUrl: "https://busymate.ai/mcp", store, seedClientId: "cid", seedRefreshToken: "stale-seed", fetchImpl });
    await expect(p.getAccessToken()).rejects.toThrow("database unavailable");
    await expect(p.getAccessToken()).rejects.toThrow("database unavailable");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(store.load).toHaveBeenCalledTimes(2);
  });

  it("does not call OAuth when committing the attempt marker fails", async () => {
    const store = memStore({ clientId: "cid", refreshToken: "refresh-1" });
    store.beginRefresh = async () => { throw new Error("attempt commit failed"); };
    const fetchImpl = vi.fn();
    const p = createTokenProvider({ mcpUrl: "https://busymate.ai/mcp", store, fetchImpl });
    await expect(p.getAccessToken()).rejects.toThrow("attempt commit failed");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([undefined, "", 123])("does not save the old credential when a success response omits a valid rotated refresh token: %s", async (refreshToken) => {
    const store = memStore({ clientId: "cid", refreshToken: "consumed-after-grant" });
    const save = vi.spyOn(store, "save");
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ access_token: "must-not-escape", refresh_token: refreshToken }) }) as Response);
    const p = createTokenProvider({ mcpUrl: "https://busymate.ai/mcp", store, fetchImpl, sleep: noSleep });
    await expect(p.getAccessToken()).rejects.toBeInstanceOf(BmaiCredentialError);
    expect(save).not.toHaveBeenCalled();
  });

  it("does not reseed after a previously populated durable credential disappears", async () => {
    const store = memStore({ clientId: "cid", refreshToken: "refresh-1" });
    const fetchImpl = vi.fn(async () => tokenResponse("access", "refresh-2"));
    const p = createTokenProvider({ mcpUrl: "https://busymate.ai/mcp", store, seedClientId: "cid", seedRefreshToken: "stale-seed", fetchImpl: fetchImpl as typeof fetch });
    await p.getAccessToken();
    store.load = async () => null;
    p.invalidate();
    await expect(p.getAccessToken()).rejects.toThrow("stored credential is missing");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each(["save", "commit"])("withholds access after a %s failure and heals on the next try", async (failure) => {
    const srv = platform();
    let t = 0;
    let broken = true;
    const store = memStore({ clientId: "cid", refreshToken: "refresh-1" });
    const save = store.save;
    if (failure === "save") store.save = async (v) => { if (broken) throw new Error("save unavailable"); await save(v); };
    else store.withLock = async (run) => { const out = await run(store); if (broken) throw new Error("commit unavailable"); return out; };
    const p = createTokenProvider({ mcpUrl: "https://busymate.ai/mcp", store, fetchImpl: srv.fetchImpl, sleep: noSleep, now: () => t });
    await expect(p.getAccessToken()).rejects.toThrow(RENEWAL_TEMPORARY);
    expect(srv.presented).toEqual(["refresh-1"]);
    broken = false;
    t += 10_000;
    // save: the same token gets the same pair. commit: the saved successor is used.
    // "save": the same pair is repeated. "commit": the pair was saved, so it is simply read.
    expect(await p.getAccessToken()).toBe("access-1");
    expect(store.value?.refreshToken).toBe(srv.live);
  });

  it("falls back to a static bootstrap token when no refresh creds are set", async () => {
    const fetchImpl = vi.fn();
    const p = createTokenProvider({
      mcpUrl: "https://busymate.ai/mcp", staticToken: "boot-token",
      fetchImpl: fetchImpl as unknown as typeof fetch, now: () => 0,
    });
    expect(await p.getAccessToken()).toBe("boot-token");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // Regression for the 2026-09-13 incident: two concurrent callers on a cold cache
  // each posted the SAME refresh token; the edge read that as replay and revoked
  // the whole token family. N concurrent callers must produce exactly ONE grant.
  it("COALESCES concurrent refreshes: N cold-cache callers → exactly 1 refresh grant", async () => {
    const store = memStore(null);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const fetchImpl = vi.fn(async () => { await gate; return tokenResponse("access-1", "refresh-2", 3600); });
    const p = createTokenProvider({
      mcpUrl: "https://busymate.ai/mcp", seedClientId: "cid", seedRefreshToken: "refresh-1",
      store, fetchImpl: fetchImpl as unknown as typeof fetch, now: () => 0,
    });
    const callers = Promise.all(Array.from({ length: 8 }, () => p.getAccessToken()));
    await Promise.resolve(); // let every caller reach the (single) in-flight refresh
    release();
    const tokens = await callers;
    expect(tokens).toEqual(Array(8).fill("access-1"));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(store.value).toMatchObject({ clientId: "cid", refreshToken: "refresh-2" });
    // a later cold refresh uses the ROTATED token exactly once more
    p.invalidate();
    await Promise.all([p.getAccessToken(), p.getAccessToken()]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [, init2] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(String(init2.body)).toContain("refresh_token=refresh-2");
  });

  it("a failed in-flight refresh rejects every waiter and clears the slot for a retry", async () => {
    let n = 0;
    let t = 0;
    const fetchImpl = vi.fn(async () => (++n <= 3
      ? ({ ok: false, status: 503, json: async () => ({ error: "temporarily_unavailable" }) } as unknown as Response)
      : tokenResponse("access-ok", "refresh-2")));
    const p = createTokenProvider({
      mcpUrl: "https://busymate.ai/mcp", seedClientId: "cid", seedRefreshToken: "refresh-1",
      fetchImpl: fetchImpl as unknown as typeof fetch, now: () => t, sleep: noSleep,
    });
    const results = await Promise.allSettled([p.getAccessToken(), p.getAccessToken(), p.getAccessToken()]);
    expect(results.every((r) => r.status === "rejected" && r.reason instanceof BmaiCredentialError)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    t += 10_000;
    expect(await p.getAccessToken()).toBe("access-ok");
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("invalidate(staleToken) keeps a FRESHER cached token another caller already minted", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => { calls++; return tokenResponse(`access-${calls}`, `refresh-${calls + 1}`); });
    const p = createTokenProvider({
      mcpUrl: "https://busymate.ai/mcp", seedClientId: "cid", seedRefreshToken: "refresh-1",
      fetchImpl: fetchImpl as unknown as typeof fetch, now: () => 0,
    });
    const first = await p.getAccessToken(); // access-1
    p.invalidate(first);
    const second = await p.getAccessToken(); // access-2 (a legitimate re-mint)
    p.invalidate(first); // a late 401 on the OLD token must NOT drop access-2
    expect(await p.getAccessToken()).toBe(second);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("throws a clear re-authorize error when the refresh chain is revoked", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: "invalid_grant", error_description: "refresh token already used (rotated) — chain revoked" }) }) as unknown as Response);
    const p = createTokenProvider({
      mcpUrl: "https://busymate.ai/mcp", seedClientId: "cid", seedRefreshToken: "revoked",
      fetchImpl: fetchImpl as unknown as typeof fetch, now: () => 0,
    });
    await expect(p.getAccessToken()).rejects.toBeInstanceOf(BmaiCredentialError);
  });

  it("throws when NO credential of any kind is configured", async () => {
    const p = createTokenProvider({ mcpUrl: "https://busymate.ai/mcp", now: () => 0 });
    await expect(p.getAccessToken()).rejects.toBeInstanceOf(BmaiCredentialError);
  });
});
