import { describe, expect, it } from "vitest";
import {
  ProviderBlockedError,
  ProviderHttpClient,
  ProviderHttpError,
} from "../src/providers/http.js";

function harness(responses: Array<Response | Error>, over: Record<string, unknown> = {}) {
  const sleeps: number[] = [];
  const starts: number[] = [];
  let clock = 0;
  let i = 0;
  const client = new ProviderHttpClient({
    userAgent: "TestAgent/1.0",
    minIntervalMs: 250,
    baseBackoffMs: 100,
    maxBackoffMs: 1000,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    fetchImpl: (async (_url: string, init?: RequestInit) => {
      starts.push(clock);
      expect((init?.headers as Record<string, string>)["User-Agent"]).toBe("TestAgent/1.0");
      const r = responses[Math.min(i++, responses.length - 1)]!;
      if (r instanceof Error) throw r;
      return r;
    }) as unknown as typeof fetch,
    ...over,
  });
  return { client, sleeps, starts, calls: () => i };
}

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe("ProviderHttpClient", () => {
  it("sends the identifiable User-Agent and returns JSON", async () => {
    const { client } = harness([ok({ a: 1 })]);
    expect(await client.getJson("https://x.test/a")).toEqual({ a: 1 });
  });

  it("spaces consecutive requests by the minimum interval", async () => {
    const { client, starts } = harness([ok(1), ok(2), ok(3)]);
    await Promise.all([client.getJson("u1"), client.getJson("u2"), client.getJson("u3")]);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(250);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(250);
  });

  it("retries 429 honouring Retry-After (capped), then succeeds", async () => {
    const h = harness([
      new Response("", { status: 429, headers: { "retry-after": "2" } }),
      ok({ done: true }),
    ]);
    expect(await h.client.getJson("u")).toEqual({ done: true });
    expect(h.calls()).toBe(2);
    expect(h.sleeps).toContain(1000); // Retry-After 2s capped at maxBackoffMs=1000
  });

  it("gives up after bounded retries", async () => {
    const h = harness([new Response("", { status: 503 })], { maxRetries: 2 });
    await expect(h.client.getJson("u")).rejects.toBeInstanceOf(ProviderHttpError);
    expect(h.calls()).toBe(3);
  });

  it("never retries a 403 (possible ban)", async () => {
    const h = harness([new Response("", { status: 403 })]);
    await expect(h.client.getJson("u")).rejects.toBeInstanceOf(ProviderBlockedError);
    expect(h.calls()).toBe(1);
  });

  it("does not retry other 4xx", async () => {
    const h = harness([new Response("", { status: 404 })]);
    await expect(h.client.getJson("u")).rejects.toMatchObject({ status: 404 });
    expect(h.calls()).toBe(1);
  });

  it("retries network errors", async () => {
    const h = harness([new Error("ECONNRESET"), ok({ ok: 1 })]);
    expect(await h.client.getJson("u")).toEqual({ ok: 1 });
    expect(h.calls()).toBe(2);
  });
});
