-- CreateEnum
CREATE TYPE "approval_step_kind" AS ENUM ('line_manager', 'managers_manager', 'hr_partner', 'payroll_admin', 'company_admin');

-- CreateEnum
CREATE TYPE "approval_request_status" AS ENUM ('waiting', 'approved', 'rejected', 'cancelled');

-- CreateEnum
CREATE TYPE "approval_step_status" AS ENUM ('upcoming', 'waiting', 'approved', 'rejected', 'skipped');

-- CreateTable
CREATE TABLE "approval_policies" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "subject_type" TEXT NOT NULL,
    "steps" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "approval_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "about_employee_id" UUID,
    "requested_by" UUID NOT NULL,
    "summary" TEXT NOT NULL,
    "link" TEXT NOT NULL,
    "status" "approval_request_status" NOT NULL DEFAULT 'waiting',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_steps" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "kind" "approval_step_kind" NOT NULL,
    "status" "approval_step_status" NOT NULL DEFAULT 'upcoming',
    "assignee_id" UUID,
    "activated_at" TIMESTAMPTZ(3),
    "decided_at" TIMESTAMPTZ(3),
    "comment" TEXT,

    CONSTRAINT "approval_steps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "approval_policies_company_id_subject_type_key" ON "approval_policies"("company_id", "subject_type");

-- CreateIndex
CREATE INDEX "approval_requests_company_id_requested_by_id_idx" ON "approval_requests"("company_id", "requested_by", "id");

-- CreateIndex
CREATE INDEX "approval_requests_company_id_subject_type_subject_id_idx" ON "approval_requests"("company_id", "subject_type", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_requests_company_id_id_key" ON "approval_requests"("company_id", "id");

-- CreateIndex
CREATE INDEX "approval_steps_company_id_assignee_id_id_idx" ON "approval_steps"("company_id", "assignee_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_steps_request_id_position_key" ON "approval_steps"("request_id", "position");

-- AddForeignKey
ALTER TABLE "approval_policies" ADD CONSTRAINT "approval_policies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_company_id_requested_by_fkey" FOREIGN KEY ("company_id", "requested_by") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_company_id_about_employee_id_fkey" FOREIGN KEY ("company_id", "about_employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_company_id_request_id_fkey" FOREIGN KEY ("company_id", "request_id") REFERENCES "approval_requests"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_company_id_assignee_id_fkey" FOREIGN KEY ("company_id", "assignee_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A subject waits for one decision at a time. After a rejection it can be sent again.
CREATE UNIQUE INDEX "approval_requests_one_waiting" ON "approval_requests" ("company_id", "subject_type", "subject_id")
  WHERE "status" = 'waiting';
-- Steps are taken one after the other.
CREATE UNIQUE INDEX "approval_steps_one_waiting" ON "approval_steps" ("request_id")
  WHERE "status" = 'waiting';

-- "What waits for me?" and "who has the fewest?" Few steps wait, and all of them are kept.
CREATE INDEX "approval_steps_waiting_idx" ON "approval_steps" ("assignee_id", "id")
  WHERE "status" = 'waiting';

-- A decision without a person or a moment, or a rejection without a reason, explains nothing.
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_completed"
  CHECK (("status" = 'waiting') = ("completed_at" IS NULL));
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_assignee"
  CHECK ("status" IN ('upcoming', 'skipped') OR ("assignee_id" IS NOT NULL AND "activated_at" IS NOT NULL));
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_decided"
  CHECK (("status" IN ('approved', 'rejected')) = ("decided_at" IS NOT NULL));
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_rejected"
  CHECK ("status" <> 'rejected' OR "comment" IS NOT NULL);
