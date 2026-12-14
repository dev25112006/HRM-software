BEGIN;

ALTER TABLE "AttendanceRecord"
  ADD COLUMN "actualWorkMinutes" INTEGER;

CREATE UNIQUE INDEX "AttendanceRecord_one_open_punch_per_employee"
  ON "AttendanceRecord"("organizationId", "employeeProfileId")
  WHERE "checkInAt" IS NOT NULL AND "checkOutAt" IS NULL AND "source" <> 'IMPORT';

COMMIT;
