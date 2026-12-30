import { calculateBillingTotalMinor, calculateMonthlyTotalMinor, getConfiguredEmployeeLimit, getConfiguredUserLimit, getPerUserMonthlyFeeMinor, getPricingRules } from './subscription-billing';
import { calculateEmployeeSubscriptionTotalMinor, calculateSubscriptionPrice, getBillableEmployeeQuantity } from '@hrm/shared';

describe('subscription billing', () => {
  it('calculates monthly totals with integer minor units', () => {
    expect(calculateMonthlyTotalMinor(269900, 4900, 0)).toBe(318900);
    expect(calculateMonthlyTotalMinor(269900, 4900, 2)).toBe(318900);
    expect(calculateMonthlyTotalMinor(269900, 4900, 5)).toBe(318900);
    expect(calculateMonthlyTotalMinor(269900, 4900, 10)).toBe(318900);
    expect(calculateMonthlyTotalMinor(269900, 4900, 11)).toBe(323800);
    expect(calculateMonthlyTotalMinor(269900, 4900, 15)).toBe(343400);
    expect(calculateMonthlyTotalMinor(599900, 5900, 1)).toBe(658900);
    expect(calculateMonthlyTotalMinor(599900, 5900, 2)).toBe(658900);
    expect(calculateMonthlyTotalMinor(599900, 5900, 5)).toBe(658900);
    expect(calculateMonthlyTotalMinor(599900, 5900, 10)).toBe(658900);
    expect(calculateMonthlyTotalMinor(599900, 5900, 20)).toBe(717900);
    expect(calculateMonthlyTotalMinor(599900, 5900, 30)).toBe(776900);
    expect(calculateMonthlyTotalMinor(599900, 5900, 60)).toBe(953900);
  });

  it('reads configured user caps and per-user fees', () => {
    expect(getConfiguredUserLimit({ maxUsers: 15 })).toBe(15);
    expect(getConfiguredUserLimit({ maxEmployees: 50 })).toBeNull();
    expect(getConfiguredEmployeeLimit({ maxEmployees: 15, maxUsers: 10 })).toBe(15);
    expect(getConfiguredEmployeeLimit({ maxUsers: 50 })).toBe(50);
    expect(getPerUserMonthlyFeeMinor({ perUserMonthlyFeeMinor: 5900 })).toBe(5900);
    expect(getConfiguredUserLimit({})).toBeNull();
  });

  it('uses the selected monthly or yearly price and bills per-user fees by cycle', () => {
    expect(calculateBillingTotalMinor(269900, 4900, 3, 'MONTHLY')).toBe(318900);
    expect(calculateBillingTotalMinor(2966600, 4900, 3, 'YEARLY')).toBe(3554600);
    expect(calculateBillingTotalMinor(6599900, 5900, 5, 'YEARLY')).toBe(7307900);
    expect(269900 * 12 - 2966600).toBe(272200);
    expect(599900 * 12 - 6599900).toBe(598900);
  });

  it('shares the same minimum employee formula for every active count and billing period', () => {
    expect(getBillableEmployeeQuantity(0)).toBe(10);
    expect(getBillableEmployeeQuantity(9)).toBe(10);
    expect(getBillableEmployeeQuantity(10)).toBe(10);
    expect(getBillableEmployeeQuantity(11)).toBe(11);
    expect(calculateEmployeeSubscriptionTotalMinor(599900, 5900, 0, 'MONTHLY')).toEqual({ activeEmployees: 0, billableEmployees: 10, totalMinor: 658900 });
    expect(calculateEmployeeSubscriptionTotalMinor(6_599_900, 5900, 9, 'YEARLY').totalMinor).toBe(7_307_900);
    expect(calculateEmployeeSubscriptionTotalMinor(6599900, 5900, 10, 'YEARLY').billableEmployees).toBe(10);
    expect(calculateEmployeeSubscriptionTotalMinor(6599900, 5900, 11, 'YEARLY').totalMinor).toBe(7_378_700);
  });

  it('supports configured minimums and included employees without changing absent legacy configuration', () => {
    expect(getPricingRules({})).toMatchObject({ minimumBillableEmployees: 10, includedEmployees: 0, discountBasisPoints: null, creditMinor: 0, taxRateBasisPoints: null });
    expect(getPricingRules({ minimumBillableEmployees: 5, includedEmployees: 2 }).minimumBillableEmployees).toBe(10);
    expect(calculateBillingTotalMinor(1000, 50, 3, 'MONTHLY', getPricingRules({ minimumBillableEmployees: 5, includedEmployees: 2 }))).toBe(1400);
    expect(calculateBillingTotalMinor(1000, 50, 3, 'MONTHLY', getPricingRules({ minimumBillableEmployees: 0, includedEmployees: 2 }))).toBe(1400);
  });

  it('does not apply legacy INR tax settings to an international price', () => {
    const legacy = { taxRateBasisPoints: 1800, taxMode: 'INCLUSIVE' };
    expect(getPricingRules(legacy, 'INR')).toMatchObject({ taxRateBasisPoints: 1800, taxMode: 'INCLUSIVE' });
    expect(getPricingRules(legacy, 'USD')).toMatchObject({ taxRateBasisPoints: null, taxMode: 'INCLUSIVE' });
    expect(getPricingRules({ taxByCurrency: { USD: { taxRateBasisPoints: 825, taxMode: 'EXCLUSIVE' } }, ...legacy }, 'USD'))
      .toMatchObject({ taxRateBasisPoints: 825, taxMode: 'EXCLUSIVE' });
  });

  it('applies configured discount, credit and exclusive tax with deterministic minor-unit rounding', () => {
    expect(calculateSubscriptionPrice({ planPriceMinor: 10001, perEmployeeMonthlyFeeMinor: 0, activeEmployees: 0, interval: 'MONTHLY', minimumBillableEmployees: 0, discountBasisPoints: 1000, creditMinor: 1, taxRateBasisPoints: 1800, taxMode: 'EXCLUSIVE' })).toMatchObject({ subtotalMinor: 10001, discountMinor: 1000, creditMinor: 1, taxableMinor: 9000, taxMinor: 1620, totalMinor: 10620 });
  });

  it('calculates inclusive tax after discount and preserves the invoiced total', () => {
    expect(calculateSubscriptionPrice({ planPriceMinor: 11800, perEmployeeMonthlyFeeMinor: 0, activeEmployees: 0, interval: 'MONTHLY', minimumBillableEmployees: 0, discountBasisPoints: 0, taxRateBasisPoints: 1800, taxMode: 'INCLUSIVE' })).toMatchObject({ taxableMinor: 10000, taxMinor: 1800, totalMinor: 11800 });
  });

  it('rejects credits above the discounted total and rates outside their configured range', () => {
    expect(() => calculateSubscriptionPrice({ planPriceMinor: 100, perEmployeeMonthlyFeeMinor: 0, activeEmployees: 0, interval: 'MONTHLY', minimumBillableEmployees: 0, creditMinor: 101 })).toThrow('SUBSCRIPTION_CREDIT_EXCEEDS_DISCOUNTED_SUBTOTAL');
    expect(() => calculateSubscriptionPrice({ planPriceMinor: 100, perEmployeeMonthlyFeeMinor: 0, activeEmployees: 0, interval: 'MONTHLY', discountBasisPoints: 10001 })).toThrow('INVALID_SUBSCRIPTION_DISCOUNT');
  });
});
