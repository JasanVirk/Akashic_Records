# AKASHIC RECORDS --- Master Project Plan

**Project codename:** Akashic Records\
**GitHub repository (suggested):** `akashic-records-manhwadb`\
**Product category:** Multi-user manhwa discovery, cataloguing,
reading-progress tracking, and story exploration platform\
**Plan status:** Master planning document --- decisions and
implementation gates must be respected\
**Primary goal:** Build a technically sound, explainable SDE portfolio
project around a product the creator genuinely uses and cares about.

---

## 0. How to use and govern this plan

This document is the single source of truth for the agreed product
direction, scope, implementation order, data rules, and release gates.

### 0.1 Mandatory phase commitment

The following commitment is explicit and must not be silently changed:

- **Phase 1 --- Core Platform: MUST be completed.**
- **Phase 2 --- Story Finder: MUST be completed.**
- **Phase 3 --- Personal Library Import/Export: MUST NOT begin
  automatically.** It may start only after the project owner
  explicitly gives permission.
- Before Phase 3 starts, the owner and assistant must review this plan
  together, discuss whether any changes are needed, update the plan if
  agreed, and obtain explicit approval to proceed.
- A suggestion, estimate, implementation prompt, or technical
  dependency is **not** permission to begin Phase 3.
- Phases after Phase 3 are optional and may be postponed, reduced, or
  dropped. They are not commitments to finish every feature.
- If an earlier phase needs a small foundation for a later phase,
  implement only the necessary foundation at the appropriate time. Do
  not prematurely build the later feature itself.

**Important wording:** Phase 1 and Phase 2 are mandatory project goals,
not claims that they have already been implemented or completed. Their
completion must be demonstrated through the acceptance criteria in this
document.

### 0.2 Change control

Before making a material change to scope, architecture, data providers,
privacy behaviour, or phase order:

1.  Explain the reason for the proposed change.
2.  Explain its impact on existing work, schedule, data, and future
    phases.
3.  Present the alternatives and trade-offs.
4.  Wait for the project owner's decision.
5.  Update this file before treating the change as an agreed
    requirement.

Do not add features just because they seem interesting. Do not silently
expand scope.

### 0.3 Project principles

- Build a useful, reliable product rather than a feature checklist.
- Keep the core platform independent of any one metadata provider.
- The platform's own database is the source of truth for each user's
  library and reading progress.
- External providers supply permitted catalogue metadata and
  statistics; they do not own the user's personal library.
- Never host, proxy, download, or display chapter pages/images as a
  reading service.
- Do not scrape websites or bypass technical, contractual,
  authentication, paywall, or anti-bot restrictions.
- Be transparent about missing, estimated, stale, or provider-specific
  data.
- Prefer a small, well-tested implementation over a broad but
  unreliable one.
- Build only the minimum future-facing foundations needed to avoid
  expensive redesign.
- The owner will use Claude Code as an implementation assistant but
  must review, run, test, and understand the code and architecture.

---

# 1. Product vision

## 1.1 What Akashic Records is

Akashic Records is a multi-user web application for discovering and
cataloguing Korean manhwa/webtoons, maintaining a personal reading
library, tracking progress, and finding a manhwa from a remembered
description of its story.

The product is inspired by the idea of the Akashic Records as an archive
of knowledge and experiences. The product metaphor is a central archive
of stories and each reader's journey through them.

**Suggested tagline:** "Every story has a place."

## 1.2 Target users

- The owner is the first user and primary tester.
- The application must support multiple independent user accounts.
- Each user has their own profile, library, progress,
  favourites/bookmarks, and statistics.
- The catalogue is shared across users.
- Users must never see or modify another user's private library data.

## 1.3 Initial catalogue scope

- Initial focus: Korean manhwa and webtoons.
- The data model should not make Korean origin a hard-coded
  limitation. Manga, manhua, and other comic formats may be supported
  later.
- Initial featured genres: Action, Fantasy, and Romance.
- Other genres can exist where supported by reliable source data.
- Genres, subgenres, and story themes/tags are separate concepts.
- Do not assume every Korean-origin comic is necessarily a manhwa;
  origin language is a useful filter, not a perfect classification.

## 1.4 What the product is not

- It is not a chapter-hosting website.
- It is not a chapter reader.
- It will not host or redistribute manga/manhwa page images or chapter
  text.
- It is not initially a social network or community platform.
- It is not a chatbot pretending to identify stories.
- It is not a clone that blindly copies another platform's catalogue
  or user data.
- It is not dependent on ComicK or AniList.

---

# 2. Product scope and agreed decisions

## 2.1 Core product capabilities

The platform will provide:

1.  Multi-user authentication and account management.
2.  User profiles and library visibility settings.
3.  A shared, normalized manhwa catalogue.
4.  Search, filters, sorting, and title detail pages.
5.  Personal reading lists and progress tracking.
6.  Continue Reading dashboard.
7.  Personal bookmarks/favourites.
8.  Basic content/genre-based recommendations.
9.  Personal reading statistics.
10. Provider data provenance and synchronization metadata.
11. User-submitted missing-title and metadata-correction suggestions,
    subject to moderation/verification.
12. Foundations for the later Story Finder and browser extension without
    prematurely implementing them.

## 2.2 Library statuses

Use these initial statuses:

- `READING`
- `COMPLETED`
- `PLAN_TO_READ`
- `ON_HOLD`
- `DROPPED`

A user can have only one active library entry for a given catalogue
title at a time. Enforce this with a database uniqueness constraint on
`(user_id, title_id)`.

## 2.3 Personal progress

Store at least:

- Current/last-read chapter value.
- Optional chapter label as displayed by the source, where needed.
- Last progress update timestamp.
- Date started, if supplied.
- Date completed, if supplied.
- User's status.
- Optional personal rating, when the platform's own rating feature is
  introduced.
- Optional notes only if later explicitly approved.

Do not assume chapter numbers are always simple integers. Some titles
use decimal, special, season, side-story, or non-numeric chapter labels.
Design a representation that can preserve a source label and, where
possible, a normalized sortable value. Avoid destructive parsing.

A user can manually move progress backwards. Do not force progress to
increase monotonically.

## 2.4 Continue Reading

- Show titles whose status is `READING`.
- Sort primarily by the user's most recent progress update.
- Display last recorded chapter and title cover.
- Provide a direct route to the title detail page and progress editor.
- The browser extension in a later phase will read this same list from
  the backend.
- The extension must not create a second authoritative library.

## 2.5 Ratings

Keep rating sources separate:

