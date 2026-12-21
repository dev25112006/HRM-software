ALTER TABLE "LeaveBalance"
  ADD COLUMN "reconciledAt" TIMESTAMP(3),
  ADD COLUMN "reconciledById" TEXT,
  ADD COLUMN "openingBalanceDays" DECIMAL(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN "carryForwardConsumedDays" DECIMAL(6,2) NOT NULL DEFAULT 0;

ALTER TABLE "LeaveBalance" ADD CONSTRAINT "LeaveBalance_reconciledById_fkey"
  FOREIGN KEY ("reconciledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "LeaveBalance_organizationId_reconciledAt_idx"
  ON "LeaveBalance"("organizationId", "reconciledAt");
