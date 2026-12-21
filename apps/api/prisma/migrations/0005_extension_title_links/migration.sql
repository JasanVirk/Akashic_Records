-- CreateTable
CREATE TABLE "extension_title_links" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "source_title_key" TEXT NOT NULL,
    "title_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "extension_title_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "extension_title_links_user_id_source_source_title_key_key" ON "extension_title_links"("user_id", "source", "source_title_key");

-- CreateIndex
CREATE INDEX "extension_title_links_title_id_idx" ON "extension_title_links"("title_id");

-- AddForeignKey
ALTER TABLE "extension_title_links" ADD CONSTRAINT "extension_title_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extension_title_links" ADD CONSTRAINT "extension_title_links_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
