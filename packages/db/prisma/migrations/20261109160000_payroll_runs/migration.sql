-- The foreign keys lock employees, users and periods. Fail instead of holding up their writes.
SET lock_timeout = '3s';

-- CreateEnum
CREATE TYPE "payroll_run_kind" AS ENUM ('regular', 'correction');

-- CreateEnum
CREATE TYPE "payroll_run_status" AS ENUM ('draft', 'calculating', 'calculation_failed', 'preview', 'approved', 'finalising', 'finalise_failed', 'finalised', 'cancelled');

-- CreateEnum
CREATE TYPE "payroll_batch_status" AS ENUM ('waiting', 'done', 'failed');

-- CreateEnum
CREATE TYPE "payslip_exception" AS ENUM ('no_pay', 'no_pay_details', 'no_bank_account', 'net_zero', 'large_change');

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "kind" "payroll_run_kind" NOT NULL,
    "status" "payroll_run_status" NOT NULL DEFAULT 'draft',
    "number" INTEGER NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "calculated_at" TIMESTAMPTZ(3),
    "payslip_count" INTEGER,
    "gross_minor" BIGINT,
    "net_minor" BIGINT,
    "cost_minor" BIGINT,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_run_batches" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "employee_ids" UUID[],
    "status" "payroll_batch_status" NOT NULL DEFAULT 'waiting',
    "failures" SMALLINT NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMPTZ(3) NOT NULL,
    "finished_at" TIMESTAMPTZ(3),
    "failed_employee_id" UUID,

    CONSTRAINT "payroll_run_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslips" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "pay_date" DATE NOT NULL,
    "gross_minor" INTEGER NOT NULL,
    "taxable_minor" INTEGER NOT NULL,
    "net_minor" INTEGER NOT NULL,
    "cost_minor" INTEGER NOT NULL,
    "arrears_in_minor" INTEGER NOT NULL,
    "arrears_out_minor" INTEGER NOT NULL,
    "lines" JSONB NOT NULL,
    "exceptions" "payslip_exception"[],

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "arrears" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "arrears_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_company_id_id_key" ON "payroll_runs"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_company_id_number_key" ON "payroll_runs"("company_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_run_batches_run_id_position_key" ON "payroll_run_batches"("run_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_run_id_employee_id_key" ON "payslips"("run_id", "employee_id");

-- CreateIndex
CREATE INDEX "arrears_company_id_employee_id_idx" ON "arrears"("company_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "arrears_run_id_employee_id_period_id_key" ON "arrears"("run_id", "employee_id", "period_id");

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_company_id_period_id_fkey" FOREIGN KEY ("company_id", "period_id") REFERENCES "pay_periods"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_company_id_created_by_fkey" FOREIGN KEY ("company_id", "created_by") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_run_batches" ADD CONSTRAINT "payroll_run_batches_company_id_run_id_fkey" FOREIGN KEY ("company_id", "run_id") REFERENCES "payroll_runs"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_run_batches" ADD CONSTRAINT "payroll_run_batches_company_id_failed_employee_id_fkey" FOREIGN KEY ("company_id", "failed_employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_company_id_run_id_fkey" FOREIGN KEY ("company_id", "run_id") REFERENCES "payroll_runs"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "arrears" ADD CONSTRAINT "arrears_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "arrears" ADD CONSTRAINT "arrears_company_id_period_id_fkey" FOREIGN KEY ("company_id", "period_id") REFERENCES "pay_periods"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "arrears" ADD CONSTRAINT "arrears_company_id_run_id_fkey" FOREIGN KEY ("company_id", "run_id") REFERENCES "payroll_runs"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One regular run for a period, and with that for its schedule. A cancelled one makes room.
CREATE UNIQUE INDEX "payroll_runs_one_regular" ON "payroll_runs" ("company_id", "period_id")
  WHERE "kind" = 'regular' AND "status" <> 'cancelled';

-- Whoever approves a run has to see what it comes to.
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_totals" CHECK (
  "status" IN ('draft', 'calculating', 'calculation_failed', 'cancelled')
  OR num_nulls("calculated_at", "payslip_count", "gross_minor", "net_minor", "cost_minor") = 0
);

ALTER TABLE "payroll_run_batches"
  ADD CONSTRAINT "payroll_run_batches_people" CHECK (cardinality("employee_ids") > 0),
  ADD CONSTRAINT "payroll_run_batches_finished" CHECK (("status" = 'done') = ("finished_at" IS NOT NULL));

-- Nobody can be paid less than nothing. What is missing becomes arrears.
ALTER TABLE "payslips"
  ADD CONSTRAINT "payslips_amounts" CHECK (
    "net_minor" >= 0 AND "arrears_in_minor" >= 0 AND "arrears_out_minor" >= 0
  ),
  ADD CONSTRAINT "payslips_lines" CHECK (jsonb_typeof("lines") = 'array'),
  ADD CONSTRAINT "payslips_exceptions" CHECK ("exceptions" IS NOT NULL);

ALTER TABLE "arrears" ADD CONSTRAINT "arrears_amount" CHECK ("amount_minor" <> 0);
