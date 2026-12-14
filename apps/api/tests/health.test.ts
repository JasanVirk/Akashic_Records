import request from "supertest";
import { describe, expect, it } from "vitest";
import { makeApp } from "./helpers.js";

describe("health and errors", () => {
  it("returns ok", async () => {
    const res = await request(makeApp()).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });
  it("returns a consistent 404 error shape", async () => {
    const res = await request(makeApp()).get("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
  it("returns 400 for malformed JSON", async () => {
    const res = await request(makeApp())
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send("{bad");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("BAD_JSON");
  });
});
