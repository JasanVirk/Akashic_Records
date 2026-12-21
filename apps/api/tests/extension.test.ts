import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sha256 } from "../src/auth/session.js";
import { MAX_ACTIVE_CODES, MAX_ACTIVE_DEVICES } from "../src/extension/tokens.js";
import { makeApp, prisma, registerUser, resetDb } from "./helpers.js";

const app = makeApp({ connectRateLimitMax: 1000 });
type U = { cookie: string; csrf: string };
const DAY = 24 * 60 * 60 * 1000;

let a: U;
let b: U;

const makeCode = (u: U, csrf = true) => {
  const r = request(app).post("/api/extension/connection-codes").set("Cookie", u.cookie);
  return csrf ? r.set("X-CSRF-Token", u.csrf) : r;
};
const connect = (body: object) => request(app).post("/api/extension/connect").send(body);
const me = (token?: string) => {
  const r = request(app).get("/api/extension/me");
  return token ? r.set("Authorization", `Bearer ${token}`) : r;
};
async function pair(u: U, label = "Edge on laptop") {
  const code = (await makeCode(u)).body.code as string;
  const res = await connect({ code, label });
  return { code, token: res.body.token as string, res };
}

beforeEach(async () => {
  await resetDb();
  a = (await registerUser(app, "a@example.com", "Alice")) as U;
  b = (await registerUser(app, "b@example.com", "Bob")) as U;
});
afterAll(async () => {
  await resetDb();
  await prisma.$disconnect();
});

describe("connection codes", () => {
  it("need a logged-in user and a CSRF token", async () => {
    expect((await request(app).post("/api/extension/connection-codes")).status).toBe(401);
    expect((await makeCode(a, false)).status).toBe(403);
  });

  it("are shown once, formatted, short-lived, and stored only as a hash", async () => {
    const res = await makeCode(a);
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const ttl = new Date(res.body.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(9 * 60_000);
    expect(ttl).toBeLessThanOrEqual(10 * 60_000);
    const raw = res.body.code.replace(/-/g, "");
    const rows = await prisma.extensionConnectionCode.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.codeHash).toBe(sha256(raw));
    expect(JSON.stringify(rows)).not.toContain(raw);
  });

  it("limits how many unused codes a user can hold", async () => {
    for (let i = 0; i < MAX_ACTIVE_CODES; i++) expect((await makeCode(a)).status).toBe(201);
    expect((await makeCode(a)).status).toBe(429);
    expect((await makeCode(b)).status).toBe(201); // per user
  });
});

describe("exchanging a code for a device token", () => {
  it("issues a token once, stores only its hash, and consumes the code", async () => {
    const { code, token, res } = await pair(a);
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(token).toMatch(/^akd_/);
    const devices = await prisma.deviceToken.findMany();
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ label: "Edge on laptop", tokenHash: sha256(token) });
    expect(JSON.stringify(devices)).not.toContain(token);
    // Single use.
    const again = await connect({ code });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe("INVALID_CODE");
  });

  it("accepts a code typed in lower case or without dashes", async () => {
    const code = (await makeCode(a)).body.code as string;
    const res = await connect({ code: code.toLowerCase().replace(/-/g, " ") });
    expect(res.status).toBe(201);
    expect(res.body.expiresAfterIdleDays).toBe(90);
  });

  it("gives the same answer for unknown, malformed, expired and used codes", async () => {
    const code = (await makeCode(a)).body.code as string;
    await prisma.extensionConnectionCode.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const results = await Promise.all([
      connect({ code }), // expired
      connect({ code: "AAAA-AAAA-AAAA" }), // unknown
      connect({ code: "short" }), // malformed
    ]);
    for (const r of results) {
      expect(r.status).toBe(400);
      expect(r.body.error).toEqual({
        code: "INVALID_CODE",
        message: "This code is invalid, expired or already used",
      });
    }
    expect(await prisma.deviceToken.count()).toBe(0);
  });

  it("lets only one of two simultaneous exchanges win", async () => {
    const code = (await makeCode(a)).body.code as string;
    const [x, y] = await Promise.all([connect({ code }), connect({ code })]);
    expect([x.status, y.status].sort()).toEqual([201, 400]);
    expect(await prisma.deviceToken.count()).toBe(1);
  });

  it("rejects extra fields and defaults the label", async () => {
    const code = (await makeCode(a)).body.code as string;
    expect((await connect({ code, userId: "x" })).status).toBe(400);
    const ok = await connect({ code });
    expect(ok.status).toBe(201);
    expect((await prisma.deviceToken.findFirstOrThrow()).label).toBe("Browser extension");
  });

  it("caps the number of connected devices without burning the code", async () => {
    for (let i = 0; i < MAX_ACTIVE_DEVICES; i++) await pair(a, `Device ${i}`);
    const code = (await makeCode(a)).body.code as string;
    const res = await connect({ code });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("DEVICE_LIMIT");
    expect((await prisma.extensionConnectionCode.findFirstOrThrow({ where: { usedAt: null } })).usedAt).toBeNull();
  });

  it("is rate limited", async () => {
    const limited = makeApp({ connectRateLimitMax: 3 });
    for (let i = 0; i < 3; i++) {
      expect((await request(limited).post("/api/extension/connect").send({ code: "bad" })).status).toBe(400);
    }
    expect((await request(limited).post("/api/extension/connect").send({ code: "bad" })).status).toBe(429);
  });
});

