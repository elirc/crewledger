-- AlterTable
ALTER TABLE "approval_steps" ADD COLUMN     "decided_by" UUID,
ADD COLUMN     "due_at" TIMESTAMPTZ(3),
ADD COLUMN     "escalate_after_hours" SMALLINT,
ADD COLUMN     "escalated_at" TIMESTAMPTZ(3),
ADD COLUMN     "escalated_from" UUID;

-- CreateTable
CREATE TABLE "approval_delegations" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "delegator_id" UUID NOT NULL,
    "delegate_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE NOT NULL,
    "subject_type" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "approval_delegations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "approval_delegations_company_id_delegate_id_effective_to_idx" ON "approval_delegations"("company_id", "delegate_id", "effective_to");

-- CreateIndex
CREATE INDEX "approval_delegations_company_id_delegator_id_effective_to_idx" ON "approval_delegations"("company_id", "delegator_id", "effective_to");

-- CreateIndex
CREATE INDEX "approval_steps_company_id_decided_by_id_idx" ON "approval_steps"("company_id", "decided_by", "id");

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_company_id_decided_by_fkey" FOREIGN KEY ("company_id", "decided_by") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_company_id_escalated_from_fkey" FOREIGN KEY ("company_id", "escalated_from") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_company_id_delegator_id_fkey" FOREIGN KEY ("company_id", "delegator_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_company_id_delegate_id_fkey" FOREIGN KEY ("company_id", "delegate_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Only assignees could decide before this. The table is new and small, so one pass is fine.
-- ADR 8 would add the check a release later. It can be here, because "approval_steps" itself
-- is not released yet, so there is no older code in production that decides without a name.
UPDATE "approval_steps" SET "decided_by" = "assignee_id" WHERE "decided_at" IS NOT NULL;
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_decided_by"
  CHECK (("decided_at" IS NULL) = ("decided_by" IS NULL));

ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_escalated"
  CHECK (("escalated_at" IS NULL) = ("escalated_from" IS NULL));

-- "Which steps are overdue?" for all companies at once. Most steps are decided long ago.
CREATE INDEX "approval_steps_due_idx" ON "approval_steps" ("due_at")
  WHERE "status" = 'waiting' AND "due_at" IS NOT NULL;

ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_range"
  CHECK ("effective_from" < "effective_to");
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_two_people"
  CHECK ("delegator_id" <> "delegate_id");
