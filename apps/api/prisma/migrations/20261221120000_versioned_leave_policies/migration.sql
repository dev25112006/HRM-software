CREATE TYPE "LeaveAccrualFrequency" AS ENUM ('NONE', 'ANNUAL', 'MONTHLY');
CREATE TYPE "LeaveDayCountingMode" AS ENUM ('CALENDAR_DAYS', 'BUSINESS_DAYS');

CREATE TABLE "LeavePolicy" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "leaveTypeId" TEXT NOT NULL,
  "effectiveFrom" DATE NOT NULL,
  "annualEntitlementDays" DECIMAL(6,2) NOT NULL,
  "accrualFrequency" "LeaveAccrualFrequency" NOT NULL,
  "carryForwardEligible" BOOLEAN NOT NULL,
  "carryForwardCapDays" DECIMAL(6,2) NOT NULL,
  "carryForwardExpiryMonths" INTEGER,
  "dayCountingMode" "LeaveDayCountingMode" NOT NULL,
  "countWeekends" BOOLEAN NOT NULL,
  "countHolidays" BOOLEAN NOT NULL,
  "weeklyOffDays" INTEGER[] NOT NULL,
  "partialDayAllowed" BOOLEAN NOT NULL,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeavePolicy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeavePolicy_entitlement_nonnegative" CHECK ("annualEntitlementDays" >= 0),
  CONSTRAINT "LeavePolicy_carry_forward_cap_nonnegative" CHECK ("carryForwardCapDays" >= 0),
  CONSTRAINT "LeavePolicy_carry_forward_expiry_valid" CHECK (("carryForwardEligible" = FALSE AND "carryForwardCapDays" = 0 AND "carryForwardExpiryMonths" IS NULL) OR ("carryForwardEligible" = TRUE AND "carryForwardExpiryMonths" BETWEEN 1 AND 60)),
  CONSTRAINT "LeavePolicy_weekly_offs_valid" CHECK (array_position("weeklyOffDays", NULL) IS NULL AND 0 <= ALL("weeklyOffDays") AND 6 >= ALL("weeklyOffDays"))
);

CREATE UNIQUE INDEX "LeavePolicy_organizationId_leaveTypeId_effectiveFrom_key"
  ON "LeavePolicy"("organizationId", "leaveTypeId", "effectiveFrom");
CREATE UNIQUE INDEX "LeavePolicy_id_organizationId_key" ON "LeavePolicy"("id", "organizationId");
CREATE INDEX "LeavePolicy_organizationId_effectiveFrom_idx" ON "LeavePolicy"("organizationId", "effectiveFrom");
CREATE INDEX "LeavePolicy_organizationId_leaveTypeId_effectiveFrom_idx" ON "LeavePolicy"("organizationId", "leaveTypeId", "effectiveFrom");
ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_leaveTypeId_organizationId_fkey"
  FOREIGN KEY ("leaveTypeId", "organizationId") REFERENCES "LeaveType"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeavePolicy" ADD COLUMN "countWeeklyOffs" BOOLEAN NOT NULL;
ALTER TABLE "LeaveBalance"
  ADD COLUMN "carryForwardDays" DECIMAL(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN "carryForwardExpiresAt" DATE;

ALTER TABLE "LeaveApplication" ADD COLUMN "leavePolicyId" TEXT;
ALTER TABLE "LeaveApplication" ADD CONSTRAINT "LeaveApplication_leavePolicyId_organizationId_fkey"
  FOREIGN KEY ("leavePolicyId", "organizationId") REFERENCES "LeavePolicy"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "LeaveApplication_organizationId_leavePolicyId_idx" ON "LeaveApplication"("organizationId", "leavePolicyId");

ALTER TABLE "LeaveBalance" ADD COLUMN "leavePolicyId" TEXT;
ALTER TABLE "LeaveBalance" ADD CONSTRAINT "LeaveBalance_leavePolicyId_organizationId_fkey"
  FOREIGN KEY ("leavePolicyId", "organizationId") REFERENCES "LeavePolicy"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "LeaveBalance_organizationId_leavePolicyId_idx" ON "LeaveBalance"("organizationId", "leavePolicyId");
