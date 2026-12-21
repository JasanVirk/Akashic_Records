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

// ---- reading pages (4F) ----
const ok = (over: object) => ({ result: "APPLIED", title: { id: "t1", mainTitle: "Tower of Ash" }, current: "11", incoming: "Chapter 12", ...over });
const chapter = (c = "Chapter 12") => ({ kind: "CHAPTER" as const, seriesKey: "tower-of-ash", seriesTitle: "Tower of Ash", chapter: c });
const pageApi = (progress: (...a: unknown[]) => unknown, extra: Record<string, unknown> = {}) =>
  fakeApi({ progress: vi.fn(progress), putLink: vi.fn(async () => ({})), addToLibrary: vi.fn(async () => ({})), searchTitles: vi.fn(async () => ({ results: [] })), ...extra });
const connected = () => memoryStore({ token: "akd_x", displayName: "Al" });

describe("core: a reading page", () => {
  it("records progress automatically when the backend applies it, sending only key and chapter", async () => {
    const api = pageApi(async () => ok({}));
    const core = createCore({ store: connected(), api });
    expect(await core.pageRead(1, "dummy-reader", chapter())).toEqual({ kind: "RECORDED", result: "APPLIED", title: { id: "t1", mainTitle: "Tower of Ash" }, chapter: "Chapter 12", previous: "11", status: null });
    expect(api.progress).toHaveBeenCalledWith("akd_x", { source: "dummy-reader", sourceTitleKey: "tower-of-ash", chapterLabel: "Chapter 12", confirm: undefined });
  });
  it("reports 'already up to date' without changing anything", async () => {
    const core = createCore({ store: connected(), api: pageApi(async () => ok({ result: "NO_CHANGE", current: "Chapter 12" })) });
    expect(await core.pageRead(1, "dummy-reader", chapter())).toMatchObject({ kind: "RECORDED", result: "NO_CHANGE" });
  });
  it("makes no network call when not connected", async () => {
    const api = pageApi(async () => ok({}));
    expect(await createCore({ store: memoryStore(), api }).pageRead(1, "dummy-reader", chapter())).toEqual({ kind: "NOT_CONNECTED" });
    expect(api.progress).not.toHaveBeenCalled();
  });
  it("ignores unknown adapters", async () => {
    const api = pageApi(async () => ok({}));
    expect(await createCore({ store: connected(), api }).pageRead(1, "other-site", chapter())).toBeNull();
    expect(api.progress).not.toHaveBeenCalled();
  });
  it("an unreadable page is remembered as such and nothing is sent", async () => {
    const api = pageApi(async () => ok({}));
    const core = createCore({ store: connected(), api });
    expect(await core.pageRead(1, "dummy-reader", { kind: "UNRECOGNISED", reason: "no" })).toEqual({ kind: "UNRECOGNISED", reason: "no" });
    expect(api.progress).not.toHaveBeenCalled();
  });
  it("an ambiguous page asks first and sends nothing until the user picks one of the offered chapters", async () => {
    const api = pageApi(async () => ok({ incoming: "12" }));
    const core = createCore({ store: connected(), api });
    const amb = { kind: "AMBIGUOUS" as const, seriesKey: "ash", seriesTitle: "Ash", candidates: ["Chapter 13", "12"] };
    expect(await core.pageRead(1, "dummy-reader", amb)).toMatchObject({ kind: "AMBIGUOUS" });
    expect(api.progress).not.toHaveBeenCalled();
    // A chapter that was not offered is not accepted.
    expect(await core.handle({ type: "CHOOSE_CHAPTER", tabId: 1, chapter: "Chapter 99" })).toMatchObject({ ok: true, pending: { kind: "AMBIGUOUS" } });
    expect(api.progress).not.toHaveBeenCalled();
    expect(await core.handle({ type: "CHOOSE_CHAPTER", tabId: 1, chapter: "12" })).toMatchObject({ ok: true, pending: { kind: "RECORDED" } });
    expect(api.progress).toHaveBeenCalledWith("akd_x", expect.objectContaining({ sourceTitleKey: "ash", chapterLabel: "12" }));
  });
  it("walks link -> add -> record, each step only on the user's action", async () => {
    let state = "link";
    const api = pageApi(async () => (state === "link" ? { result: "NEEDS_LINK", incoming: "Chapter 3" } : state === "add" ? { result: "NEEDS_ADD", title: { id: "t1", mainTitle: "Tower of Ash" }, incoming: "Chapter 3" } : ok({ current: null, incoming: "Chapter 3" })));
    const core = createCore({ store: connected(), api });
    expect(await core.pageRead(7, "dummy-reader", chapter("Chapter 3"))).toMatchObject({ kind: "NEEDS_LINK" });
    expect(api.putLink).not.toHaveBeenCalled();
    state = "add";
    expect(await core.handle({ type: "LINK", tabId: 7, titleId: "t1" })).toMatchObject({ ok: true, pending: { kind: "NEEDS_ADD" } });
    expect(api.putLink).toHaveBeenCalledWith("akd_x", { source: "dummy-reader", sourceTitleKey: "tower-of-ash", titleId: "t1" });
    expect(api.addToLibrary).not.toHaveBeenCalled();
    state = "done";
    expect(await core.handle({ type: "ADD_TO_LIBRARY", tabId: 7, status: "PLAN_TO_READ" })).toMatchObject({ ok: true, pending: { kind: "RECORDED" } });
    expect(api.addToLibrary).toHaveBeenCalledWith("akd_x", "t1", "PLAN_TO_READ");
  });
  it("carries on when the title was added elsewhere in the meantime", async () => {
    const api = pageApi(async (_t, b: unknown) => ((b as { confirm?: unknown }).confirm === undefined && api.addToLibrary.mock.calls.length === 0 ? { result: "NEEDS_ADD", title: { id: "t1", mainTitle: "T" }, incoming: "1" } : ok({})), {
      addToLibrary: vi.fn(async () => { throw new ApiError(409, "ALREADY_IN_LIBRARY", "x"); }),
    });
    const core = createCore({ store: connected(), api });
    await core.pageRead(1, "dummy-reader", chapter("1"));
    expect(await core.handle({ type: "ADD_TO_LIBRARY", tabId: 1, status: "READING" })).toMatchObject({ ok: true, pending: { kind: "RECORDED" } });
  });
  it("applies a risky change only after confirm, tied to the progress that was shown", async () => {
    const api = pageApi(async (_t, b: unknown) =>
      (b as { confirm?: unknown }).confirm ? ok({ current: "3", incoming: "Chapter 20" }) : { result: "NEEDS_CONFIRMATION", reason: "JUMP", title: { id: "t1", mainTitle: "T" }, current: "3", incoming: "Chapter 20" });
    const core = createCore({ store: connected(), api });
    expect(await core.pageRead(1, "dummy-reader", chapter("Chapter 20"))).toMatchObject({ kind: "NEEDS_CONFIRMATION", reason: "JUMP", current: "3" });
    expect(api.progress).toHaveBeenCalledTimes(1); // nothing confirmed yet
    expect(await core.handle({ type: "CONFIRM", tabId: 1 })).toMatchObject({ ok: true, pending: { kind: "RECORDED", result: "APPLIED" } });
    expect(api.progress).toHaveBeenLastCalledWith("akd_x", expect.objectContaining({ confirm: { current: "3" } }));
  });
  it("dismiss forgets the question; a second confirm is stale and sends nothing", async () => {
    const api = pageApi(async () => ({ result: "NEEDS_CONFIRMATION", reason: "BACKWARD", title: { id: "t1", mainTitle: "T" }, current: "9", incoming: "2" }));
    const core = createCore({ store: connected(), api });
    await core.pageRead(1, "dummy-reader", chapter("2"));
    await core.handle({ type: "DISMISS", tabId: 1 });
    expect(await core.handle({ type: "CONFIRM", tabId: 1 })).toMatchObject({ ok: false, error: { code: "STALE" } });
    expect(api.progress).toHaveBeenCalledTimes(1);
  });
  it("actions for the wrong kind of question are refused", async () => {
    const api = pageApi(async () => ok({}));
    const core = createCore({ store: connected(), api });
    await core.pageRead(1, "dummy-reader", chapter());
    expect(await core.handle({ type: "LINK", tabId: 1, titleId: "x" })).toMatchObject({ ok: false, error: { code: "STALE" } });
    expect(await core.handle({ type: "ADD_TO_LIBRARY", tabId: 1, status: "READING" })).toMatchObject({ ok: false });
    expect(api.putLink).not.toHaveBeenCalled();
    expect(api.addToLibrary).not.toHaveBeenCalled();
  });
  it("questions are per tab", async () => {
    const api = pageApi(async () => ({ result: "NEEDS_LINK", incoming: "1" }));
    const core = createCore({ store: connected(), api });
    await core.pageRead(1, "dummy-reader", chapter("1"));
    expect(await core.handle({ type: "PAGE", tabId: 1 })).toMatchObject({ pending: { kind: "NEEDS_LINK" } });
    expect(await core.handle({ type: "PAGE", tabId: 2 })).toEqual({ ok: true, pending: null });
    await core.forgetTab(1);
    expect(await core.handle({ type: "PAGE", tabId: 1 })).toEqual({ ok: true, pending: null });
  });
  it("a revoked token during a page report clears the token", async () => {
    const store = connected();
    const core = createCore({ store, api: pageApi(async () => { throw new ApiError(401, "TOKEN_INVALID", "x"); }) });
    expect(await core.pageRead(1, "dummy-reader", chapter())).toEqual({ kind: "NOT_CONNECTED" });
    expect(store.data).toEqual({});
  });
  it("a network failure is shown, not hidden, and keeps the token", async () => {
    const store = connected();
    const core = createCore({ store, api: pageApi(async () => { throw new ApiError(0, "NETWORK", "Could not reach Akashic Records."); }) });
    expect(await core.pageRead(1, "dummy-reader", chapter())).toEqual({ kind: "ERROR", message: "Could not reach Akashic Records." });
    expect(store.data.token).toBe("akd_x");
  });
  it("tells the badge hook about every change", async () => {
    const notify = vi.fn();
    const core = createCore({ store: connected(), api: pageApi(async () => ok({})), notify });
    await core.pageRead(5, "dummy-reader", chapter());
    await core.handle({ type: "DISMISS", tabId: 5 });
    expect(notify.mock.calls.map((c) => [c[0], c[1]?.kind ?? null])).toEqual([[5, "RECORDED"], [5, null]]);
  });
  it("title search needs two characters and uses the token", async () => {
    const api = pageApi(async () => ok({}));
    const core = createCore({ store: connected(), api });
    expect(await core.handle({ type: "SEARCH_TITLES", q: " a " })).toMatchObject({ ok: false, error: { code: "INVALID_SEARCH" } });
    expect(await core.handle({ type: "SEARCH_TITLES", q: " Tower " })).toMatchObject({ ok: true });
    expect(api.searchTitles).toHaveBeenCalledWith("akd_x", "Tower");
  });
});

