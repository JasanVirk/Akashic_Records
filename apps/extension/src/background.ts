import { createApi } from "./api.js";
import { createCore } from "./core.js";
import { parseMessage } from "./messages.js";
import { chromeStore } from "./storage.js";

// Service worker: owns the device token and all network calls. The popup only sends messages.
const core = createCore({ store: chromeStore, api: createApi(__API_ORIGIN__) });

chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
  // Only this extension's own pages may talk to the core.
  if (sender.id !== chrome.runtime.id) return false;
  const message = parseMessage(raw);
  if (!message) {
    sendResponse({ ok: false, error: { code: "BAD_MESSAGE", message: "Unknown request" } });
    return false;
  }
  core.handle(message).then(sendResponse, () =>
    sendResponse({ ok: false, error: { code: "ERROR", message: "Something went wrong" } }),
  );
  return true; // the response is sent asynchronously
});
