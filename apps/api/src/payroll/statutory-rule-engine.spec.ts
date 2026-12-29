import { calculateStatutoryDeductions, selectStatutoryRuleVersion, statutoryRuleFingerprint, StatutoryRuleError, type StatutoryRuleVersion } from './statutory-rule-engine';

const start = new Date('2026-04-01T00:00:00.000Z');
const end = new Date('2026-04-30T00:00:00.000Z');
const official = (overrides: Partial<StatutoryRuleVersion> = {}): StatutoryRuleVersion => ({
  id: 'rule-1', organizationId: 'org-1', scheme: 'PF', jurisdiction: 'IN', sourceUrl: 'https://official.example/rules',
  effectiveFrom: new Date('2026-04-01T00:00:00.000Z'), effectiveTo: new Date('2027-03-31T00:00:00.000Z'),
  classification: 'OFFICIAL', verifiedAt: new Date('2026-03-01T00:00:00.000Z'), verifiedById: 'verifier-1',
  rules: { wageCap: 20000, employeeRate: 10, employerRate: 10, wageComponents: ['BASIC', 'DA'] }, ...overrides,
});
const synthetic = (overrides: Partial<StatutoryRuleVersion> = {}): StatutoryRuleVersion => official({
  classification: 'SYNTHETIC_TEST_ONLY', verifiedAt: null, verifiedById: null,
  rules: { wageCap: 20000, employeeRate: 10, employerRate: 10, wageComponents: ['BASIC', 'DA'] }, ...overrides,
});
const testContext = (overrides: Record<string, unknown> = {}) => ({ organizationId: 'org-1', scheme: 'PF' as const, jurisdiction: 'IN', periodStart: start, periodEnd: end, syntheticOrganization: true, execution: 'test' as const, ...overrides });

describe('statutory rule version selection', () => {
  it('selects an effective verified official rule scoped to organization, scheme and jurisdiction', () => {
    expect(selectStatutoryRuleVersion([official()], { ...testContext(), syntheticOrganization: false }).id).toBe('rule-1');
  });
  it('rejects synthetic rules for ordinary organizations and production, including wrongly marked organizations', () => {
    expect(() => selectStatutoryRuleVersion([synthetic()], testContext({ syntheticOrganization: false }))).toThrow(StatutoryRuleError);
    expect(() => selectStatutoryRuleVersion([synthetic()], testContext({ execution: 'production' }))).toThrow('Production payroll cannot use synthetic statutory rules');
  });
  it.each([
    [[], 'MISSING_RULE_VERSION'],
    [[official({ effectiveTo: new Date('2026-03-31T00:00:00.000Z') })], 'EXPIRED_RULE_VERSION'],
    [[official({ effectiveFrom: new Date('2026-05-01T00:00:00.000Z'), effectiveTo: null })], 'FUTURE_RULE_VERSION'],
    [[official(), official({ id: 'rule-2' })], 'OVERLAPPING_RULE_VERSIONS'],
    [[official(), official({ id: 'partial-rule', effectiveFrom: new Date('2026-04-15T00:00:00.000Z'), effectiveTo: new Date('2026-04-20T00:00:00.000Z') })], 'OVERLAPPING_RULE_VERSIONS'],
    [[official({ organizationId: 'other-org' })], 'MISSING_RULE_VERSION'],
    [[official({ jurisdiction: 'OTHER' })], 'MISSING_RULE_VERSION'],
    [[official({ scheme: 'ESI' })], 'MISSING_RULE_VERSION'],
    [[official({ verifiedAt: null })], 'OFFICIAL_RULE_UNVERIFIED'],
    [[official({ sourceUrl: ' ' })], 'OFFICIAL_RULE_UNVERIFIED'],
  ])('rejects unsafe/missing selection with %s', (versions, code) => {
    try { selectStatutoryRuleVersion(versions as StatutoryRuleVersion[], { ...testContext(), syntheticOrganization: false }); fail('expected selection to fail'); }
    catch (error) { expect(error).toBeInstanceOf(StatutoryRuleError); expect((error as StatutoryRuleError).code).toBe(code); }
  });
  it('selects synthetic only for a designated test organization in test execution', () => {
    expect(selectStatutoryRuleVersion([synthetic()], testContext()).classification).toBe('SYNTHETIC_TEST_ONLY');
  });
  it('requires official TDS rules to declare tax-year and regime configurations', () => {
    expect(() => selectStatutoryRuleVersion([official({ scheme: 'TDS', rules: { flatRate: 5 } })], { ...testContext(), scheme: 'TDS', syntheticOrganization: false })).toThrow('progressive slabs');
  });
});

