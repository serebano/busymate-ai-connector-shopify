import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findUnique: vi.fn(), updateMany: vi.fn(), deleteTenant: vi.fn(), deleteSessions: vi.fn(), cancelReingest: vi.fn(), provision: vi.fn(),
}));
vi.mock("../app/db.server", () => ({ default: {
  shopTenant: { findUnique: m.findUnique, updateMany: m.updateMany, deleteMany: m.deleteTenant },
  session: { deleteMany: m.deleteSessions },
} }));
vi.mock("../app/lib/bmaiToken", () => ({ createTokenProvider: () => ({ getAccessToken: async () => "synthetic-test-token", invalidate: vi.fn() }) }));
vi.mock("../app/lib/ingest", () => ({ cancelReingest: m.cancelReingest }));
vi.mock("../app/lib/provision", async (real) => ({ ...(await real<object>()), provisionOnInstall: m.provision }));
import { parkShop, unparkShop } from "../app/bmai.server";
import { parkRefusal, unparkRefusal } from "../app/lib/parkShop";

const shop = "park-test.myshopify.com";
const live = { provisionState: "published", bmaiTenantId: "t1", inactiveAt: null, inactiveReason: null, billing: { plan: "free", status: "active" } };
const parked = { ...live, provisionState: "suspended", inactiveAt: new Date(), inactiveReason: "parked" };
const ok = () => Response.json({ result: { structuredContent: { ok: true } } });

describe("parking a shop", () => {
  beforeEach(() => { vi.resetAllMocks(); m.findUnique.mockResolvedValue(live); m.updateMany.mockResolvedValue({ count: 1 }); });
  afterEach(() => vi.unstubAllGlobals());

  it("previews without --apply: nothing written, nothing called", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    expect(await parkShop(shop)).toEqual({ ok: true, done: false });
    m.findUnique.mockResolvedValue(parked);
    expect(await unparkShop(shop)).toEqual({ ok: true, done: false });
    expect(f).not.toHaveBeenCalled(); expect(m.updateMany).not.toHaveBeenCalled(); expect(m.provision).not.toHaveBeenCalled();
  });

  it("archives the workspace, keeps the token and the row, and never erases", async () => {
    const f = vi.fn(async () => ok()); vi.stubGlobal("fetch", f);
    expect(await parkShop(shop, { apply: true })).toEqual({ ok: true, done: true });
    expect(m.updateMany).toHaveBeenCalledWith({ where: { shop, OR: [{ inactiveAt: null }, { inactiveReason: "parked" }] }, data: { provisionState: "suspended", inactiveAt: expect.any(Date), inactiveReason: "parked" } });
    expect(m.cancelReingest, "its SQL marks the row as uninstalled").not.toHaveBeenCalled();
    expect((f.mock.calls as unknown as [string, { body: string }][]).map(([, i]) => JSON.parse(i.body).params.name)).toEqual(["suspend_tenant"]);
    expect(m.deleteSessions).not.toHaveBeenCalled(); expect(m.deleteTenant).not.toHaveBeenCalled();
  });

  it("a failed platform half is reported and finished by a second run", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(ok()));
    await expect(parkShop(shop, { apply: true })).rejects.toThrow("retry parking");
    m.findUnique.mockResolvedValue(parked);
    expect(await parkShop(shop, { apply: true })).toEqual({ ok: true, done: true });
  });

  it("comes back: the mark goes before provisioning, so the shop can train", async () => {
    m.findUnique.mockResolvedValue(parked); m.provision.mockResolvedValue({ ok: true });
    expect(await unparkShop(shop, { apply: true })).toEqual({ ok: true, done: true });
    expect(m.updateMany).toHaveBeenCalledExactlyOnceWith({ where: { shop, inactiveReason: "parked" }, data: { inactiveAt: null, inactiveReason: null } });
    expect(m.updateMany.mock.invocationCallOrder[0]).toBeLessThan(m.provision.mock.invocationCallOrder[0]!);
  });

  it.each([["refused", () => Promise.resolve({ ok: false, error: "refused" })], ["thrown", () => Promise.reject(new Error("thrown"))]])("a failed return is parked again (%s)", async (reason, provision) => {
    m.findUnique.mockResolvedValue(parked); m.provision.mockImplementation(provision);
    expect(await unparkShop(shop, { apply: true })).toEqual({ ok: false, done: false, reason });
    expect(m.updateMany).toHaveBeenLastCalledWith({ where: { shop, inactiveAt: null }, data: { inactiveAt: expect.any(Date), inactiveReason: "parked" } });
  });

  /** A row in memory that honours the conditions, so an uninstall can land between check and write. */
  const table = (row: Record<string, unknown>) => {
    m.findUnique.mockImplementation(async () => ({ ...row }));
    m.updateMany.mockImplementation(async ({ where, data }: { where: { inactiveAt?: null; inactiveReason?: string; OR?: object[] }; data: object }) => {
      const fits = (w: { inactiveAt?: null; inactiveReason?: string }) => (!("inactiveAt" in w) || row.inactiveAt === null) && (!("inactiveReason" in w) || row.inactiveReason === w.inactiveReason);
      if (!fits(where) || (where.OR && !where.OR.some(fits))) return { count: 0 };
      Object.assign(row, data); return { count: 1 };
    });
    return row;
  };
  const uninstalled = { provisionState: "suspended", inactiveAt: new Date(), inactiveReason: "uninstalled" };

  it("an uninstall between the check and the mark wins: nothing is called", async () => {
    const f = vi.fn(async () => ok()); vi.stubGlobal("fetch", f);
    const row = table({ ...live });
    m.findUnique.mockImplementationOnce(async () => { const seen = { ...row }; Object.assign(row, uninstalled); return seen; });
    expect(await parkShop(shop, { apply: true })).toEqual({ ok: false, done: false, reason: "uninstalled meanwhile" });
    expect(row.inactiveReason).toBe("uninstalled"); expect(f).not.toHaveBeenCalled(); expect(m.cancelReingest).not.toHaveBeenCalled();
  });

  it("an uninstall during a failing return stays an uninstall", async () => {
    const row = table({ ...parked });
    m.provision.mockImplementation(async () => { Object.assign(row, uninstalled); return { ok: false, error: "refused" }; });
    expect((await unparkShop(shop, { apply: true })).ok).toBe(false);
    expect(row.inactiveReason).toBe("uninstalled");
  });

  it("refuses what is not ours to park or wake", () => {
    const paid = { ...live, billing: { plan: "scale", status: "active" } };
    expect(parkRefusal(null)).toBe("no such shop");
    expect(parkRefusal(paid)).toBe("has a paid plan (scale)");
    expect(parkRefusal(paid, { withPlan: true })).toBeNull();
    expect(parkRefusal({ ...live, provisionState: "error" })).toBe("not published (error)");
    const gone = { ...parked, inactiveReason: "uninstalled" };
    expect(parkRefusal(gone)).toBe("already inactive (uninstalled)");
    expect(unparkRefusal(gone)).toBe("not parked");
    expect(unparkRefusal(live)).toBe("not parked");
  });
});
