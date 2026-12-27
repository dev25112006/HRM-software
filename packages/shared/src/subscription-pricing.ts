export const MIN_BILLABLE_EMPLOYEES = 10;

export type SubscriptionBillingInterval = 'MONTHLY' | 'YEARLY';

export function getBillableEmployeeQuantity(activeEmployees: number): number {
  if (!Number.isSafeInteger(activeEmployees) || activeEmployees < 0) throw new Error('INVALID_SUBSCRIPTION_BILLING_INPUT');
  return Math.max(MIN_BILLABLE_EMPLOYEES, activeEmployees);
}

export function calculateEmployeeSubscriptionTotalMinor(
  planPriceMinor: number,
  perEmployeeMonthlyFeeMinor: number,
  activeEmployees: number,
  interval: SubscriptionBillingInterval,
): { activeEmployees: number; billableEmployees: number; totalMinor: number } {
  if (![planPriceMinor, perEmployeeMonthlyFeeMinor].every(Number.isSafeInteger) || planPriceMinor < 0 || perEmployeeMonthlyFeeMinor < 0) {
    throw new Error('INVALID_SUBSCRIPTION_BILLING_INPUT');
  }
  const months = interval === 'MONTHLY' ? 1 : interval === 'YEARLY' ? 12 : 0;
  if (months === 0) throw new Error('SUBSCRIPTION_REQUIRES_MONTHLY_OR_YEARLY_PRICE');
  const billableEmployees = getBillableEmployeeQuantity(activeEmployees);
  const total = BigInt(planPriceMinor) + BigInt(perEmployeeMonthlyFeeMinor) * BigInt(billableEmployees) * BigInt(months);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('SUBSCRIPTION_AMOUNT_EXCEEDS_SAFE_INTEGER');
  return { activeEmployees, billableEmployees, totalMinor: Number(total) };
}
