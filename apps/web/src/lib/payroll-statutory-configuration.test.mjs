import assert from 'node:assert/strict';
import { buildPayrollStatutoryConfigurationPayload } from './payroll-statutory-configuration.ts';

const responseDerivedFlags = {
  pfEstablishmentConfigured: false,
  esiEstablishmentConfigured: false,
  professionTaxJurisdictionConfigured: false,
};
const values = {
  state: 'Uttar Pradesh',
  taxYear: '2026-27',
  pfApplicabilityStatus: 'UNVERIFIED',
  pfApplicabilityReason: '',
  esiApplicabilityStatus: 'UNVERIFIED',
  esiApplicabilityReason: '',
  professionTaxApplicabilityStatus: 'NOT_APPLICABLE',
  professionTaxApplicabilityReason: 'Uttar Pradesh does not levy salaried employee Professional Tax.',
  tdsApplicabilityStatus: 'APPLICABLE',
  tdsApplicabilityReason: 'Organization administrator verified salary TDS applicability for TY 2026-27.',
  ...responseDerivedFlags,
};

const payload = buildPayrollStatutoryConfigurationPayload(values, {
  pfEstablishmentCode: '',
  esiEstablishmentCode: '',
  professionTaxJurisdiction: '',
});

assert.equal(payload.state, 'Uttar Pradesh');
assert.equal(payload.taxYear, '2026-27');
assert.equal(payload.pfApplicable, false);
assert.equal(payload.pfEstablishmentCode, '');
assert.equal(payload.esiApplicable, false);
assert.equal(payload.esiEstablishmentCode, '');
assert.equal(payload.professionTaxApplicable, false);
assert.equal(payload.professionTaxJurisdiction, '');
assert.equal(payload.tdsApplicable, true);
assert.equal('pfEstablishmentConfigured' in payload, false);
assert.equal('esiEstablishmentConfigured' in payload, false);
assert.equal('professionTaxJurisdictionConfigured' in payload, false);

console.log('Payroll statutory configuration payload allowlist passed.');
