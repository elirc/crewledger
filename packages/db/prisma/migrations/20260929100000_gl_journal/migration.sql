-- CreateTable
CREATE TABLE "gl_accounts" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "gl_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_journal_entries" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "entry_date" DATE NOT NULL,
    "account_code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "debit_minor" BIGINT NOT NULL DEFAULT 0,
    "credit_minor" BIGINT NOT NULL DEFAULT 0,
    "batch_ref" TEXT NOT NULL,
    "line_no" INTEGER NOT NULL,
    "exported_at" TIMESTAMPTZ(3),

    CONSTRAINT "gl_journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gl_accounts_company_id_code_key" ON "gl_accounts"("company_id", "code");

-- CreateIndex
CREATE INDEX "gl_journal_entries_company_id_entry_date_idx" ON "gl_journal_entries"("company_id", "entry_date");

-- CreateIndex
CREATE UNIQUE INDEX "gl_journal_entries_company_id_batch_ref_line_no_key" ON "gl_journal_entries"("company_id", "batch_ref", "line_no");

-- AddForeignKey
ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_journal_entries" ADD CONSTRAINT "gl_journal_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_journal_entries" ADD CONSTRAINT "gl_journal_entries_company_id_account_code_fkey" FOREIGN KEY ("company_id", "account_code") REFERENCES "gl_accounts"("company_id", "code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- An entry is a debit or a credit. The exported file has fifteen digits for an amount, ten
-- characters for an account and sixteen for a batch, and would cut off anything longer.
ALTER TABLE "gl_journal_entries" ADD CONSTRAINT "gl_journal_entries_one_side" CHECK (
  ("debit_minor" BETWEEN 1 AND 999999999999999 AND "credit_minor" = 0)
  OR ("credit_minor" BETWEEN 1 AND 999999999999999 AND "debit_minor" = 0)
);
ALTER TABLE "gl_journal_entries" ADD CONSTRAINT "gl_journal_entries_batch_ref_length"
  CHECK (length("batch_ref") BETWEEN 1 AND 16);
ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_code_length"
  CHECK (length("code") BETWEEN 1 AND 10);
