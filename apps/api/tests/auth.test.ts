import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cookieOf, makeApp, prisma, registerUser, resetDb, tokenOf } from "./helpers.js";

const app = makeApp();

beforeEach(resetDb);
afterAll(async () => {
  await resetDb();
  await prisma.$disconnect();
});

describe("registration", () => {
  it("creates a private USER, sets an httpOnly cookie, and never returns the hash", async () => {
    const { res } = await registerUser(app, "a@example.com");
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      email: "a@example.com",
      role: "USER",
      libraryVisibility: "PRIVATE",
    });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|password_hash|argon2/);
    const cookie = (res.headers["set-cookie"] as unknown as string[])[0]!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it("stores a password hash, not the password", async () => {
    await registerUser(app, "a@example.com");
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "a@example.com" } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.passwordHash).not.toContain("correct-horse");
  });

  it("rejects duplicate emails (case-insensitive) with 409", async () => {
    await registerUser(app, "a@example.com");
    const { res } = await registerUser(app, "A@Example.com");
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("EMAIL_TAKEN");
  });

  it("validates input and refuses privilege escalation fields", async () => {
    const bad = await request(app)
      .post("/api/auth/register")
      .send({ email: "nope", password: "short", displayName: "" });
    expect(bad.status).toBe(400);
    const escalate = await request(app).post("/api/auth/register").send({
      email: "x@example.com",
      password: "correct-horse-battery",
      displayName: "X",
      role: "ADMIN",
    });
    expect(escalate.status).toBe(400);
    expect(await prisma.user.count()).toBe(0);
  });
});

describe("login, session rotation and logout", () => {
  it("gives the same error for wrong password and unknown email", async () => {
    await registerUser(app, "a@example.com");
    const wrong = await request(app)
      .post("/api/auth/login")
      .send({ email: "a@example.com", password: "wrong-password-123" });
    const unknown = await request(app)
      .post("/api/auth/login")
      .send({ email: "ghost@example.com", password: "wrong-password-123" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("stores only hashed session tokens", async () => {
    const { cookie } = await registerUser(app, "a@example.com");
    const stored = await prisma.session.findMany();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tokenHash).not.toBe(tokenOf(cookie));
    expect(stored[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("rotates the session on login: the presented session dies, a new one is issued", async () => {
    const { cookie: oldCookie } = await registerUser(app, "a@example.com");
    const login = await request(app)
      .post("/api/auth/login")
      .set("Cookie", oldCookie)
      .send({ email: "a@example.com", password: "correct-horse-battery" });
    expect(login.status).toBe(200);
    const newCookie = cookieOf(login)!;
    expect(newCookie).not.toBe(oldCookie);

    const withOld = await request(app).get("/api/auth/me").set("Cookie", oldCookie);
    expect(withOld.status).toBe(401);
    const withNew = await request(app).get("/api/auth/me").set("Cookie", newCookie);
    expect(withNew.status).toBe(200);
    expect(await prisma.session.count()).toBe(1);
  });

  it("requires CSRF for logout and invalidates the session server-side", async () => {
    const { cookie, csrf } = await registerUser(app, "a@example.com");

    const noCsrf = await request(app).post("/api/auth/logout").set("Cookie", cookie);
    expect(noCsrf.status).toBe(403);
    const badCsrf = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", "forged");
    expect(badCsrf.status).toBe(403);

    const out = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrf);
    expect(out.status).toBe(204);
    expect(await prisma.session.count()).toBe(0);

    // The old cookie, replayed, is useless.
    const replay = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(replay.status).toBe(401);
  });

  it("rejects expired sessions", async () => {
    const { cookie } = await registerUser(app, "a@example.com");
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(res.status).toBe(401);
    expect(await prisma.session.count()).toBe(0);
  });

  it("/me needs auth and returns a recoverable CSRF token", async () => {
    expect((await request(app).get("/api/auth/me")).status).toBe(401);
    const { cookie, csrf } = await registerUser(app, "a@example.com");
    const me = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(200);
    expect(me.body.csrfToken).toBe(csrf);
  });

  it("rate limits repeated auth attempts", async () => {
    const limited = makeApp({ authRateLimitMax: 3 });
    const attempt = () =>
      request(limited)
        .post("/api/auth/login")
        .send({ email: "a@example.com", password: "wrong-password-123" });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
  });
});

describe("profile and ownership", () => {
  it("requires auth and CSRF to update the profile", async () => {
    const { cookie, csrf } = await registerUser(app, "a@example.com");
    expect((await request(app).patch("/api/users/me").send({ displayName: "Z" })).status).toBe(401);
    const noCsrf = await request(app)
      .patch("/api/users/me")
      .set("Cookie", cookie)
      .send({ displayName: "Z" });
    expect(noCsrf.status).toBe(403);
    const ok = await request(app)
      .patch("/api/users/me")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrf)
      .send({ displayName: "Zed", libraryVisibility: "PUBLIC" });
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({ displayName: "Zed", libraryVisibility: "PUBLIC" });
  });

  it("cannot modify another user or escalate role through the body", async () => {
    const a = await registerUser(app, "a@example.com", "A");
    const b = await registerUser(app, "b@example.com", "B");
    const attacker = await request(app)
      .patch("/api/users/me")
      .set("Cookie", a.cookie)
      .set("X-CSRF-Token", a.csrf)
      .send({ id: b.res.body.user.id, displayName: "pwned" });
    expect(attacker.status).toBe(400);
    const escalate = await request(app)
      .patch("/api/users/me")
      .set("Cookie", a.cookie)
      .set("X-CSRF-Token", a.csrf)
      .send({ role: "ADMIN" });
    expect(escalate.status).toBe(400);

    const bRow = await prisma.user.findUniqueOrThrow({ where: { id: b.res.body.user.id } });
    expect(bRow.displayName).toBe("B");
    const aRow = await prisma.user.findUniqueOrThrow({ where: { email: "a@example.com" } });
    expect(aRow.role).toBe("USER");
  });

  it("A's CSRF token does not work with B's session", async () => {
    const a = await registerUser(app, "a@example.com", "A");
    const b = await registerUser(app, "b@example.com", "B");
    const res = await request(app)
      .patch("/api/users/me")
      .set("Cookie", b.cookie)
      .set("X-CSRF-Token", a.csrf)
      .send({ displayName: "x" });
    expect(res.status).toBe(403);
  });
});
