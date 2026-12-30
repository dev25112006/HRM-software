import { calculateProratedAmountMinor, taxInclusiveBreakdown as sharedTaxInclusiveBreakdown } from '@hrm/shared';

export type PricingRegion = 'IN' | 'SA' | 'AE' | 'ROW';
export type PricingPlan = 'essential' | 'complete-ai';
export type PricingCycle = 'YEARLY' | 'SIX_MONTHLY';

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

/** Enterprise requires both explicit catalog approval and the deployment safety gate. */
export function isCatalogPlanSalesEnabled(plan: { key?: string; entitlements?: unknown }, env: NodeJS.ProcessEnv = process.env): boolean {
  if (plan.key?.trim().toLowerCase() !== 'enterprise') return true;
  if (!isPlan2SalesEnabled(env) || !plan.entitlements || typeof plan.entitlements !== 'object' || Array.isArray(plan.entitlements)) return false;
  return (plan.entitlements as Record<string, unknown>).salesEnabled === true;
}

/** Linear time proration: exact milliseconds remaining / exact milliseconds in the active period, rounded half-up to one currency minor unit. */
export function calculateProratedMonthlyCharge(monthlyMinor: number, quantity: number, cycleMonths: 6 | 12, periodStart: Date, periodEnd: Date, now: Date) {
  if (!Number.isSafeInteger(monthlyMinor) || monthlyMinor < 0 || !Number.isSafeInteger(quantity) || quantity < 1 ||
    !Number.isFinite(periodStart.getTime()) || !Number.isFinite(periodEnd.getTime()) || !Number.isFinite(now.getTime()) || periodEnd <= periodStart) throw new Error('INVALID_PRORATION_INPUT');
  return calculateProratedAmountMinor(monthlyMinor, quantity, cycleMonths, periodStart, periodEnd, now);
}

export function taxInclusiveBreakdown(totalMinor: number, taxRateBasisPoints: number | null) {
  return sharedTaxInclusiveBreakdown(totalMinor, taxRateBasisPoints);
}
