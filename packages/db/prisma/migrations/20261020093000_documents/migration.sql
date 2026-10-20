-- CreateEnum
CREATE TYPE "document_kind" AS ENUM ('id_check', 'contract', 'certificate', 'other');

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" "document_kind" NOT NULL,
    "about_pay" BOOLEAN NOT NULL,
    "file_name" TEXT NOT NULL,
    "media_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "documents_storage_key_key" ON "documents"("storage_key");

-- CreateIndex
CREATE INDEX "documents_company_id_employee_id_id_idx" ON "documents"("company_id", "employee_id", "id");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_uploaded_by_fkey" FOREIGN KEY ("company_id", "uploaded_by") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A contract without the mark would be shown to people who may not see anyone's pay.
ALTER TABLE "documents" ADD CONSTRAINT "documents_contract_is_about_pay"
  CHECK ("kind" <> 'contract' OR "about_pay");
