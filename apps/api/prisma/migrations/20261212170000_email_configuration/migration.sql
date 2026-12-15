BEGIN;

CREATE TABLE "EmailConfiguration" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "host" TEXT NOT NULL,
  "port" INTEGER NOT NULL,
  "secure" BOOLEAN NOT NULL DEFAULT false,
  "username" TEXT,
  "encryptedPassword" TEXT,
  "senderEmail" TEXT NOT NULL,
  "senderName" TEXT,
  "notificationSettings" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmailConfiguration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmailConfiguration_organizationId_key" ON "EmailConfiguration"("organizationId");
CREATE INDEX "EmailConfiguration_organizationId_idx" ON "EmailConfiguration"("organizationId");
ALTER TABLE "EmailConfiguration" ADD CONSTRAINT "EmailConfiguration_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
