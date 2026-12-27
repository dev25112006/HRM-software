import { BadRequestException } from '@nestjs/common';
import { calculateEmployeeSubscriptionTotalMinor, getBillableEmployeeQuantity } from '@hrm/shared';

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

export function calculateMonthlyTotalMinor(flatMonthlyFeeMinor: number, perEmployeeMonthlyFeeMinor: number, activeEmployees: number): number {
  if (![flatMonthlyFeeMinor, perEmployeeMonthlyFeeMinor, activeEmployees].every(Number.isSafeInteger) || flatMonthlyFeeMinor < 0 || perEmployeeMonthlyFeeMinor < 0 || activeEmployees < 0) {
    throw new BadRequestException('INVALID_SUBSCRIPTION_BILLING_INPUT');
  }
  try { return calculateEmployeeSubscriptionTotalMinor(flatMonthlyFeeMinor, perEmployeeMonthlyFeeMinor, activeEmployees, 'MONTHLY').totalMinor; }
  catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'INVALID_SUBSCRIPTION_BILLING_INPUT'); }
}

export function calculateBillingTotalMinor(
  planPriceMinor: number,
  perEmployeeMonthlyFeeMinor: number,
  activeEmployees: number,
  interval: 'MONTHLY' | 'YEARLY',
): number {
  if (![planPriceMinor, perEmployeeMonthlyFeeMinor, activeEmployees].every(Number.isSafeInteger) || planPriceMinor < 0 || perEmployeeMonthlyFeeMinor < 0 || activeEmployees < 0) {
    throw new BadRequestException('INVALID_SUBSCRIPTION_BILLING_INPUT');
  }
  try { return calculateEmployeeSubscriptionTotalMinor(planPriceMinor, perEmployeeMonthlyFeeMinor, activeEmployees, interval).totalMinor; }
  catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'INVALID_SUBSCRIPTION_BILLING_INPUT'); }
}

export { getBillableEmployeeQuantity };
