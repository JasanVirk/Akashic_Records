# Data sources

Providers approved for research: **MangaDex API** and **MyAnimeList API v2** only (plan §3). ComicK is research-only; AniList is excluded.

| Provider    | Status                      | Terms re-verified at implementation?                                             |
| ----------- | --------------------------- | -------------------------------------------------------------------------------- |
| MangaDex    | Approved, adapter not built | **No** — must check docs, rate limits, attribution and cover rules before coding |
| MyAnimeList | Approved, adapter not built | **No** — requires API app registration and terms review                          |

## Rules in force

- No scraping, no chapter images/text, no bulk mirroring; targeted imports only.
- Each provider's scores/counts are stored and shown separately and labelled by source; never averaged.
- MangaDex chapter counts are "indexed on MangaDex", not official release counts.
- Sync rules and the manual-verification reconciliation rule: see [architecture.md](architecture.md).
- Secrets (MAL client secret) stay on the backend in environment variables.
