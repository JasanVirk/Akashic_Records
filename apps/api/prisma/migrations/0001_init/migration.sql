-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'ADMIN');

-- CreateEnum
CREATE TYPE "LibraryVisibility" AS ENUM ('PRIVATE', 'PUBLIC');

-- CreateEnum
CREATE TYPE "LibraryStatus" AS ENUM ('READING', 'COMPLETED', 'PLAN_TO_READ', 'ON_HOLD', 'DROPPED');

-- CreateEnum
CREATE TYPE "FormatType" AS ENUM ('MANHWA', 'WEBTOON', 'MANGA', 'MANHUA', 'OTHER', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "PublicationStatus" AS ENUM ('ONGOING', 'COMPLETED', 'HIATUS', 'CANCELLED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "Provider" AS ENUM ('MANGADEX', 'MYANIMELIST');

-- CreateEnum
CREATE TYPE "DataStatus" AS ENUM ('CURRENT', 'STALE', 'UNAVAILABLE', 'DISPUTED', 'MANUALLY_VERIFIED');

-- CreateEnum
CREATE TYPE "CreatorRole" AS ENUM ('AUTHOR', 'ARTIST', 'OTHER');

-- CreateEnum
CREATE TYPE "StoryQuality" AS ENUM ('MISSING', 'PROVIDER', 'INFERRED', 'VERIFIED');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "SuggestionType" AS ENUM ('MISSING_TITLE', 'METADATA_CORRECTION');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "avatar_reference" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "library_visibility" "LibraryVisibility" NOT NULL DEFAULT 'PRIVATE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "csrf_token_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "titles" (
    "id" TEXT NOT NULL,
    "main_title" TEXT NOT NULL,
    "original_title" TEXT,
    "synopsis" TEXT,
    "cover_reference" TEXT,
    "origin_language" TEXT,
    "origin_country" TEXT,
    "format_type" "FormatType" NOT NULL DEFAULT 'UNKNOWN',
    "publication_status" "PublicationStatus" NOT NULL DEFAULT 'UNKNOWN',
    "publication_start_date" TIMESTAMP(3),
    "publication_end_date" TIMESTAMP(3),
    "story_description" TEXT,
    "story_quality" "StoryQuality" NOT NULL DEFAULT 'MISSING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "titles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alternative_titles" (
    "id" TEXT NOT NULL,
    "title_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "language" TEXT,
    "provider" "Provider",

    CONSTRAINT "alternative_titles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "creators" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "creators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "title_creators" (
    "title_id" TEXT NOT NULL,
    "creator_id" TEXT NOT NULL,
    "role" "CreatorRole" NOT NULL,

    CONSTRAINT "title_creators_pkey" PRIMARY KEY ("title_id","creator_id","role")
);

-- CreateTable
CREATE TABLE "genres" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,

    CONSTRAINT "genres_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "title_genres" (
    "title_id" TEXT NOT NULL,
    "genre_id" TEXT NOT NULL,

    CONSTRAINT "title_genres_pkey" PRIMARY KEY ("title_id","genre_id")
);

-- CreateTable
CREATE TABLE "subgenres" (
    "id" TEXT NOT NULL,
    "genre_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "subgenres_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "title_subgenres" (
    "title_id" TEXT NOT NULL,
    "subgenre_id" TEXT NOT NULL,

    CONSTRAINT "title_subgenres_pkey" PRIMARY KEY ("title_id","subgenre_id")
);

-- CreateTable
CREATE TABLE "story_themes" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "parent_id" TEXT,

    CONSTRAINT "story_themes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "title_story_themes" (
    "title_id" TEXT NOT NULL,
    "story_theme_id" TEXT NOT NULL,
    "quality" "StoryQuality" NOT NULL DEFAULT 'PROVIDER',
    "provider" "Provider",

    CONSTRAINT "title_story_themes_pkey" PRIMARY KEY ("title_id","story_theme_id")
);

-- CreateTable
CREATE TABLE "external_title_mappings" (
    "id" TEXT NOT NULL,
    "title_id" TEXT NOT NULL,
    "provider" "Provider" NOT NULL,
    "external_id" TEXT NOT NULL,
    "external_url" TEXT,
    "last_synced_at" TIMESTAMP(3),
    "last_attempt_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "external_title_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_title_data" (
    "id" TEXT NOT NULL,
    "title_id" TEXT NOT NULL,
    "provider" "Provider" NOT NULL,
    "score" DECIMAL(5,2),
    "score_count" INTEGER,
    "reported_chapter_count" INTEGER,
    "reported_status" TEXT,
    "status" "DataStatus" NOT NULL DEFAULT 'CURRENT',
    "retrieved_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "provider_title_data_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chapter_availability" (
    "id" TEXT NOT NULL,
    "title_id" TEXT NOT NULL,
    "provider" "Provider" NOT NULL,
    "language" TEXT NOT NULL,
    "indexed_chapter_count" INTEGER,
    "latest_indexed_chapter_label" TEXT,
    "retrieved_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chapter_availability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "title_field_states" (
    "id" TEXT NOT NULL,
    "title_id" TEXT NOT NULL,
    "field_name" TEXT NOT NULL,
    "provider" "Provider",
    "status" "DataStatus" NOT NULL DEFAULT 'CURRENT',
    "verified_by_user_id" TEXT,
    "verified_at" TIMESTAMP(3),
    "note" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "title_field_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_library_entries" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "title_id" TEXT NOT NULL,
    "status" "LibraryStatus" NOT NULL,
    "last_read_chapter_label" TEXT,
    "last_read_chapter_sort_value" DECIMAL(10,3),
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "last_progress_updated_at" TIMESTAMP(3),
    "is_favourite" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_library_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "title_suggestions" (
    "id" TEXT NOT NULL,
    "type" "SuggestionType" NOT NULL,
    "submitted_by_user_id" TEXT NOT NULL,
    "title_id" TEXT,
    "suggested_data" JSONB NOT NULL,
    "reason" TEXT,
    "review_status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "reviewed_by_user_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "decision_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "title_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE INDEX "titles_main_title_idx" ON "titles"("main_title");

-- CreateIndex
CREATE INDEX "titles_origin_language_idx" ON "titles"("origin_language");

-- CreateIndex
CREATE INDEX "titles_format_type_idx" ON "titles"("format_type");

-- CreateIndex
CREATE INDEX "titles_publication_status_idx" ON "titles"("publication_status");

-- CreateIndex
CREATE INDEX "alternative_titles_name_idx" ON "alternative_titles"("name");

-- CreateIndex
CREATE UNIQUE INDEX "alternative_titles_title_id_name_language_key" ON "alternative_titles"("title_id", "name", "language");

-- CreateIndex
CREATE INDEX "creators_name_idx" ON "creators"("name");

-- CreateIndex
CREATE UNIQUE INDEX "genres_name_key" ON "genres"("name");

-- CreateIndex
CREATE INDEX "title_genres_genre_id_idx" ON "title_genres"("genre_id");

-- CreateIndex
CREATE UNIQUE INDEX "subgenres_genre_id_name_key" ON "subgenres"("genre_id", "name");

-- CreateIndex
CREATE INDEX "title_subgenres_subgenre_id_idx" ON "title_subgenres"("subgenre_id");

-- CreateIndex
CREATE UNIQUE INDEX "story_themes_name_key" ON "story_themes"("name");

-- CreateIndex
CREATE INDEX "title_story_themes_story_theme_id_idx" ON "title_story_themes"("story_theme_id");

-- CreateIndex
CREATE UNIQUE INDEX "external_title_mappings_provider_external_id_key" ON "external_title_mappings"("provider", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "external_title_mappings_title_id_provider_key" ON "external_title_mappings"("title_id", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "provider_title_data_title_id_provider_key" ON "provider_title_data"("title_id", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "chapter_availability_title_id_provider_language_key" ON "chapter_availability"("title_id", "provider", "language");

-- CreateIndex
CREATE UNIQUE INDEX "title_field_states_title_id_field_name_key" ON "title_field_states"("title_id", "field_name");

-- CreateIndex
CREATE INDEX "user_library_entries_user_id_status_idx" ON "user_library_entries"("user_id", "status");

-- CreateIndex
CREATE INDEX "user_library_entries_user_id_last_progress_updated_at_idx" ON "user_library_entries"("user_id", "last_progress_updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "user_library_entries_user_id_title_id_key" ON "user_library_entries"("user_id", "title_id");

-- CreateIndex
CREATE INDEX "title_suggestions_review_status_idx" ON "title_suggestions"("review_status");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alternative_titles" ADD CONSTRAINT "alternative_titles_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_creators" ADD CONSTRAINT "title_creators_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_creators" ADD CONSTRAINT "title_creators_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_genres" ADD CONSTRAINT "title_genres_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_genres" ADD CONSTRAINT "title_genres_genre_id_fkey" FOREIGN KEY ("genre_id") REFERENCES "genres"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subgenres" ADD CONSTRAINT "subgenres_genre_id_fkey" FOREIGN KEY ("genre_id") REFERENCES "genres"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_subgenres" ADD CONSTRAINT "title_subgenres_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_subgenres" ADD CONSTRAINT "title_subgenres_subgenre_id_fkey" FOREIGN KEY ("subgenre_id") REFERENCES "subgenres"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "story_themes" ADD CONSTRAINT "story_themes_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "story_themes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_story_themes" ADD CONSTRAINT "title_story_themes_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_story_themes" ADD CONSTRAINT "title_story_themes_story_theme_id_fkey" FOREIGN KEY ("story_theme_id") REFERENCES "story_themes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_title_mappings" ADD CONSTRAINT "external_title_mappings_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_title_data" ADD CONSTRAINT "provider_title_data_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chapter_availability" ADD CONSTRAINT "chapter_availability_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_field_states" ADD CONSTRAINT "title_field_states_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_library_entries" ADD CONSTRAINT "user_library_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_library_entries" ADD CONSTRAINT "user_library_entries_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_suggestions" ADD CONSTRAINT "title_suggestions_submitted_by_user_id_fkey" FOREIGN KEY ("submitted_by_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_suggestions" ADD CONSTRAINT "title_suggestions_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_suggestions" ADD CONSTRAINT "title_suggestions_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

