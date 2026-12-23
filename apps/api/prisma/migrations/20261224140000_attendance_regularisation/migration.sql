CREATE TYPE "AttendanceRegularisationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "AttendanceRegularisationRequest" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "employeeProfileId" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "proposedCheckInAt" TIMESTAMP(3),
  "proposedCheckOutAt" TIMESTAMP(3),
  "reason" TEXT NOT NULL,
  "status" "AttendanceRegularisationStatus" NOT NULL DEFAULT 'PENDING',
  "reviewedById" TEXT,
  "reviewNote" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AttendanceRegularisationRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AttendanceRegularisationRequest_organizationId_status_date_idx" ON "AttendanceRegularisationRequest"("organizationId", "status", "date");
CREATE INDEX "AttendanceRegularisationRequest_organizationId_employeeProfileId_date_idx" ON "AttendanceRegularisationRequest"("organizationId", "employeeProfileId", "date");
ALTER TABLE "AttendanceRegularisationRequest" ADD CONSTRAINT "AttendanceRegularisationRequest_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceRegularisationRequest" ADD CONSTRAINT "AttendanceRegularisationRequest_employeeProfileId_organizationId_fkey"
  FOREIGN KEY ("employeeProfileId", "organizationId") REFERENCES "EmployeeProfile"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceRegularisationRequest" ADD CONSTRAINT "AttendanceRegularisationRequest_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
