import { ADAPTER_ID } from "./adapter.js";
import { createApi } from "./api.js";
import { createCore } from "./core.js";
import { parsePageMessage, parsePopupMessage, type Pending } from "./messages.js";
import { chromePages, chromeStore } from "./storage.js";

// Service worker: owns the device token and all network calls. The popup and the content script
// only send messages.

/** Small toolbar badge: a tick when progress was recorded, "!" when the popup has a question. */
const badgeFor = (p: Pending | null) =>
  !p ? "" : p.kind === "RECORDED" ? "✓" : p.kind === "UNRECOGNISED" || p.kind === "ERROR" || p.kind === "NOT_CONNECTED" ? "" : "!";

const core = createCore({
  store: chromeStore,
  api: createApi(__API_ORIGIN__),
  pages: chromePages,
  notify: (tabId, pending) => void chrome.action.setBadgeText({ tabId, text: badgeFor(pending) }).catch(() => undefined),
});

const fail = (code: string, message: string) => ({ ok: false, error: { code, message } });

chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
  // Only this extension's own pages and content scripts may talk to the core.
  if (sender.id !== chrome.runtime.id) return false;

  // An extension page (the popup, even when opened in a tab) has this extension's own address.
  // Anything else with a tab is a content script running inside a reading page.
  const fromExtensionPage = (sender.url ?? "").startsWith(`chrome-extension://${chrome.runtime.id}/`);
  const tabId = sender.tab?.id;
  if (!fromExtensionPage) {
    if (tabId === undefined) {
      sendResponse(fail("BAD_SENDER", "Unknown sender"));
      return false;
    }
    // From a content script: it may only report a page, and only from the site it is meant for.
    const page = parsePageMessage(raw);
    const fromAdapterSite = (() => {
      try {
        return new URL(sender.url ?? "").origin === __DUMMY_ORIGIN__;
      } catch {
        return false;
      }
    })();
    if (page && page.adapter === ADAPTER_ID && fromAdapterSite) {
      void core.pageRead(tabId, page.adapter, page.detection).catch(() => undefined);
    }
    sendResponse({ ok: true });
    return false;
  }

  // From the popup (an extension page, no tab).
  const message = parsePopupMessage(raw);
  if (!message) {
    sendResponse(fail("BAD_MESSAGE", "Unknown request"));
    return false;
  }
  core.handle(message).then(sendResponse, () => sendResponse(fail("ERROR", "Something went wrong")));
  return true; // the response is sent asynchronously
});

// Forget what a tab was waiting on when it closes.
chrome.tabs.onRemoved.addListener((tabId) => void core.forgetTab(tabId));
