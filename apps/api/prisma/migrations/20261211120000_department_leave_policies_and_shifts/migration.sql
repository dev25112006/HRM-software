CREATE TABLE "DepartmentLeavePolicy" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "leaveTypeId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "entitlementDays" DECIMAL(6,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DepartmentLeavePolicy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DepartmentLeavePolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DepartmentLeavePolicy_departmentId_organizationId_fkey" FOREIGN KEY ("departmentId", "organizationId") REFERENCES "Department"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DepartmentLeavePolicy_leaveTypeId_organizationId_fkey" FOREIGN KEY ("leaveTypeId", "organizationId") REFERENCES "LeaveType"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "DepartmentLeavePolicy_organizationId_departmentId_leaveTypeId_year_key" ON "DepartmentLeavePolicy"("organizationId", "departmentId", "leaveTypeId", "year");
CREATE INDEX "DepartmentLeavePolicy_organizationId_year_idx" ON "DepartmentLeavePolicy"("organizationId", "year");

ALTER TABLE "EmployeeShiftAssignment"
  ALTER COLUMN "employeeProfileId" DROP NOT NULL,
  ADD COLUMN "departmentId" TEXT,
  ADD CONSTRAINT "EmployeeShiftAssignment_target_check" CHECK (
    ("employeeProfileId" IS NOT NULL AND "departmentId" IS NULL) OR
    ("employeeProfileId" IS NULL AND "departmentId" IS NOT NULL)
  ),
  ADD CONSTRAINT "EmployeeShiftAssignment_departmentId_organizationId_fkey"
    FOREIGN KEY ("departmentId", "organizationId") REFERENCES "Department"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "EmployeeShiftAssignment_organizationId_departmentId_effectiveFrom_key"
  ON "EmployeeShiftAssignment"("organizationId", "departmentId", "effectiveFrom");
CREATE INDEX "EmployeeShiftAssignment_departmentId_effectiveFrom_idx"
  ON "EmployeeShiftAssignment"("departmentId", "effectiveFrom");
