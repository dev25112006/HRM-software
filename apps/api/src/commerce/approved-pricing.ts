export type PricingRegion = 'IN' | 'SA' | 'AE' | 'ROW';
export type PricingPlan = 'essential' | 'complete-ai';
export type PricingCycle = 'YEARLY' | 'SIX_MONTHLY';
export type PricingCurrency = 'INR' | 'SAR' | 'AED' | 'USD';

export const MINIMUM_EMPLOYEES = 10;

const PRICES: Record<PricingPlan, Record<PricingRegion, Partial<Record<PricingCycle, number>>>> = {
  essential: { IN: { YEARLY: 19_900, SIX_MONTHLY: 23_900 }, SA: { YEARLY: 3_800 }, AE: { YEARLY: 3_700 }, ROW: { YEARLY: 1_000 } },
  'complete-ai': { IN: { YEARLY: 39_900, SIX_MONTHLY: 47_900 }, SA: { YEARLY: 7_500 }, AE: { YEARLY: 7_400 }, ROW: { YEARLY: 2_000 } },
};

const ADD_ON_PRICES: Record<PricingPlan, Record<PricingRegion, Partial<Record<PricingCycle, number>>>> = {
  essential: { IN: { YEARLY: 17_900, SIX_MONTHLY: 21_500 }, SA: { YEARLY: 3_400 }, AE: { YEARLY: 3_300 }, ROW: { YEARLY: 900 } },
  'complete-ai': { IN: { YEARLY: 35_900, SIX_MONTHLY: 42_900 }, SA: { YEARLY: 6_800 }, AE: { YEARLY: 6_600 }, ROW: { YEARLY: 1_800 } },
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
  if (!Number.isSafeInteger(employees) || employees < 0) throw new Error('INVALID_EMPLOYEE_COUNT');
  const price = getApprovedPrice(plan, region, cycle);
  const billableEmployees = Math.max(MINIMUM_EMPLOYEES, employees);
  const amountMinor = BigInt(price.monthlyMinor) * BigInt(price.months) * BigInt(billableEmployees);
  if (amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('PRICE_EXCEEDS_SAFE_INTEGER');
  return { ...price, activeEmployees: employees, billableEmployees, employees: billableEmployees, amountMinor: Number(amountMinor) };
}

export function getApprovedAddOnPrice(plan: PricingPlan, region: PricingRegion, cycle: PricingCycle) {
  const monthlyMinor = ADD_ON_PRICES[plan]?.[region]?.[cycle];
  if (!monthlyMinor) throw new Error('UNSUPPORTED_PRICING_COMBINATION');
  return { plan, region, currency: CURRENCIES[region], cycle, monthlyMinor } as const;
}

export function calculateAddOnCharge(plan: PricingPlan, region: PricingRegion, cycle: PricingCycle, quantity: number, remainingMonths: number) {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(remainingMonths) || remainingMonths < 1) throw new Error('INVALID_ADD_ON_QUANTITY_OR_PERIOD');
  const price = getApprovedAddOnPrice(plan, region, cycle);
  const amountMinor = BigInt(price.monthlyMinor) * BigInt(quantity) * BigInt(remainingMonths);
  if (amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('PRICE_EXCEEDS_SAFE_INTEGER');
  return { ...price, quantity, remainingMonths, amountMinor: Number(amountMinor) };
}

/** Linear time proration: exact milliseconds remaining / exact milliseconds in the active period, rounded half-up to one currency minor unit. */
export function calculateProratedMonthlyCharge(monthlyMinor: number, quantity: number, cycleMonths: 6 | 12, periodStart: Date, periodEnd: Date, now: Date) {
  if (!Number.isSafeInteger(monthlyMinor) || monthlyMinor < 0 || !Number.isSafeInteger(quantity) || quantity < 1 ||
    !Number.isFinite(periodStart.getTime()) || !Number.isFinite(periodEnd.getTime()) || !Number.isFinite(now.getTime()) || periodEnd <= periodStart) throw new Error('INVALID_PRORATION_INPUT');
  const totalMs = BigInt(periodEnd.getTime() - periodStart.getTime());
  const remainingMs = BigInt(Math.max(0, periodEnd.getTime() - Math.max(now.getTime(), periodStart.getTime())));
  const numerator = BigInt(monthlyMinor) * BigInt(quantity) * BigInt(cycleMonths) * remainingMs;
  const denominator = totalMs;
  const amountMinor = Number((numerator + denominator / 2n) / denominator);
  if (!Number.isSafeInteger(amountMinor)) throw new Error('PRICE_EXCEEDS_SAFE_INTEGER');
  return { amountMinor, remainingMilliseconds: Number(remainingMs), periodMilliseconds: Number(totalMs), rounding: 'nearest minor unit, half up' as const };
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
