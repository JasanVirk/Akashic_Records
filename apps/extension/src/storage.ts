// What the extension keeps in the browser: the device token and the account's display name, and
// (in session storage, cleared when the browser closes) the question a reading tab is waiting on:
// the series name, the chapter label and the answer from the server. No page content or history.
import type { PageStore } from "./core.js";
import type { Pending } from "./messages.js";

export interface Stored {
  token?: string;
  displayName?: string;
}

export interface Store {
  get(): Promise<Stored>;
  set(values: Stored): Promise<void>;
  clear(): Promise<void>;
}

const KEYS = ["token", "displayName"];

export const chromeStore: Store = {
  async get() {
    const v = await chrome.storage.local.get(KEYS);
    return {
      token: typeof v.token === "string" ? v.token : undefined,
      displayName: typeof v.displayName === "string" ? v.displayName : undefined,
    };
  },
  set: (values) => chrome.storage.local.set(values as Record<string, unknown>),
  clear: () => chrome.storage.local.remove(KEYS),
};

const pageKey = (tabId: number) => `page:${tabId}`;
export const chromePages: PageStore = {
  async get(tabId) {
    const v = await chrome.storage.session.get(pageKey(tabId));
    return (v[pageKey(tabId)] as Pending | undefined) ?? null;
  },
  set: (tabId, pending) => chrome.storage.session.set({ [pageKey(tabId)]: pending }),
  delete: (tabId) => chrome.storage.session.remove(pageKey(tabId)),
};
