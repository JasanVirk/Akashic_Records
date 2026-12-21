# Phase 4 design: browser extension (reading companion)

Status: **design approved by the owner (2026-12-21). Implementation has NOT started and must not
start until the owner approves the implementation breakdown at the end of this document.**
Phase 5 is not started and is not part of this document.

## 1. Scope

A Chrome Manifest V3 extension (also loads in Edge) that shows the user's Continue Reading list and
records reading progress to Akashic Records. The backend remains the source of truth. The extension
never keeps its own library, and never reads, stores or transmits chapter text, images or other
reading content.

The real reading website is **undecided**. A dummy reading site is built and fully tested first. A
real website is assessed (terms, permission, technical compatibility) only after the dummy
integration works, and only with the owner's go-ahead.

## 2. Parts

| Part | Location | What it is |
| --- | --- | --- |
| Extension | `apps/extension` | MV3: popup, background service worker, content script, site adapters |
| Dummy reading site | `apps/dummy-reader` | Local site with placeholder pages only, configurable scenarios |
| Backend additions | `apps/api` | Connection codes, device tokens, progress events, title links |
| Website additions | `apps/web` | "Connected extensions" page: create code, list devices, revoke |

## 3. Connecting and device tokens

1. In the website, "Connect an extension" creates a **one-time connection code** (single use,
   valid 10 minutes, stored only as a hash).
2. The user pastes the code in the extension popup. The extension exchanges it for a **device
   token** (random, shown once, stored only as a SHA-256 hash). The code is consumed.
3. The extension sends `Authorization: Bearer <token>`. It keeps the token in
   `chrome.storage.local` and nowhere else.
4. **Scope:** a device token works only on library operations (continue list, progress events,
   title links, title search for linking). It cannot reach admin routes, account settings, session
   or token management.
5. **Revocation and expiry:** each device is revoked individually from the website. A token expires
   after **90 days without use**. Use updates `lastUsedAt`.
6. Bearer tokens are not cookies, so CSRF does not apply to them. CORS allows the extension origin
   only on the extension routes. Token routes are rate-limited. Ownership always comes from the
   token's user, never from the request body.

## 4. What the extension does

- **Continue Reading:** several titles with their last recorded chapter (`GET /api/library/continue`
  equivalent for tokens).
- **Manual update (preserved):** the popup always lets the user type a chapter label for a title.
  It works with no adapter and with the site down. The website's own manual progress is unchanged.
- **Detection (supported site only):** the adapter reads the title and chapter from the page URL and
  heading metadata only, and sends `{ source, sourceTitleKey, chapterLabel }`. Nothing else leaves
  the page.

## 5. Linking a site title to a catalogue title

- A link is (user, source site, source title key) -> catalogue title, stored by the backend.
- **Unknown titles are never associated silently.** The popup asks "Is this <catalogue title>?"
  with name-based suggestions and a search; the user confirms. Until then no progress is recorded.
- **Titles are never added to a library silently.** If the linked title is not in the user's
  library, the popup asks whether to add it, and the user chooses the status.
- If nothing matches, the popup points to the existing Suggest flow.
- Ambiguous detection (see section 6) asks the user instead of guessing.

## 6. Progress event rules (backend decides; the extension only asks)

Chapter labels are stored exactly as seen (`12.5`, `Side Story 3`) and parsed with the existing
`parseChapterLabel`. No `chapter + 1` counting. For each event the backend returns one of
`APPLIED`, `NO_CHANGE`, `NEEDS_CONFIRMATION` (with the reason), or `NEEDS_LINK`/`NEEDS_ADD`.

| Situation | Result |
| --- | --- |
| Same label as recorded (refresh, duplicate event) | `NO_CHANGE` |
| Numeric, forward by 5 chapters or fewer | `APPLIED` |
| Numeric, forward by **more than 5** | `NEEDS_CONFIRMATION` (jump) |
| **Any backward move** | `NEEDS_CONFIRMATION` (backward) |
| Label (new or recorded) cannot be compared numerically (special, non-numeric) | `NEEDS_CONFIRMATION` (not comparable) |
| No recorded progress yet, numeric label of 5 or less | `APPLIED` |
| No recorded progress yet, numeric label above 5 | `NEEDS_CONFIRMATION` (jump from start) |
| Title not linked / not in library | `NEEDS_LINK` / `NEEDS_ADD` |
| Page gave no usable title or chapter | no event; popup offers manual update |

A confirmation is a second explicit request from the popup carrying the user's choice; nothing is
applied until it arrives. Events are idempotent and rate-limited.

## 7. Dummy reading site

Local site, placeholder pages only (no real chapter content, no images of chapters). A control page
and a `?scenario=` setting configure what the pages present, so every detection case can be tested:

| Scenario | Page presents |
| --- | --- |
| normal | `Chapter 12`, whole numbers, steady navigation |
| decimal | `Chapter 12.5` |
| special | `Side Story 3`, `Extra`, `Prologue` (not comparable) |
| unknown | no usable title/chapter metadata |
| ambiguous | URL and heading disagree, or the title matches several catalogue titles |
| broken-layout | adapter selectors fail (to prove the manual fallback) |

