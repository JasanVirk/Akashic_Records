# Browser extension (Chrome and Edge)

The Akashic Records Companion shows your Continue Reading list, lets you update a chapter by hand,
and, on supported reading sites, records your progress. It is Manifest V3 and works in Chrome and
Edge. Design decisions and the step-by-step build log are in
[extension-design.md](extension-design.md). **Today the only supported site is the local dummy
reading site.** A real site is added only after an assessment and the owner's go-ahead.

## Install (unpacked)

```powershell
npm run build:extension
```

1. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
2. **Load unpacked**, choose `apps/extension/dist`.
3. Start the API, the website and (to try detection) the dummy site: `npm run dev:api`,
   `npm run dev:web`, `npm run dev:dummy` (http://localhost:4100).
4. On the website open **Extensions**, create a connection code (valid 10 minutes, single use) and
   paste it in the extension popup.

Build options: `AKASHIC_API_ORIGIN` (default `http://localhost:4000`), `AKASHIC_DUMMY_ORIGIN`
(default `http://localhost:4100`), `AKASHIC_WEB_ORIGIN` (default `http://localhost:5173`, only used
for a link). Origins must be plain (no path, no wildcard). The API origin becomes the only host
permission.

## Permissions

| Manifest entry | Why | What it does **not** allow |
| --- | --- | --- |
| `permissions: ["storage"]` | Keeps the device token and display name; keeps a per-tab question in session storage. | No other browser data. |
| `host_permissions: ["<API origin>/*"]` | The only server the extension talks to. | No other site can be fetched. |
| `content_scripts` match `<dummy site>/read/*` | Runs the page reader on the dummy site's chapter pages only. | Not a host permission: it gives no network access to that site. Nothing runs on any other page. |

Not requested: `tabs`, `activeTab`, `history`, `cookies`, `webRequest`, `scripting`, `<all_urls>`,
optional permissions, or `externally_connectable`. Pages use the CSP
`script-src 'self'; object-src 'self'`. Chrome and Edge will show a warning that the extension can
read and change data on the API address and the dummy site address; that matches the table.
These rules are enforced by `apps/extension/tests/manifest.test.ts`.

## What is read, sent and stored

| | |
| --- | --- |
| **Read from the page** | The URL path and the text of two headings (series title, chapter title). Nothing else: no chapter text, images, links, cookies or storage. |
| **Sent to the server** | The site id, the series key from the URL, and the chapter label, with the device token as a bearer header. No cookies (`credentials: "omit"`). The series title is used only to prefill the title search in the popup. |
| **Stored in the browser** | Local: the device token and your display name. Session (cleared when the browser closes or the tab closes): the question a tab is waiting on. No URLs, history or page content. |
| **Stored on the server** | Only hashed tokens, the title links you confirmed, and library progress. |

A page cannot reach the extension: it is not exposed to web pages, the service worker accepts
messages only from the extension's own pages and from content scripts on the dummy site's origin,
and each message is rebuilt field by field. The popup builds its page with `textContent`, never
HTML. The extension never changes a page.

## Behaviour rules

- A device token only works for the extension routes, and can be revoked on the website (**Extensions**
  page) or from the popup (**Disconnect**). Tokens expire after 90 days without use. A revoked or
  expired token is forgotten and the popup asks you to connect again.
- The backend decides every progress change. Forward by up to 5 chapters is recorded
  automatically. A jump over 5, any backward change, and a chapter that cannot be compared
  (for example "Side Story 3") are applied only after you click Update in the popup.
- Unknown titles are never linked or added silently. The popup asks you to pick the matching title,
  then asks which status to add it with.
- If a page cannot be read (missing headings, changed layout) or its URL and heading disagree,
  nothing is sent. You choose a chapter, or use the manual update in the popup.
- Progress events never change a title's status. The popup only offers, on a Plan to read title, a button to switch it to Reading; it changes only when you click it.

## Tests

- `npm test`: adapter, messages, core logic, API client and manifest/privacy checks
  (`apps/extension/tests`), plus the API routes.
- `npx playwright test e2e/extension*.spec.ts`: the real built extension in Edge with the real API
  and the dummy site: connect and fallbacks (`extension.spec.ts`), detection and prompts across all
  six dummy scenarios (`extensionDetection.spec.ts`), and privacy: nothing sent or stored while
  disconnected, only the documented requests, storage contents, page left unmodified, no extension
  API visible to the page, revoked device handling (`extensionPrivacy.spec.ts`).

## Browser notes

- **Edge:** verified automatically as above (Playwright loads the unpacked extension with
  `--load-extension`).
- **Chrome:** the code uses only standard Manifest V3 APIs (`storage`, `runtime`, `action`,
  `tabs.query` for the tab id, content scripts), but Chrome 159 ignores `--load-extension`, so the
  automated test cannot run there. **Not yet verified in Chrome**: load it manually and try
  connecting, then a chapter on the dummy site.
- The popup uses `chrome.tabs.query` to learn the active tab's id. Without the `tabs` permission
  this returns ids only, never URLs or titles.
- `chrome.storage.session` is in memory and cleared when the browser closes.
