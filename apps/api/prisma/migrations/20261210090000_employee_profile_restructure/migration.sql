ALTER TYPE "EmploymentType" ADD VALUE 'TEMPORARY';
ALTER TYPE "EmploymentType" ADD VALUE 'FREELANCER';

ALTER TYPE "EmploymentStatus" ADD VALUE 'PROBATION';
ALTER TYPE "EmploymentStatus" ADD VALUE 'NOTICE_PERIOD';
ALTER TYPE "EmploymentStatus" ADD VALUE 'INACTIVE';

CREATE TYPE "SalaryType" AS ENUM ('MONTHLY', 'ANNUAL', 'HOURLY');
CREATE TYPE "EmployeeProfileOptionCategory" AS ENUM (
    'BUSINESS_UNIT',
    'TEAM',
    'WORK_LOCATION',
    'COST_CENTER',
    'EMPLOYEE_CATEGORY',
    'NATIONALITY',
    'MARITAL_STATUS'
);

ALTER TABLE "EmployeeSalaryAssignment"
    ADD COLUMN "salaryType" "SalaryType" NOT NULL DEFAULT 'MONTHLY',
    ADD COLUMN "salaryAmount" DECIMAL(14,2),
    ADD COLUMN "monthlyBaseSalaryOverride" DECIMAL(14,2),
    ADD COLUMN "annualCtc" DECIMAL(14,2);

CREATE TABLE "EmployeeProfileDetails" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "employeeProfileId" TEXT NOT NULL,
    "personalEmail" TEXT,
    "alternatePhone" TEXT,
    "maritalStatus" TEXT,
    "bloodGroup" TEXT,
    "currentAddress" TEXT,
    "permanentAddress" TEXT,
    "city" TEXT,
    "state" TEXT,
    "country" TEXT,
    "postalCode" TEXT,
    "emergencyContactName" TEXT,
    "emergencyContactRelationship" TEXT,
    "emergencyContactPhone" TEXT,
    "emergencyContactEmail" TEXT,
    "probationEndDate" DATE,
    "confirmationDate" DATE,
    "workLocation" TEXT,
    "businessUnit" TEXT,
    "team" TEXT,
    "costCenter" TEXT,
    "employeeCategory" TEXT,
    "noticePeriodDays" INTEGER,
    "contractStartDate" DATE,
    "contractEndDate" DATE,
    "exitDate" DATE,
    "exitReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeProfileDetails_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EmployeeProfileOption" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "category" "EmployeeProfileOptionCategory" NOT NULL,
    "value" TEXT NOT NULL,
    "normalizedValue" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeProfileOption_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EmployeePayrollPrivateDetails" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "employeeProfileId" TEXT NOT NULL,
    "encryptedDetails" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeePayrollPrivateDetails_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmployeeProfileDetails_employeeProfileId_organizationId_key"
    ON "EmployeeProfileDetails"("employeeProfileId", "organizationId");
CREATE INDEX "EmployeeProfileDetails_organizationId_idx"
    ON "EmployeeProfileDetails"("organizationId");

CREATE UNIQUE INDEX "EmployeeProfileOption_organizationId_category_normalizedValue_key"
    ON "EmployeeProfileOption"("organizationId", "category", "normalizedValue");
CREATE INDEX "EmployeeProfileOption_organizationId_category_value_idx"
    ON "EmployeeProfileOption"("organizationId", "category", "value");

CREATE UNIQUE INDEX "EmployeePayrollPrivateDetails_employeeProfileId_organizationId_key"
    ON "EmployeePayrollPrivateDetails"("employeeProfileId", "organizationId");
CREATE INDEX "EmployeePayrollPrivateDetails_organizationId_idx"
    ON "EmployeePayrollPrivateDetails"("organizationId");

ALTER TABLE "EmployeeProfileDetails"
    ADD CONSTRAINT "EmployeeProfileDetails_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeProfileDetails"
    ADD CONSTRAINT "EmployeeProfileDetails_employeeProfileId_organizationId_fkey"
    FOREIGN KEY ("employeeProfileId", "organizationId") REFERENCES "EmployeeProfile"("id", "organizationId")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmployeeProfileOption"
    ADD CONSTRAINT "EmployeeProfileOption_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmployeePayrollPrivateDetails"
    ADD CONSTRAINT "EmployeePayrollPrivateDetails_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeePayrollPrivateDetails"
    ADD CONSTRAINT "EmployeePayrollPrivateDetails_employeeProfileId_organizationId_fkey"
    FOREIGN KEY ("employeeProfileId", "organizationId") REFERENCES "EmployeeProfile"("id", "organizationId")
    ON DELETE CASCADE ON UPDATE CASCADE;
