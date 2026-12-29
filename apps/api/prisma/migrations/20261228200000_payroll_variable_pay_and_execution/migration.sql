ALTER TYPE "PayrollPeriodStatus" ADD VALUE IF NOT EXISTS 'PENDING_APPROVAL';

CREATE TYPE "PayrollVariablePayStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED');
CREATE TYPE "PayrollPaymentExecutionStatus" AS ENUM ('NOT_INITIATED', 'PENDING', 'PROCESSING', 'PARTIALLY_PAID', 'PAID', 'FAILED', 'CANCELLED');
CREATE TYPE "PayrollBankExportStatus" AS ENUM ('PREPARED', 'GENERATED', 'SUBMITTED', 'FAILED', 'SUBMISSION_UNKNOWN');

ALTER TABLE "PayrollPeriod" ADD COLUMN "paymentStatus" "PayrollPaymentExecutionStatus" NOT NULL DEFAULT 'NOT_INITIATED';
WITH balances AS (
    SELECT p."id" AS "periodId", r."currency",
           SUM(r."netPay" + COALESCE(a."adjustment", 0)) AS "due",
           SUM(COALESCE(pay."paid", 0)) AS "paid"
    FROM "PayrollPeriod" p
    JOIN "PayrollRecord" r ON r."payrollPeriodId" = p."id" AND r."organizationId" = p."organizationId"
    LEFT JOIN LATERAL (SELECT SUM(x."amount") AS "adjustment" FROM "PayrollAdjustment" x WHERE x."payrollRecordId" = r."id" AND x."organizationId" = r."organizationId" AND x."status" = 'APPROVED') a ON TRUE
    LEFT JOIN LATERAL (SELECT SUM(x."amount") AS "paid" FROM "PayrollPayment" x WHERE x."payrollRecordId" = r."id" AND x."organizationId" = r."organizationId" AND x."status" = 'RECORDED') pay ON TRUE
    GROUP BY p."id", r."currency"
), period_state AS (
    SELECT "periodId", BOOL_AND("paid" >= "due") AS "allPaid", BOOL_OR("paid" > 0) AS "somePaid"
    FROM balances GROUP BY "periodId"
)
UPDATE "PayrollPeriod" p SET "paymentStatus" = CASE WHEN s."allPaid" THEN 'PAID'::"PayrollPaymentExecutionStatus" WHEN s."somePaid" THEN 'PARTIALLY_PAID'::"PayrollPaymentExecutionStatus" ELSE 'NOT_INITIATED'::"PayrollPaymentExecutionStatus" END
FROM period_state s WHERE p."id" = s."periodId";
ALTER TABLE "PayrollPayment" ADD COLUMN "executionStatus" "PayrollPaymentExecutionStatus" NOT NULL DEFAULT 'PAID';
ALTER TABLE "PayrollPayment" ADD COLUMN "failureReason" VARCHAR(500);
ALTER TABLE "PayrollPayment" ADD COLUMN "providerReference" VARCHAR(160);
ALTER TABLE "PayrollPayment" ADD COLUMN "reconciliationStatus" VARCHAR(40);

CREATE TABLE "PayrollVariablePay" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "payrollPeriodId" TEXT NOT NULL,
    "employeeProfileId" TEXT NOT NULL,
    "earningType" VARCHAR(80) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "supportingReference" VARCHAR(500),
    "status" "PayrollVariablePayStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewReason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayrollVariablePay_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PayrollVariablePay_id_organizationId_key" ON "PayrollVariablePay"("id", "organizationId");
CREATE INDEX "PayrollVariablePay_organizationId_payrollPeriodId_status_idx" ON "PayrollVariablePay"("organizationId", "payrollPeriodId", "status");
CREATE INDEX "PayrollVariablePay_organizationId_employeeProfileId_effectiveDate_idx" ON "PayrollVariablePay"("organizationId", "employeeProfileId", "effectiveDate");

ALTER TABLE "PayrollVariablePay" ADD CONSTRAINT "PayrollVariablePay_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollVariablePay" ADD CONSTRAINT "PayrollVariablePay_payrollPeriodId_organizationId_fkey" FOREIGN KEY ("payrollPeriodId", "organizationId") REFERENCES "PayrollPeriod"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollVariablePay" ADD CONSTRAINT "PayrollVariablePay_employeeProfileId_organizationId_fkey" FOREIGN KEY ("employeeProfileId", "organizationId") REFERENCES "EmployeeProfile"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollVariablePay" ADD CONSTRAINT "PayrollVariablePay_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollVariablePay" ADD CONSTRAINT "PayrollVariablePay_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "PayrollBankExport" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "payrollPeriodId" TEXT NOT NULL,
    "providerId" VARCHAR(80) NOT NULL,
    "formatId" VARCHAR(100) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "exportHash" VARCHAR(64) NOT NULL,
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "status" "PayrollBankExportStatus" NOT NULL DEFAULT 'GENERATED',
    "providerReference" VARCHAR(160),
    "failureReason" VARCHAR(500),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollBankExport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PayrollBankExport_organizationId_idempotencyKey_key" ON "PayrollBankExport"("organizationId", "idempotencyKey");
CREATE UNIQUE INDEX "PayrollBankExport_organizationId_payrollPeriodId_providerId_formatId_key" ON "PayrollBankExport"("organizationId", "payrollPeriodId", "providerId", "formatId");
CREATE INDEX "PayrollBankExport_organizationId_payrollPeriodId_createdAt_idx" ON "PayrollBankExport"("organizationId", "payrollPeriodId", "createdAt");
ALTER TABLE "PayrollBankExport" ADD CONSTRAINT "PayrollBankExport_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollBankExport" ADD CONSTRAINT "PayrollBankExport_payrollPeriodId_organizationId_fkey" FOREIGN KEY ("payrollPeriodId", "organizationId") REFERENCES "PayrollPeriod"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollBankExport" ADD CONSTRAINT "PayrollBankExport_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
