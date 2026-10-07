-- CreateTable
CREATE TABLE "holiday_calendars" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "holiday_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public_holidays" (
    "calendar_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "public_holidays_pkey" PRIMARY KEY ("calendar_id","day")
);

-- CreateTable
CREATE TABLE "holiday_calendar_choices" (
    "company_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "calendar_id" UUID,

    CONSTRAINT "holiday_calendar_choices_pkey" PRIMARY KEY ("company_id","effective_from")
);

-- CreateIndex
CREATE UNIQUE INDEX "holiday_calendars_company_id_name_key" ON "holiday_calendars"("company_id", "name");

-- AddForeignKey
ALTER TABLE "holiday_calendars" ADD CONSTRAINT "holiday_calendars_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public_holidays" ADD CONSTRAINT "public_holidays_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "holiday_calendars"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holiday_calendar_choices" ADD CONSTRAINT "holiday_calendar_choices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holiday_calendar_choices" ADD CONSTRAINT "holiday_calendar_choices_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "holiday_calendars"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The unique key above treats two empty owners as different, so shared names need their own.
CREATE UNIQUE INDEX "holiday_calendars_shared_name_key" ON "holiday_calendars" ("name")
  WHERE "company_id" IS NULL;
