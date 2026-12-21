import { ADAPTER_ID, detect } from "./adapter.js";

// Content script for the dummy reading site only (see the manifest's content_scripts match).
// It reads the URL path and two headings, reports what it found, and does nothing else: it never
// changes the page and never sends anything but that small result.
try {
  const detection = detect({
    path: location.pathname,
    text: (selector) => document.querySelector(selector)?.textContent ?? null,
  });
  void chrome.runtime.sendMessage({ type: "PAGE_READ", adapter: ADAPTER_ID, detection }).catch(() => undefined);
} catch {
  // A page the adapter cannot handle must never break the page itself.
}
