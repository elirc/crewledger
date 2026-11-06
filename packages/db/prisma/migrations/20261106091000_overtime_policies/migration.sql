-- CreateTable
CREATE TABLE "overtime_policies" (
    "company_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "weekly_threshold_minutes" SMALLINT NOT NULL,
    "daily_minimum_minutes" SMALLINT NOT NULL,
    "rest_days" SMALLINT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "overtime_policies_pkey" PRIMARY KEY ("company_id","effective_from")
);

-- AddForeignKey
ALTER TABLE "overtime_policies" ADD CONSTRAINT "overtime_policies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A week has 10080 minutes and a day has 1440.
ALTER TABLE "overtime_policies"
    ADD CONSTRAINT "overtime_policies_minutes" CHECK (
        "weekly_threshold_minutes" BETWEEN 1 AND 10080
        AND "daily_minimum_minutes" BETWEEN 0 AND 1440
    ),
    ADD CONSTRAINT "overtime_policies_rest_days" CHECK (
        "rest_days" IS NOT NULL
        AND "rest_days" <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::SMALLINT[]
    );
