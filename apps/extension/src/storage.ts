// What the extension keeps in the browser: the device token and the account's display name.
// Nothing about pages, history or reading content is ever stored.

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
