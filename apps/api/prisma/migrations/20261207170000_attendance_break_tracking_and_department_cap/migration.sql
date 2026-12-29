BEGIN;

-- Attendance breaks are tenant-scoped and tied to the employee's daily punch.
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_id_organizationId_key"
  UNIQUE ("id", "organizationId");

CREATE TABLE "AttendanceBreak" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "attendanceRecordId" TEXT NOT NULL,
  "employeeProfileId" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endedAt" TIMESTAMP(3),
  "durationMinutes" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AttendanceBreak_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AttendanceBreak_organizationId_employeeProfileId_startedAt_idx"
  ON "AttendanceBreak"("organizationId", "employeeProfileId", "startedAt");
CREATE INDEX "AttendanceBreak_attendanceRecordId_endedAt_idx"
  ON "AttendanceBreak"("attendanceRecordId", "endedAt");
CREATE UNIQUE INDEX "AttendanceBreak_one_open_per_employee"
  ON "AttendanceBreak"("organizationId", "employeeProfileId") WHERE "endedAt" IS NULL;
ALTER TABLE "AttendanceBreak" ADD CONSTRAINT "AttendanceBreak_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceBreak" ADD CONSTRAINT "AttendanceBreak_attendanceRecordId_organizationId_fkey"
  FOREIGN KEY ("attendanceRecordId", "organizationId") REFERENCES "AttendanceRecord"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceBreak" ADD CONSTRAINT "AttendanceBreak_employeeProfileId_organizationId_fkey"
  FOREIGN KEY ("employeeProfileId", "organizationId") REFERENCES "EmployeeProfile"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Refresh catalog and active subscription snapshots so direct API writes use
-- the Professional plan's new three-department cap immediately.
UPDATE "SubscriptionPlan" plan
SET "entitlements" = COALESCE(plan."entitlements", '{}'::jsonb) || jsonb_build_object('maxDepartments', 3),
    "updatedAt" = CURRENT_TIMESTAMP
FROM "Product" product
WHERE product."id" = plan."productId" AND product."slug" = 'hrm' AND plan."key" = 'professional';

UPDATE "TenantSubscription" subscription
SET "entitlements" = COALESCE(subscription."entitlements", '{}'::jsonb) || jsonb_build_object('maxDepartments', 3),
    "updatedAt" = CURRENT_TIMESTAMP
FROM "SubscriptionPlan" plan
WHERE subscription."planId" = plan."id" AND plan."key" = 'professional';

COMMIT;
