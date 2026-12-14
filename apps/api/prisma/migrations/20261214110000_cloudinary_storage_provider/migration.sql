BEGIN;

ALTER TABLE "StoredFile"
  ADD COLUMN "assetId" TEXT,
  ADD COLUMN "resourceType" TEXT,
  ADD COLUMN "deliveryType" TEXT,
  ADD COLUMN "format" TEXT,
  ADD COLUMN "cloudinaryMigrationStatus" TEXT NOT NULL DEFAULT 'NOT_STARTED',
  ADD COLUMN "cloudinaryMigratedAt" TIMESTAMPTZ,
  ADD COLUMN "cloudinaryMigrationError" TEXT,
  ADD COLUMN "migrationSourceProvider" TEXT,
  ADD COLUMN "migrationSourceObjectKey" TEXT;

CREATE UNIQUE INDEX "StoredFile_assetId_key" ON "StoredFile"("assetId");
CREATE INDEX "StoredFile_provider_cloudinaryMigrationStatus_createdAt_idx"
  ON "StoredFile"("provider", "cloudinaryMigrationStatus", "createdAt");
CREATE INDEX "StoredFile_organizationId_category_createdAt_idx"
  ON "StoredFile"("organizationId", "category", "createdAt");

COMMIT;
