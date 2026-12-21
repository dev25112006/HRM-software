ALTER TABLE "StoredFile"
  ALTER COLUMN "content" DROP NOT NULL,
  ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'postgres',
  ADD COLUMN "objectKey" TEXT,
  ADD COLUMN "organizationId" TEXT,
  ADD COLUMN "ownerId" TEXT,
  ADD COLUMN "category" TEXT,
  ADD COLUMN "originalName" TEXT,
  ADD COLUMN "mimeType" TEXT,
  ADD COLUMN "fileSize" INTEGER;

CREATE UNIQUE INDEX "StoredFile_objectKey_key" ON "StoredFile"("objectKey");
CREATE INDEX "StoredFile_organizationId_category_idx" ON "StoredFile"("organizationId", "category");
