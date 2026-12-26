import { beforeEach, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());
vi.mock("../app/db.server", () => ({ default: { $queryRaw: read } }));
import { loader } from "../app/routes/api.setup.health";

const healthy = { refused: false, interrupted: false, failedShops: 0, stuckShops: 0 };
beforeEach(() => { read.mockReset(); });

it("is green only when a new shop could finish its setup", async () => {
  read.mockResolvedValue([healthy]);
  const out = await loader();
  expect(out.status).toBe(200);
  expect(out.headers.get("cache-control")).toBe("no-store");
  expect(await out.json()).toEqual({ ok: true, credential: "ok", failedShops: 0, stuckShops: 0 });
});

it.each([
  [{ refused: true, interrupted: true }, "needs_restoring"],
  [{ interrupted: true }, "interrupted"],
  [{ failedShops: 1 }, "ok"],
  [{ stuckShops: 1 }, "ok"],
])("is red for %s", async (bad, credential) => {
  read.mockResolvedValue([{ ...healthy, ...bad }]);
  const out = await loader();
  expect(out.status).toBe(503);
  expect(await out.json()).toMatchObject({ ok: false, credential });
});

it.each([() => read.mockResolvedValue([]), () => read.mockRejectedValue(new Error("private detail"))])("is red without evidence, and shows no database text", async (arrange) => {
  arrange();
  const out = await loader();
  expect(out.status).toBe(503);
  expect(await out.json()).toEqual({ ok: false, error: "setup_health_unavailable" });
});
