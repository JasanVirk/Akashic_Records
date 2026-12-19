# Data sources

Providers approved for research: **MangaDex API** and **MyAnimeList API v2** only (plan §3). ComicK is research-only; AniList is excluded.

Terms were reviewed on **2026-12-14** (see "Verification notes"). Re-check before any release; they can change.

## MangaDex (verified from the public docs repo `mangadex-pub/mangadex-api-docs`)

| Topic             | Finding                                                                                                                                                        | How we comply                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Acceptable use    | Free for projects that (1) **credit MangaDex**, (2) credit scanlation groups if chapters are readable, (3) **run no ads or paid services**. Donations allowed. | Credit shown wherever MangaDex data appears. No ads/paid features. We never offer chapter reading.   |
| Headers           | `User-Agent` **required and not spoofed**. A `Via` header is **not allowed**.                                                                                  | Identifiable UA from `PROVIDER_USER_AGENT`; no proxies adding `Via`.                                 |
| Rate limit        | About **5 requests/second per IP**, global. HTTP 429 when exceeded; continuing while 429 triggers a temporary **403 IP ban**, then silent drops.               | Client spaces requests (4/s max), backs off on 429 (honours `Retry-After`), **never retries a 403**. |
| Abusive patterns  | Doing many requests where one would do gets throttled.                                                                                                         | Targeted imports only; `includes[]` expansion instead of per-item calls.                             |
| CORS / hotlinking | No CORS for other sites; **images hotlinked from their domains return a wrong image; you MUST proxy**.                                                         | Only the backend calls the API. **Covers go through our proxy (see Cover-source policy).**           |
| Covers            | `https://uploads.mangadex.org/covers/{mangaId}/{fileName}` (+ `.256.jpg` / `.512.jpg` thumbnails).                                                             | We store a provider reference (`mangadex:{mangaId}/{fileName}`), not a hotlink URL.                  |
| Statistics        | `GET /statistics/manga/{id}` gives `rating.average`, `rating.bayesian` (1–10) and `follows`. No vote count is documented.                                      | Store average as the MangaDex score; `scoreCount` stays empty.                                       |
| Search            | `GET /manga` with `title`, `originalLanguage[]`, `includes[]`, `contentRating[]`, `limit`/`offset`; sensitive content hidden by default.                       | `originalLanguage[]=ko`, content rating limited to `safe`/`suggestive`.                              |

MangaDex chapter counts mean "indexed on MangaDex", never official release counts.

## MyAnimeList API v2 (verified from the API reference and the API License and Developer Agreement, last modified 2019-08-08)

| Topic              | Finding                                                                                                                                                                                                                   | How we comply                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Auth for catalogue | `X-MAL-CLIENT-ID` header works when no user login is needed. A Client ID must be obtained through registration, must not be shared, and can be revoked.                                                                   | `MAL_CLIENT_ID` in backend env only. **Needs registration by the owner.**                       |
| Endpoints          | `GET /v2/manga?q=&limit<=100&fields=`, `GET /v2/manga/{id}?fields=` (fields include alternative_titles, synopsis, mean, num_scoring_users, genres, status, num_chapters, authors{...}, start_date, end_date, media_type). | Request only needed fields.                                                                     |
| Rate limits        | Not published. Agreement says no "unreasonable burden"; 403 means DoS detected.                                                                                                                                           | Conservative 1 request/second, bounded backoff, no retry on 403.                                |
| Scraping           | **Forbidden**; content only through the API.                                                                                                                                                                              | API only.                                                                                       |
| Commercial use     | Commercial apps need written authorization. Non-commercial (free, personal/open-source) is allowed.                                                                                                                       | This project is non-commercial. Any monetisation needs MAL's written permission.                |
| Content handling   | Must not **alter** MAL content or API data without written authorization; delete/modify MAL content within 24h on request; no storing MAL users' personal data/posts.                                                     | Raw provider values stored unmodified per provider; we only store catalogue data, no user data. |
| Review/attribution | Must notify MAL at release and allow review; use MAL marks only to attribute.                                                                                                                                             | Release checklist item. Attribute "MyAnimeList" wherever MAL data appears.                      |
| Combining services | §3(a)(vii) forbids combining the API with other services "not expressly authorized by Company in writing". Wording is broad.                                                                                              | **Open owner decision (below).**                                                                |

## Open owner decisions (not assumed)

