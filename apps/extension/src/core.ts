import { ADAPTER_ID, type Detection } from "./adapter.js";
import { ApiError, type Api } from "./api.js";
import type {
  ContinueReply,
  EntryReply,
  PageContext,
  PageReply,
  Pending,
  PopupMessage as Message,
  Reply,
  SearchReply,
  StateReply,
} from "./messages.js";
import type { Store } from "./storage.js";

// The extension's logic, free of browser globals so it can be tested directly. The service worker
// is a thin wrapper around this.

const DISCONNECTED = {
  code: "DISCONNECTED",
  message: "This extension is no longer connected. Connect it again with a new code.",
};

const failure = (e: unknown): { ok: false; error: { code: string; message: string } } =>
  e instanceof ApiError
    ? { ok: false, error: { code: e.code, message: e.message } }
    : { ok: false, error: { code: "ERROR", message: "Something went wrong" } };

/** What the extension remembers about the page open in each tab, until it is dealt with. */
export interface PageStore {
  get(tabId: number): Promise<Pending | null>;
  set(tabId: number, pending: Pending): Promise<void>;
  delete(tabId: number): Promise<void>;
}
export const memoryPages = (): PageStore => {
  const m = new Map<number, Pending>();
  return {
    get: async (t) => m.get(t) ?? null,
    set: async (t, p) => void m.set(t, p),
    delete: async (t) => void m.delete(t),
  };
};

const STALE = {
  code: "STALE",
  message: "This page has changed since the question was asked. Reload the page and try again.",
};

