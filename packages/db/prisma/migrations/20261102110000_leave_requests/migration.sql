-- The foreign keys lock employees and the ledger. Fail instead of holding up their writes.
SET lock_timeout = '3s';

-- CreateEnum
CREATE TYPE "leave_request_status" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

-- AlterTable
ALTER TABLE "leave_ledger" ADD COLUMN     "request_id" UUID;

-- CreateTable
CREATE TABLE "leave_requests" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "first_day" DATE NOT NULL,
    "end_day" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "status" "leave_request_status" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status_changed_at" TIMESTAMPTZ(3),

    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leave_requests_company_id_employee_id_first_day_idx" ON "leave_requests"("company_id", "employee_id", "first_day");

-- CreateIndex
CREATE UNIQUE INDEX "leave_requests_company_id_id_key" ON "leave_requests"("company_id", "id");

-- CreateIndex
CREATE INDEX "leave_ledger_company_id_request_id_idx" ON "leave_ledger"("company_id", "request_id");

-- AddForeignKey
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_company_id_request_id_fkey" FOREIGN KEY ("company_id", "request_id") REFERENCES "leave_requests"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_company_id_type_id_fkey" FOREIGN KEY ("company_id", "type_id") REFERENCES "leave_types"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_days"
  CHECK ("first_day" < "end_day" AND "minutes" >= 0);
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_status_changed"
  CHECK (("status" = 'pending') = ("status_changed_at" IS NULL));

-- Without the request, nobody could tell which hold a release gives back.
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_request"
  CHECK (("kind" IN ('hold', 'use', 'release')) = ("request_id" IS NOT NULL));
