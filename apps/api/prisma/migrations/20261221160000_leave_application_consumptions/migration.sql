CREATE TYPE "LeaveConsumptionType" AS ENUM ('BASE_BALANCE', 'CARRY_FORWARD');

CREATE TABLE "LeaveApplicationConsumption" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "employeeProfileId" TEXT NOT NULL,
  "leaveApplicationId" TEXT NOT NULL,
  "leaveBalanceId" TEXT NOT NULL,
  "leavePolicyId" TEXT NOT NULL,
  "carryForwardLotId" TEXT,
  "type" "LeaveConsumptionType" NOT NULL,
  "allocationKey" TEXT NOT NULL,
  "days" DECIMAL(6,2) NOT NULL,
  "consumedById" TEXT NOT NULL,
  "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "restoredById" TEXT,
  "restoredAt" TIMESTAMP(3),
  CONSTRAINT "LeaveApplicationConsumption_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeaveApplicationConsumption_days_positive" CHECK ("days" > 0),
  CONSTRAINT "LeaveApplicationConsumption_allocation_consistent" CHECK (("type" = 'BASE_BALANCE' AND "carryForwardLotId" IS NULL AND "allocationKey" = 'BASE') OR ("type" = 'CARRY_FORWARD' AND "carryForwardLotId" IS NOT NULL AND "allocationKey" = 'LOT:' || "carryForwardLotId"))
);

CREATE UNIQUE INDEX "LeaveApplicationConsumption_organizationId_leaveApplicationId_allocationKey_key"
  ON "LeaveApplicationConsumption"("organizationId", "leaveApplicationId", "allocationKey");
CREATE INDEX "LeaveApplicationConsumption_organizationId_leaveApplicationId_restoredAt_idx"
  ON "LeaveApplicationConsumption"("organizationId", "leaveApplicationId", "restoredAt");
CREATE INDEX "LeaveApplicationConsumption_organizationId_leaveBalanceId_idx"
  ON "LeaveApplicationConsumption"("organizationId", "leaveBalanceId");
CREATE INDEX "LeaveApplicationConsumption_organizationId_carryForwardLotId_idx"
  ON "LeaveApplicationConsumption"("organizationId", "carryForwardLotId");
CREATE UNIQUE INDEX "LeaveApplication_id_organizationId_key"
  ON "LeaveApplication"("id", "organizationId");

ALTER TABLE "LeaveApplicationConsumption" ADD CONSTRAINT "LeaveApplicationConsumption_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveApplicationConsumption" ADD CONSTRAINT "LeaveApplicationConsumption_employeeProfileId_organizationId_fkey"
  FOREIGN KEY ("employeeProfileId", "organizationId") REFERENCES "EmployeeProfile"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveApplicationConsumption" ADD CONSTRAINT "LeaveApplicationConsumption_leaveApplicationId_organizationId_fkey"
  FOREIGN KEY ("leaveApplicationId", "organizationId") REFERENCES "LeaveApplication"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveApplicationConsumption" ADD CONSTRAINT "LeaveApplicationConsumption_leaveBalanceId_organizationId_fkey"
  FOREIGN KEY ("leaveBalanceId", "organizationId") REFERENCES "LeaveBalance"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveApplicationConsumption" ADD CONSTRAINT "LeaveApplicationConsumption_leavePolicyId_organizationId_fkey"
  FOREIGN KEY ("leavePolicyId", "organizationId") REFERENCES "LeavePolicy"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveApplicationConsumption" ADD CONSTRAINT "LeaveApplicationConsumption_carryForwardLotId_organizationId_fkey"
  FOREIGN KEY ("carryForwardLotId", "organizationId") REFERENCES "LeaveCarryForwardLot"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveApplicationConsumption" ADD CONSTRAINT "LeaveApplicationConsumption_consumedById_fkey"
  FOREIGN KEY ("consumedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveApplicationConsumption" ADD CONSTRAINT "LeaveApplicationConsumption_restoredById_fkey"
  FOREIGN KEY ("restoredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
