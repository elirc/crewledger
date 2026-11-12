-- The foreign keys lock employees and companies. Fail instead of holding up their writes.
SET lock_timeout = '3s';

-- CreateEnum
CREATE TYPE "benefit_kind" AS ENUM ('health', 'life', 'gym');

-- CreateTable
CREATE TABLE "benefit_plans" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "benefit_kind" NOT NULL,
    "pre_tax" BOOLEAN NOT NULL,
    "monthly_premium_minor" INTEGER NOT NULL,
    "employer_share_bps" INTEGER NOT NULL,
    "active_from" DATE NOT NULL,
    "active_to" DATE,

    CONSTRAINT "benefit_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrolment_windows" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "opens_on" DATE NOT NULL,
    "closes_on" DATE NOT NULL,
    "starts_on" DATE NOT NULL,

    CONSTRAINT "enrolment_windows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "benefit_enrolments" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by" UUID,
    "superseded_at" TIMESTAMPTZ(3),

    CONSTRAINT "benefit_enrolments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "benefit_plans_company_id_id_key" ON "benefit_plans"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "benefit_plans_company_id_code_key" ON "benefit_plans"("company_id", "code");

-- CreateIndex
CREATE INDEX "benefit_enrolments_company_id_plan_id_idx" ON "benefit_enrolments"("company_id", "plan_id");

-- AddForeignKey
ALTER TABLE "benefit_plans" ADD CONSTRAINT "benefit_plans_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrolment_windows" ADD CONSTRAINT "enrolment_windows_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "benefit_enrolments" ADD CONSTRAINT "benefit_enrolments_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "benefit_enrolments" ADD CONSTRAINT "benefit_enrolments_company_id_plan_id_fkey" FOREIGN KEY ("company_id", "plan_id") REFERENCES "benefit_plans"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Someone is in a plan once on any day. See ADR 3.
ALTER TABLE "benefit_enrolments" ADD CONSTRAINT "benefit_enrolments_no_overlap"
  EXCLUDE USING gist ("employee_id" WITH =, "plan_id" WITH =, daterange("effective_from", "effective_to", '[)') WITH &&)
  WHERE ("superseded_at" IS NULL);
-- With two open windows, nobody could say from which day on a choice counts.
ALTER TABLE "enrolment_windows" ADD CONSTRAINT "enrolment_windows_no_overlap"
  EXCLUDE USING gist ("company_id" WITH =, daterange("opens_on", "closes_on", '[)') WITH &&);

-- An empty range would slip past the exclusion constraints.
ALTER TABLE "benefit_enrolments" ADD CONSTRAINT "benefit_enrolments_dates"
  CHECK ("effective_to" > "effective_from");
-- Choices that start before the window closes would change days that are over, and may be paid.
ALTER TABLE "enrolment_windows" ADD CONSTRAINT "enrolment_windows_dates"
  CHECK ("opens_on" < "closes_on" AND "closes_on" <= "starts_on");
-- A plan that ends on its first day was called off. People may have chosen it, so it has to stay.
ALTER TABLE "benefit_plans" ADD CONSTRAINT "benefit_plans_dates"
  CHECK ("active_to" >= "active_from");

-- Payroll takes the employee's share from their pay, so neither share can be below zero.
ALTER TABLE "benefit_plans" ADD CONSTRAINT "benefit_plans_amounts"
  CHECK ("monthly_premium_minor" > 0 AND "employer_share_bps" BETWEEN 0 AND 10000);

CREATE INDEX "benefit_enrolments_current_idx"
  ON "benefit_enrolments" ("employee_id", "effective_from" DESC)
  WHERE "superseded_at" IS NULL;
