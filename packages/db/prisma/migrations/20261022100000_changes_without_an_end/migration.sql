-- AlterTable
ALTER TABLE "compensation_records" ADD COLUMN     "ends_with_employment" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "job_assignments" ADD COLUMN     "ends_with_employment" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "manager_assignments" ADD COLUMN     "ends_with_employment" BOOLEAN NOT NULL DEFAULT false;
