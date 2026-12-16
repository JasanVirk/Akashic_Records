# Architecture

Source of truth for scope: [`plan.md`](../plan.md). Material changes need owner approval first (plan §0.2).

## Approved stack

TypeScript everywhere. React + Vite (`apps/web`), Express (`apps/api`), PostgreSQL + pgvector, Prisma, Zod validation, Vitest/Supertest/Playwright. Shared code lives in `packages/shared`.

## Boundaries

1. Web app: never calls providers directly.
2. API: routes -> domain logic -> repositories (Prisma).
3. Provider adapters (MangaDex, MAL) behind a `ProviderAdapter` interface; they translate responses into the internal model.
4. Normalization/matching pipeline.
5. Story Finder retrieval (Phase 2 only).

## Authentication design (Phase 1B)

- Server-side sessions in Postgres; the cookie holds an opaque random token, only its hash is stored.
- Cookie: `httpOnly`, `Secure` in production, `SameSite=Lax`.
- **Session rotation:** a new session id/token is issued on login (and any old one for that browser is deleted).
- **Server-side logout invalidation:** logout deletes the session row; the old cookie is useless immediately. Expired sessions are purged.
- **CSRF:** CSRF token derived as HMAC(SESSION_SECRET, session token) (so it is bound to the session and recoverable via `/api/auth/me` without storing the raw value), returned on login/register, and required in an `X-CSRF-Token` header on every state-changing authenticated request; strict CORS origin (no wildcard with credentials).
- **Ownership:** the user id always comes from the session, never from the request body/path. Library queries are always scoped by `userId`; accessing another user's entry returns 404. Admin routes require `role = ADMIN`.
- Passwords hashed with argon2id. Auth endpoints are rate limited.

## Chapter progress

`UserLibraryEntry` stores `lastReadChapterLabel` exactly as entered (e.g. `12.5`, `Side Story 3`) and an optional `lastReadChapterSortValue`, set only when the label is safely numeric (see `packages/shared/src/chapter.ts`). Non-numeric labels have a null sort value and are never guessed. Progress may move backwards. Statistics only sum comparable numeric values.

## Recommendations and stats (Phase 1F)

- `GET /api/insights/recommendations` and `GET /api/insights/stats`: login required, read only, based only on the caller's own library.
- Taste profile: each tag (genre or story theme) of a library title adds a weight by status (Reading 1, Completed 1, Plan to read 0.5, On hold 0.25, Dropped −1) plus 1.5 for a favourite that is not dropped. Candidates are catalogue titles not already in the library that share a liked tag; score is the sum of tag weights, so tags from dropped titles count against a candidate.
- Every recommendation carries `reasons` (matched tags and the favourite it resembles). With nothing to learn from, the result is empty with a notice, not filler.
- No provider scores are used. Candidates are capped at 500 per request; this is a simple tag-overlap ranking, not Story Finder (Phase 2).
- Stats are plain counts (by status, by format, favourites, top genres, entries with a saved chapter). There is deliberately no "chapters read" total, because progress is a free-form label.

## Suggestions and moderation (Phase 1G)

- Users (logged in, CSRF-protected) send `POST /api/title-suggestions`: either a **missing title** (name, optional alternative names, format, synopsis) or a **metadata correction** (one field of an existing title: main title, original title, synopsis, format or status). Input is strictly validated; the submitter is always the session user; at most 10 suggestions may be pending per user. `GET /api/title-suggestions/mine` shows only the caller's own.
- A suggestion never changes the catalogue by itself. Admins (`ADMIN` role only) list pending items at `GET /api/admin/title-suggestions` (submitter display name only, never email) and decide with `PATCH /api/admin/title-suggestions/:id`.
- **Approve** applies the change in one transaction, optionally with admin-edited `correctedData`; the original and the applied values are both kept on the record. Applied fields are marked `MANUALLY_VERIFIED` (so provider syncs cannot overwrite them; a differing provider value is stored as a conflict). A missing title whose name matches an existing title is refused with the matches listed unless the admin confirms `createNew`. **Reject** changes nothing and can carry a note shown to the submitter.
- Each suggestion can be reviewed once (a second review returns 409). Moderation is limited to this submit-and-review queue; there are no comments, voting or community moderation (Phase 1 non-goal).

## Provider synchronization rules

- Respect documented rate limits; identifiable User-Agent; HTTP 429 handled with bounded exponential backoff (honouring `Retry-After`).
- Cache only where the provider's terms permit; refresh conservatively and only fields that can go stale. No bulk mirroring; targeted imports only.
- `ExternalTitleMapping.lastSyncedAt` records the last **successful** sync; `lastAttemptAt` records attempts. A failed sync never erases prior data.
- **Reconciliation rule:** `TitleFieldState` tracks per-field provenance. A field with status `MANUALLY_VERIFIED` is never overwritten by a sync. The differing provider value is stored in `conflictValue`/`conflictProvider`/`conflictAt` on that field state for admin reconciliation, and the verified status is kept. Overwriting a verified field requires an explicit admin action. For unverified fields the first source wins: a later provider only fills empty fields. `UNKNOWN` format/status never overwrites known data.
- **No automatic merging:** importing a provider record whose title or aliases match an existing title returns `AMBIGUOUS`; an admin must choose `linkToTitleId` (attach to that title) or `createNew`. Only one mapping per provider per title.
- A failed sync only updates `lastAttemptAt`; data, `lastSyncedAt` and user libraries are untouched.
- Provider values (scores, counts) are stored per provider and never merged or averaged.

## Story Finder (Phase 2)

Phase 1 prepared many-to-many genres, subgenres and themes, and a per-title `storyDescription` with a `storyQuality` flag. Phase 2 adds one story representation and one pgvector embedding per title, a local embedding model, hybrid (semantic + keyword + structured) retrieval and a dedicated page. Design, indexing, model versioning and evaluation: [story-finder.md](story-finder.md).

## Migrations and backups

Migrations are version controlled in `apps/api/prisma/migrations`. Apply with `prisma migrate deploy` (never `db push`) outside local dev. A backup procedure is documented in [`backup.md`](backup.md) and must be exercised (including a test restore) before any deployment.

## Testing database

Integration tests run against a separate `akashic_test` database (never the dev DB). Create it once with `docker exec akashic-db psql -U akashic -d postgres -c "CREATE DATABASE akashic_test;"`, then apply migrations with `DATABASE_URL` pointing at it. Override the URL with `TEST_DATABASE_URL`.
