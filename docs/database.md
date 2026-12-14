# Database

Schema: [`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma). Initial migration: `apps/api/prisma/migrations/0001_init`.

## Key relationships

- `Title` is provider-independent. Provider identity lives in `ExternalTitleMapping` (unique `(provider, externalId)`).
- Many-to-many: `TitleGenre`, `TitleSubgenre`, `TitleStoryTheme`, `TitleCreator`. One-to-many: `AlternativeTitle`.
- `Title.storyDescription` + `storyQuality` prepare Story Finder (no embeddings yet).
- `ProviderTitleData` / `ChapterAvailability`: per-provider values with `retrievedAt`.
- `TitleFieldState`: per-field provenance and manual-verification state (reconciliation rule).
- `UserLibraryEntry`: unique `(userId, titleId)`; chapter label preserved with optional sort value.
- `Session`: hashed token and hashed CSRF token, expiry.
- `TitleSuggestion`: moderation queue.

The migration SQL was generated offline with `prisma migrate diff`; it has **not yet been applied** to a live database (no local Postgres installed).