It also simulates refresh, duplicate navigation, jumps and backward navigation.

## 8. Permissions and privacy (minimal)

- `storage` (token, link cache) and nothing else for API permissions. **No `tabs`, no history, no
  `<all_urls>`, no `webRequest`.**
- Host access: the Akashic Records API origin and the dummy site (`localhost`) only. A real site is
  added later as an **optional** host permission the user grants.
- The content script is declared only for the supported domain.
- The extension collects no unrelated browsing data and sends no page content.
- A permission table and privacy behaviour go in `docs/extension.md` at the end of the phase.

## 9. Testing

- Backend: code single use and expiry; token hashing, scope, revocation, 90-day expiry; ownership
  isolation between users; every row of the section 6 table; idempotency; unlinked and not-in-library
  cases; rate limits.
- Extension: Playwright loads the unpacked extension in installed Edge (Chrome where available) and
  drives the dummy site: connect, list, detect each scenario, refresh and duplicates, jumps,
  backward, special labels, unmatched title, revoked token, manual fallback with the adapter
  broken, and a check that no request carries page content.
- Existing suites must keep passing.

## 10. Implementation breakdown (awaiting owner approval)

Each step ends with tests, lint, build and a local commit (no AI attribution). Pushing only on the
owner's say-so.

| Step | Deliverable | Notes |
| --- | --- | --- |
| 4A | Migration and backend for connection codes and device tokens; website "Connected extensions" page | Includes revoke and expiry |
| 4B | Extension API routes: continue list, title search for linking, link create/read | Token-scoped, ownership-checked |
| 4C | Progress-event endpoint with the section 6 rules and confirmations | Largest backend test set |
| 4D | Dummy reading site with all scenarios | No chapter content |
| 4E | Extension core: manifest, popup (connect, list, manual update), service worker, API client | Minimal permissions |
| 4F | Dummy-site adapter, content script, link/add prompts, confirmation UI | Detection from URL/heading only |
| 4G | Playwright extension tests, privacy check, `docs/extension.md` | Chrome and Edge notes |
| 4H | Review pass, final checks, report. Real-site assessment only on the owner's request | Phase 5 not started |

Open points to confirm during review: the default jump threshold of 5 is configurable in one
constant; "no recorded progress, label above 5" is treated as a jump (row 7 of the table), which is
my reading of the owner's decision and can be changed.

## 11. Progress

- **4A done (2026-12-21):** migration `0004_extension_devices`, `src/extension/tokens.ts`,
  `src/routes/extension.ts` (`POST /api/extension/connection-codes`, `GET /api/extension/devices`,
  `DELETE /api/extension/devices/:id`, `POST /api/extension/connect`, `GET /api/extension/me`),
  website page `#/extensions`. Tests: `tests/extension.test.ts`, `e2e/extensions.spec.ts`.
  Implementation note: the extension calls the API with host permissions, so it does not depend on
  CORS; the API's CORS stays restricted to the website origin.
- **4B done (2026-12-21):** migration `0005_extension_title_links`; token-scoped routes
  `GET /api/extension/continue`, `GET /api/extension/titles/search?q=`,
  `GET /api/extension/links[?source=&key=]`, `PUT /api/extension/links`,
  `DELETE /api/extension/links/:id`. A link exists only after an explicit `PUT` and never adds the
  title to a library. The allowed reading sites are an allow-list (`SUPPORTED_SOURCES`, currently
  only `dummy-reader`); a real site is added only after the owner approves it. Search escapes LIKE
  wildcards. Tests: `tests/extensionApi.test.ts`.
- **4C done (2026-12-21):** `src/extension/progress.ts` (pure rules, `JUMP_THRESHOLD = 5`) and
  `POST /api/extension/progress`. Results: `APPLIED`, `NO_CHANGE`, `NEEDS_CONFIRMATION`
  (`reason`: `JUMP`, `BACKWARD`, `NOT_COMPARABLE`), `NEEDS_LINK`, `NEEDS_ADD`. A risky change is
  applied only by a second request with `confirm: { current }`, where `current` is the recorded
  label the user was shown; if the recorded progress changed since, the server asks again. Writes
  are conditional on the recorded label, so simultaneous events apply once. Adding a title is the
  separate explicit `POST /api/extension/library` (status only, no progress). Progress events never
  change status or started/completed dates. Body is strict, so page content cannot be sent.
  Tests: `tests/extensionProgress.test.ts` (rules table plus route behaviour).
