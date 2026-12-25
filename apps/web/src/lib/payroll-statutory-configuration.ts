export type PayrollApplicabilityStatus = 'UNVERIFIED' | 'APPLICABLE' | 'NOT_APPLICABLE';

export interface PayrollStatutoryConfigurationFormValues {
  state: string;
  taxYear: string;
  pfApplicabilityStatus: PayrollApplicabilityStatus;
  pfApplicabilityReason: string;
  esiApplicabilityStatus: PayrollApplicabilityStatus;
  esiApplicabilityReason: string;
  professionTaxApplicabilityStatus: PayrollApplicabilityStatus;
  professionTaxApplicabilityReason: string;
  tdsApplicabilityStatus: PayrollApplicabilityStatus;
  tdsApplicabilityReason: string;
}

export interface PayrollStatutoryConfigurationPayload extends PayrollStatutoryConfigurationFormValues {
  pfApplicable: boolean;
  esiApplicable: boolean;
  professionTaxApplicable: boolean;
  tdsApplicable: boolean;
  pfEstablishmentCode: string;
  esiEstablishmentCode: string;
  professionTaxJurisdiction: string;
}

export function buildPayrollStatutoryConfigurationPayload(
  values: PayrollStatutoryConfigurationFormValues,
  identifiers: { pfEstablishmentCode: string; esiEstablishmentCode: string; professionTaxJurisdiction: string },
): PayrollStatutoryConfigurationPayload {
  return {
    state: values.state,
    taxYear: values.taxYear,
    pfApplicabilityStatus: values.pfApplicabilityStatus,
    pfApplicabilityReason: values.pfApplicabilityReason,
    esiApplicabilityStatus: values.esiApplicabilityStatus,
    esiApplicabilityReason: values.esiApplicabilityReason,
    professionTaxApplicabilityStatus: values.professionTaxApplicabilityStatus,
    professionTaxApplicabilityReason: values.professionTaxApplicabilityReason,
    tdsApplicabilityStatus: values.tdsApplicabilityStatus,
    tdsApplicabilityReason: values.tdsApplicabilityReason,
    pfApplicable: values.pfApplicabilityStatus === 'APPLICABLE',
    esiApplicable: values.esiApplicabilityStatus === 'APPLICABLE',
    professionTaxApplicable: values.professionTaxApplicabilityStatus === 'APPLICABLE',
    tdsApplicable: values.tdsApplicabilityStatus === 'APPLICABLE',
    pfEstablishmentCode: identifiers.pfEstablishmentCode,
    esiEstablishmentCode: identifiers.esiEstablishmentCode,
    professionTaxJurisdiction: identifiers.professionTaxJurisdiction,
  };
}