- MyAnimeList (MAL) score.
- MangaDex community rating, if available and permitted.
- Akashic Records' own user ratings, only if/when that feature is
  approved and implemented.

Never combine or average ratings from different providers into one
score. Different services have different populations, rating scales, and
methodologies. Label each score with its source and, where possible, its
retrieval/update date.

The platform's own rating is a future extension of the data model, not a
mandatory Phase 1 feature unless the owner explicitly brings it into
scope.

## 2.6 Chapter availability

The title page may show chapter availability information by language,
where a permitted source provides it.

Requirements:

- Show all available languages when reliable source data exists.
- Highlight the original language and English.
- Distinguish source-indexed/uploaded chapters from official release
  counts.
- Do not describe MangaDex-indexed chapters as the total official
  chapter count.
- Do not imply that a provider's latest indexed chapter is the latest
  official release.
- Preserve provider/source identity and retrieval date.
- If a provider has no reliable data, show "Unavailable" or omit the
  field; do not fabricate it.
- Chapter availability is metadata only. Do not retrieve chapter page
  images or chapter text.

---

# 3. Data providers, sources, and permitted use

This section is a binding data policy for the project. Re-check provider
documentation and terms at implementation time because APIs and terms
can change.

## 3.1 Initial providers

The initial approved provider research scope is:

1.  **MangaDex API**
2.  **MyAnimeList API v2**

The internal catalogue must remain provider-independent.
Provider-specific fields and identifiers belong in
source-mapping/provenance tables, not as the only identity of a title.

## 3.2 MangaDex

Reference resources:

- API base: `https://api.mangadex.org`
- API documentation: `https://api.mangadex.org/docs/`
- Swagger documentation: `https://api.mangadex.org/docs/swagger.html`
- Public API documentation repository:
  `https://gitlab.com/mangadex-pub/mangadex-api-docs`

Potentially useful endpoints to investigate and verify against current
docs:

- `GET /manga` --- catalogue search/listing.
- `GET /manga/{id}` --- title details.
- `GET /manga/{id}/feed` --- chapter feed metadata, only if needed and
  permitted.
- `GET /manga/{id}/aggregate` --- chapter aggregation, only if needed
  and permitted.
- `GET /statistics/manga/{id}` --- statistics, if available and
  appropriate.

Implementation rules:

- Use the documented public API over HTTPS.
- Basic public catalogue access generally does not require an API key
  or OAuth, but confirm current documentation before implementation.
- Send a clear, identifiable User-Agent as required/recommended by the
  provider.
- Respect current rate limits and request guidance.
- Handle HTTP 429 and retry only with appropriate backoff; do not
  hammer endpoints.
- Request only the fields and relationships needed by the product.
- Do not bulk mirror the entire MangaDex database.
- Do not download, cache, proxy, or display chapter page images or
  chapter text.
- Do not use the API to reconstruct a chapter reader.
- Attribute MangaDex as a source where its data is displayed or used,
  according to current provider requirements.
- Store MangaDex IDs as external identifiers and retain source
  provenance.
- MangaDex chapter availability represents what is indexed on
  MangaDex, not all official releases.
- Use `originalLanguage=ko` as an initial discovery/filtering aid, not
  as definitive proof that every result is a manhwa.
- Review title format, origin, content type, and other available
  metadata before assigning catalogue classifications.
- Contact MangaDex support if a use case is unclear. Do not assume
  undocumented permissions.

## 3.3 MyAnimeList (MAL) API v2

Reference:

- API reference: `https://myanimelist.net/apiconfig/references/api/v2`

Implementation rules:

- Apply for/register an API application and obtain credentials through
  the official process if access is needed.
- Follow the current MAL API terms, rate limits, authentication
  requirements, attribution rules, and data-use restrictions.
- Do not scrape MAL pages as a substitute for its API.
- Request only relevant fields, such as title, alternative titles,
  synopsis, genres, publication information, chapter count, status,
  and score, where available and permitted.
- MAL metadata and scores remain separately attributed to MAL.
- A MAL chapter count is a provider-reported catalogue value; do not
  silently treat it as a live chapter release counter.
- Store MAL IDs as external identifiers.
- Do not store API secrets in frontend code, browser extension
  bundles, GitHub, or public environment files.
- Re-check the current API terms before building a recurring sync or
  persisting data long-term.

## 3.4 ComicK --- research only, not an initial dependency

ComicK is not the selected test website for the extension and is not an
initial catalogue provider.

The project owner may independently investigate ComicK's Catalog API and
ask its support team for written clarification about:

- Whether metadata may be stored in a private/personal project
  database.
- Whether metadata may be reused in a multi-user application.
- Whether bulk collection, caching, or long-term persistence is
  allowed.
- Attribution requirements.
- Whether its Library API or a browser extension integration may be
  used for the intended progress-tracking workflow.
- Whether a user-consented extension may detect only title/chapter
  navigation on its reading website.

Do not integrate ComicK into the core system or depend on its data until
the applicable permissions and terms have been reviewed and the owner
approves the integration.

Relevant documentation to investigate:

- `https://comick.dev/docs`
- `https://api.comick.dev/docs/`

Do not scrape ComicK's website. Publicly documented API access does not,
by itself, establish permission for every storage, redistribution, bulk
collection, or extension use case.

## 3.5 AniList

AniList is not part of the initial provider plan. Its API terms may
restrict use in competing tracking services. Do not integrate AniList
unless the exact intended use is reviewed and explicit permission is
obtained where required.

## 3.6 Other sources

- Do not add new metadata providers without reviewing their API
  documentation, terms, privacy implications, rate limits, and
  data-retention rules.
- Do not use unofficial endpoints, private APIs, reverse-engineered
  endpoints, or scraped HTML as a shortcut.
- A source being publicly reachable does not mean its data is free to
  collect, store, or redistribute.
- Keep a provider approval record in project documentation when a new
  provider is approved.

---

# 4. Data handling and governance

## 4.1 Data categories

Treat data as separate categories:

### A. Catalogue metadata

Examples:

- Main title and alternative titles.
- Synopsis/description.
- Cover reference/URL, where the provider's terms permit display and
  caching rules are followed.
- Author, artist, and other creators.
- Origin country/language.
- Publication status and dates.
- Genres and tags.
- External provider IDs.
- Provider-reported score and chapter count.
- Chapter availability metadata, where permitted.

### B. User-owned data

Examples:

- Account/profile details.
- Library status.
- Last-read chapter.
- Personal start/completion dates.
- Favourites/bookmarks.
- User preferences.
- Private/public library setting.
- Personal statistics derived from the user's own activity.