1. ~~Covers~~ — **decided by the owner**; see "Cover-source policy" below.
2. **MAL combined with MangaDex.** The MAL agreement may restrict mixing its data with other services. Safer options: keep MAL data strictly separate and labelled (score and chapter count only), or ask MAL support for written confirmation before using MAL data at all. Until decided, the MAL adapter is built and tested but **not enabled** unless `MAL_CLIENT_ID` is configured.
3. **MAL registration** is the owner's action (agreement requires the owner to accept it).

## Cover-source policy (owner decision)

- **MangaDex covers only**, served through our Express proxy: `GET /api/covers/:titleId?size=256|512` (256 for catalogue cards, 512 for detail pages; default 256). The React app never hotlinks MangaDex.
- **No client-supplied URLs.** The client sends a title id and a size. The upstream URL is built from the title's stored MangaDex external id plus a validated cover filename taken from the stored `mangadex:{id}/{fileName}` reference, which must match the title's own MangaDex mapping. The built URL is re-checked to be `https://uploads.mangadex.org/covers/...`. Redirects are not followed. This prevents SSRF and an open proxy.
- **Streamed, not mirrored.** Bytes are held in memory only for the request (bounded: 2 MB, 20 s timeout, at most 6 upstream fetches at once) and sent to the client. Nothing is written to disk or kept in a server cache. Responses carry `Cache-Control: no-store`; short-lived caching (server or browser) will be added only after MangaDex's rules on it are verified.
- **Placeholder.** Unknown title, no cover, invalid reference, missing image, upstream error, timeout or oversized response all return a locally generated SVG placeholder (HTTP 200, `X-Cover-Fallback: <reason>`), never an upstream body.
- **Not proxied:** chapter pages and chapter images. The proxy has no route for them.
- **MAL covers:** not displayed and not handled here. They stay out until MAL's API licence and image-use conditions are reviewed.
- **Attribution:** the catalogue UI (Phase 1D) must show the source of each cover and metadata ("MangaDex") alongside labelled provider scores. MangaDex must be credited, with no ads or paid services (see above).

## Catalogue content policy and imports (owner decisions)

- **Content:** only titles MangaDex rates **safe**, and never titles tagged **Sexual Violence, Gore or Incest**. Applied in the adapter (sent to MangaDex and re-checked on every returned record) for both the curated import and admin search.
- **Curated starter import:** `npm run import:top-korean -w @akashic/api` imports the top 100 Korean-origin titles by MangaDex rating (its Bayesian average) under the policy above; `-- --dry` lists without writing, `-- --limit N` changes the size (max 300). It is a bounded, one-off import, not a mirror. Similar-looking existing titles are skipped and reported, never merged automatically. Run on 2026-12-19: 99 created, 1 skipped ("Fight Class 3" vs "Fight Class 3 (Webtoon Version)"). After importing, run `npm run story:index -w @akashic/api`.
- **Admin Import page** (`#/admin/import`, admin only): search MangaDex one title at a time, import it, resolve a "similar title exists" prompt by linking or creating separately, refresh an already-imported title, and update the Story Finder index.
- **Main title choice:** the English name is preferred as the main title when MangaDex has one anywhere (many Korean titles only have a romanized main title); the other names are kept as aliases.

## Verification notes

- **MangaDex live check (2026-12-19):** the API became reachable from this network. A real record, the curated import (100 records) and admin searches all parsed correctly with the existing adapter, and the cover URL pattern `.../covers/{id}/{file}.256.jpg` / `.512.jpg` returns JPEGs. Earlier synthetic fixtures were consistent with the real shapes.
- **Cover speed:** from the owner's current network, MangaDex's image host took about 1.4 to 8 s per cover even one at a time. MangaDex notes that on a VPN, proxy or shared network other users can affect your allowance. The proxy therefore limits upstream fetches to 6 at once and waits up to 20 s per cover; a full catalogue page of 20 covers can take about 25 s and a few may fall back to the placeholder.
- **Caching:** MangaDex's published limitations page does not say whether cached or temporarily stored cover images are allowed or forbidden (it only requires proxying and warns that it is a non-profit with limited infrastructure). Caching therefore stays **off** until the owner decides. Options: browser-only caching (`Cache-Control: private`, e.g. one hour), a short in-memory server cache, or none.
- MAL response shapes follow the reference's requested field list; no response samples are published, so the parser is lenient there. MAL has not been run (needs the owner's client id).

## Rules in force

- No scraping, no chapter images/text, no bulk mirroring; targeted, admin-triggered imports only.
- Each provider's scores/counts are stored and shown separately and labelled by source; never averaged.
- Sync rules and the manual-verification reconciliation rule: see [architecture.md](architecture.md).
- Secrets (MAL client id/secret) stay on the backend in environment variables.
