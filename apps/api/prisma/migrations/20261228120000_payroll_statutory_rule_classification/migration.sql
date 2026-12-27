CREATE TYPE "PayrollStatutoryRuleClassification" AS ENUM ('OFFICIAL', 'SYNTHETIC_TEST_ONLY');

ALTER TABLE "PayrollStatutoryRuleVersion"
  ADD COLUMN "classification" "PayrollStatutoryRuleClassification" NOT NULL DEFAULT 'OFFICIAL';

ALTER TABLE "Organization"
  ADD COLUMN "syntheticPayrollTestOnly" BOOLEAN NOT NULL DEFAULT false;