User-owned data must be isolated by user ID and must not be shared with
catalogue providers unless a later, explicit integration requires it and
the user authorizes it.

### C. Moderation/contribution data

Examples:

- Missing-title suggestions.
- Metadata correction requests.
- Submission author and timestamp.
- Review status.
- Admin decision and reason.

### D. Operational data

Examples:

- Provider sync timestamps.
- Request failures and rate-limit events.
- Audit events for important account/library changes.
- Error logs, without unnecessary personal data.

## 4.2 Provenance

For every provider-sourced record or field where practical, retain:

- Provider name.
- Provider's external ID.
- Source URL or endpoint reference where appropriate.
- Retrieved timestamp.
- Last successfully synchronized timestamp.
- Provider-specific value or mapping.
- Attribution/source label.
- Data status (current, stale, unavailable, disputed, manually
  verified).

Do not overwrite a provider value in a way that destroys its origin.
Where providers disagree, preserve separate source values and define a
clear display precedence.

## 4.3 Normalization

Create a normalized internal title record. Use mapping tables for
provider identifiers.

A title can map to multiple external provider records. Do not assume
provider IDs are interchangeable.

Potential matching signals:

- Normalized title and alternative titles.
- Original language.
- Author/artist.
- Publication year/status.
- Provider metadata.
- Manual admin verification.

Do not automatically merge two titles based only on similar names.
Ambiguous matches should be reviewed.

## 4.4 Data retention and caching

- Cache only what is necessary and permitted by the provider.
- Respect provider-specific cache and refresh rules.
- Do not retain data indefinitely merely because it was once
  accessible.
- Make provider data refreshable and removable where required by
  terms.
- Keep personal library data independent of provider refreshes so a
  provider outage does not erase a user's reading history.
- Do not store chapter images, chapter page content, or scraped reader
  HTML.

## 4.5 Covers and images

- Display cover art only through a provider-approved method and in
  accordance with the relevant provider's terms.
- Do not assume that an image URL may be permanently mirrored or
  redistributed.
- Prefer source-provided image URLs or documented image endpoints
  where permitted.
- Follow attribution and caching restrictions.
- Do not collect character/chapter images for image classification in
  the committed phases.
- Image-based story search is a future optional stretch and requires a
  separate data-rights review.

---

# 5. Functional requirements

## 5.1 Authentication and account management

- Registration, login, logout.
- Secure password hashing if password authentication is used.
- Session/token lifecycle and logout invalidation.
- Password reset flow if email infrastructure is introduced.
- Protected routes and protected backend endpoints.
- User profile.
- Library visibility preference: public or private.
- Default privacy should be conservative; the owner must approve exact
  default behaviour.
- Never expose password hashes, tokens, secrets, or private library
  data in API responses.

## 5.2 Shared catalogue

Each catalogue title should support, where available:

- Internal ID.
- Main/display title.
- Original title.
- Alternative titles and aliases.
- Synopsis.
- Cover reference.
- Authors.
- Artists.
- Other creators, if useful.
- Origin language/country.
- Format/type (manhwa, webtoon, manga, manhua, other/unknown).
- Publication status.
- Publication start/end dates.
- Genres.
- Subgenres.
- Story themes/tags.
- External provider IDs.
- Provider scores, each separately labelled.
- Provider-reported chapter counts, clearly labelled.
- Chapter availability by language, where permitted.
- Created/updated timestamps.

Not every provider will populate every field. Missing information must
remain missing rather than be fabricated.

## 5.3 Search, filters, and sorting

Initial catalogue search should support:

- Main title.
- Alternative titles/aliases.
- Partial text matching.
- Genre.
- Subgenre, where available.
- Story theme/tag.
- Origin language.
- Publication status.
- Format/type.
- Sorting by title and available provider score.
- Pagination.

Do not implement an elaborate search engine before basic catalogue
search works reliably.

## 5.4 Title detail page

Display relevant available information:

- Title and cover.
- Synopsis.
- Authors/artists.
- Genres/subgenres/tags.
- Publication details.
- Original/alternative titles.
- External source IDs or links where appropriate.
- Separate MAL and MangaDex scores, when available.
- Chapter availability by language, with original and English
  highlighted.
- Clear labels explaining what a chapter count represents.
- User's own library status and progress.
- Similar titles based on basic genre/content signals in Phase 1.

Do not show fabricated character lists, release dates, scores, or
official chapter counts.

## 5.5 Personal library management

Users can:

- Add a catalogue title to their library.
- Change status.
- Update progress.
- Change progress backwards.
- Remove a title from their library.
- Mark a title as favourite/bookmarked.
- View their own library filtered by status.
- Set library visibility.

The personal library is separate from the shared catalogue. Removing a
title from a user's library must not delete the shared catalogue title.

## 5.6 Personal statistics

Initial statistics can include:

- Number of titles in each status.
- Total titles tracked.
- Completed titles.
- Currently reading titles.
- Optional total chapter progress only where chapter values are
  comparable and reliable.

Do not add misleading metrics by summing incomparable chapter labels or
counting provider-indexed chapters as chapters personally read.

## 5.7 Recommendations in Phase 1

Start with a transparent, simple content-based approach:

- Use genres and tags from titles in the user's library.
- Recommend catalogue titles with overlapping genres/tags.
- Exclude titles already in the user's library where appropriate.
- Explain the reason, e.g. "Because you read Action and Fantasy
  titles."
- Avoid claiming that this is a sophisticated machine-learning
  recommender.
- Evaluate quality manually with sample users/titles before adding
  complexity.

---

# 6. Story Finder --- mandatory Phase 2

Story Finder is a defining feature and **must be completed after Phase
1**.

## 6.1 User problem

A user remembers a story but has forgotten its title. They may remember
fragments such as:

- The protagonist wants revenge for a family member.
- The protagonist climbs a tower.
- The protagonist regresses or is reincarnated.
- The protagonist becomes unusually powerful.
- The story includes a particular setting, relationship, or conflict.

The user should be able to describe what they remember and receive
candidate manhwa ranked by relevance.

## 6.2 Product behaviour

Story Finder must be a dedicated page, not merely another search filter.

The user can provide:

1.  A free-text description of the story they remember.
2.  Optional structured selections, such as genres, subgenres, themes,
    setting, character relationships, and plot elements.

The system returns likely matches with short explanations of the
matching story elements.

It is a search and ranking feature, not a chatbot. It should not invent
a title or claim certainty when the match is weak.

## 6.3 Search approach

Use a hybrid retrieval design:

