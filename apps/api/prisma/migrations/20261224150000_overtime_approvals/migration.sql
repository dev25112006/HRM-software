CREATE TYPE "OvertimeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "OvertimeRequest" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "employeeProfileId" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "requestedMinutes" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "OvertimeRequestStatus" NOT NULL DEFAULT 'PENDING',
  "reviewedById" TEXT,
  "reviewNote" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OvertimeRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OvertimeRequest_requestedMinutes_check" CHECK ("requestedMinutes" > 0 AND "requestedMinutes" <= 1440)
);

CREATE INDEX "OvertimeRequest_organizationId_status_date_idx" ON "OvertimeRequest"("organizationId", "status", "date");
CREATE INDEX "OvertimeRequest_organizationId_employeeProfileId_date_idx" ON "OvertimeRequest"("organizationId", "employeeProfileId", "date");
ALTER TABLE "OvertimeRequest" ADD CONSTRAINT "OvertimeRequest_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OvertimeRequest" ADD CONSTRAINT "OvertimeRequest_employeeProfileId_organizationId_fkey"
  FOREIGN KEY ("employeeProfileId", "organizationId") REFERENCES "EmployeeProfile"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OvertimeRequest" ADD CONSTRAINT "OvertimeRequest_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
