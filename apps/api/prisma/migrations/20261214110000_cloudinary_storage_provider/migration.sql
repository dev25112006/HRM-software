ALTER TABLE "StoredFile"
  ADD COLUMN IF NOT EXISTS "assetId" TEXT,
  ADD COLUMN IF NOT EXISTS "resourceType" TEXT,
  ADD COLUMN IF NOT EXISTS "deliveryType" TEXT,
  ADD COLUMN IF NOT EXISTS "format" TEXT,
  ADD COLUMN IF NOT EXISTS "cloudinaryMigrationStatus" TEXT NOT NULL DEFAULT 'NOT_STARTED',
  ADD COLUMN IF NOT EXISTS "cloudinaryMigratedAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "cloudinaryMigrationError" TEXT,
  ADD COLUMN IF NOT EXISTS "migrationSourceProvider" TEXT,
  ADD COLUMN IF NOT EXISTS "migrationSourceObjectKey" TEXT;

-- Concurrent indexes keep existing file reads/writes available while metadata
-- indexes are built. They are outside a transaction by PostgreSQL requirement.
-- If a build fails, inspect pg_index.indisvalid; drop only an invalid index
-- with DROP INDEX CONCURRENTLY before resolving/retrying the failed migration.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "StoredFile_assetId_key" ON "StoredFile"("assetId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StoredFile_provider_cloudinaryMigrationStatus_createdAt_idx"
  ON "StoredFile"("provider", "cloudinaryMigrationStatus", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StoredFile_organizationId_category_createdAt_idx"
  ON "StoredFile"("organizationId", "category", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StoredFile_category_createdAt_idx"
  ON "StoredFile"("category", "createdAt");
