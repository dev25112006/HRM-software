CREATE TYPE "PayrollPaymentStatus" AS ENUM ('RECORDED', 'REVERSED');
CREATE TYPE "PayrollAdjustmentStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "PayrollStatutoryScheme" AS ENUM ('PF', 'ESI', 'PT', 'TDS');

CREATE UNIQUE INDEX "PayrollRecord_id_organizationId_key" ON "PayrollRecord"("id", "organizationId");

CREATE TABLE "PayrollPayment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "payrollRecordId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "paymentDate" DATE NOT NULL,
    "method" VARCHAR(30) NOT NULL,
    "referenceNumber" VARCHAR(120),
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "status" "PayrollPaymentStatus" NOT NULL DEFAULT 'RECORDED',
    "createdById" TEXT NOT NULL,
    "reversedById" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reversalReason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollPayment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PayrollAdjustment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "payrollRecordId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "supportingDetails" TEXT NOT NULL,
    "status" "PayrollAdjustmentStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "reviewReason" VARCHAR(500),
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayrollAdjustment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OrganizationPayrollStatutoryProfile" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "state" VARCHAR(100) NOT NULL,
    "taxYear" VARCHAR(12) NOT NULL,
    "pfApplicable" BOOLEAN NOT NULL,
    "esiApplicable" BOOLEAN NOT NULL,
    "professionTaxApplicable" BOOLEAN NOT NULL,
    "tdsApplicable" BOOLEAN NOT NULL,
    "encryptedIdentifiers" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OrganizationPayrollStatutoryProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PayrollStatutoryRuleVersion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scheme" "PayrollStatutoryScheme" NOT NULL,
    "jurisdiction" VARCHAR(80) NOT NULL,
    "taxYear" VARCHAR(12) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "sourceUrl" VARCHAR(500) NOT NULL,
    "rules" JSONB NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    CONSTRAINT "PayrollStatutoryRuleVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PayrollPayment_organizationId_idempotencyKey_key" ON "PayrollPayment"("organizationId", "idempotencyKey");
CREATE UNIQUE INDEX "PayrollPayment_id_organizationId_key" ON "PayrollPayment"("id", "organizationId");
CREATE INDEX "PayrollPayment_organizationId_payrollRecordId_paymentDate_idx" ON "PayrollPayment"("organizationId", "payrollRecordId", "paymentDate");
CREATE INDEX "PayrollPayment_organizationId_status_idx" ON "PayrollPayment"("organizationId", "status");
CREATE UNIQUE INDEX "PayrollAdjustment_id_organizationId_key" ON "PayrollAdjustment"("id", "organizationId");
CREATE INDEX "PayrollAdjustment_organizationId_payrollRecordId_status_idx" ON "PayrollAdjustment"("organizationId", "payrollRecordId", "status");
CREATE INDEX "PayrollAdjustment_organizationId_status_createdAt_idx" ON "PayrollAdjustment"("organizationId", "status", "createdAt");
CREATE UNIQUE INDEX "OrganizationPayrollStatutoryProfile_organizationId_key" ON "OrganizationPayrollStatutoryProfile"("organizationId");
CREATE INDEX "OrganizationPayrollStatutoryProfile_organizationId_idx" ON "OrganizationPayrollStatutoryProfile"("organizationId");
CREATE UNIQUE INDEX "PayrollStatutoryRuleVersion_id_organizationId_key" ON "PayrollStatutoryRuleVersion"("id", "organizationId");
CREATE INDEX "PayrollStatutoryRuleVersion_organizationId_scheme_jurisdiction_taxYear_effectiveFrom_idx" ON "PayrollStatutoryRuleVersion"("organizationId", "scheme", "jurisdiction", "taxYear", "effectiveFrom");

ALTER TABLE "PayrollPayment" ADD CONSTRAINT "PayrollPayment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollPayment" ADD CONSTRAINT "PayrollPayment_payrollRecordId_organizationId_fkey" FOREIGN KEY ("payrollRecordId", "organizationId") REFERENCES "PayrollRecord"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollPayment" ADD CONSTRAINT "PayrollPayment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollPayment" ADD CONSTRAINT "PayrollPayment_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PayrollAdjustment" ADD CONSTRAINT "PayrollAdjustment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollAdjustment" ADD CONSTRAINT "PayrollAdjustment_payrollRecordId_organizationId_fkey" FOREIGN KEY ("payrollRecordId", "organizationId") REFERENCES "PayrollRecord"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollAdjustment" ADD CONSTRAINT "PayrollAdjustment_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollAdjustment" ADD CONSTRAINT "PayrollAdjustment_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OrganizationPayrollStatutoryProfile" ADD CONSTRAINT "OrganizationPayrollStatutoryProfile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollStatutoryRuleVersion" ADD CONSTRAINT "PayrollStatutoryRuleVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollStatutoryRuleVersion" ADD CONSTRAINT "PayrollStatutoryRuleVersion_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
