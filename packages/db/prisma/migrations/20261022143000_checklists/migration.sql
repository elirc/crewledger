-- The foreign keys lock employees, users and companies. Fail instead of holding up their writes.
SET lock_timeout = '3s';

-- CreateEnum
CREATE TYPE "checklist_kind" AS ENUM ('onboarding', 'offboarding');

-- CreateEnum
CREATE TYPE "checklist_assignee" AS ENUM ('employee', 'manager', 'hr', 'it');

-- CreateTable
CREATE TABLE "checklist_templates" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "kind" "checklist_kind" NOT NULL,
    "tasks" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "checklist_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklists" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" "checklist_kind" NOT NULL,
    "day_zero" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checklists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_tasks" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "checklist_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "title" TEXT NOT NULL,
    "assignee" "checklist_assignee" NOT NULL,
    "due_on" DATE NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "completed_by" UUID,

    CONSTRAINT "checklist_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "checklist_templates_company_id_kind_key" ON "checklist_templates"("company_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "checklists_company_id_id_key" ON "checklists"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "checklists_company_id_employee_id_kind_key" ON "checklists"("company_id", "employee_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_tasks_checklist_id_position_key" ON "checklist_tasks"("checklist_id", "position");

-- AddForeignKey
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklists" ADD CONSTRAINT "checklists_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_tasks" ADD CONSTRAINT "checklist_tasks_company_id_checklist_id_fkey" FOREIGN KEY ("company_id", "checklist_id") REFERENCES "checklists"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_tasks" ADD CONSTRAINT "checklist_tasks_company_id_completed_by_fkey" FOREIGN KEY ("company_id", "completed_by") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A task that is ticked off always says by whom.
ALTER TABLE "checklist_tasks" ADD CONSTRAINT "checklist_tasks_completed"
  CHECK (("completed_at" IS NULL) = ("completed_by" IS NULL));
