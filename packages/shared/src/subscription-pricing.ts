export const MIN_BILLABLE_EMPLOYEES = 10;

export type SubscriptionBillingInterval = 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY';
export type SubscriptionTaxMode = 'INCLUSIVE' | 'EXCLUSIVE';

export type SubscriptionPricingInput = {
  /** Price for the selected billing period, in currency minor units. */
  planPriceMinor: number;
  /** Per-employee monthly price, in currency minor units. */
  perEmployeeMonthlyFeeMinor: number;
  activeEmployees: number;
  interval: SubscriptionBillingInterval;
  /** Explicit period length for commercial terms such as six-month billing. */
  periodMonths?: number;
  minimumBillableEmployees?: number;
  includedEmployees?: number;
  discountBasisPoints?: number | null;
  creditMinor?: number;
  taxRateBasisPoints?: number | null;
  taxMode?: SubscriptionTaxMode;
};

export type SubscriptionPricingResult = {
  activeEmployees: number;
  billableEmployees: number;
  includedEmployees: number;
  chargeableEmployees: number;
  subtotalMinor: number;
  discountMinor: number;
  creditMinor: number;
  taxableMinor: number | null;
  taxMinor: number | null;
  taxRateBasisPoints: number | null;
  taxMode: SubscriptionTaxMode | null;
  totalMinor: number;
};

export function calculateFixedQuantityCharge(unitMinor: number, quantity: number, periodMonths: number) {
  if (![unitMinor, quantity, periodMonths].every(Number.isSafeInteger) || unitMinor < 0 || quantity < 0 || periodMonths < 1 || periodMonths > 120) throw new Error('INVALID_SUBSCRIPTION_BILLING_INPUT');
  return safeMinor(BigInt(unitMinor) * BigInt(quantity) * BigInt(periodMonths));
}

export function calculateProratedAmountMinor(unitMinor: number, quantity: number, periodMonths: number, periodStart: Date, periodEnd: Date, now: Date) {
  if (!Number.isSafeInteger(unitMinor) || unitMinor < 0 || !Number.isSafeInteger(quantity) || quantity < 0 ||
    !Number.isSafeInteger(periodMonths) || periodMonths < 1 || !Number.isFinite(periodStart.getTime()) ||
    !Number.isFinite(periodEnd.getTime()) || !Number.isFinite(now.getTime()) || periodEnd <= periodStart) throw new Error('INVALID_PRORATION_INPUT');
  const totalMs = BigInt(periodEnd.getTime() - periodStart.getTime());
  const remainingMs = BigInt(Math.max(0, periodEnd.getTime() - Math.max(now.getTime(), periodStart.getTime())));
  const numerator = BigInt(unitMinor) * BigInt(quantity) * BigInt(periodMonths) * remainingMs;
  return { amountMinor: safeMinor((numerator + totalMs / 2n) / totalMs), remainingMilliseconds: Number(remainingMs), periodMilliseconds: Number(totalMs), rounding: 'nearest minor unit, half up' as const };
}

function safeMinor(value: bigint, error = 'SUBSCRIPTION_AMOUNT_EXCEEDS_SAFE_INTEGER'): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(error);
  return Number(value);
}

export function getBillableEmployeeQuantity(activeEmployees: number, minimumBillableEmployees = MIN_BILLABLE_EMPLOYEES): number {
  if (!Number.isSafeInteger(activeEmployees) || activeEmployees < 0 || !Number.isSafeInteger(minimumBillableEmployees) || minimumBillableEmployees < 0) {
    throw new Error('INVALID_SUBSCRIPTION_BILLING_INPUT');
  }
  return Math.max(minimumBillableEmployees, activeEmployees);
}

