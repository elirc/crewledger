-- CreateTable
CREATE TABLE "company_settings" (
    "company_id" UUID NOT NULL,
    "week_starts_on" SMALLINT NOT NULL DEFAULT 1,

    CONSTRAINT "company_settings_pkey" PRIMARY KEY ("company_id")
);

-- AddForeignKey
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Days as in ISO 8601: 1 is Monday and 7 is Sunday.
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_week_starts_on"
  CHECK ("week_starts_on" BETWEEN 1 AND 7);

-- Every company has a row. There are few companies and nothing reads this table yet, so
-- it does not need the batches of ADR 8.
INSERT INTO "company_settings" ("company_id") SELECT "id" FROM "companies";
