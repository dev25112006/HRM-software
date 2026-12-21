BEGIN;

CREATE TYPE "HolidayStatus" AS ENUM ('ACTIVE', 'INACTIVE');

CREATE TABLE "OrganizationHoliday" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "date" DATE NOT NULL,
  "scopeKey" VARCHAR(64) NOT NULL,
  "description" VARCHAR(1000),
  "type" VARCHAR(40) NOT NULL DEFAULT 'PUBLIC',
  "paid" BOOLEAN NOT NULL DEFAULT TRUE,
  "status" "HolidayStatus" NOT NULL DEFAULT 'ACTIVE',
  "branchId" TEXT,
  "departmentId" TEXT,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrganizationHoliday_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrganizationHoliday_id_organizationId_key" UNIQUE ("id", "organizationId"),
  CONSTRAINT "OrganizationHoliday_organizationId_scopeKey_key" UNIQUE ("organizationId", "scopeKey"),
  CONSTRAINT "OrganizationHoliday_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "OrganizationHoliday_branchId_organizationId_fkey"
    FOREIGN KEY ("branchId", "organizationId") REFERENCES "Branch"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrganizationHoliday_departmentId_organizationId_fkey"
    FOREIGN KEY ("departmentId", "organizationId") REFERENCES "Department"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrganizationHoliday_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "OrganizationHoliday_organizationId_date_status_idx" ON "OrganizationHoliday"("organizationId", "date", "status");
CREATE INDEX "OrganizationHoliday_organizationId_branchId_date_idx" ON "OrganizationHoliday"("organizationId", "branchId", "date");
CREATE INDEX "OrganizationHoliday_organizationId_departmentId_date_idx" ON "OrganizationHoliday"("organizationId", "departmentId", "date");

COMMIT;
