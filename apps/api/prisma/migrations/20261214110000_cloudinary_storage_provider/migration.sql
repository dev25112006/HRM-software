-- Keep the column change in a single statement. Concurrent index builds are
-- placed in the following one-statement migrations so PostgreSQL does not
-- treat this file as a multi-statement implicit transaction.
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
