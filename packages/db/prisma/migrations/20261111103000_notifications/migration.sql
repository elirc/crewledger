-- The foreign keys lock users. Fail instead of holding up everyone who signs in.
SET lock_timeout = '3s';

-- CreateEnum
CREATE TYPE "notification_kind" AS ENUM ('approval_requested', 'approval_completed', 'employee_hired', 'payroll_run_finalised', 'role_granted', 'bank_account_changed');

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "kind" "notification_kind" NOT NULL,
    "title" TEXT NOT NULL,
    "link" TEXT,
    "in_app" BOOLEAN NOT NULL,
    "by_email" BOOLEAN NOT NULL,
    "read_at" TIMESTAMPTZ(3),
    "emailed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "notification_kind" NOT NULL,
    "in_app" BOOLEAN NOT NULL,
    "by_email" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id","kind")
);

-- CreateIndex
CREATE INDEX "notifications_company_id_user_id_id_idx" ON "notifications"("company_id", "user_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_event_id_user_id_key" ON "notifications"("event_id", "user_id");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_company_id_user_id_fkey" FOREIGN KEY ("company_id", "user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_company_id_user_id_fkey" FOREIGN KEY ("company_id", "user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The bell asks for this number every minute, for everyone who has a page open.
CREATE INDEX "notifications_unread_idx" ON "notifications"("company_id", "user_id")
  WHERE "read_at" IS NULL AND "in_app";

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_somewhere"
  CHECK ("in_app" OR "by_email");
-- Payroll admins hear about everyone who gets to see pay. Nobody can switch that off.
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_role_granted"
  CHECK ("kind" <> 'role_granted' OR "in_app");
-- This is how people notice that someone else wants their salary, so it stays on both ways.
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_bank_account_changed"
  CHECK ("kind" <> 'bank_account_changed' OR ("in_app" AND "by_email"));
