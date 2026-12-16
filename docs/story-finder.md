# Story Finder (Phase 2)

A dedicated page (`#/story-finder`) where a user describes a half-remembered story and gets ranked candidate titles, each with an explanation taken from stored data. It is a search and ranking feature, not a chatbot: nothing is generated, and weak matches are labelled as weak.

## Status

| Part                                                                       | State                                                                                           |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Schema, representation, indexing, hybrid search, explanations, page, tests | built                                                                                           |
| Real embedding model run on real titles (quality, latency)                 | **not yet measured**: the model has not been downloaded here, and the catalogue is nearly empty |
| Reviewed evaluation set on real titles                                     | **owner to provide titles**; tooling and a format example are in place                          |
| Confidence thresholds                                                      | starting values only; must be calibrated on the real evaluation set                             |

## Design

- **One representation and one embedding per title** (`titles.story_representation`, `titles.embedding vector(384)`). No chunking.
- **Representation** (`src/storyFinder/representation.ts`) is built only from stored data: genres, subgenres, story themes, and the story text (an admin-reviewed `storyDescription` wins over the provider synopsis). **The title's name is not included**, so no plot is inferred from a name and searches do not just match titles. A title with tags but no synopsis is still represented by its tags and flagged as limited data. A title with neither has no representation and is not searchable.
- **Embedding model:** `Xenova/all-MiniLM-L6-v2` (384 dimensions), run locally inside the API through `@huggingface/transformers`. Chosen for no per-call cost, no API key, and no synopsis data leaving the machine. The first use downloads the model files once (**about 87 MB on disk**, measured) into `node_modules/@huggingface/transformers/.cache`, so a fresh install downloads them again. Embedding cost is therefore zero; the cost is CPU time and memory on the server.
- **Hybrid retrieval** (`src/storyFinder/search.ts`):
  1. Optional structured filters restrict candidates (hard filters). Within a group (genres, subgenres, story elements) any selected value matches; every group used must match. Format and status are exact.
  2. Semantic: cosine similarity between the description and title embeddings (pgvector, HNSW index), top 50.
  3. Keyword: PostgreSQL full-text search over the representation, matching **any** meaningful word so imprecise memories still hit, top 50.
  4. The two ranked lists are fused with reciprocal rank fusion (k = 60), plus a small boost per selected facet a title matches.
- **Confidence** (not a probability): `STRONG` needs semantic similarity above the strong threshold **and** a keyword/tag/facet corroboration **and** real story text. `POSSIBLE` is a moderate similarity or any keyword/tag hit. `WEAK` is everything else. Titles without story text never exceed `POSSIBLE`. Without semantic search (model off or failing) nothing is ever `STRONG`. Filter-only searches are `POSSIBLE` and say that a description is needed to rank.
- **Explanations** are computed from stored data: selected facets the title has, the title's tags that the description mentions (stem-aware), words from the description that appear in its story text, the measured similarity score, and a note when there is no synopsis. Nothing is invented; if no specific evidence exists the line says the similarity is weak.
- **Honest notices:** no strong match, no results, keyword-only fallback, and coverage (`searched N of M titles`).
- **Fallback:** if the model is disabled (`STORY_FINDER_EMBEDDINGS=off`), cannot load, or fails, search continues with keywords and filters and says so.
- **Abuse limits:** the search is public but rate-limited (30 per minute per client), input is strictly validated, and all text reaches SQL only as bound parameters (the keyword query is built from sanitized word tokens).

## Taxonomy

Genres, subgenres and story themes are separate, many-to-many concepts (plan §6.5). `npm run taxonomy:seed -w @akashic/api` adds a small curated starting list (16 genres, 11 subgenres, 24 themes). It is idempotent, never edits or deletes, and uses the same name normalizer as provider imports, so imported tags and curated tags are the same rows. Extend the lists in `scripts/seed-taxonomy.ts` deliberately; do not grow an uncontrolled tag list. Tags that were inferred rather than sourced should use `StoryQuality = INFERRED` so they can be reviewed.

## Generating and updating embeddings

```powershell
npm run taxonomy:seed -w @akashic/api    # once, or after editing the curated list
npm run story:index -w @akashic/api      # rebuild representations, then embed what is missing
```

- `story:index` first rebuilds every title's representation from current data. If a representation's text changed, its old embedding is **cleared immediately**, so an embedding never describes outdated text. It then embeds every title that has a representation but no embedding **from the current model**, in batches, and prints the elapsed time and ms per title.
- Run it after provider imports, after approving suggestions that change a synopsis or tags, and after editing the taxonomy. It is a manual step on purpose; there is no background job.
- **Model versioning:** every embedding stores `embedding_model`. Search only compares against embeddings from the running model, and `story:index` re-embeds everything whose model differs. Changing to a model with a **different dimension** needs a new migration for the `vector(N)` column and the HNSW index, then a full re-embed. The column is `vector(384)` today.
- Prisma does not understand the HNSW index, so `prisma migrate dev` will propose dropping it. Never accept that; write migrations by hand for vector changes.

## Evaluation (to do with real titles)

1. Import and index real titles, then copy `apps/api/eval/cases.example.json` to `eval/cases.json`.
2. Write cases: a remembered description, optional filters, and the expected title(s). Include vague memories and at least a few "no such story" cases (`"expected": []`).
3. `npm run story:eval -w @akashic/api` prints hit@1, hit@5, MRR, how often a strong match is wrongly claimed, and search latency (median, p95, max).
4. Adjust `DEFAULT_THRESHOLDS` in `src/storyFinder/search.ts` so strong matches are right and no-answer cases never claim one, and record the numbers here.

The automated tests use a deterministic word-hashing stand-in for the model. They verify ranking logic, filters, fusion, explanations, confidence rules, empty and invalid queries, missing synopsis, weak matches and fallbacks. They do **not** show real-world semantic quality.

## Costs and latency

- Embedding cost: none (local model). Query cost: one embedding plus two indexed queries.
- See "Measured results" below.

## Measured results (2026-12-16, this Windows dev machine, CPU only)

Small fictional set (5 to 6 titles), so this shows the pipeline works and gives rough numbers; it is **not** evidence of quality on real titles.

| Measure                                                     | Result                                                                                 |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| First use: download + load model + first embed              | 8.4 s (one time)                                                                       |
| Model files on disk                                         | about 87 MB                                                                            |
| Process memory with the model loaded                        | about 330 MB                                                                           |
| Embedding titles                                            | 4 ms per title in a batch (indexing 5 titles end to end: 0.74 s including model start) |
| Embedding one query                                         | median 3 ms                                                                            |
| Full search (embed + vector + keyword + explanations), warm | 11 to 35 ms                                                                            |
| Embedding cost                                              | none (local model)                                                                     |

Similarity ranges seen with the current thresholds (strong 0.50, possible 0.30): correct titles scored 0.46 to 0.71, a paraphrased memory 0.35 to 0.50, unrelated titles up to 0.33, and a description with no matching story at most 0.13. All six test descriptions ranked the intended title first. The thresholds were left unchanged; with so few titles they are still uncalibrated.

One finding fixed on the way: a borderline 0.50 match was labelled strong because a single generic word ("becomes") appeared in its synopsis. A strong match now needs a described tag, a selected filter, or at least two of the user's words in the story text, and a test covers it.

## Known limits

- Quality depends on catalogue synopsis quality; titles without synopsis are only found through tags.
- Character names and rare proper nouns are matched only if they appear in stored story text.
- The starting thresholds are unverified on real data.
- Candidate filtering is capped at 5,000 titles per request, ample for this project's scale.