describe('synthetic payroll calculations', () => {
  const allRules: Partial<Record<'PF' | 'ESI' | 'PT' | 'TDS', StatutoryRuleVersion>> = {
    PF: synthetic({ scheme: 'PF', rules: { wageCap: 20000, employeeRate: 10, employerRate: 10, wageComponents: ['BASIC', 'DA'] } }),
    ESI: synthetic({ id: 'esi', scheme: 'ESI', rules: { grossEligibilityThreshold: 25000, employeeRate: 1, employerRate: 2 } }),
    PT: synthetic({ id: 'pt', scheme: 'PT', rules: { slabs: [{ minimumGross: 0, maximumGross: 15000, amount: 0 }, { minimumGross: 15001, maximumGross: 25000, amount: 100 }, { minimumGross: 25001, maximumGross: null, amount: 200 }] } }),
    TDS: synthetic({ id: 'tds', scheme: 'TDS', rules: { flatRate: 5 } }),
  };
  it.each([
    ['A', 30000, { BASIC: 20000, DA: 5000, HRA: 5000 }, { PF: 2000, ESI: 0, PT: 200, TDS: 1500 }, { PF: 2000, ESI: 0, PT: 0, TDS: 0 }],
    ['B', 18000, { BASIC: 12000, DA: 3000, HRA: 3000 }, { PF: 1500, ESI: 180, PT: 100, TDS: 900 }, { PF: 1500, ESI: 360, PT: 0, TDS: 0 }],
    ['C', 12000, { BASIC: 10000, DA: 0, HRA: 2000 }, { PF: 1000, ESI: 120, PT: 0, TDS: 600 }, { PF: 1000, ESI: 240, PT: 0, TDS: 0 }],
  ])('calculates synthetic employee %s employee and employer shares', (_name, gross, components, employeeContributions, employerContributions) => {
    const result = calculateStatutoryDeductions(allRules, { gross: gross as number, components: components as Record<string, number> });
    expect(result.employeeContributions).toEqual(employeeContributions);
    expect(result.employerContributions).toEqual(employerContributions);
  });
  it('rounds half-up to two decimals and allows zero salary', () => {
    const result = calculateStatutoryDeductions({ PF: synthetic({ rules: { wageCap: 100, employeeRate: 10.005, employerRate: 10.005 } }) }, { gross: 0, components: { BASIC: 0, DA: 0 } });
    expect(result.employeeContributions.PF).toBe(0);
    expect(calculateStatutoryDeductions({ PF: synthetic({ rules: { wageCap: 100, employeeRate: 10, employerRate: 10 } }) }, { gross: 1, components: { BASIC: 0.05 } }).employeeContributions.PF).toBe(0.01);
  });
  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('rejects invalid gross input %s', (gross) => {
    expect(() => calculateStatutoryDeductions({}, { gross, components: {} })).toThrow(StatutoryRuleError);
  });
  it('rejects PT gaps/ambiguous slabs and invalid rates', () => {
    expect(() => calculateStatutoryDeductions({ PT: synthetic({ rules: { slabs: [] } }) }, { gross: 10, components: {} })).toThrow('exactly one slab');
    expect(() => calculateStatutoryDeductions({ PF: synthetic({ rules: { wageCap: -1, employeeRate: 10, employerRate: 10 } }) }, { gross: 10, components: {} })).toThrow('non-negative');
  });
  it('calculates synthetic progressive TDS by regime, approved caps and cumulative withholding', () => {
    const rules = synthetic({ scheme: 'TDS', rules: { taxConfigurations: [{ regime: 'TEST_OLD', taxYear: 'TEST-2026', taxYearStart: '2026-04-01', periodsPerYear: 12, deductionCaps: { declared80C: 100 }, rebate: 0, slabs: [{ minimumIncome: 0, maximumIncome: 1000, rate: 0 }, { minimumIncome: 1000, maximumIncome: null, rate: 10 }] }] } });
    const result = calculateStatutoryDeductions({ TDS: rules }, { gross: 100, components: {}, annualizedTaxableEarnings: 2000, taxRegime: 'TEST_OLD', taxYear: 'TEST-2026', declarations: { declared80C: 150 }, previouslyWithheldTds: 50, completedPeriods: 5 });
    expect(result.employeeContributions.TDS).toBe(5.71);
    expect(() => calculateStatutoryDeductions({ TDS: rules }, { gross: 100, components: {}, annualizedTaxableEarnings: 2000, taxRegime: 'TEST_NEW', taxYear: 'TEST-2026' })).toThrow('Exactly one approved TDS configuration');
  });
  it('rejects overlapping progressive TDS slabs and negative declarations', () => {
    const rules = synthetic({ scheme: 'TDS', rules: { taxConfigurations: [{ regime: 'TEST', taxYear: 'Y', taxYearStart: '2026-04-01', periodsPerYear: 12, slabs: [{ minimumIncome: 0, maximumIncome: 1000, rate: 1 }, { minimumIncome: 900, maximumIncome: null, rate: 2 }] }] } });
    expect(() => calculateStatutoryDeductions({ TDS: rules }, { gross: 100, components: {}, annualizedTaxableEarnings: 2000, taxRegime: 'TEST', taxYear: 'Y' })).toThrow('contiguous');
    expect(() => calculateStatutoryDeductions({ TDS: rules }, { gross: 100, components: {}, annualizedTaxableEarnings: 2000, taxRegime: 'TEST', taxYear: 'Y', declarations: { declared80C: -1 } })).toThrow('non-negative');
  });
  it('fingerprints rule snapshots independent of JSON key order and detects changed contents', () => {
    const original = synthetic({ rules: { employeeRate: 10, wageCap: 20000 } });
    const reordered = synthetic({ rules: { wageCap: 20000, employeeRate: 10 } });
    const changed = synthetic({ rules: { wageCap: 20001, employeeRate: 10 } });
    expect(statutoryRuleFingerprint(original)).toBe(statutoryRuleFingerprint(reordered));
    expect(statutoryRuleFingerprint(original)).not.toBe(statutoryRuleFingerprint(changed));
  });
});