describe("device token scope", () => {
  it("authenticates the extension routes and identifies only its own user", async () => {
    const { token } = await pair(a);
    const res = await me(token);
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ displayName: "Alice" });
    expect(res.body.device.label).toBe("Edge on laptop");
    expect(JSON.stringify(res.body)).not.toMatch(/a@example\.com/);
  });

  it("rejects missing, malformed and unknown tokens, and website sessions", async () => {
    expect((await me()).status).toBe(401);
    expect((await me("akd_notarealtoken")).status).toBe(401);
    expect((await me("something-else")).status).toBe(401);
    const cookieOnly = await request(app).get("/api/extension/me").set("Cookie", a.cookie);
    expect(cookieOnly.status).toBe(401);
    expect(cookieOnly.body.error.code).toBe("TOKEN_INVALID");
  });

  it("never authenticates website, library, account or admin routes", async () => {
    const { token } = await pair(a);
    await prisma.user.update({ where: { email: "a@example.com" }, data: { role: "ADMIN" } });
    const auth = { Authorization: `Bearer ${token}` };
    for (const path of [
      "/api/auth/me",
      "/api/library",
      "/api/library-transfer/export",
      "/api/extension/devices",
      "/api/admin/catalogue",
    ]) {
      expect((await request(app).get(path).set(auth)).status, path).toBe(401);
    }
    expect(
      (await request(app).post("/api/extension/connection-codes").set(auth).set("X-CSRF-Token", "x")).status,
    ).toBe(401);
  });
});

describe("devices on the website", () => {
  it("lists only the user's own devices without any token material", async () => {
    await pair(a, "Alice laptop");
    await pair(b, "Bob laptop");
    const res = await request(app).get("/api/extension/devices").set("Cookie", a.cookie);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0]).toMatchObject({ label: "Alice laptop", status: "ACTIVE" });
    expect(JSON.stringify(res.body)).not.toMatch(/akd_|tokenHash/);
    expect((await request(app).get("/api/extension/devices")).status).toBe(401);
  });

  it("revokes one device immediately and leaves the others working", async () => {
    const first = await pair(a, "One");
    const second = await pair(a, "Two");
    const list = await request(app).get("/api/extension/devices").set("Cookie", a.cookie);
    const id = list.body.results.find((d: { label: string }) => d.label === "One").id;
    expect((await request(app).delete(`/api/extension/devices/${id}`).set("Cookie", a.cookie)).status).toBe(403); // no CSRF
    const del = await request(app).delete(`/api/extension/devices/${id}`).set("Cookie", a.cookie).set("X-CSRF-Token", a.csrf);
    expect(del.status).toBe(204);
    expect((await me(first.token)).status).toBe(401);
    expect((await me(second.token)).status).toBe(200);
    const after = await request(app).get("/api/extension/devices").set("Cookie", a.cookie);
    expect(after.body.results.find((d: { id: string }) => d.id === id).status).toBe("REVOKED");
  });

  it("cannot revoke another user's device", async () => {
    const bobs = await pair(b);
    const id = (await prisma.deviceToken.findFirstOrThrow()).id;
    const res = await request(app).delete(`/api/extension/devices/${id}`).set("Cookie", a.cookie).set("X-CSRF-Token", a.csrf);
    expect(res.status).toBe(404);
    expect((await me(bobs.token)).status).toBe(200);
  });

  it("deleting an account removes its devices and codes", async () => {
    await pair(a);
    await makeCode(a);
    await prisma.user.delete({ where: { email: "a@example.com" } });
    expect(await prisma.deviceToken.count()).toBe(0);
    expect(await prisma.extensionConnectionCode.count()).toBe(0);
  });
});

describe("inactivity expiry", () => {
  it("expires after 90 days unused and shows as EXPIRED", async () => {
    const { token } = await pair(a);
    await prisma.deviceToken.updateMany({ data: { lastUsedAt: new Date(Date.now() - 91 * DAY) } });
    expect((await me(token)).status).toBe(401);
    const list = await request(app).get("/api/extension/devices").set("Cookie", a.cookie);
    expect(list.body.results[0].status).toBe("EXPIRED");
  });

  it("stays valid inside 90 days and records use", async () => {
    const { token } = await pair(a);
    const old = new Date(Date.now() - 89 * DAY);
    await prisma.deviceToken.updateMany({ data: { lastUsedAt: old } });
    expect((await me(token)).status).toBe(200);
    const row = await prisma.deviceToken.findFirstOrThrow();
    expect(row.lastUsedAt.getTime()).toBeGreaterThan(old.getTime() + DAY);
  });
});
