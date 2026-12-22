import { calculateApprovedTotal, getApprovedPrice, isPlan2SalesEnabled, pricingRegionForCountry, taxInclusiveBreakdown } from './approved-pricing';

describe('approved per-employee pricing', () => {
  it.each([
    ['essential', 'IN', 'YEARLY', 2_388_000],
    ['essential', 'IN', 'SIX_MONTHLY', 1_434_000],
    ['complete-ai', 'IN', 'YEARLY', 4_788_000],
    ['complete-ai', 'IN', 'SIX_MONTHLY', 2_874_000],
    ['essential', 'SA', 'YEARLY', 456_000],
    ['complete-ai', 'SA', 'YEARLY', 900_000],
    ['essential', 'AE', 'YEARLY', 444_000],
    ['complete-ai', 'AE', 'YEARLY', 888_000],
    ['essential', 'ROW', 'YEARLY', 120_000],
    ['complete-ai', 'ROW', 'YEARLY', 240_000],
  ] as const)('%s %s %s calculates exact total for 10 employees', (plan, region, cycle, amountMinor) => {
    expect(calculateApprovedTotal(plan, region, cycle, 10).amountMinor).toBe(amountMinor);
  });

  it('scales safely for 11 and larger employee counts', () => {
    expect(calculateApprovedTotal('essential', 'IN', 'YEARLY', 11).amountMinor).toBe(2_626_800);
    expect(calculateApprovedTotal('complete-ai', 'ROW', 'YEARLY', 1000).amountMinor).toBe(24_000_000);
  });

  it('rejects fewer than 10 employees and unsupported international half-year cycle', () => {
    expect(() => calculateApprovedTotal('essential', 'IN', 'YEARLY', 9)).toThrow('MINIMUM_EMPLOYEE_COUNT_IS_10');
    expect(() => getApprovedPrice('essential', 'SA', 'SIX_MONTHLY')).toThrow('UNSUPPORTED_PRICING_COMBINATION');
  });

  it.each([['IN', 'IN'], ['SA', 'SA'], ['AE', 'AE'], ['GB', 'ROW'], [null, 'ROW']] as const)('maps country %s to region %s', (country, region) => {
    expect(pricingRegionForCountry(country)).toBe(region);
  });

  it('keeps the sales gate closed unless explicitly set to true', () => {
    expect(isPlan2SalesEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isPlan2SalesEnabled({ PLAN_2_SALES_ENABLED: '1' } as NodeJS.ProcessEnv)).toBe(false);
    expect(isPlan2SalesEnabled({ PLAN_2_SALES_ENABLED: 'true' } as NodeJS.ProcessEnv)).toBe(true);
  });

  it('keeps tax inside the advertised total and does not invent missing tax jurisdiction', () => {
    expect(taxInclusiveBreakdown(10_000, 1800)).toEqual({ totalMinor: 10_000, taxableMinor: 8475, taxMinor: 1525, taxRateBasisPoints: 1800, breakdownAvailable: true });
    expect(taxInclusiveBreakdown(10_000, null)).toEqual({ totalMinor: 10_000, taxableMinor: null, taxMinor: null, taxRateBasisPoints: null, breakdownAvailable: false });
  });
});