- Semantic similarity for natural-language descriptions.
- Keyword/full-text matching for exact phrases and named elements.
- Structured taxonomy filters and ranking boosts.
- A combined ranking strategy.
- Explanations based on actual stored metadata.

Potential implementation:

- PostgreSQL as the primary database.
- `pgvector` for vector similarity.
- Sentence Transformers or an embedding API, selected after comparing
  cost, deployment complexity, latency, and quality.
- PostgreSQL full-text search or another appropriately scoped keyword
  mechanism.
- A single story representation and embedding per title initially.

Do not create multiple embeddings/chunks per title in the first version
without evidence that one representation is insufficient.

## 6.4 Story representation

Each title should have an individual story representation built from
reliable catalogue data, such as:

- Synopsis.
- Main premise.
- Genres.
- Subgenres.
- Themes.
- Setting.
- Protagonist traits/role.
- Major story elements.
- Regression/reincarnation/tower/revenge/martial-arts elements where
  actually supported.
- Character relationships, if reliable data is available.

Each title gets its own embedding. Category-level embeddings alone are
not sufficient because the system must distinguish individual stories.

## 6.5 Taxonomy

Keep these concepts distinct:

- **Genre:** broad content classification, e.g. Action, Fantasy,
  Romance.
- **Subgenre:** more specific genre classification.
- **Story theme/element:** plot concepts such as revenge, regression,
  reincarnation, tower climbing, academy, dungeon, martial arts.
- **Setting:** where the story takes place, if reliably known.
- **Character relationship/role:** e.g. siblings, mentor, rival, guild
  leader, if reliable.

Use many-to-many relationships. A title can have multiple genres and
multiple story themes. Do not force a title into exactly one category.

Example taxonomy (illustrative, not exhaustive):

- Fantasy → Tower, Dungeon, Reincarnation, Regression.
- Action → Revenge, Martial Arts, Battle, War.
- Romance → Slow Burn, Love Triangle, Arranged Marriage.

The taxonomy should be manageable and curated, not a giant uncontrolled
list of near-duplicate tags.

## 6.6 Data quality and explanations

- Do not infer detailed plot elements from title names alone.
- Prefer source synopsis and verified metadata.
- Mark uncertain or manually inferred tags internally so they can be
  reviewed.
- Do not invent character names or plot details.
- Explanations must cite the actual matching stored elements,
  e.g. "Matches: regression, revenge, tower setting."
- If no strong match exists, say so and show lower-confidence results
  as possibilities.
- Build a small manually reviewed evaluation set of example
  descriptions and expected candidate titles.

## 6.7 Phase 2 acceptance criteria

- Dedicated Story Finder page exists.
- Free-text description works.
- Optional structured filters work.
- Each title has an individual story representation/embedding.
- Hybrid semantic + keyword + structured retrieval works.
- Results are ranked.
- Result explanations are grounded in stored metadata.
- Search handles incomplete or imprecise memories.
- Basic tests cover ranking, filters, empty queries, missing synopsis,
  and weak matches.
- No chatbot behaviour is required.

---

# 7. Proposed technical architecture

The stack below is a **proposal, not a final locked decision**. Confirm
it before implementation based on the owner's current skills, project
needs, and deployment constraints.

## 7.1 Proposed stack

- Frontend: React.
- Backend: Node.js with Express.
- Database: PostgreSQL.
- ORM: Prisma, subject to suitability for vector search and migration
  needs.
- Authentication: secure server-managed sessions or carefully
  implemented token-based authentication. Decide before coding; do not
  casually mix approaches.
- Styling: choose a maintainable UI approach before implementation.
- Hosting: Vercel for frontend is an option; backend/database hosting
  must be selected based on compatibility, connection pooling, cost,
  and operational needs.
- Story Finder vector search: PostgreSQL with `pgvector`, if supported
  by the selected database host.
- Browser extension in its later phase: Chrome Manifest V3 and
  JavaScript/TypeScript.
- Version control: Git and GitHub.
- Development: VS Code and Claude Code, with human review and testing.

Do not force Python into the initial backend just because the project
includes semantic search. A separate Python service is optional only if
it provides a clear benefit.

## 7.2 Architectural boundaries

Separate the system into:

1.  Frontend application.
2.  Backend API.
3.  Domain/business logic.
4.  Database/repositories.
5.  External provider adapters/clients.
6.  Data normalization and matching pipeline.
7.  Story Finder retrieval service (Phase 2).
8.  Browser extension (optional later phase).

External providers must not be called directly from arbitrary UI
components. Provider access should be controlled by backend services so
that credentials, rate limits, normalization, caching, and error
handling remain centralized.

## 7.3 Provider adapter pattern

Create a provider-independent internal interface for catalogue
operations.

Conceptual example:

```text
ProviderAdapter
  searchTitles(query, filters)
  getTitle(externalId)
  getTitleStatistics(externalId)   // only if supported and permitted
  getChapterAvailability(externalId) // only if supported and permitted
```

MAL and MangaDex adapters translate provider responses into the internal
model. Provider-specific response formats must not leak throughout the
frontend or core business logic.

## 7.4 Reliability

- Validate all incoming API data.
- Use database transactions for multi-step library updates.
- Add appropriate unique constraints and indexes.
- Handle provider timeouts, rate limits, malformed responses, and
  partial outages.
- Use retries with bounded exponential backoff only where safe.
- Do not let a provider outage break a user's ability to view or edit
  their existing library.
- Add structured server-side logs without recording passwords, access
  tokens, or unnecessary personal data.
- Add health checks and useful error responses.
- Keep migrations in version control.

---

# 8. Conceptual database model

The exact schema must be designed and reviewed before implementation.
The following is the expected conceptual structure, not a command to
create every table immediately.

## 8.1 Core entities

### User

- `id`
- `email` or chosen unique login identifier
- `password_hash` if password authentication is selected
- `display_name`
- `avatar_reference` (optional)
- `library_visibility`
- `created_at`
- `updated_at`

### Title

- `id`
- `main_title`
- `original_title`
- `synopsis`
- `cover_reference`
- `origin_language`
- `origin_country` where supported
- `format_type`
- `publication_status`
- `publication_start_date`
- `publication_end_date`
- `created_at`
- `updated_at`

### AlternativeTitle

- `id`
- `title_id`
- `name`
- `language` (optional)
- `source_id` or provenance reference (optional)

### Creator

- `id`
- `name`
- `creator_type` if appropriate

### TitleCreator

- `title_id`
- `creator_id`
- `role` (author, artist, etc.)

### Genre

- `id`
- `name`
- `description` (optional)

### TitleGenre