export function createCore(deps: {
  store: Store;
  api: Api;
  pages?: PageStore;
  /** Called whenever a tab's pending state changes (the service worker uses it for the badge). */
  notify?: (tabId: number, pending: Pending | null) => void;
}) {
  const { store, api } = deps;
  const pages = deps.pages ?? memoryPages();

  async function setPending(tabId: number, pending: Pending | null): Promise<Pending | null> {
    if (pending) await pages.set(tabId, pending);
    else await pages.delete(tabId);
    deps.notify?.(tabId, pending);
    return pending;
  }

  /**
   * Asks the backend what to do with the chapter this page shows. The backend decides; nothing is
   * linked, added or confirmed here without the user having said so (that arrives as `confirm`).
   */
  async function evaluate(ctx: PageContext, token: string, confirm?: { current: string | null }): Promise<Pending> {
    if (!ctx.chapter) return { kind: "AMBIGUOUS", ctx };
    try {
      const r = await api.progress(token, {
        source: ADAPTER_ID,
        sourceTitleKey: ctx.seriesKey,
        chapterLabel: ctx.chapter,
        confirm,
      });
      switch (r.result) {
        case "NEEDS_LINK":
          return { kind: "NEEDS_LINK", ctx };
        case "NEEDS_ADD":
          return { kind: "NEEDS_ADD", ctx, title: r.title };
        case "NEEDS_CONFIRMATION":
          return { kind: "NEEDS_CONFIRMATION", ctx, reason: r.reason, title: r.title, current: r.current, incoming: r.incoming };
        default:
          return { kind: "RECORDED", result: r.result, title: r.title, chapter: r.incoming, previous: r.current, status: r.entry?.status ?? null };
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "TOKEN_INVALID") {
        await store.clear();
        return { kind: "NOT_CONNECTED" };
      }
      if (e instanceof ApiError && e.code === "INVALID_CHAPTER") {
        return { kind: "UNRECOGNISED", reason: "The chapter shown on this page could not be understood." };
      }
      return { kind: "ERROR", message: e instanceof ApiError ? e.message : "Something went wrong" };
    }
  }

  /** Runs a call with the stored token. A rejected token means the device was revoked or expired. */
  async function withToken<T>(run: (token: string) => Promise<T>): Promise<Reply<{ value: T }>> {
    const { token } = await store.get();
    if (!token) return { ok: false, error: DISCONNECTED };
    try {
      return { ok: true, value: await run(token) };
    } catch (e) {
      if (e instanceof ApiError && e.code === "TOKEN_INVALID") {
        await store.clear();
        return { ok: false, error: DISCONNECTED };
      }
      return failure(e);
    }
  }

  /** Runs one step of the flow for a tab that is waiting on the user. */
  async function step<K extends Pending["kind"]>(
    tabId: number,
    kind: K,
    run: (pending: Extract<Pending, { kind: K }>, token: string) => Promise<Pending>,
  ): Promise<PageReply> {
    const pending = await pages.get(tabId);
    if (!pending || pending.kind !== kind) return { ok: false, error: STALE };
    const { token } = await store.get();
    if (!token) return { ok: false, error: DISCONNECTED };
    try {
      return { ok: true, pending: await setPending(tabId, await run(pending as Extract<Pending, { kind: K }>, token)) };
    } catch (e) {
      if (e instanceof ApiError && e.code === "TOKEN_INVALID") {
        await store.clear();
        await setPending(tabId, { kind: "NOT_CONNECTED" });
        return { ok: false, error: DISCONNECTED };
      }
      return failure(e);
    }
  }

  return {
    /** A content script reported what a supported reading page shows. */
    async pageRead(tabId: number, adapter: string, detection: Detection): Promise<Pending | null> {
      if (adapter !== ADAPTER_ID) return null;
      if (detection.kind === "UNRECOGNISED") return setPending(tabId, { kind: "UNRECOGNISED", reason: detection.reason });
      const { token } = await store.get();
      if (!token) return setPending(tabId, { kind: "NOT_CONNECTED" });
      if (detection.kind === "AMBIGUOUS") {
        const ctx = { seriesKey: detection.seriesKey, seriesTitle: detection.seriesTitle, chapter: null, candidates: detection.candidates };
        return setPending(tabId, { kind: "AMBIGUOUS", ctx });
      }
      const ctx = { seriesKey: detection.seriesKey, seriesTitle: detection.seriesTitle, chapter: detection.chapter };
      return setPending(tabId, await evaluate(ctx, token));
    },

    async forgetTab(tabId: number) {
      await pages.delete(tabId);
    },

    async handle(message: Message): Promise<StateReply | ContinueReply | EntryReply | PageReply | SearchReply | Reply> {
      switch (message.type) {
        case "STATE": {
          const { token, displayName } = await store.get();
          return { ok: true, connected: !!token, displayName: displayName ?? null };
        }
        case "CONNECT": {
          const code = message.code.trim();
          if (!code) {
            return { ok: false, error: { code: "INVALID_CODE", message: "Enter the connection code from the website." } };
          }
          try {
            const { token } = await api.connect(code, message.label);
            let displayName: string;
            try {
              displayName = (await api.me(token)).user.displayName;
            } catch (e) {
              await api.disconnect(token).catch(() => undefined);
              throw e;
            }
            await store.set({ token, displayName });
            return { ok: true, connected: true, displayName };
          } catch (e) {
            return failure(e);
          }
        }
        case "CONTINUE": {
          const r = await withToken((t) => api.continueList(t));
          return r.ok ? { ok: true, results: r.value.results } : r;
        }
        case "MANUAL_PROGRESS": {
          const progress = message.progress.trim();
          if (!progress) {
            return { ok: false, error: { code: "INVALID_CHAPTER", message: "Enter a chapter." } };
          }
          const r = await withToken((t) => api.manualProgress(t, message.titleId, progress));
          return r.ok ? { ok: true, entry: r.value.entry } : r;
        }
        case "PAGE":
          return { ok: true, pending: await pages.get(message.tabId) };
        case "SEARCH_TITLES": {
          const q = message.q.trim();
          if (q.length < 2) return { ok: false, error: { code: "INVALID_SEARCH", message: "Type at least 2 letters." } };
          const r = await withToken((t) => api.searchTitles(t, q));
          return r.ok ? { ok: true, results: r.value.results } : r;
        }
        case "LINK":
          return step(message.tabId, "NEEDS_LINK", async (p, token) => {
            await api.putLink(token, { source: ADAPTER_ID, sourceTitleKey: p.ctx.seriesKey, titleId: message.titleId });
            return evaluate(p.ctx, token);
          });
        case "ADD_TO_LIBRARY":
          return step(message.tabId, "NEEDS_ADD", async (p, token) => {
            try {
              await api.addToLibrary(token, p.title.id, message.status);
            } catch (e) {
              // Added from another place a moment ago: carry on with recording progress.
              if (!(e instanceof ApiError && e.code === "ALREADY_IN_LIBRARY")) throw e;
            }
            return evaluate(p.ctx, token);
          });
        case "CONFIRM":
          // The confirmation is tied to the progress the user was shown. If it changed since,
          // the backend asks again instead of applying.
          return step(message.tabId, "NEEDS_CONFIRMATION", (p, token) => evaluate(p.ctx, token, { current: p.current }));
        case "CHOOSE_CHAPTER":
          return step(message.tabId, "AMBIGUOUS", async (p, token) => {
            if (!p.ctx.candidates?.includes(message.chapter)) return { kind: "AMBIGUOUS", ctx: p.ctx };
            return evaluate({ ...p.ctx, chapter: message.chapter }, token);
          });
        case "START_READING":
          // Optional prompt, shown only for a title that is Plan to read; runs only on the click.
          return step(message.tabId, "RECORDED", async (p, token) => {
            if (p.status !== "PLAN_TO_READ") return p;
            const { entry } = await api.startReading(token, p.title.id);
            return { ...p, status: entry.status };
          });
        case "DISMISS":
          await setPending(message.tabId, null);
          return { ok: true, pending: null };
        case "DISCONNECT": {
          const { token } = await store.get();
          // Revoke on the server if we can; either way this device forgets the token.
          if (token) await api.disconnect(token).catch(() => undefined);
          await store.clear();
          return { ok: true };
        }
      }
    },
  };
}
