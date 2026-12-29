CREATE TYPE "PayrollApplicabilityStatus" AS ENUM ('UNVERIFIED', 'APPLICABLE', 'NOT_APPLICABLE');

ALTER TABLE "OrganizationPayrollStatutoryProfile"
  ADD COLUMN "pfApplicabilityStatus" "PayrollApplicabilityStatus" NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN "pfApplicabilityReason" VARCHAR(500),
  ADD COLUMN "esiApplicabilityStatus" "PayrollApplicabilityStatus" NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN "esiApplicabilityReason" VARCHAR(500),
  ADD COLUMN "professionTaxApplicabilityStatus" "PayrollApplicabilityStatus" NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN "professionTaxApplicabilityReason" VARCHAR(500),
  ADD COLUMN "tdsApplicabilityStatus" "PayrollApplicabilityStatus" NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN "tdsApplicabilityReason" VARCHAR(500);

ALTER TABLE "OrganizationPayrollStatutoryProfile"
  ADD CONSTRAINT "OrganizationPayrollStatutoryProfile_pf_na_reason"
    CHECK ("pfApplicabilityStatus" <> 'NOT_APPLICABLE' OR NULLIF(BTRIM("pfApplicabilityReason"), '') IS NOT NULL),
  ADD CONSTRAINT "OrganizationPayrollStatutoryProfile_esi_na_reason"
    CHECK ("esiApplicabilityStatus" <> 'NOT_APPLICABLE' OR NULLIF(BTRIM("esiApplicabilityReason"), '') IS NOT NULL),
  ADD CONSTRAINT "OrganizationPayrollStatutoryProfile_pt_na_reason"
    CHECK ("professionTaxApplicabilityStatus" <> 'NOT_APPLICABLE' OR NULLIF(BTRIM("professionTaxApplicabilityReason"), '') IS NOT NULL),
  ADD CONSTRAINT "OrganizationPayrollStatutoryProfile_tds_na_reason"
    CHECK ("tdsApplicabilityStatus" <> 'NOT_APPLICABLE' OR NULLIF(BTRIM("tdsApplicabilityReason"), '') IS NOT NULL),
  ADD CONSTRAINT "OrganizationPayrollStatutoryProfile_pf_applicable_evidence"
    CHECK ("pfApplicabilityStatus" <> 'APPLICABLE' OR NULLIF(BTRIM("pfApplicabilityReason"), '') IS NOT NULL),
  ADD CONSTRAINT "OrganizationPayrollStatutoryProfile_esi_applicable_evidence"
    CHECK ("esiApplicabilityStatus" <> 'APPLICABLE' OR NULLIF(BTRIM("esiApplicabilityReason"), '') IS NOT NULL),
  ADD CONSTRAINT "OrganizationPayrollStatutoryProfile_pt_applicable_evidence"
    CHECK ("professionTaxApplicabilityStatus" <> 'APPLICABLE' OR NULLIF(BTRIM("professionTaxApplicabilityReason"), '') IS NOT NULL),
  ADD CONSTRAINT "OrganizationPayrollStatutoryProfile_tds_applicable_evidence"
    CHECK ("tdsApplicabilityStatus" <> 'APPLICABLE' OR NULLIF(BTRIM("tdsApplicabilityReason"), '') IS NOT NULL);
