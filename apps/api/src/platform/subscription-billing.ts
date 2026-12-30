import { BadRequestException } from '@nestjs/common';
import { calculateSubscriptionPrice, getBillableEmployeeQuantity, MIN_BILLABLE_EMPLOYEES, type SubscriptionPricingResult, type SubscriptionTaxMode } from '@hrm/shared';

export function getConfiguredUserLimit(entitlements: unknown): number | null {
  if (!entitlements || typeof entitlements !== 'object' || Array.isArray(entitlements)) return null;
  const values = entitlements as Record<string, unknown>;
  const limit = values.maxUsers;
  return typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 0 ? limit : null;
}

export function getConfiguredEmployeeLimit(entitlements: unknown): number | null {
  if (!entitlements || typeof entitlements !== 'object' || Array.isArray(entitlements)) return null;
  const values = entitlements as Record<string, unknown>;
  // Prefer the workforce limit; fall back to legacy fields for existing plans.
  const limit = values.maxEmployees ?? values.employeeLimit ?? values.maxUsers;
  return typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 0 ? limit : null;
}

export function getPerUserMonthlyFeeMinor(entitlements: unknown): number {
  if (!entitlements || typeof entitlements !== 'object' || Array.isArray(entitlements)) return 0;
  const fee = (entitlements as Record<string, unknown>).perUserMonthlyFeeMinor;
  return typeof fee === 'number' && Number.isSafeInteger(fee) && fee >= 0 ? fee : 0;
}

export function getPricingRules(entitlements: unknown, currency?: string) {
  const values = entitlements && typeof entitlements === 'object' && !Array.isArray(entitlements) ? entitlements as Record<string, unknown> : {};
  const safeInteger = (key: string, fallback: number) => typeof values[key] === 'number' && Number.isSafeInteger(values[key]) && (values[key] as number) >= 0 ? values[key] as number : fallback;
  const taxByCurrency = values.taxByCurrency && typeof values.taxByCurrency === 'object' && !Array.isArray(values.taxByCurrency)
    ? values.taxByCurrency as Record<string, unknown> : {};
  const currencyTax = currency ? taxByCurrency[currency] : undefined;
  const selectedTax = currencyTax && typeof currencyTax === 'object' && !Array.isArray(currencyTax)
    ? currencyTax as Record<string, unknown> : null;
  const useLegacyTax = !currency || currency === 'INR';
  const configuredRate = selectedTax
    ? selectedTax.taxRateBasisPoints
    : useLegacyTax ? values.taxRateBasisPoints : null;
  const configuredMode = selectedTax
    ? selectedTax.taxMode
    : useLegacyTax ? values.taxMode : null;
  const taxMode: SubscriptionTaxMode = configuredMode === 'EXCLUSIVE' ? 'EXCLUSIVE' : 'INCLUSIVE';
  return {
    minimumBillableEmployees: Math.max(MIN_BILLABLE_EMPLOYEES, safeInteger('minimumBillableEmployees', MIN_BILLABLE_EMPLOYEES)),
    includedEmployees: safeInteger('includedEmployees', 0),
    discountBasisPoints: typeof values.discountBasisPoints === 'number' && Number.isSafeInteger(values.discountBasisPoints) ? values.discountBasisPoints : null,
    creditMinor: safeInteger('creditMinor', 0),
    taxRateBasisPoints: typeof configuredRate === 'number' && Number.isSafeInteger(configuredRate) && configuredRate >= 0 ? configuredRate : null,
    taxMode,
  };
}

export function calculateMonthlyTotalMinor(flatMonthlyFeeMinor: number, perEmployeeMonthlyFeeMinor: number, activeEmployees: number, rules = getPricingRules(null)): number {
  if (![flatMonthlyFeeMinor, perEmployeeMonthlyFeeMinor, activeEmployees].every(Number.isSafeInteger) || flatMonthlyFeeMinor < 0 || perEmployeeMonthlyFeeMinor < 0 || activeEmployees < 0) {
    throw new BadRequestException('INVALID_SUBSCRIPTION_BILLING_INPUT');
  }
  try { return calculateSubscriptionPrice({ planPriceMinor: flatMonthlyFeeMinor, perEmployeeMonthlyFeeMinor, activeEmployees, interval: 'MONTHLY', ...rules }).totalMinor; }
  catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'INVALID_SUBSCRIPTION_BILLING_INPUT'); }
}

export function calculateBillingTotalMinor(
  planPriceMinor: number,
  perEmployeeMonthlyFeeMinor: number,
  activeEmployees: number,
  interval: 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY',
  rules = getPricingRules(null),
): number {
  if (![planPriceMinor, perEmployeeMonthlyFeeMinor, activeEmployees].every(Number.isSafeInteger) || planPriceMinor < 0 || perEmployeeMonthlyFeeMinor < 0 || activeEmployees < 0) {
    throw new BadRequestException('INVALID_SUBSCRIPTION_BILLING_INPUT');
  }
  try { return calculateSubscriptionPrice({ planPriceMinor, perEmployeeMonthlyFeeMinor, activeEmployees, interval: interval as import("@hrm/shared").SubscriptionBillingInterval, ...rules }).totalMinor; }
  catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'INVALID_SUBSCRIPTION_BILLING_INPUT'); }
}

export function calculateBillingBreakdownMinor(planPriceMinor: number, perEmployeeMonthlyFeeMinor: number, activeEmployees: number, interval: 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY', rules = getPricingRules(null)): SubscriptionPricingResult {
  try { return calculateSubscriptionPrice({ planPriceMinor, perEmployeeMonthlyFeeMinor, activeEmployees, interval: interval as import("@hrm/shared").SubscriptionBillingInterval, ...rules }); }
  catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'INVALID_SUBSCRIPTION_BILLING_INPUT'); }
}

export { getBillableEmployeeQuantity };
