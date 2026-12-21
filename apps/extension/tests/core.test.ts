import { describe, expect, it, vi } from "vitest";
import { ApiError, createApi, type Api } from "../src/api.js";
import { createCore } from "../src/core.js";
import { parseMessage } from "../src/messages.js";
import type { Store, Stored } from "../src/storage.js";

function memoryStore(initial: Stored = {}): Store & { data: Stored } {
  const s = {
    data: { ...initial } as Stored,
    get: async () => ({ ...s.data }),
    set: async (v: Stored) => void Object.assign(s.data, v),
    clear: async () => void (s.data = {}),
  };
  return s;
}
const fakeApi = (over: Partial<Record<keyof Api, unknown>> = {}) =>
  ({
    connect: vi.fn(async () => ({ token: "akd_tok" })),
    me: vi.fn(async () => ({ user: { displayName: "Alice" } })),
    continueList: vi.fn(async () => ({ results: [] })),
    manualProgress: vi.fn(async () => ({ entry: { titleId: "t1", mainTitle: "T", status: "READING", lastReadChapterLabel: "5", coverUrl: null } })),
    disconnect: vi.fn(async () => undefined),
    ...over,
  }) as unknown as Api & Record<keyof Api, ReturnType<typeof vi.fn>>;

describe("core: connecting", () => {
  it("stores the token and name after a good code", async () => {
    const store = memoryStore();
    const api = fakeApi();
    const r = await createCore({ store, api }).handle({ type: "CONNECT", code: " abcd-efgh ", label: "Edge extension" });
    expect(r).toEqual({ ok: true, connected: true, displayName: "Alice" });
    expect(store.data).toEqual({ token: "akd_tok", displayName: "Alice" });
    expect(api.connect).toHaveBeenCalledWith("abcd-efgh", "Edge extension");
  });

  it("stores nothing when the code is refused", async () => {
    const store = memoryStore();
    const api = fakeApi({ connect: vi.fn(async () => { throw new ApiError(400, "INVALID_CODE", "This code is invalid, expired or already used"); }) });
    const r = await createCore({ store, api }).handle({ type: "CONNECT", code: "x", label: "L" });
    expect(r).toEqual({ ok: false, error: { code: "INVALID_CODE", message: "This code is invalid, expired or already used" } });
    expect(store.data).toEqual({});
  });

  it("does not keep a token it could not verify", async () => {
    const store = memoryStore();
    const api = fakeApi({ me: vi.fn(async () => { throw new ApiError(0, "NETWORK", "down"); }) });
    const r = await createCore({ store, api }).handle({ type: "CONNECT", code: "x", label: "L" });
    expect(r.ok).toBe(false);
    expect(store.data).toEqual({});
    expect(api.disconnect).toHaveBeenCalledWith("akd_tok"); // do not leave an orphan device behind
  });

  it("rejects an empty code without any network call", async () => {
    const api = fakeApi();
    const r = await createCore({ store: memoryStore(), api }).handle({ type: "CONNECT", code: "   ", label: "L" });
    expect(r).toMatchObject({ ok: false, error: { code: "INVALID_CODE" } });
    expect(api.connect).not.toHaveBeenCalled();
  });
});

describe("core: state and lists", () => {
  it("reports connection state from local storage", async () => {
    expect(await createCore({ store: memoryStore(), api: fakeApi() }).handle({ type: "STATE" })).toEqual({ ok: true, connected: false, displayName: null });
    expect(await createCore({ store: memoryStore({ token: "t", displayName: "Al" }), api: fakeApi() }).handle({ type: "STATE" })).toEqual({ ok: true, connected: true, displayName: "Al" });
  });

  it("needs a token for the list", async () => {
    const api = fakeApi();
    const r = await createCore({ store: memoryStore(), api }).handle({ type: "CONTINUE" });
    expect(r).toMatchObject({ ok: false, error: { code: "DISCONNECTED" } });
    expect(api.continueList).not.toHaveBeenCalled();
  });

  it("returns the list using the stored token", async () => {
    const api = fakeApi({ continueList: vi.fn(async () => ({ results: [{ titleId: "t1", mainTitle: "Tower", status: "READING", lastReadChapterLabel: "3", coverUrl: null }] })) });
    const r = await createCore({ store: memoryStore({ token: "akd_x" }), api }).handle({ type: "CONTINUE" });
    expect(r).toMatchObject({ ok: true, results: [{ mainTitle: "Tower" }] });
    expect(api.continueList).toHaveBeenCalledWith("akd_x");
  });

  it("forgets a revoked or expired token and says so", async () => {
    const store = memoryStore({ token: "akd_old", displayName: "Al" });
    const api = fakeApi({ continueList: vi.fn(async () => { throw new ApiError(401, "TOKEN_INVALID", "x"); }) });
    const r = await createCore({ store, api }).handle({ type: "CONTINUE" });
    expect(r).toMatchObject({ ok: false, error: { code: "DISCONNECTED" } });
    expect(store.data).toEqual({});
  });

  it("keeps the token when the server is simply unreachable", async () => {
    const store = memoryStore({ token: "akd_ok" });
    const api = fakeApi({ continueList: vi.fn(async () => { throw new ApiError(0, "NETWORK", "down"); }) });
    const r = await createCore({ store, api }).handle({ type: "CONTINUE" });
    expect(r).toMatchObject({ ok: false, error: { code: "NETWORK" } });
    expect(store.data.token).toBe("akd_ok");
  });
});

