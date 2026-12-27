CREATE TYPE "PayrollStatutoryRuleStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'ACTIVE', 'EXPIRED', 'RETIRED');

ALTER TABLE "PayrollStatutoryRuleVersion"
  ADD COLUMN "status" "PayrollStatutoryRuleStatus" NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN "submittedAt" TIMESTAMP(3),
  ADD COLUMN "submittedById" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewedById" TEXT,
  ADD COLUMN "activatedAt" TIMESTAMP(3),
  ADD COLUMN "activatedById" TEXT,
  ADD COLUMN "expiredAt" TIMESTAMP(3),
  ADD COLUMN "expiredById" TEXT,
  ADD COLUMN "retiredAt" TIMESTAMP(3),
  ADD COLUMN "retiredById" TEXT;

UPDATE "PayrollStatutoryRuleVersion"
SET "status" = 'ACTIVE'
WHERE "verifiedAt" IS NOT NULL AND "verifiedById" IS NOT NULL;
