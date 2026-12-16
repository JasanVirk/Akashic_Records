-- Phase 2: Story Finder. One story representation and one embedding per title.
-- The vector dimension (384) matches the chosen local model (all-MiniLM-L6-v2). Changing the model
-- to one with a different dimension needs a new migration plus a full re-embed (docs/story-finder.md).
CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE "titles"
  ADD COLUMN "story_representation" TEXT,
  ADD COLUMN "story_representation_hash" TEXT,
  ADD COLUMN "embedding" vector(384),
  ADD COLUMN "embedding_model" TEXT,
  ADD COLUMN "embedding_generated_at" TIMESTAMP(3);

-- Keyword retrieval: full-text index over the stored representation (English config).
CREATE INDEX "titles_story_fts_idx"
  ON "titles" USING GIN (to_tsvector('english', coalesce("story_representation", '')));

-- Semantic retrieval: approximate nearest neighbour by cosine distance.
CREATE INDEX "titles_embedding_hnsw_idx"
  ON "titles" USING hnsw ("embedding" vector_cosine_ops);