describe("core: manual progress and disconnect", () => {
  it("sends the trimmed chapter for the chosen title", async () => {
    const api = fakeApi();
    const r = await createCore({ store: memoryStore({ token: "akd_x" }), api }).handle({ type: "MANUAL_PROGRESS", titleId: "t1", progress: "  Side Story 3 " });
    expect(r.ok).toBe(true);
    expect(api.manualProgress).toHaveBeenCalledWith("akd_x", "t1", "Side Story 3");
  });

  it("refuses an empty chapter without a network call", async () => {
    const api = fakeApi();
    const r = await createCore({ store: memoryStore({ token: "akd_x" }), api }).handle({ type: "MANUAL_PROGRESS", titleId: "t1", progress: " " });
    expect(r).toMatchObject({ ok: false, error: { code: "INVALID_CHAPTER" } });
    expect(api.manualProgress).not.toHaveBeenCalled();
  });

  it("disconnect forgets the token even if the server cannot be reached", async () => {
    const store = memoryStore({ token: "akd_x", displayName: "Al" });
    const api = fakeApi({ disconnect: vi.fn(async () => { throw new ApiError(0, "NETWORK", "down"); }) });
    expect(await createCore({ store, api }).handle({ type: "DISCONNECT" })).toEqual({ ok: true });
    expect(store.data).toEqual({});
    expect(api.disconnect).toHaveBeenCalledWith("akd_x");
  });
});

describe("api client", () => {
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it("sends the bearer token, never cookies, to the API origin only", async () => {
    const f = vi.fn(async () => ok({ results: [] }));
    await createApi("http://localhost:4000", f as unknown as typeof fetch).continueList("akd_t");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:4000/api/extension/continue");
    expect(init.credentials).toBe("omit");
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer akd_t");
  });

  it("does not send an Authorization header when connecting", async () => {
    const f = vi.fn(async () => ok({ token: "akd_n" }, 201));
    await createApi("http://localhost:4000", f as unknown as typeof fetch).connect("CODE", "Edge");
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(JSON.parse(init.body as string)).toEqual({ code: "CODE", label: "Edge" });
  });

  it("turns server errors, 204s and network failures into typed results", async () => {
    const err = createApi("http://x", (async () => ok({ error: { code: "TOKEN_INVALID", message: "nope" } }, 401)) as unknown as typeof fetch);
    await expect(err.me("t")).rejects.toMatchObject({ status: 401, code: "TOKEN_INVALID", message: "nope" });
    const empty = createApi("http://x", (async () => new Response(null, { status: 204 })) as unknown as typeof fetch);
    await expect(empty.disconnect("t")).resolves.toBeUndefined();
    const down = createApi("http://x", (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch);
    await expect(down.me("t")).rejects.toMatchObject({ code: "NETWORK" });
    const junk = createApi("http://x", (async () => new Response("<html>", { status: 502 })) as unknown as typeof fetch);
    await expect(junk.me("t")).rejects.toMatchObject({ status: 502, code: "ERROR" });
  });

  it("encodes the title id in the manual progress path", async () => {
    const f = vi.fn(async () => ok({ entry: {} }));
    await createApi("http://x", f as unknown as typeof fetch).manualProgress("t", "a/../b", "5");
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("http://x/api/extension/library/a%2F..%2Fb");
  });
});

describe("message validation", () => {
  it("accepts the known messages and rejects everything else", () => {
    expect(parseMessage({ type: "STATE" })).toEqual({ type: "STATE" });
    expect(parseMessage({ type: "CONNECT", code: "A", label: "L" })).toEqual({ type: "CONNECT", code: "A", label: "L" });
    expect(parseMessage({ type: "CONNECT", code: 5, label: "L" })).toBeNull();
    expect(parseMessage({ type: "CONNECT", code: "x".repeat(41), label: "L" })).toBeNull();
    expect(parseMessage({ type: "MANUAL_PROGRESS", titleId: "t" })).toBeNull();
    expect(parseMessage({ type: "EXPORT_TOKEN" })).toBeNull();
    expect(parseMessage(null)).toBeNull();
    expect(parseMessage("STATE")).toBeNull();
  });
});
