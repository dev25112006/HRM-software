export type PricingRegion = 'IN' | 'SA' | 'AE' | 'ROW';
export type PricingPlan = 'essential' | 'complete-ai';
export type PricingCycle = 'YEARLY' | 'SIX_MONTHLY';
export type PricingCurrency = 'INR' | 'SAR' | 'AED' | 'USD';

export const MINIMUM_EMPLOYEES = 10;

const PRICES: Record<PricingPlan, Record<PricingRegion, Partial<Record<PricingCycle, number>>>> = {
  essential: { IN: { YEARLY: 19_900, SIX_MONTHLY: 23_900 }, SA: { YEARLY: 3_800 }, AE: { YEARLY: 3_700 }, ROW: { YEARLY: 1_000 } },
  'complete-ai': { IN: { YEARLY: 39_900, SIX_MONTHLY: 47_900 }, SA: { YEARLY: 7_500 }, AE: { YEARLY: 7_400 }, ROW: { YEARLY: 2_000 } },
};

const CURRENCIES: Record<PricingRegion, PricingCurrency> = { IN: 'INR', SA: 'SAR', AE: 'AED', ROW: 'USD' };

export function pricingRegionForCountry(country: string | null | undefined): PricingRegion {
  const normalized = country?.trim().toUpperCase();
  if (normalized === 'IN') return 'IN';
  if (normalized === 'SA') return 'SA';
  if (normalized === 'AE') return 'AE';
  return 'ROW';
}

export function isPlan2SalesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PLAN_2_SALES_ENABLED?.trim().toLowerCase() === 'true';
}

export function getApprovedPrice(plan: PricingPlan, region: PricingRegion, cycle: PricingCycle) {
  const monthlyMinor = PRICES[plan]?.[region]?.[cycle];
  if (!monthlyMinor) throw new Error('UNSUPPORTED_PRICING_COMBINATION');
  return { plan, region, currency: CURRENCIES[region], cycle, monthlyMinor, months: cycle === 'YEARLY' ? 12 : 6 } as const;
}

export function calculateApprovedTotal(plan: PricingPlan, region: PricingRegion, cycle: PricingCycle, employees: number) {
  if (!Number.isSafeInteger(employees) || employees < MINIMUM_EMPLOYEES) throw new Error('MINIMUM_EMPLOYEE_COUNT_IS_10');
  const price = getApprovedPrice(plan, region, cycle);
  const amountMinor = BigInt(price.monthlyMinor) * BigInt(price.months) * BigInt(employees);
  if (amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('PRICE_EXCEEDS_SAFE_INTEGER');
  return { ...price, employees, amountMinor: Number(amountMinor) };
}

export function taxInclusiveBreakdown(totalMinor: number, taxRateBasisPoints: number | null) {
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) throw new Error('INVALID_TAX_INCLUSIVE_TOTAL');
  if (taxRateBasisPoints === null) return { totalMinor, taxableMinor: null, taxMinor: null, taxRateBasisPoints: null, breakdownAvailable: false };
  if (!Number.isSafeInteger(taxRateBasisPoints) || taxRateBasisPoints < 0) throw new Error('INVALID_TAX_RATE');
  const numerator = BigInt(totalMinor) * 10_000n;
  const denominator = BigInt(10_000 + taxRateBasisPoints);
  const taxableMinor = Number((numerator + denominator / 2n) / denominator);
  return { totalMinor, taxableMinor, taxMinor: totalMinor - taxableMinor, taxRateBasisPoints, breakdownAvailable: true };
}