describe("core: optional switch to Reading", () => {
  const rec = (status: string) => async () => ({ ...ok({}), entry: { status } });
  it("remembers the status the backend reported, and does not switch by itself", async () => {
    const api = pageApi(rec("PLAN_TO_READ"), { startReading: vi.fn(async () => ({ entry: { status: "READING" } })) });
    const core = createCore({ store: connected(), api });
    expect(await core.pageRead(1, "dummy-reader", chapter())).toMatchObject({ kind: "RECORDED", status: "PLAN_TO_READ" });
    expect(api.startReading).not.toHaveBeenCalled();
  });
  it("switches only on the user's click, once", async () => {
    const api = pageApi(rec("PLAN_TO_READ"), { startReading: vi.fn(async () => ({ entry: { status: "READING" } })) });
    const core = createCore({ store: connected(), api });
    await core.pageRead(1, "dummy-reader", chapter());
    expect(await core.handle({ type: "START_READING", tabId: 1 })).toMatchObject({ ok: true, pending: { kind: "RECORDED", status: "READING" } });
    expect(api.startReading).toHaveBeenCalledWith("akd_x", "t1");
    await core.handle({ type: "START_READING", tabId: 1 });
    expect(api.startReading).toHaveBeenCalledTimes(1); // already Reading: nothing more is sent
  });
  it("does nothing for other statuses and is stale without a recorded page", async () => {
    const api = pageApi(rec("ON_HOLD"), { startReading: vi.fn() });
    const core = createCore({ store: connected(), api });
    await core.pageRead(1, "dummy-reader", chapter());
    await core.handle({ type: "START_READING", tabId: 1 });
    expect(api.startReading).not.toHaveBeenCalled();
    expect(await core.handle({ type: "START_READING", tabId: 9 })).toMatchObject({ ok: false, error: { code: "STALE" } });
  });
  it("accepts the message only with a tab id", async () => {
    const { parsePopupMessage } = await import("../src/messages.js");
    expect(parsePopupMessage({ type: "START_READING", tabId: 2 })).toEqual({ type: "START_READING", tabId: 2 });
    expect(parsePopupMessage({ type: "START_READING" })).toBeNull();
  });
});
