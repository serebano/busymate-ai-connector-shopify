import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(), updateMany: vi.fn(), deleteTenant: vi.fn(),
  deleteBilling: vi.fn(), deleteSessions: vi.fn(), purgeReingest: vi.fn(),
  getAccessToken: vi.fn(), invalidate: vi.fn(),
}));
vi.mock("../app/db.server", () => ({ default: {
  shopTenant: { findUnique: mocks.findUnique, updateMany: mocks.updateMany, deleteMany: mocks.deleteTenant },
  billingState: { deleteMany: mocks.deleteBilling },
  session: { deleteMany: mocks.deleteSessions },
} }));
vi.mock("../app/lib/bmaiToken", () => ({ createTokenProvider: () => ({
  getAccessToken: mocks.getAccessToken, invalidate: mocks.invalidate,
}) }));
vi.mock("../app/lib/reingestStore.server", () => ({ purgeReingest: mocks.purgeReingest }));
import { onAppUninstalled, onShopRedact } from "../app/bmai.server";

const shop = "lifecycle-retry-test.myshopify.com";
const success = () => Response.json({ result: { structuredContent: { ok: true } } });

describe("platform lifecycle failures remain retryable", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.findUnique.mockResolvedValue({ bmaiTenantId: "synthetic-tenant", provisionState: "suspended", inactiveAt: new Date(), inactiveReason: "uninstalled" });
    mocks.getAccessToken.mockResolvedValue("synthetic-test-token");
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["tool refusal", () => Promise.resolve(Response.json({ result: { isError: true, content: [{ type: "text", text: "unavailable" }] } }))],
    ["RPC failure", () => Promise.resolve(Response.json({ error: { message: "unavailable" } }))],
    ["HTTP failure", () => Promise.resolve(Response.json({ message: "unavailable" }, { status: 503 }))],
    ["missing tool result", () => Promise.resolve(Response.json({ message: "unexpected response" }))],
    ["network failure", () => Promise.reject(new Error("network unavailable"))],
  ])("retains deletion mapping after %s and completes a successful retry", async (_name, fail) => {
    const fetchMock = vi.fn().mockImplementationOnce(fail).mockResolvedValueOnce(success());
    vi.stubGlobal("fetch", fetchMock);
    await expect(onShopRedact(shop)).rejects.toThrow("retry shop redaction");
    expect(mocks.deleteTenant).not.toHaveBeenCalled();
    expect(mocks.deleteBilling).not.toHaveBeenCalled();
    expect(mocks.deleteSessions).not.toHaveBeenCalled();
    await expect(onShopRedact(shop)).resolves.toBeUndefined();
    expect(mocks.deleteTenant).toHaveBeenCalledWith({ where: { shop } });
    expect(mocks.deleteBilling).toHaveBeenCalledOnce();
    expect(mocks.deleteSessions).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls) {
      expect(JSON.parse(init.body).params.name).toBe("delete_tenant");
    }
  });

  it("does not erase local records when OAuth credentials are unavailable", async () => {
    mocks.getAccessToken.mockRejectedValue(new Error("credential unavailable"));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(onShopRedact(shop)).rejects.toThrow("retry shop redaction");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.deleteTenant).not.toHaveBeenCalled();
  });

  it("stops local work immediately but retries failed remote suspension", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("network unavailable")).mockResolvedValueOnce(success());
    vi.stubGlobal("fetch", fetchMock);
    await expect(onAppUninstalled(shop)).rejects.toThrow("retry uninstall");
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { shop }, data: {
      provisionState: "suspended", inactiveAt: expect.any(Date), inactiveReason: "uninstalled",
    } });
    expect(mocks.deleteSessions).toHaveBeenCalledOnce();
    expect(mocks.deleteTenant).not.toHaveBeenCalled();
    await expect(onAppUninstalled(shop)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["installed again", { provisionState: "published", inactiveAt: null, inactiveReason: null }],
    ["installed again, setup failed", { provisionState: "error", inactiveAt: null, inactiveReason: null }],
    ["parked", { provisionState: "suspended", inactiveAt: new Date(), inactiveReason: "parked" }],
  ])("erases nothing while the app is there: %s", async (_name, row) => {
    mocks.findUnique.mockResolvedValue({ bmaiTenantId: "synthetic-tenant", ...row });
    const fetchMock = vi.fn(), log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", fetchMock);
    await expect(onShopRedact(shop)).resolves.toBeUndefined();
    for (const f of [fetchMock, mocks.purgeReingest, mocks.deleteTenant, mocks.deleteBilling, mocks.deleteSessions]) expect(f).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]!.join(" ")).not.toContain(shop);
    log.mockRestore();
  });

  it.each([
    ["store deleted at Shopify", { provisionState: "published", inactiveAt: new Date(), inactiveReason: "shop_not_found" }],
    ["uninstalled before the inactive mark existed", { provisionState: "suspended", inactiveAt: null, inactiveReason: null }],
  ])("still erases: %s", async (_name, row) => {
    mocks.findUnique.mockResolvedValue({ bmaiTenantId: "synthetic-tenant", ...row });
    vi.stubGlobal("fetch", vi.fn(async () => success()));
    await onShopRedact(shop);
    expect(mocks.deleteTenant).toHaveBeenCalledWith({ where: { shop } });
  });

  it("purges remaining local records without remote calls when no tenant exists", async () => {
    mocks.findUnique.mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await onShopRedact(shop);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.deleteTenant).toHaveBeenCalledWith({ where: { shop } });
  });
});
