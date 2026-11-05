-- The foreign keys lock employees and approval requests. Fail instead of holding up their writes.
SET lock_timeout = '3s';

-- CreateEnum
CREATE TYPE "timesheet_status" AS ENUM ('draft', 'submitted', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "time_entry_kind" AS ENUM ('work', 'rest_day');

-- CreateTable
CREATE TABLE "timesheets" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "week_start" DATE NOT NULL,
    "week_end" DATE NOT NULL,
    "status" "timesheet_status" NOT NULL DEFAULT 'draft',
    "version" INTEGER NOT NULL DEFAULT 0,
    "submitted_at" TIMESTAMPTZ(3),
    "decided_at" TIMESTAMPTZ(3),
    "approval_request_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "timesheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timesheet_entries" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "timesheet_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "minutes" SMALLINT NOT NULL,
    "kind" "time_entry_kind" NOT NULL,
    "note" TEXT,

    CONSTRAINT "timesheet_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "timesheets_company_id_week_start_id_idx" ON "timesheets"("company_id", "week_start" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "timesheets_company_id_id_key" ON "timesheets"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "timesheets_company_id_employee_id_week_start_key" ON "timesheets"("company_id", "employee_id", "week_start");

-- CreateIndex
CREATE INDEX "timesheet_entries_company_id_timesheet_id_day_idx" ON "timesheet_entries"("company_id", "timesheet_id", "day");

-- AddForeignKey
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_company_id_approval_request_id_fkey" FOREIGN KEY ("company_id", "approval_request_id") REFERENCES "approval_requests"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_company_id_timesheet_id_fkey" FOREIGN KEY ("company_id", "timesheet_id") REFERENCES "timesheets"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A day of someone is in one week only, also after the company has moved the first day of its
-- weeks. Otherwise the same hours could be approved and paid twice.
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_no_overlap"
  EXCLUDE USING gist ("employee_id" WITH =, daterange("week_start", "week_end", '[)') WITH &&);

-- An empty range would slip past the constraint above.
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_week"
  CHECK ("week_end" > "week_start" AND "week_end" - "week_start" <= 7);

-- Payroll pays approved weeks, so each of them has to say who approved it and when. Without its
-- request, a submitted week would wait for ever.
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_state" CHECK (
  ("status" = 'draft') = ("approval_request_id" IS NULL)
  AND ("status" = 'draft') = ("submitted_at" IS NULL)
  AND ("status" IN ('approved', 'rejected')) = ("decided_at" IS NOT NULL)
);

ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_minutes"
  CHECK ("minutes" BETWEEN 1 AND 1440);