/** The single integer-minor-unit pricing calculation used by API and web. */
export function calculateSubscriptionPrice(input: SubscriptionPricingInput): SubscriptionPricingResult {
  const {
    planPriceMinor, perEmployeeMonthlyFeeMinor, activeEmployees, interval,
    minimumBillableEmployees = MIN_BILLABLE_EMPLOYEES, includedEmployees = 0,
    discountBasisPoints = null, creditMinor = 0, taxRateBasisPoints = null,
    taxMode = 'EXCLUSIVE',
  } = input;
  if (![planPriceMinor, perEmployeeMonthlyFeeMinor, includedEmployees, creditMinor].every(Number.isSafeInteger) ||
    planPriceMinor < 0 || perEmployeeMonthlyFeeMinor < 0 || includedEmployees < 0 || creditMinor < 0 ||
    !Number.isSafeInteger(activeEmployees) || activeEmployees < 0 ||
    !Number.isSafeInteger(minimumBillableEmployees) || minimumBillableEmployees < 0) {
    throw new Error('INVALID_SUBSCRIPTION_BILLING_INPUT');
  }
  const months = input.periodMonths ?? (interval === 'MONTHLY' ? 1 : interval === 'YEARLY' ? 12 : interval === 'SIX_MONTHLY' ? 6 : 0);
  if (!Number.isSafeInteger(months) || months < 1 || months > 120) throw new Error('SUBSCRIPTION_REQUIRES_VALID_BILLING_PERIOD');
  if (discountBasisPoints !== null && (!Number.isSafeInteger(discountBasisPoints) || discountBasisPoints < 0 || discountBasisPoints > 10_000)) {
    throw new Error('INVALID_SUBSCRIPTION_DISCOUNT');
  }
  if (taxRateBasisPoints !== null && (!Number.isSafeInteger(taxRateBasisPoints) || taxRateBasisPoints < 0 || taxRateBasisPoints > 1_000_000)) {
    throw new Error('INVALID_SUBSCRIPTION_TAX_RATE');
  }
  if (taxMode !== 'INCLUSIVE' && taxMode !== 'EXCLUSIVE') throw new Error('INVALID_SUBSCRIPTION_TAX_MODE');

  const billableEmployees = getBillableEmployeeQuantity(activeEmployees, minimumBillableEmployees);
  const chargeableEmployees = Math.max(0, billableEmployees - includedEmployees);
  const subtotal = BigInt(planPriceMinor) + BigInt(perEmployeeMonthlyFeeMinor) * BigInt(chargeableEmployees) * BigInt(months);
  const discount = discountBasisPoints === null ? 0n : (subtotal * BigInt(discountBasisPoints) + 5_000n) / 10_000n;
  const afterDiscount = subtotal - discount;
  if (BigInt(creditMinor) > afterDiscount) throw new Error('SUBSCRIPTION_CREDIT_EXCEEDS_DISCOUNTED_SUBTOTAL');
  const net = afterDiscount - BigInt(creditMinor);
  let taxable: bigint | null = null;
  let tax: bigint | null = null;
  let total: bigint;
  if (taxRateBasisPoints === null) {
    total = net;
  } else if (taxMode === 'INCLUSIVE') {
    taxable = (net * 10_000n + BigInt(10_000 + taxRateBasisPoints) / 2n) / BigInt(10_000 + taxRateBasisPoints);
    tax = net - taxable;
    total = net;
  } else {
    taxable = net;
    tax = (net * BigInt(taxRateBasisPoints) + 5_000n) / 10_000n;
    total = net + tax;
  }
  return {
    activeEmployees,
    billableEmployees,
    includedEmployees,
    chargeableEmployees,
    subtotalMinor: safeMinor(subtotal),
    discountMinor: safeMinor(discount),
    creditMinor,
    taxableMinor: taxable === null ? null : safeMinor(taxable),
    taxMinor: tax === null ? null : safeMinor(tax),
    taxRateBasisPoints,
    taxMode: taxRateBasisPoints === null ? null : taxMode,
    totalMinor: safeMinor(total),
  };
}

/** Backward-compatible wrapper for existing API and integrations. */
export function calculateEmployeeSubscriptionTotalMinor(
  planPriceMinor: number,
  perEmployeeMonthlyFeeMinor: number,
  activeEmployees: number,
  interval: SubscriptionBillingInterval,
): { activeEmployees: number; billableEmployees: number; totalMinor: number } {
  const result = calculateSubscriptionPrice({ planPriceMinor, perEmployeeMonthlyFeeMinor, activeEmployees, interval });
  return { activeEmployees, billableEmployees: result.billableEmployees, totalMinor: result.totalMinor };
}

export function taxInclusiveBreakdown(totalMinor: number, taxRateBasisPoints: number | null) {
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) throw new Error('INVALID_TAX_INCLUSIVE_TOTAL');
  if (taxRateBasisPoints === null) return { totalMinor, taxableMinor: null, taxMinor: null, taxRateBasisPoints: null, breakdownAvailable: false };
  const result = calculateSubscriptionPrice({ planPriceMinor: totalMinor, perEmployeeMonthlyFeeMinor: 0, activeEmployees: 0, interval: 'MONTHLY', minimumBillableEmployees: 0, taxRateBasisPoints, taxMode: 'INCLUSIVE' });
  return { totalMinor, taxableMinor: result.taxableMinor, taxMinor: result.taxMinor, taxRateBasisPoints, breakdownAvailable: true };
}