- **4D done (2026-12-21):** `apps/dummy-reader` (`npm run dev:dummy`, http://localhost:4100, bound
  to 127.0.0.1, no dependencies beyond Node). Scenario is chosen with `?scenario=` and carried in
  every link: `normal`, `decimal`, `special`, `unknown`, `ambiguous`, `broken-layout`. Pages are
  placeholders only: no chapter text, no images, no scripts (CSP `default-src 'none'`). Each chapter
  page also offers previous, next, jump ahead 10, go back 5 and "open this page again", to simulate
  navigation, duplicates, jumps and backward moves.

  **Adapter contract for this site (what 4F will read, nothing else):** the URL path
  `/read/<series-slug>/<chapter-slug>`, and the text of `[data-role="series-title"]` and
  `[data-role="chapter-title"]`. `unknown` provides neither heading; `broken-layout` removes the
  `data-role` markup; `ambiguous` makes the heading disagree with the URL (the adapter must ask
  rather than guess). Tests: `apps/dummy-reader/tests/dummyReader.test.ts`.
- **4E done (2026-12-21):** `apps/extension` (build: `npm run build:extension`, output
  `apps/extension/dist`, load unpacked). Manifest V3 with permissions `["storage"]` and one host
  permission, the API origin (`AKASHIC_API_ORIGIN`, default `http://localhost:4000`). No content
  script yet (4F). The service worker owns the token and all network calls; the popup only sends
  validated messages. Popup: connect with a code, Continue Reading list, manual chapter update per
  title (the preserved fallback), refresh, disconnect. A rejected token (revoked or expired) is
  forgotten and the popup asks to connect again. Backend additions: `PATCH
  /api/extension/library/:titleId` (manual progress, own entries only, status untouched) and
  `POST /api/extension/disconnect`. Tests: `apps/extension/tests` (client, core logic, manifest and
  privacy checks) and `e2e/extension.spec.ts`, which loads the real built extension into Edge.
  **Browser support:** verified automatically in Edge. Chrome 159 no longer honours the
  `--load-extension` switch, so the same test cannot be automated in Chrome; the extension uses
  only `chrome.storage`, `chrome.runtime` and standard MV3, and should be loaded manually in Chrome
  ("Load unpacked") to confirm. This is not yet verified.
- **4F done (2026-12-21):** detection on the dummy site. A single content script
  (`content-dummy.js`, manifest match `http://localhost:4100/read/*` only, configurable with
  `AKASHIC_DUMMY_ORIGIN`) runs `src/adapter.ts`, which reads only the URL path and the text of the
  two `data-role` headings, and reports the result to the service worker. The content script makes
  no network calls, uses no storage and never changes the page. The match pattern is not a host
  permission, so it gives no network access to the site.
  - **Adapter outcomes:** `CHAPTER` (URL and heading agree), `AMBIGUOUS` (they name different
    chapters: nothing is sent, the user chooses between the offered readings), `UNRECOGNISED`
    (missing headings, broken layout, other pages: nothing is sent, the manual update still works).
  - **Service worker:** accepts a page report only from a content script (a sender with a tab and
    not an extension page), only from the adapter's own origin, and rebuilds the message field by
    field. Popup actions are a separate message set. The backend still decides every change.
  - **Flow:** the page is reported to `POST /api/extension/progress`. `APPLIED` and `NO_CHANGE` show
    in the popup and as a tick on the toolbar badge. `NEEDS_LINK` shows a title search prefilled with
    the series name; the link is saved only when the user picks a title. `NEEDS_ADD` asks which
    status to add the title with; it is added only on that click. `NEEDS_CONFIRMATION` (jump over 5,
    backward, or not comparable) shows the saved and incoming chapter and applies only on an
    explicit "Update", sent with the progress the user was shown. "Not now" leaves everything
    unchanged. A question waits per tab in session storage (cleared when the tab closes or the
    browser quits) and the badge shows "!" while one is pending.
  - **Sent to the server:** only the site id, the series key, and the chapter label. The series
    title is used only to prefill the search box in the popup.
  - Tests: `tests/adapter.test.ts`, the page section of `tests/core.test.ts`, manifest checks for
    the content script, and `e2e/extensionDetection.spec.ts` (real Edge, real dummy site and API,
    all six scenarios, network check that nothing left the allowed hosts).
- **4G done (2026-12-21):** `docs/extension.md` (install, permission table, what is read, sent and
  stored, behaviour rules, Chrome and Edge notes) and `e2e/extensionPrivacy.spec.ts`: no requests
  or storage while disconnected; content script inert outside `/read/`; local storage holds only
  token and name; session storage holds no URLs or content; the live page equals the served HTML;
  the page cannot see an extension API; only documented API calls are made; a revoked device is
  forgotten while reading and records nothing. Chrome is still not verified automatically.
- **4H done (2026-12-21):** review pass over the Phase 4 backend and extension, final checks (lint,
  build, unit/API tests, browser tests), `plan.md` status updated. Open items: Chrome manual
  verification; real reading site assessment (only on the owner's request); optionally offering to
  switch "plan to read" to "reading" when progress arrives (progress events never change status).
- **Status switch prompt (2026-12-21, owner's request after 4H):** when progress is recorded for a
  title that is "Plan to read", the popup shows "Switch it to Reading?". Nothing changes unless the
  button is clicked. Backend: `POST /api/extension/library/:titleId/start-reading` (token-scoped,
  own entry only) moves only Plan to read to Reading and sets the start date if empty; every other
  status is refused with 409. Progress events themselves still never change status.
