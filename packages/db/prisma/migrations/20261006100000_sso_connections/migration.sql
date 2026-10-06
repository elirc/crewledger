-- CreateTable
CREATE TABLE "sso_connections" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "issuer" TEXT NOT NULL,
    "email_domain" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sso_connections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sso_connections_email_domain_key" ON "sso_connections"("email_domain");

-- CreateIndex
CREATE INDEX "sso_connections_company_id_idx" ON "sso_connections"("company_id");

-- AddForeignKey
ALTER TABLE "sso_connections" ADD CONSTRAINT "sso_connections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Two spellings of one domain would get past the unique index and point at two companies.
ALTER TABLE "sso_connections" ADD CONSTRAINT "sso_connections_email_domain"
  CHECK ("email_domain" = lower("email_domain") AND "email_domain" !~ '[@[:space:]]');
