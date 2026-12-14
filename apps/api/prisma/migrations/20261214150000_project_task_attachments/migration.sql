-- Keep historical task and file metadata when work is removed from active boards.
ALTER TABLE "ProjectTask" ADD COLUMN "archivedAt" TIMESTAMP(3);
CREATE INDEX "ProjectTask_organizationId_archivedAt_idx" ON "ProjectTask"("organizationId", "archivedAt");

-- Add the requested Urgent level while retaining CRITICAL for older records.
ALTER TYPE "ProjectPriority" ADD VALUE IF NOT EXISTS 'URGENT';
ALTER TYPE "ProjectTaskPriority" ADD VALUE IF NOT EXISTS 'URGENT';

CREATE TABLE "ProjectTaskAttachment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "storageKey" TEXT NOT NULL,
  "fileName" VARCHAR(180) NOT NULL,
  "mimeType" VARCHAR(120) NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "uploadedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectTaskAttachment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectTaskAttachment_taskId_organizationId_fkey"
    FOREIGN KEY ("taskId", "organizationId") REFERENCES "ProjectTask"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectTaskAttachment_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectTaskAttachment_uploadedById_fkey"
    FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ProjectTaskAttachment_storageKey_key" UNIQUE ("storageKey")
);
CREATE INDEX "ProjectTaskAttachment_organizationId_taskId_createdAt_idx"
  ON "ProjectTaskAttachment"("organizationId", "taskId", "createdAt");
