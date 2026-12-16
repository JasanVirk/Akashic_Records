# Testing and quality (Phase 1H)

## How to run

| What                         | Command         | Needs                                                                                                |
| ---------------------------- | --------------- | ---------------------------------------------------------------------------------------------------- |
| Lint / format check          | `npm run lint`  | none                                                                                                 |
| Build everything             | `npm run build` | none                                                                                                 |
| Unit + API integration tests | `npm test`      | Docker Postgres running, `akashic_test` database migrated                                            |
| End-to-end (browser) tests   | `npm run e2e`   | same, plus Microsoft Edge (set `E2E_BROWSER_CHANNEL=chrome` to use Chrome); ports 4000 and 5173 free |

Integration and end-to-end tests use the separate `akashic_test` database, never the development database. The end-to-end runner starts its own API and web servers and refuses to reuse ones already running, so a dev server cannot be hit by accident.

## What is covered

- **Unit:** chapter-label parsing (`packages/shared`), provider normalization, taxonomy classification, HTTP client retry and rate-limit behaviour.
- **API integration:** health, auth (register, login, logout, session rotation, CSRF, rate limits), profile, catalogue search / filters / detail, library (CRUD, progress labels, Continue Reading), recommendations and stats, suggestions and admin moderation, cover proxy (SSRF guards, timeouts, size limits), provider import and reconciliation.
- **Ownership and privacy:** per-user isolation on library, suggestions and stats; admin routes blocked for users and anonymous visitors; a cross-cutting test that no response leaks another user's data, credentials, hashes or the session token; the library defaults to private; the session cookie is HttpOnly and SameSite.
- **Story Finder:** representation building, text helpers, the embedding pipeline (re-embed on change and on model change), hybrid search ranking, filters, empty/invalid queries, missing synopsis, weak matches, explanations, fallbacks when the model is off or failing, and rate limiting. These use a deterministic stand-in for the model, so they test logic, not real semantic quality (see story-finder.md).
- **Provider adapters:** mocked responses only (no live calls in tests).
- **End-to-end (Playwright):** register, search by alias, open a title, add to library, save a non-numeric chapter label, see it under Continue Reading with a recommendation, log out and back in, and find the progress again; logged-out browsing; unknown-title message.
- **Responsive:** every main page is checked at 375 px wide for sideways scrolling.
- **Loading, empty and error states** exist on the catalogue, title, library, recommendations, suggestion and admin pages.

## Known gaps (not hidden)

- Live MangaDex and MAL response shapes are unverified (see `docs/data-sources.md`); adapter tests use synthetic fixtures.
- No component-level tests for the React UI; it is covered through the end-to-end journey and manual checks.
- Responsive coverage is an overflow check, not a full visual review on real devices.
- No deployed test environment yet: where to host it is an owner decision. Backups and a test restore are documented in `backup.md` (verified locally on 2026-12-15).
