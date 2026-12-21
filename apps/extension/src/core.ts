import { ApiError, type Api } from "./api.js";
import type { ContinueReply, EntryReply, Message, Reply, StateReply } from "./messages.js";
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

export function createCore(deps: { store: Store; api: Api }) {
  const { store, api } = deps;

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

  return {
    async handle(message: Message): Promise<StateReply | ContinueReply | EntryReply | Reply> {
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
