import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PayrollStatutoryConfigurationDto } from './dto/payroll-statutory-configuration.dto';

describe('PayrollStatutoryConfigurationDto', () => {
  const supportedPayload = {
    state: 'Uttar Pradesh',
    taxYear: '2026-27',
    pfApplicabilityStatus: 'UNVERIFIED',
    pfApplicable: false,
    pfEstablishmentCode: '',
    esiApplicabilityStatus: 'UNVERIFIED',
    esiApplicable: false,
    esiEstablishmentCode: '',
    professionTaxApplicabilityStatus: 'NOT_APPLICABLE',
    professionTaxApplicabilityReason: 'Uttar Pradesh does not levy salaried employee Professional Tax.',
    professionTaxApplicable: false,
    professionTaxJurisdiction: '',
    tdsApplicabilityStatus: 'APPLICABLE',
    tdsApplicabilityReason: 'Organization administrator verified salary TDS applicability for TY 2026-27.',
    tdsApplicable: true,
  };

  it('accepts disabled PF/ESI and PT with empty identifiers while preserving tax year and enabled TDS', async () => {
    const dto = plainToInstance(PayrollStatutoryConfigurationDto, supportedPayload);
    await expect(validate(dto, { whitelist: true, forbidNonWhitelisted: true })).resolves.toHaveLength(0);
  });

  it('rejects response-only configured flags under strict whitelist validation', async () => {
    const dto = plainToInstance(PayrollStatutoryConfigurationDto, {
      ...supportedPayload,
      pfEstablishmentConfigured: false,
      esiEstablishmentConfigured: false,
      professionTaxJurisdictionConfigured: false,
    });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.map((error) => error.property)).toEqual([
      'pfEstablishmentConfigured',
      'esiEstablishmentConfigured',
      'professionTaxJurisdictionConfigured',
    ]);
  });
});
