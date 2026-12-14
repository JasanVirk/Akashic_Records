-- AlterTable
ALTER TABLE "title_field_states" ADD COLUMN     "conflict_at" TIMESTAMP(3),
ADD COLUMN     "conflict_provider" "Provider",
ADD COLUMN     "conflict_value" JSONB;
