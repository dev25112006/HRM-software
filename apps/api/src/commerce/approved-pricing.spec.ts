import { calculateAddOnCharge, calculateApprovedTotal, calculateProratedMonthlyCharge, getApprovedAddOnPrice, getApprovedPrice, isPlan2SalesEnabled, pricingRegionForCountry, taxInclusiveBreakdown } from './approved-pricing';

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

  it.each([
    ['essential', 'IN', 'YEARLY', 10, 2_388_000],
    ['essential', 'IN', 'SIX_MONTHLY', 10, 1_434_000],
    ['complete-ai', 'IN', 'YEARLY', 25, 11_970_000],
    ['complete-ai', 'IN', 'SIX_MONTHLY', 25, 7_185_000],
    ['essential', 'ROW', 'YEARLY', 10, 120_000],
    ['complete-ai', 'ROW', 'YEARLY', 25, 600_000],
  ] as const)('matches requested example %s %s %s for %s employees', (plan, region, cycle, employees, expected) => {
    expect(calculateApprovedTotal(plan, region, cycle, employees).amountMinor).toBe(expected);
  });

  it.each([
    ['complete-ai', 'IN', 'YEARLY', 5, 6, 1_077_000],
    ['essential', 'IN', 'YEARLY', 3, 4, 214_800],
    ['essential', 'IN', 'SIX_MONTHLY', 2, 3, 129_000],
    ['essential', 'ROW', 'YEARLY', 5, 6, 27_000],
  ] as const)('calculates prorated add-on amount for %s %s %s', (plan, region, cycle, quantity, months, expected) => {
    expect(calculateAddOnCharge(plan, region, cycle, quantity, months).amountMinor).toBe(expected);
  });

  it('supports repeated add-on purchases without mutating the base employee quantity', () => {
    expect(getApprovedAddOnPrice('essential', 'IN', 'YEARLY').monthlyMinor).toBe(17_900);
    expect(calculateAddOnCharge('essential', 'IN', 'YEARLY', 2, 6).amountMinor + calculateAddOnCharge('essential', 'IN', 'YEARLY', 3, 6).amountMinor).toBe(537_000);
    expect(calculateApprovedTotal('essential', 'IN', 'YEARLY', 10).employees).toBe(10);
  });

  it('prorates partial periods by exact remaining-time ratio, rounded half-up to minor unit', () => {
    const start = new Date('2026-01-01T00:00:00Z'); const end = new Date('2027-01-01T00:00:00Z'); const halfway = new Date('2026-07-02T12:00:00Z');
    expect(calculateProratedMonthlyCharge(35_900, 5, 12, start, end, halfway).amountMinor).toBe(1_077_000);
    expect(calculateProratedMonthlyCharge(35_900, 1, 12, start, end, new Date('2026-12-31T12:00:00Z')).amountMinor).toBe(590);
  });

  it.each([[0, 10], [1, 10], [9, 10], [10, 10], [11, 11]] as const)('bills max(10, active employees): %s active -> %s billable', (activeEmployees, billableEmployees) => {
    const total = calculateApprovedTotal('essential', 'IN', 'YEARLY', activeEmployees);
    expect(total.activeEmployees).toBe(activeEmployees);
    expect(total.billableEmployees).toBe(billableEmployees);
    expect(total.amountMinor).toBe(19_900 * 12 * billableEmployees);
  });

  it('rejects invalid employee counts and unsupported international half-year cycle', () => {
    for (const employees of [-1, 0.5, Number.NaN]) expect(() => calculateApprovedTotal('essential', 'IN', 'YEARLY', employees)).toThrow('INVALID_EMPLOYEE_COUNT');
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

  it.each([[19_900, 16_864, 3_036], [23_900, 20_254, 3_646], [39_900, 33_814, 6_086], [47_900, 40_593, 7_307]] as const)(
    'reconciles 18%% GST inside the listed inclusive price %s', (totalMinor, taxableMinor, taxMinor) => {
      expect(taxInclusiveBreakdown(totalMinor, 1800)).toMatchObject({ totalMinor, taxableMinor, taxMinor, breakdownAvailable: true });
    },
  );
});
