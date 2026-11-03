-- The foreign keys lock employees and companies. Fail instead of holding up their writes.
SET lock_timeout = '3s';

-- CreateEnum
CREATE TYPE "pay_frequency" AS ENUM ('monthly', 'fortnightly');

-- CreateTable
CREATE TABLE "pay_schedules" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "frequency" "pay_frequency" NOT NULL,
    "first_day" DATE NOT NULL,
    "pay_day_offset" SMALLINT NOT NULL,

    CONSTRAINT "pay_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_periods" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "pay_date" DATE NOT NULL,

    CONSTRAINT "pay_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_schedule_assignments" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by" UUID,
    "superseded_at" TIMESTAMPTZ(3),

    CONSTRAINT "pay_schedule_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pay_schedules_company_id_id_key" ON "pay_schedules"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pay_schedules_company_id_name_key" ON "pay_schedules"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "pay_periods_company_id_id_key" ON "pay_periods"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pay_periods_company_id_schedule_id_start_date_key" ON "pay_periods"("company_id", "schedule_id", "start_date");

-- CreateIndex
CREATE INDEX "pay_schedule_assignments_company_id_schedule_id_effective_f_idx" ON "pay_schedule_assignments"("company_id", "schedule_id", "effective_from");

-- AddForeignKey
ALTER TABLE "pay_schedules" ADD CONSTRAINT "pay_schedules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_periods" ADD CONSTRAINT "pay_periods_company_id_schedule_id_fkey" FOREIGN KEY ("company_id", "schedule_id") REFERENCES "pay_schedules"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_schedule_assignments" ADD CONSTRAINT "pay_schedule_assignments_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_schedule_assignments" ADD CONSTRAINT "pay_schedule_assignments_company_id_schedule_id_fkey" FOREIGN KEY ("company_id", "schedule_id") REFERENCES "pay_schedules"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Nobody can be paid twice for a day by one schedule. That no day is left out is up to the job.
ALTER TABLE "pay_periods" ADD CONSTRAINT "pay_periods_no_overlap"
  EXCLUDE USING gist ("schedule_id" WITH =, daterange("start_date", "end_date", '[)') WITH &&);
-- A person is on one schedule on any day. See ADR 3.
ALTER TABLE "pay_schedule_assignments" ADD CONSTRAINT "pay_schedule_assignments_no_overlap"
  EXCLUDE USING gist ("employee_id" WITH =, daterange("effective_from", "effective_to", '[)') WITH &&)
  WHERE ("superseded_at" IS NULL);

-- An empty range would slip past the exclusion constraints.
ALTER TABLE "pay_periods" ADD CONSTRAINT "pay_periods_dates" CHECK ("end_date" > "start_date");
ALTER TABLE "pay_schedule_assignments" ADD CONSTRAINT "pay_schedule_assignments_dates"
  CHECK ("effective_to" > "effective_from");

-- The later days are not in every month, so the periods could not go on from them.
ALTER TABLE "pay_schedules" ADD CONSTRAINT "pay_schedules_first_day"
  CHECK ("frequency" <> 'monthly' OR EXTRACT(DAY FROM "first_day") <= 28);

CREATE INDEX "pay_schedule_assignments_current_idx"
  ON "pay_schedule_assignments" ("employee_id", "effective_from" DESC)
  WHERE "superseded_at" IS NULL;