- `title_id`
- `genre_id`

### Subgenre

- `id`
- `genre_id`
- `name`

### TitleSubgenre

- `title_id`
- `subgenre_id`

### StoryTheme

- `id`
- `name`
- `description`
- `parent_id` (optional, for taxonomy hierarchy)

### TitleStoryTheme

- `title_id`
- `story_theme_id`
- `confidence` or verification state where appropriate
- `source/provenance` reference where appropriate

### ExternalTitleMapping

- `id`
- `title_id`
- `provider`
- `external_id`
- `external_url` where appropriate
- `last_synced_at`
- `created_at`
- Unique constraint on `(provider, external_id)`

### ProviderTitleData / ProviderStatistic

- `id`
- `title_id`
- `provider`
- `score`
- `score_count` where available
- `reported_chapter_count`
- `reported_status`
- `retrieved_at`
- Provider-specific values only where useful and permitted.

### ChapterAvailability

- `id`
- `title_id`
- `provider`
- `language`
- `indexed_chapter_count` or other source-supported representation
- `latest_indexed_chapter_label`
- `retrieved_at`
- Clear semantics for what the source count means.

### UserLibraryEntry

- `id`
- `user_id`
- `title_id`
- `status`
- `last_read_chapter_label`
- `last_read_chapter_sort_value` (optional; only if safely normalized)
- `started_at`
- `completed_at`
- `last_progress_updated_at`
- `is_favourite`
- `created_at`
- `updated_at`
- Unique constraint on `(user_id, title_id)`

### UserRating (future, if approved)

- `id`
- `user_id`
- `title_id`
- `rating`
- `created_at`
- `updated_at`
- Unique constraint on `(user_id, title_id)`

### TitleSuggestion / MetadataCorrection

- `id`
- `submitted_by_user_id`
- `title_id` (nullable for missing title)
- `suggested_data`
- `reason`
- `review_status`
- `reviewed_by`
- `reviewed_at`
- `created_at`

## 8.2 Future-facing fields/tables

Prepare the schema so that Phase 2 can add:

- Story representation text.
- Embedding vector.
- Embedding model/version.
- Embedding generated timestamp.
- Story metadata quality/verification status.

Do not implement the full vector pipeline during Phase 1 unless it is
needed for a minimal schema migration or an approved preparatory task.

For the browser extension, Phase 1 should provide a stable
library/progress API. Do not build extension-specific tables until the
extension design is approved.

---

# 9. API design expectations

Exact routes and payloads will be finalized during technical design. The
API should be RESTful, validated, documented, and versionable.

Possible route groups:

## Authentication

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`

## Profile

- `GET /api/users/me`
- `PATCH /api/users/me`

## Catalogue

- `GET /api/titles`
- `GET /api/titles/:id`
- `GET /api/titles/:id/availability`
- `GET /api/titles/:id/recommendations`

## Personal library

- `GET /api/me/library`
- `POST /api/me/library`
- `PATCH /api/me/library/:entryId`
- `DELETE /api/me/library/:entryId`
- `GET /api/me/library/continue-reading`
- `GET /api/me/stats`

## Suggestions/moderation

- `POST /api/title-suggestions`
- `GET /api/admin/title-suggestions`
- `PATCH /api/admin/title-suggestions/:id`

Admin routes must be protected by role-based authorization.

## Story Finder (Phase 2)

- `POST /api/story-finder/search`
- Optional taxonomy discovery routes such as
  `GET /api/story-finder/filters`

## API rules

- Validate and sanitize input.
- Enforce authentication and ownership on personal-library routes.
- Never trust a user-supplied `user_id` for ownership; derive identity
  from the authenticated session/token.
- Return consistent status codes and error shapes.
- Paginate catalogue and library lists.
- Avoid exposing provider credentials.
- Document request/response schemas.
- Add rate limits to authentication and expensive search endpoints.
- Do not expose administrative routes to normal users.

---

# 10. Privacy, security, and compliance requirements

These are mandatory engineering requirements, not optional polish.

## 10.1 Account and application security

- Hash passwords using a modern password-hashing algorithm and
  suitable parameters.
- Use HTTPS in deployed environments.
- Store secrets in environment variables or a secrets manager.
- Never commit `.env` files, API keys, OAuth secrets, session secrets,
  or production credentials.
- Provide `.env.example` with placeholder names only.
- Validate input on the server, even if the frontend also validates
  it.
- Use parameterized database access/ORM protections.
- Protect against SQL injection, XSS, CSRF where applicable, broken
  access control, and insecure direct object references.
- Configure secure cookies if cookie-based sessions are used.
- Set appropriate CORS policy; do not use wildcard origins with
  credentials.
- Apply authentication rate limits and safe error messages.
- Keep dependencies updated and review security advisories.
- Avoid logging passwords, tokens, session cookies, or sensitive
  profile data.

## 10.2 User privacy

- Collect only data needed for the product.
- Make library visibility clear to the user.
- Enforce private-library access in the backend, not merely by hiding
  UI.
- Do not expose reading history through public endpoints unless the
  owner has chosen public visibility.
- Do not send personal library/progress data to metadata providers.
- Provide account/data deletion planning before public release.
- Explain what the extension can access and why, if/when it is built.
- Do not collect browsing history unrelated to the supported
  reading-progress feature.

## 10.3 Copyright and content boundaries

- Catalogue metadata and chapter content are different.
- Do not host or redistribute chapter images, page scans, or chapter
  text.
- Do not build a proxy to external chapter content.
- Do not bypass paywalls, access controls, anti-bot systems, or
  provider restrictions.
- Do not scrape reading sites or APIs that prohibit the intended use.
- External links should direct users to the relevant provider/site; do
  not imply affiliation.
- Follow provider attribution, copyright notices, API terms, and
  image-use restrictions.
- A private deployment is not a blanket exemption from third-party
  terms or copyright obligations.

## 10.4 Browser extension privacy and permissions (Phase 4)

When the extension is eventually considered:

- Use Chrome Manifest V3.
- Request the narrowest possible host permissions.
- Prefer optional host permissions and ask the user to grant access to
  the one supported website.
- Explain the exact purpose: detect title/chapter progress for the
  user's library.
- Do not request all-sites access if one website is sufficient.
- Do not inspect unrelated tabs or browsing activity.
- Do not collect chapter text or images.
- Do not bypass website restrictions.
- Do not store website passwords or reuse the user's reading-site
  session.
- Authenticate the extension to Akashic Records using a secure,
  revocable mechanism.
- Protect extension-to-backend requests against replay/duplicate
  events.
- Provide a visible connected/disconnected state and a way to revoke
  access.
- Publish an accurate privacy disclosure if distribution requires it.
- Check the target website's current terms and obtain
  clarification/permission where necessary before enabling automatic
  detection.
- Chrome host permission is not the same as permission from the
  website owner.

---

# 11. Phase-by-phase implementation roadmap

## Phase 0 --- Planning and technical design

**Purpose:** Finalize scope and make implementation decisions before
substantial coding.

Tasks:

- Review this master plan.
- Confirm the stack.
- Confirm authentication approach.
- Confirm deployment approach.
- Design the database ERD.
- Design API contracts.
- Decide how provider sync will work and what is safe to persist.
- Verify current MangaDex and MAL API terms/documentation.
- Define initial catalogue import strategy without bulk mirroring.
- Create GitHub repository and development workflow.
- Establish coding conventions, linting, formatting, testing, and
  environment configuration.

**Exit criteria:**

- Owner approves technical design.
- No unresolved provider-policy assumption is treated as permission.
- Database and API design are ready for Phase 1.

## Phase 1 --- Core Platform (MANDATORY)

**This phase must be completed.**

### 1A. Foundation

- Set up frontend, backend, database, and repository.
- Configure environment variables.
- Add linting, formatting, and basic tests.
- Establish migrations and seed strategy.
- Add a clear README with setup instructions.

### 1B. Authentication and profiles

- Registration/login/logout.
- Secure authentication.
- Protected pages and API routes.
- User profile.
- Public/private library preference.
- Enforce per-user data isolation.

### 1C. Provider integration and catalogue

- Implement MangaDex and MAL adapters only where access and terms
  allow.
- Search/import individual title records or appropriately scoped
  batches.
- Normalize provider data into internal schema.
- Map external IDs.
- Store provenance and sync timestamps.
- Avoid full-database mirroring.
- Handle rate limits and provider outages.
- Add title search and detail pages.

### 1D. Catalogue UX

- Search by title and aliases.
- Filters for genres, subgenres, tags, origin, format, and publication
  status where data exists.
- Sorting and pagination.
- Title details with clearly attributed metadata.
- Separate provider scores.
- Chapter availability by language only when reliable and permitted.
- Clearly distinguish indexed chapter data from official releases.

### 1E. Personal library

- Add/remove title.
- Status management.
- Manual progress tracking.
- Progress can move forwards or backwards.
- Continue Reading dashboard.
- Favourites/bookmarks.
- Library visibility enforcement.

### 1F. Recommendations and stats

- Simple genre/tag-based recommendations.
- Explain recommendation reasons.
- Basic personal statistics with honest metric definitions.

### 1G. Contributions/moderation

- User can suggest a missing title or metadata correction.
- Admin can review, approve, reject, or correct submissions.
- Never let unverified user submissions silently overwrite trusted
  catalogue data.

### 1H. Phase 1 quality

- Unit tests for core business logic.
- Integration tests for authentication, catalogue, and library
  endpoints.
- Ownership/privacy tests.
- Provider adapter tests using mocked responses.
- Manual end-to-end test of registration through adding and updating a
  title.
- Responsive and usable UI.
- Error, empty, and loading states.
- Deployment to a test environment.

### Phase 1 acceptance criteria

Phase 1 is complete only when:

- A user can register and log in.
- Multiple users can use the platform independently.
- User A cannot read or change User B's private library.
- The shared catalogue can be searched and viewed.
- Catalogue records are normalized and have source provenance.
- Provider scores and counts are labelled by source.
- A user can add a title, set status, and update progress.
- Continue Reading displays correct entries.
- Progress persists after logout/login.
- Search, filters, sorting, and title detail pages work.
- Basic recommendations and personal statistics work.
- Missing-title/correction submission and admin review work at the
  agreed scope.
- Core tests pass.
- The deployed application can be demonstrated.
- No chapter hosting or prohibited scraping is present.

## Phase 2 --- Story Finder (MANDATORY)

**This phase must be completed after Phase 1.**

Tasks:

- Review catalogue synopsis and metadata quality.
- Create/curate the genre/subgenre/story-theme taxonomy.
- Add individual story representation per title.
- Select embedding model/provider based on quality, cost, and
  deployment.
- Add `pgvector` or an approved vector retrieval option.
- Generate and store one embedding per title initially.
- Add keyword/full-text retrieval.
- Implement hybrid ranking.
- Add optional structured filters.
- Build a dedicated Story Finder page.
- Show grounded match explanations.
- Add tests and a small reviewed evaluation set.
- Document embedding generation, updates, and model versioning.

### Phase 2 acceptance criteria

- Free-text story description search works.
- Structured optional filters work.
- Search uses title-specific story representations and embeddings.
- Keyword and semantic results are combined.
- Results are ranked sensibly on the evaluation set.
- Explanations refer to actual stored title metadata.
- Weak matches are not presented as certain answers.
- Missing/poor synopsis data is handled gracefully.
- Search latency and embedding costs are measured.
- Tests cover normal, incomplete, ambiguous, and empty queries.

## Phase 3 --- Personal Library Import/Export (OWNER APPROVAL REQUIRED)

**Do not begin Phase 3 unless the owner explicitly gives permission.**

Before starting:

1.  Review the complete plan and current implementation.
2.  Discuss whether scope or design changes are needed.
3.  Update this plan with any agreed changes.
4.  Ask for and receive explicit approval to begin Phase 3.

Potential features, subject to approval:

- Export personal library to CSV.
- Export to JSON.
- Import a previously exported Akashic Records file.
- Validate file structure and version.
- Preview changes before import.
- Resolve duplicate titles and conflicting progress.
- Provide a clear import summary and error report.
- Protect against importing another user's private data.
- Consider compatible imports from other services only after reviewing
  their export format and terms.

Do not silently start import/export implementation just because Phase 1
or 2 is complete.

### Agreed changes (owner, 2026-12-21)

- Owner gave explicit permission to begin Phase 3.
- Import is mainly meant for bringing bookmarks over from other sites, as MyAnimeList's own
  import/export does. First supported source: MyAnimeList's manga list export file (the user's own
  data, so no MyAnimeList API use). Other sites only after their export format and terms are
  reviewed.
- Imports match entries to titles already in the catalogue; they never create titles and never
  guess. Unmatched entries appear in the error report. Existing entries are kept unless the user
  chooses to replace them. A preview always comes first.
- The remaining admin work (a catalogue manager with field verification and conflict resolution)
  is built together with Phase 3. Details: `docs/library-transfer.md`.

## Phase 4 --- Browser Extension (OPTIONAL, NOT AUTOMATIC)

This phase is optional and may be dropped if time, permissions, or
technical conditions do not justify it.

### Agreed concept

Build a multi-title reading companion for Akashic Records.

- The platform's database remains the source of truth.
- The extension authenticates/connects to the user's Akashic Records
  account.
- It fetches the user's Continue Reading list from the backend.
- It displays multiple titles and their last recorded chapter.
- It can associate a supported external reading page with a catalogue
  title.
- It detects title/chapter navigation on at least one external reading
  website, if technically possible and permitted.
- It sends progress updates to Akashic Records.
- It has a manual progress-update fallback.
- It must not require the user to maintain a separate extension-only
  library.
- It must not download or display chapter content.

### Website scope

- Only one supported external reading website is required for the
  first demonstration.
- Do not assume ComicK is the chosen website; it was used as an
  example of the desired reading-list experience, not selected as the
  integration target.
- Choose a website after comparing technical feasibility, page
  structure, terms, and permission.
- Additional sites are future adapters, not initial requirements.
- Do not claim universal compatibility.

### Technical approach

- Chrome Manifest V3.
- Extension popup or side panel.
- Background service worker.
- Content script only on the approved supported domain.
- Site-specific adapter identifies title and chapter from permitted
  page metadata/URL/DOM.
- Core extension logic handles account connection, library display,
  and backend communication.
- Backend validates ownership and progress events.
- Use actual chapter labels, not a blind `chapter + 1` counter.
- Handle refreshes, duplicate events, chapter jumps, backward
  navigation, and title mapping.
- Consider explicit user confirmation when title/chapter detection is
  ambiguous.
- Use narrow/optional host permissions.
- Use secure revocable extension authentication.
- Keep manual updates usable if the site adapter stops working.

### Phase 4 acceptance criteria

- Extension can securely connect to an Akashic Records account.
- It can fetch and display multiple Continue Reading entries.
- User can select/add a title through the platform and see it in the
  extension.
- At least one approved reading website can be detected.
- Actual title and chapter are mapped correctly in tested cases.
- Backend updates the correct user's library entry.
- Refreshes and duplicate navigation do not corrupt progress.
- Manual fallback works.
- Extension does not collect unrelated browsing data or chapter
  content.
- Permissions and privacy behaviour are documented.

### Agreed design decisions (owner, 2026-12-21)

Full design: `docs/extension-design.md`. Documentation: `docs/extension.md`. Phase 4 was
implemented in steps 4A to 4G against a local dummy reading site (`apps/dummy-reader`), with the
owner's approval for each step. No real reading website is supported or assessed yet: that needs
the owner's go-ahead. Chrome has not been verified (Edge is tested automatically). Phase 5 is not
started.

- Authentication: one-time connection code exchanged for revocable device tokens; tokens hashed in
  the database, scoped to library operations, revocable per device, expiring after 90 days of
  inactivity.
- Progress rules: forward jumps of more than 5 chapters need confirmation; every backward change
  needs confirmation; labels that cannot be compared reliably need confirmation rather than a guess.
- The real reading website stays undecided. A configurable dummy reading site (normal, decimal,
  special, unknown, ambiguous cases) is built and fully tested first; a real site is assessed
  (terms, permission, technical compatibility) only afterwards.
- The manual progress fallback is preserved; no chapter text, images or other reading content is
  read or sent; permissions are minimal; Chrome and Edge are supported where possible; the backend
  is the source of truth; unknown titles are never associated and titles are never added to a
  library silently.

## Phase 5 --- Optional visual search

Not committed. Only consider if time, reliable image rights, and
suitable data are available.

Potential concept: a user provides a character/scene image to help
identify a title.

Requirements before implementation:

- Separate copyright/data-rights review.
- Sufficient lawful image dataset.
- Decide whether pretrained image embeddings are appropriate.
- Do not assume we need to train a model from scratch.
- Evaluate whether the feature materially improves title discovery.
- Drop it if data quality or rights make it impractical.

## Optional community expansion

Community features are explicitly outside the committed roadmap.

Do not add comments, forums, follows, messaging, social feeds, or
community moderation as part of Phase 1 or 2. They may be considered as
a separate future project expansion only if the owner requests them.

---

# 12. Data synchronization and catalogue ingestion strategy

## 12.1 Initial ingestion

- Start with targeted title searches and carefully scoped imports.
- Do not bulk mirror entire provider catalogues.
- Use Korean origin language as one discovery filter, then validate
  classification.
- Store only fields needed by the product and allowed by the provider.
- Keep raw provider responses only if retention is allowed and there
  is a clear debugging need; otherwise normalize and discard
  unnecessary payloads.
- Avoid importing duplicate titles.
- Log import source and timestamp.

## 12.2 Matching and deduplication

- First match by provider + external ID.
- Then use normalized title, aliases, language, creators, and
  publication metadata as candidate signals.
- Never merge automatically when confidence is low.
- Provide admin review for ambiguous matches.
- Keep a record of merge decisions so they can be audited/reversed if
  necessary.

## 12.3 Refresh policy

- Refresh only fields that can become stale and whose provider terms
  permit refresh.
- Use a conservative schedule based on provider guidance and actual
  product need.
- Do not poll chapter endpoints continuously.
- Use conditional requests or caching headers if supported.
- Respect 429 responses and provider-specific limits.
- Record the last successful sync, not merely the last attempted sync.
- A failed provider sync must not erase valid prior data or personal
  progress.

---

# 13. Testing and quality strategy

Testing must be part of every phase, not postponed until the end.

## 13.1 Unit tests

Test:

- Status transitions.
- Progress updates, including backwards changes.
- Chapter label parsing/normalization.
- Recommendation ranking.
- Provider response normalization.
- Duplicate title matching.
- Story Finder ranking and explanation generation.

## 13.2 Integration tests

Test:

- Registration/login/logout.
- Protected routes.
- User data isolation.
- Catalogue search and details.
- Add/update/remove library entry.
- Continue Reading.
- Provider failure and rate limiting.
- Story Finder retrieval pipeline.
- Extension progress endpoint when Phase 4 is approved.

## 13.3 End-to-end tests

Test complete user journeys:

- Register → log in → search title → add to library → update chapter →
  revisit dashboard.
- Set library private → verify another account cannot access it.
- Search a remembered story → inspect candidate titles and
  explanations.
- Extension connects → fetches list → detects supported page → updates
  progress (only when Phase 4 is implemented).

## 13.4 Manual QA

Check:

- Desktop and mobile responsive layouts.
- Loading, empty, error, and success states.
- Broken cover images.
- Missing metadata.
- Long and alternative titles.
- Non-integer chapter labels.
- Slow/unavailable provider responses.
- Accessibility basics and keyboard navigation.

---

# 14. Deployment and operations

- Use separate local, test/staging, and production-like environment
  configuration.
- Do not commit secrets.
- Frontend may be deployed on Vercel if appropriate.
- Select backend and PostgreSQL hosting based on compatibility,
  free-tier limits, connection pooling, backups, and current pricing.
- Do not assume a free tier is permanent or sufficient for production.
- Use database migrations.
- Keep a documented backup/export procedure for the project's own
  database.
- Configure production CORS and HTTPS.
- Add a health endpoint.
- Keep deployment instructions in README.
- The initial deployment is for demonstration/testing; it is not
  automatically a commercial production service.
- Before opening registration publicly, review privacy, account
  deletion, security, provider terms, and abuse controls.

---

# 15. GitHub, documentation, and Claude Code workflow

## 15.1 Repository

Suggested repository name: `akashic-records-manhwadb`.

Product display name: **Akashic Records**.

## 15.2 Expected repository documentation

- `README.md` --- product overview, setup, stack, features,
  screenshots, deployment.
- `plan.md` --- this master plan.
- `docs/architecture.md` --- architecture and major decisions.
- `docs/database.md` --- ERD and schema explanation.
- `docs/api.md` --- API routes and payloads.
- `docs/data-sources.md` --- provider sources, terms review,
  attribution, and sync rules.
- `docs/privacy-and-security.md` --- data collection and security
  model.
- `docs/story-finder.md` --- Phase 2 retrieval design.
- `docs/decisions/` --- architecture decision records (ADRs), where
  useful.

## 15.3 Claude Code usage

Claude Code may assist with implementation, refactoring, tests, and
documentation.

Rules:

- Give it one bounded task at a time.
- Ask it to inspect existing code before editing.
- Require a short implementation plan before large changes.
- Require tests for business logic and API behaviour.
- Review every schema migration.
- Review authentication and authorization code carefully.
- Never paste real secrets into prompts or commit them.
- Do not accept large unreviewed rewrites.
- Run the application and tests locally.
- Ask for explanations of unfamiliar code and architecture.
- The owner must be able to explain the database design, API flow,
  provider integration, authorization, and Story Finder pipeline in an
  interview.
- Do not claim to have implemented or understood something that has
  not been tested and reviewed.

---

# 16. Resume and interview positioning

The project should demonstrate engineering ability, not merely feature
count.

Potential areas to highlight once genuinely implemented:

- Multi-user full-stack architecture.
- Provider-independent metadata normalization.
- Third-party API integration with rate-limit handling and provenance.
- Relational database modelling and authorization boundaries.
- Hybrid semantic and keyword retrieval for incomplete story
  descriptions.
- Vector search with PostgreSQL/pgvector.
- Browser extension and progress synchronization, only if completed.
- Automated tests, deployment, and reliability.

Do not claim: - Universal website compatibility. - Official release
counts when only indexed chapter data is known. - AI/ML sophistication
beyond what is actually implemented. - A working browser extension
before it has been tested on a permitted site. - Commercial or
production readiness based only on a demo deployment.

The project is not novel simply because manhwa tracking exists. Its
portfolio value comes from the quality of implementation, coherent
architecture, data handling, Story Finder, and any successfully
completed extension integration.

---

# 17. Risks and mitigations

---

Risk Mitigation

---

Provider terms change Re-check terms before
implementation and periodically;
isolate adapters

Provider API rate limits Conservative requests, caching,
backoff, 429 handling

Duplicate or mismatched titles External ID mapping, normalized
matching, admin review

Missing/poor synopsis data Mark missing; avoid fabricated
story tags; allow verified
enrichment

Chapter counts are misleading Label source and semantics;
distinguish indexed from official

Cover/image rights Follow provider rules; avoid
unauthorized mirroring

Extension prohibited by website Do not enable that adapter; select
another permitted website or retain
manual fallback

Website page structure changes Isolated adapters, tests, graceful
disablement

Progress event duplication Idempotent backend update logic

Users share private library data Backend authorization and privacy
accidentally tests

Scope grows too large Mandatory phase gates and explicit
owner approval

AI-generated code is poorly Review, run, test, and explain each
understood important component
-----------------------------------------------------------------------

---

# 18. Definition of project success

The committed project is successful when:

1.  Phase 1 is completed to its acceptance criteria.
2.  Phase 2 Story Finder is completed to its acceptance criteria.
3.  The owner can run and explain the application.
4.  Data sources and provider limitations are clearly documented.
5.  User data is protected and isolated.
6.  The application does not rely on prohibited scraping or chapter
    hosting.
7.  The project is documented and demonstrable.

Phase 3 and later phases are not required for the committed success
definition. They require separate decisions and may be postponed or
dropped.

---

# 19. Immediate next steps

Do these in order:

1.  Review and approve this plan.
2.  Resolve any requested changes before coding.
3.  Confirm the technical stack and deployment approach.
4.  Verify current MangaDex and MAL API requirements and terms.
5.  Design and review the database ERD.
6.  Design the provider adapter and normalization approach.
7.  Define the Phase 1 API contracts.
8.  Create the repository and project skeleton.
9.  Begin Phase 1 in small, testable milestones.

**Do not start Phase 3 without explicit owner permission after a plan
review.**

**Do not treat Phase 4, Phase 5, or community features as mandatory.**

---

## Final project decision summary

- **Name:** Akashic Records.
- **Repository:** `akashic-records-manhwadb` (suggested).
- **Initial audience:** Multiple independent users, with the owner as
  the first user.
- **Initial content focus:** Korean manhwa/webtoons.
- **Initial metadata providers:** MangaDex and MyAnimeList, subject to
  current terms and API requirements.
- **ComicK:** Research only until explicit permission and owner
  approval; not the selected extension test website.
- **AniList:** Not in the initial plan.
- **Chapter hosting:** Never part of this project.
- **Phase 1:** Core Platform --- mandatory.
- **Phase 2:** Story Finder --- mandatory.
- **Phase 3:** Import/Export --- only after explicit owner permission
  and a plan review/change discussion.
- **Phase 4:** Browser Extension --- optional; multi-title,
  platform-backed, one permitted website initially, manual fallback.
- **Phase 5:** Visual search --- optional stretch.
- **Community:** Separate optional expansion, not committed scope.

**The project owner has final authority over scope, phase transitions,
provider choices, and changes to this plan.**
