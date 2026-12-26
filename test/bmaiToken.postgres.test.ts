import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const databaseUrl = process.env.SHOPIFY_TOKEN_TEST_DATABASE_URL;
// Dedicated ephemeral Postgres in CI/local integration run; no production URL fallback.
describe.skipIf(!databaseUrl)("management OAuth across actual worker processes and Postgres", () => {
  const schema = `oauth_test_${randomUUID().replaceAll("-", "")}`;
  let admin: PrismaClient;
  let db: PrismaClient;
  let issuer: Server;
  const children: ChildProcess[] = [];
  let grants = 0;
  let rejected = 0;
  let nextRefresh = "refresh-0";
  let address: string;
  let scopedUrl: string;
  let sequence = 0;
  /** The platform's rule: the just-spent token gets the identical pair again while the grace lasts. */
  let last: { spent: string; body: string } | null = null;
  const presented: string[] = [];
  /** What happens to coming requests: the edge answers 502, or the answer is held back after the grant. */
  let fault: "none" | "edge-502" | "hold-answer" = "none";
  let onRequest: (() => void) | null = null;

  beforeAll(async () => {
    admin = new PrismaClient({ datasourceUrl: databaseUrl });
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    const url = new URL(databaseUrl!);
    url.searchParams.set("schema", schema);
    scopedUrl = url.href;
    db = new PrismaClient({ datasourceUrl: scopedUrl });
    await db.$executeRawUnsafe('CREATE TABLE "BmaiCredential" (id text PRIMARY KEY, "clientId" text NOT NULL, "refreshToken" text NOT NULL, "refreshPendingAt" timestamptz, "refreshRefusedAt" timestamptz, "accessToken" text, "accessExpiresAt" timestamptz, "updatedAt" timestamp NOT NULL DEFAULT now())');
    await db.bmaiCredential.create({ data: { id: "mgmt", clientId: "test-client", refreshToken: `test:${nextRefresh}` } });
    issuer = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += String(chunk);
      const input = new URLSearchParams(body);
      res.setHeader("content-type", "application/json");
      const token = input.get("refresh_token")!;
      if (fault === "edge-502") { res.writeHead(502).end("bad gateway"); onRequest?.(); return; }
      presented.push(token);
      if (token === nextRefresh) {
        const number = ++grants;
        nextRefresh = `refresh-${number}`;
        last = { spent: token, body: JSON.stringify({ access_token: `access-${number}`, refresh_token: nextRefresh, expires_in: 3600 }) };
      } else if (token !== last?.spent) {
        rejected++;
        res.writeHead(400).end(JSON.stringify({ error: "invalid_grant" }));
        return;
      }
      if (fault === "hold-answer") { onRequest?.(); return; }
      // Keep the transaction open across a real network round-trip while the other worker waits.
      await new Promise(resolve => setTimeout(resolve, 30));
      res.end(last!.body);
    });
    issuer.listen(0, "127.0.0.1");
    await once(issuer, "listening");
    address = `http://127.0.0.1:${(issuer.address() as { port: number }).port}/mcp`;
  });

  afterAll(async () => {
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }));
    if (issuer) { issuer.closeAllConnections(); await new Promise<void>(resolve => issuer.close(() => resolve())); }
    await db?.$disconnect();
    if (admin) {
      await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.$disconnect();
    }
  });

  async function worker() {
    const child = fork(fileURLToPath(new URL("./fixtures/bmai-token-worker.ts", import.meta.url)), [], {
      execArgv: ["--import", "tsx"],
      env: { ...process.env, SHOPIFY_TOKEN_TEST_DATABASE_URL: scopedUrl, SHOPIFY_TOKEN_TEST_ISSUER: address },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    children.push(child);
    await once(child, "message");
    return child;
  }

  function get(child: ChildProcess, invalidate = false) {
    const id = ++sequence;
    return new Promise<string>((resolve, reject) => {
      const handler = (message: { id: number; token?: string; error?: string }) => {
        if (message.id !== id) return;
        child.off("message", handler);
        if (message.error) reject(new Error(message.error));
        else resolve(message.token!);
      };
      child.on("message", handler);
      child.send({ id, invalidate });
    });
  }

  it("serializes cold workers and reloads later rotations without replaying old refresh tokens", async () => {
    const [web, backstop] = await Promise.all([worker(), worker()]);
    const tokens = await Promise.all([get(web), get(backstop)]);
    // Both ask at the same moment: one renews, the other waits for it and takes the same token.
    expect(tokens).toEqual(["access-1", "access-1"]);
    expect(grants).toBe(1);
    expect(await get(web, true)).toBe("access-2");
    // Its own copy is rejected too, but the store already has the successor.
    expect(await get(backstop, true)).toBe("access-2");
    expect(await get(backstop, true)).toBe("access-3");
    expect(rejected).toBe(0);
    expect((await db.bmaiCredential.findUniqueOrThrow({ where: { id: "mgmt" } })).refreshToken).toBe("test:refresh-3");
    // A newly started worker also uses the last durable value, never the env seed.
    const restarted = await worker();
    expect(await get(restarted)).toBe("access-3");
    expect(grants).toBe(3);
    expect((await row()).accessToken).toBe("test:access-3"); // through the cipher, like the refresh token
  }, 20_000);

  const row = () => db.bmaiCredential.findUniqueOrThrow({ where: { id: "mgmt" } });
  /** The shared access token is at its end, so the next process has to renew. */
  const expire = () => db.bmaiCredential.update({ where: { id: "mgmt" }, data: { accessExpiresAt: new Date() } });

  it.each([
    ["is missing", { accessToken: null, accessExpiresAt: null }],
    ["has only a date left", { accessToken: null, accessExpiresAt: new Date(Date.now() + 3_600_000) }],
    ["stands next to an interrupted renewal", { refreshPendingAt: new Date() }],
  ])("a shared token that %s costs one renewal, not a failure", async (_why, data) => {
    const before = grants;
    await db.bmaiCredential.update({ where: { id: "mgmt" }, data });
    expect(await get(await worker())).toBe(`access-${before + 1}`);
    expect(await get(await worker())).toBe(`access-${before + 1}`);
    expect(await row()).toMatchObject({ accessToken: `test:access-${before + 1}`, refreshPendingAt: null });
  }, 30_000);

  /** Start a renewal, and kill the process with SIGKILL at the moment the request reached the server. */
  async function cutDuring(kind: "edge-502" | "hold-answer") {
    await expire();
    const child = await worker();
    const reached = new Promise<void>(resolve => { onRequest = resolve; });
    fault = kind;
    void get(child).catch(() => {});
    await reached;
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
    fault = "none";
    onRequest = null;
  }

  it("an old marker, two web processes and the worker start together: the stored token is presented once", async () => {
    const stored = nextRefresh;
    // Exactly what production held from 2026-12-07: a marker, and a token that never arrived.
    await db.bmaiCredential.update({ where: { id: "mgmt" }, data: { refreshPendingAt: new Date("2026-12-07T12:17:03.205Z") } });
    const all = await Promise.all([worker(), worker(), worker()]);
    presented.length = 0;
    const tokens = await Promise.all(all.map(child => get(child)));
    expect(new Set(tokens).size).toBe(1);
    expect(presented).toEqual([stored]);
    expect(rejected).toBe(0);
    expect(await row()).toMatchObject({ refreshToken: `test:${nextRefresh}`, refreshPendingAt: null, refreshRefusedAt: null });
  }, 30_000);

  it.each(["edge-502", "hold-answer"] as const)("a process killed during the renewal (%s) is healed by the next one", async (kind) => {
    const before = grants;
    await cutDuring(kind);
    const marker = (await row()).refreshPendingAt;
    expect(marker).not.toBeNull();
    expect(grants).toBe(before + (kind === "hold-answer" ? 1 : 0));
    // hold-answer: the token is spent and its answer lost. The same pair comes back, no second grant.
    expect(await get(await worker())).toBe(`access-${before + 1}`);
    expect(grants).toBe(before + 1);
    expect(rejected).toBe(0);
    expect(await row()).toMatchObject({ refreshToken: `test:${nextRefresh}`, refreshPendingAt: null });
  }, 30_000);

  it("keeps the first marker's time while the edge stays dead", async () => {
    const first = new Date("2026-12-07T12:17:03.205Z");
    await db.bmaiCredential.update({ where: { id: "mgmt" }, data: { refreshPendingAt: first } });
    await cutDuring("edge-502");
    expect((await row()).refreshPendingAt).toEqual(first);
    await get(await worker());
    expect((await row()).refreshPendingAt).toBeNull();
  }, 30_000);

  it("heals after saving the rotated credential failed", async () => {
    await expire();
    await db.$executeRawUnsafe(`CREATE FUNCTION reject_rotation_save() RETURNS trigger AS $$ BEGIN IF NEW."refreshPendingAt" IS NULL THEN RAISE EXCEPTION 'synthetic save failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe('CREATE TRIGGER reject_rotation_save BEFORE UPDATE ON "BmaiCredential" FOR EACH ROW EXECUTE FUNCTION reject_rotation_save()');
    const before = grants;
    await expect(get(await worker())).rejects.toThrow("Please try again in a minute");
    expect((await row()).refreshPendingAt).not.toBeNull();
    await db.$executeRawUnsafe('DROP TRIGGER reject_rotation_save ON "BmaiCredential"');
    expect(await get(await worker())).toBe(`access-${before + 1}`);
    expect(grants).toBe(before + 1);
    expect(rejected).toBe(0);
  }, 30_000);

  it("a token spent too long ago is refused once, recorded, and a restore works without a restart", async () => {
    await db.bmaiCredential.update({ where: { id: "mgmt" }, data: { refreshToken: "test:spent-long-ago", refreshPendingAt: new Date() } });
    const [web, other] = await Promise.all([worker(), worker()]);
    await expect(get(web)).rejects.toThrow("has to be restored by our team");
    await expect(get(web)).rejects.toThrow("has to be restored by our team");
    await expect(get(other)).rejects.toThrow("has to be restored by our team");
    expect(rejected).toBe(1);
    expect(await row()).toMatchObject({ refreshRefusedAt: expect.any(Date), accessToken: null, accessExpiresAt: null });
    await db.bmaiCredential.update({ where: { id: "mgmt" }, data: { refreshToken: `test:${nextRefresh}`, refreshPendingAt: null, refreshRefusedAt: null } });
    expect(await get(web)).toBe(`access-${grants}`);
    rejected = 0;
  }, 30_000);
});
