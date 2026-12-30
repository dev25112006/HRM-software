import { calculateProratedMonthlyCharge, isCatalogPlanSalesEnabled, isPlan2SalesEnabled, pricingRegionForCountry, taxInclusiveBreakdown } from './approved-pricing';

describe('subscription pricing helpers', () => {
  it.each([['IN', 'IN'], ['SA', 'SA'], ['AE', 'AE'], ['GB', 'ROW'], [null, 'ROW']] as const)('maps country %s to pricing region %s', (country, region) => {
    expect(pricingRegionForCountry(country)).toBe(region);
  });

  it('keeps the Enterprise sales gate closed unless explicitly set to true', () => {
    expect(isPlan2SalesEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isPlan2SalesEnabled({ PLAN_2_SALES_ENABLED: '1' } as NodeJS.ProcessEnv)).toBe(false);
    expect(isPlan2SalesEnabled({ PLAN_2_SALES_ENABLED: 'true' } as NodeJS.ProcessEnv)).toBe(true);
    const enabled = { PLAN_2_SALES_ENABLED: 'true' } as NodeJS.ProcessEnv;
    expect(isCatalogPlanSalesEnabled({ key: 'enterprise', entitlements: { salesEnabled: false } }, enabled)).toBe(false);
    expect(isCatalogPlanSalesEnabled({ key: 'enterprise', entitlements: { salesEnabled: true } }, {} as NodeJS.ProcessEnv)).toBe(false);
    expect(isCatalogPlanSalesEnabled({ key: 'enterprise', entitlements: { salesEnabled: true } }, enabled)).toBe(true);
    expect(isCatalogPlanSalesEnabled({ key: 'professional', entitlements: {} }, {} as NodeJS.ProcessEnv)).toBe(true);
  });

  it('prorates partial periods by exact remaining-time ratio, rounded half-up to minor units', () => {
    const start = new Date('2026-01-01T00:00:00Z');
    const end = new Date('2027-01-01T00:00:00Z');
    const halfway = new Date('2026-07-02T12:00:00Z');
    expect(calculateProratedMonthlyCharge(35_900, 5, 12, start, end, halfway).amountMinor).toBe(1_077_000);
    expect(calculateProratedMonthlyCharge(35_900, 1, 12, start, end, new Date('2026-12-31T12:00:00Z')).amountMinor).toBe(590);
  });

  it('keeps tax inside the advertised total without inventing a missing tax jurisdiction', () => {
    expect(taxInclusiveBreakdown(10_000, 1800)).toEqual({ totalMinor: 10_000, taxableMinor: 8475, taxMinor: 1525, taxRateBasisPoints: 1800, breakdownAvailable: true });
    expect(taxInclusiveBreakdown(10_000, null)).toEqual({ totalMinor: 10_000, taxableMinor: null, taxMinor: null, taxRateBasisPoints: null, breakdownAvailable: false });
  });
});
