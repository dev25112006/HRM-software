CREATE TABLE "LeaveCarryForwardLot" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "employeeProfileId" TEXT NOT NULL,
  "leaveTypeId" TEXT NOT NULL,
  "leavePolicyId" TEXT NOT NULL,
  "leaveBalanceId" TEXT NOT NULL,
  "grantDays" DECIMAL(6,2) NOT NULL,
  "remainingDays" DECIMAL(6,2) NOT NULL,
  "grantDate" DATE NOT NULL,
  "expiresAt" DATE NOT NULL,
  "sourceReference" TEXT NOT NULL,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LeaveCarryForwardLot_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeaveCarryForwardLot_grant_nonnegative" CHECK ("grantDays" > 0),
  CONSTRAINT "LeaveCarryForwardLot_remaining_valid" CHECK ("remainingDays" >= 0 AND "remainingDays" <= "grantDays"),
  CONSTRAINT "LeaveCarryForwardLot_expiry_after_grant" CHECK ("expiresAt" > "grantDate")
);

CREATE UNIQUE INDEX "LeaveCarryForwardLot_organizationId_sourceReference_key"
  ON "LeaveCarryForwardLot"("organizationId", "sourceReference");
CREATE UNIQUE INDEX "LeaveCarryForwardLot_id_organizationId_key"
  ON "LeaveCarryForwardLot"("id", "organizationId");
CREATE INDEX "LeaveCarryForwardLot_organizationId_employeeProfileId_leaveTypeId_expiresAt_id_idx"
  ON "LeaveCarryForwardLot"("organizationId", "employeeProfileId", "leaveTypeId", "expiresAt", "id");
CREATE INDEX "LeaveCarryForwardLot_organizationId_leaveBalanceId_idx"
  ON "LeaveCarryForwardLot"("organizationId", "leaveBalanceId");

ALTER TABLE "LeaveCarryForwardLot" ADD CONSTRAINT "LeaveCarryForwardLot_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveCarryForwardLot" ADD CONSTRAINT "LeaveCarryForwardLot_employeeProfileId_organizationId_fkey"
  FOREIGN KEY ("employeeProfileId", "organizationId") REFERENCES "EmployeeProfile"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveCarryForwardLot" ADD CONSTRAINT "LeaveCarryForwardLot_leaveTypeId_organizationId_fkey"
  FOREIGN KEY ("leaveTypeId", "organizationId") REFERENCES "LeaveType"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveCarryForwardLot" ADD CONSTRAINT "LeaveCarryForwardLot_leavePolicyId_organizationId_fkey"
  FOREIGN KEY ("leavePolicyId", "organizationId") REFERENCES "LeavePolicy"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveCarryForwardLot" ADD CONSTRAINT "LeaveCarryForwardLot_leaveBalanceId_organizationId_fkey"
  FOREIGN KEY ("leaveBalanceId", "organizationId") REFERENCES "LeaveBalance"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveCarryForwardLot" ADD CONSTRAINT "LeaveCarryForwardLot_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
