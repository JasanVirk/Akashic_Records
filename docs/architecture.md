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

## Provider synchronization rules

- Respect documented rate limits; identifiable User-Agent; HTTP 429 handled with bounded exponential backoff (honouring `Retry-After`).
- Cache only where the provider's terms permit; refresh conservatively and only fields that can go stale. No bulk mirroring; targeted imports only.
- `ExternalTitleMapping.lastSyncedAt` records the last **successful** sync; `lastAttemptAt` records attempts. A failed sync never erases prior data.
- **Reconciliation rule:** `TitleFieldState` tracks per-field status. A field with status `MANUALLY_VERIFIED` is never overwritten by a sync. The incoming provider value is stored in provider-specific tables and the field is flagged `DISPUTED` for admin review. Overwriting a verified field requires an explicit admin action.
- Provider values (scores, counts) are stored per provider and never merged or averaged.

## Story Finder foundation (Phase 1 schema only)

The schema supports many-to-many genres, subgenres and story themes, alternative titles, and a per-title `storyDescription` with a `storyQuality` flag (`MISSING`, `PROVIDER`, `INFERRED`, `VERIFIED`). Embeddings, pgvector and ranking are Phase 2 and are not built in Phase 1.

## Migrations and backups

Migrations are version controlled in `apps/api/prisma/migrations`. Apply with `prisma migrate deploy` (never `db push`) outside local dev. A backup procedure is documented in [`backup.md`](backup.md) and must be exercised (including a test restore) before any deployment.

## Testing database

Integration tests run against a separate `akashic_test` database (never the dev DB). Create it once with `docker exec akashic-db psql -U akashic -d postgres -c "CREATE DATABASE akashic_test;"`, then apply migrations with `DATABASE_URL` pointing at it. Override the URL with `TEST_DATABASE_URL`.
