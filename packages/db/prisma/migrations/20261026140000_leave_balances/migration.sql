-- The foreign keys lock employees, users and companies. Fail instead of holding up their writes.
SET lock_timeout = '3s';

-- CreateEnum
CREATE TYPE "leave_type_code" AS ENUM ('annual', 'sick', 'unpaid');

-- CreateEnum
CREATE TYPE "leave_entry_kind" AS ENUM ('grant', 'accrual', 'hold', 'use', 'release', 'carry_over', 'expiry', 'adjustment');

-- CreateTable
CREATE TABLE "leave_types" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "code" "leave_type_code",
    "name" TEXT NOT NULL,
    "paid" BOOLEAN NOT NULL,

    CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_policies" (
    "type_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "minutes_per_year" INTEGER NOT NULL,
    "accrues_monthly" BOOLEAN NOT NULL,
    "carry_over_limit_minutes" INTEGER,
    "allows_negative" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_policies_pkey" PRIMARY KEY ("type_id")
);

-- CreateTable
CREATE TABLE "leave_accounts" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_ledger" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" "leave_entry_kind" NOT NULL,
    "minutes" INTEGER NOT NULL,
    "month" DATE,
    "reason" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_accrual_runs" (
    "company_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "finished_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_accrual_runs_pkey" PRIMARY KEY ("company_id","month")
);

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_company_id_id_key" ON "leave_types"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_company_id_code_key" ON "leave_types"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_company_id_name_key" ON "leave_types"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policies_company_id_type_id_key" ON "leave_policies"("company_id", "type_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_accounts_company_id_id_key" ON "leave_accounts"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_accounts_company_id_employee_id_type_id_key" ON "leave_accounts"("company_id", "employee_id", "type_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_ledger_account_id_kind_month_key" ON "leave_ledger"("account_id", "kind", "month");

-- AddForeignKey
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_company_id_type_id_fkey" FOREIGN KEY ("company_id", "type_id") REFERENCES "leave_types"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_accounts" ADD CONSTRAINT "leave_accounts_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_accounts" ADD CONSTRAINT "leave_accounts_company_id_type_id_fkey" FOREIGN KEY ("company_id", "type_id") REFERENCES "leave_types"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "leave_accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_company_id_created_by_fkey" FOREIGN KEY ("company_id", "created_by") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_accrual_runs" ADD CONSTRAINT "leave_accrual_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The balance is the sum, so a wrong sign would put it off by twice the minutes.
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_sign" CHECK (
  CASE
    WHEN "kind" IN ('grant', 'accrual', 'release', 'carry_over') THEN "minutes" > 0
    WHEN "kind" IN ('hold', 'use', 'expiry') THEN "minutes" < 0
    ELSE "minutes" <> 0
  END
);

-- The unique key on the month treats two empty months as different. An accrual without one
-- could be written again by the next run.
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_month"
  CHECK (("kind" IN ('grant', 'accrual', 'carry_over', 'expiry')) = ("month" IS NOT NULL));
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_month_start"
  CHECK (EXTRACT(DAY FROM "month") = 1);
ALTER TABLE "leave_accrual_runs" ADD CONSTRAINT "leave_accrual_runs_month_start"
  CHECK (EXTRACT(DAY FROM "month") = 1);

ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_adjustment"
  CHECK ("kind" <> 'adjustment' OR ("reason" IS NOT NULL AND "created_by" IS NOT NULL));

ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_minutes"
  CHECK ("minutes_per_year" >= 0 AND "carry_over_limit_minutes" >= 0);

-- What a new company gets from addStandardLeaveTypes, for the companies that are open already.
WITH "standard" ("code", "name", "paid", "minutes_per_year", "accrues_monthly", "limit", "allows_negative") AS (
  VALUES
    ('annual'::"leave_type_code", 'Annual leave', true, 12000, true, 2400, false),
    ('sick', 'Sick leave', true, 4800, false, 0, true),
    ('unpaid', 'Unpaid leave', false, 0, false, NULL, true)
), "types" AS (
  INSERT INTO "leave_types" ("company_id", "code", "name", "paid")
  SELECT "companies"."id", "standard"."code", "standard"."name", "standard"."paid"
  FROM "companies" CROSS JOIN "standard"
  RETURNING "id", "company_id", "code"
)
INSERT INTO "leave_policies"
  ("type_id", "company_id", "minutes_per_year", "accrues_monthly", "carry_over_limit_minutes", "allows_negative", "updated_at")
SELECT "types"."id", "types"."company_id", "standard"."minutes_per_year", "standard"."accrues_monthly",
  "standard"."limit", "standard"."allows_negative", CURRENT_TIMESTAMP
FROM "types" JOIN "standard" USING ("code");

-- These companies start with the month that is under way. HR knows what people had before it.
INSERT INTO "leave_accrual_runs" ("company_id", "month", "finished_at")
SELECT "id",
  (date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE "time_zone") - INTERVAL '1 month')::date,
  CURRENT_TIMESTAMP
FROM "companies";
