BEGIN;

CREATE TYPE "EmailNotificationStatus" AS ENUM ('PENDING', 'PROCESSING', 'RETRYING', 'SENT', 'FAILED', 'CANCELLED');

CREATE TABLE "EmailNotification" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "recipient" TEXT NOT NULL,
    "category" VARCHAR(64) NOT NULL,
    "templateKey" VARCHAR(80) NOT NULL,
  "subject" VARCHAR(255) NOT NULL,
    "relatedEntityType" VARCHAR(80),
    "relatedEntityId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "encryptedPayload" TEXT NOT NULL,
    "status" "EmailNotificationStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 8,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "failureReason" VARCHAR(120),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EmailNotification_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EmailNotification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "EmailDeliveryAttempt" (
    "id" TEXT NOT NULL,
    "emailNotificationId" TEXT NOT NULL,
    "status" "EmailNotificationStatus" NOT NULL,
    "errorCode" VARCHAR(120),
    "attemptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmailDeliveryAttempt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EmailDeliveryAttempt_emailNotificationId_fkey" FOREIGN KEY ("emailNotificationId") REFERENCES "EmailNotification"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "EmailNotification_idempotencyKey_key" ON "EmailNotification"("idempotencyKey");
CREATE INDEX "EmailNotification_organizationId_createdAt_idx" ON "EmailNotification"("organizationId", "createdAt");
CREATE INDEX "EmailNotification_organizationId_category_status_createdAt_idx" ON "EmailNotification"("organizationId", "category", "status", "createdAt");
CREATE INDEX "EmailNotification_status_nextAttemptAt_createdAt_idx" ON "EmailNotification"("status", "nextAttemptAt", "createdAt");
CREATE INDEX "EmailNotification_recipient_createdAt_idx" ON "EmailNotification"("recipient", "createdAt");
CREATE INDEX "EmailDeliveryAttempt_emailNotificationId_attemptedAt_idx" ON "EmailDeliveryAttempt"("emailNotificationId", "attemptedAt");

COMMIT;
