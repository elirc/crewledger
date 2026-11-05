-- The foreign keys lock employees. Fail instead of holding up their writes.
SET lock_timeout = '3s';

-- CreateEnum
CREATE TYPE "levy_category" AS ENUM ('A', 'B', 'C');

-- CreateTable
CREATE TABLE "pay_details" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "levy_category" "levy_category" NOT NULL,
    "pension_rate_bps" INTEGER,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by" UUID,
    "superseded_at" TIMESTAMPTZ(3),

    CONSTRAINT "pay_details_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_accounts" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "holder" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,
    "recorded_by" UUID NOT NULL,
    "superseded_at" TIMESTAMPTZ(3),

    CONSTRAINT "bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pay_details_company_id_employee_id_idx" ON "pay_details"("company_id", "employee_id");

-- CreateIndex
CREATE INDEX "bank_accounts_company_id_employee_id_idx" ON "bank_accounts"("company_id", "employee_id");

-- AddForeignKey
ALTER TABLE "pay_details" ADD CONSTRAINT "pay_details_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One row counts on any day. See ADR 3.
ALTER TABLE "pay_details" ADD CONSTRAINT "pay_details_no_overlap"
  EXCLUDE USING gist ("employee_id" WITH =, daterange("effective_from", "effective_to", '[)') WITH &&)
  WHERE ("superseded_at" IS NULL);
-- An empty range would slip past the exclusion constraint.
ALTER TABLE "pay_details" ADD CONSTRAINT "pay_details_dates" CHECK ("effective_to" > "effective_from");
-- The payroll scheme has a lower maximum, which the API checks.
ALTER TABLE "pay_details" ADD CONSTRAINT "pay_details_pension_rate"
  CHECK ("pension_rate_bps" BETWEEN 0 AND 10000);

-- Pay goes to one account.
CREATE UNIQUE INDEX "bank_accounts_in_use_key" ON "bank_accounts" ("employee_id")
  WHERE "superseded_at" IS NULL;
-- Crewledger is not for real accounts, whoever writes the row.
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_number"
  CHECK ("number" ~ '^TEST-[0-9]{8}$');

CREATE INDEX "pay_details_current_idx"
  ON "pay_details" ("employee_id", "effective_from" DESC)
  WHERE "superseded_at" IS NULL;
