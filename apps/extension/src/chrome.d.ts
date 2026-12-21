// The few extension APIs this code uses. Declared here instead of pulling in a large types
// package; the same `chrome` object exists in Chrome and in Edge (Manifest V3).
interface ChromeStorageArea {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}
declare const chrome: {
  storage: { local: ChromeStorageArea };
  runtime: {
    sendMessage(message: unknown): Promise<unknown>;
    onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: { id?: string; url?: string },
          sendResponse: (response: unknown) => void,
        ) => boolean | void,
      ): void;
    };
    id?: string;
  };
};
declare const __API_ORIGIN__: string;
declare const __WEB_ORIGIN__: string; // only used for a link, needs no permission
