-- CreateEnum
CREATE TYPE "end_reason" AS ENUM ('resigned', 'dismissed', 'redundant', 'contract_ended', 'retired', 'other');

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "end_reason" "end_reason",
ADD COLUMN     "end_recorded_at" TIMESTAMPTZ(3),
ADD COLUMN     "end_recorded_by" UUID;

-- A reason for leaving without a last day would outlive an undo.
ALTER TABLE "employees" ADD CONSTRAINT "employees_end_recorded"
  CHECK ("end_date" IS NOT NULL
    OR ("end_reason" IS NULL AND "end_recorded_at" IS NULL AND "end_recorded_by" IS NULL));
