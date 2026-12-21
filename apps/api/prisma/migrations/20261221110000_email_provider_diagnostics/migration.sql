ALTER TABLE "EmailNotification"
  ADD COLUMN "provider" VARCHAR(32),
  ADD COLUMN "providerMessageId" VARCHAR(255),
  ADD COLUMN "failureMessage" VARCHAR(500);

ALTER TABLE "EmailDeliveryAttempt"
  ADD COLUMN "provider" VARCHAR(32),
  ADD COLUMN "providerStatus" INTEGER,
  ADD COLUMN "providerCode" VARCHAR(120),
  ADD COLUMN "providerMessageId" VARCHAR(255),
  ADD COLUMN "failureMessage" VARCHAR(500);
