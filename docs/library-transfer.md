# Library import and export (Phase 3)

Started on the owner's explicit instruction of 2026-12-21. The owner clarified that import is mainly
for bringing bookmarks over from other sites, the way MyAnimeList's own import/export works.

## What it does

- **Export** (`GET /api/library-transfer/export?format=json|csv`): the signed-in user's own entries
  only. No account data (no user id, email or session information). `Cache-Control: no-store`.
- **Import** (`POST /api/library-transfer/preview`, then `/commit`): three formats.
  - Akashic Records JSON (`format: "akashic-records-library"`, `version: 1`).
  - Akashic Records CSV (columns `title_id,title,mangadex_id,myanimelist_id,status,progress,started_at,completed_at,favourite`).
  - MyAnimeList manga list export (XML; the web page also unpacks the `.xml.gz` MyAnimeList serves).
- **Preview first.** `/preview` changes nothing. `/commit` re-reads the same file on the server and
  applies only the user's per-row choices; the client never sends a plan that the server trusts.

## Rules (and where they are tested)

| Rule | Test |
| --- | --- |
| A file can never write to or reveal another user's library; user ids and emails in a file are ignored | `libraryTransfer.test.ts` "never imports for another user" |
| Export contains only the caller's entries, no account data | "contains only the signed-in user's entries" |
| Nothing is created in the catalogue from a file; unmatched titles are reported, never guessed | "matches by MyAnimeList id, then alias" |
| Ambiguous names and repeated rows are flagged, not guessed | "flags ambiguous names and duplicate rows" |
| Existing entries are kept unless the user chooses to replace them; lower imported progress is flagged | "keeps existing entries by default" |
| Per-row errors do not stop the import and are listed | "reports per-row errors" |
| Wrong file, wrong version, extra fields, missing CSRF, too many rows (2000) | "rejects wrong files", "limits" |
| CSV formulas are neutralised on export and restored on import | "exports CSV and neutralises spreadsheet formulas" |

## Matching

Order: the catalogue `titleId` (Akashic files) -> a stored provider id (`MANGADEX` or `MYANIMELIST`
mapping) -> an exact, case-insensitive match on main title, original title or any alternative
title. One match is used; several are reported as ambiguous; none is reported as unmatched.
Because the catalogue currently comes from MangaDex, MyAnimeList files match mostly by title. A
MyAnimeList id only matches if a title was linked to MyAnimeList (the adapter is built but off until
the owner provides a client id).

## MyAnimeList format

Read: title, `manga_mangadb_id`, `my_status` (Reading, Completed, On-Hold, Dropped, Plan to Read, or
the numeric codes), `my_read_chapters`, `my_start_date`, `my_finish_date`.
Not stored by this app and therefore never imported (the preview lists them): score, comments,
tags, times read, re-read value, volumes read, scanlation group, storage, retail volumes.
MyAnimeList's own export is the user's own data, so importing it does not touch MyAnimeList's API.

**Verification status:** the parser was written from the documented export structure and is covered
by tests on synthetic files. It has **not** yet been run against a real export. Please try one real
file and report anything that does not read correctly. The XML reader is a small tag reader: it
never resolves DOCTYPE, external entities or processing instructions.

## Not included

- Imports from other sites. Each needs its export format and terms reviewed first (plan section for
  Phase 3). Only MyAnimeList's file format is supported so far.
- Creating titles from an import. Unmatched titles can be suggested through the Suggest page.
- An audit log of imports (there is no audit table yet).

## Admin catalogue manager (same change)

`GET/PATCH /api/admin/catalogue`, `POST /api/admin/catalogue/:id/resolve-conflict`, page
`#/admin/catalogue`. Search titles, see sources and verified fields, correct a field (saved fields
become `MANUALLY_VERIFIED`, so syncs keep them), and settle conflicts where a later provider value
differed from a verified one (keep the verified value, or use the provider's).
