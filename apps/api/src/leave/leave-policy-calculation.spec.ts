import { LeaveAccrualFrequency, LeaveDayCountingMode } from '@prisma/client';
import { accruedEntitlementDays, countLeaveDays, proratedAnnualEntitlement, validateLeavePolicy } from './leave-policy-calculation';

const policy = { annualEntitlementDays: 20, accrualFrequency: LeaveAccrualFrequency.NONE, monthlyAccrualPostingDay: null, annualAccrualMonth: null, annualAccrualDay: null, joinerProrationRule: 'NONE' as const, exitProrationRule: 'NONE' as const, prorationRounding: 'NEAREST' as const, effectiveDateRule: 'ON_EFFECTIVE_DATE' as const, carryForwardEligible: false, carryForwardCapDays: 0, carryForwardExpiryMonths: null, dayCountingMode: LeaveDayCountingMode.CALENDAR_DAYS, countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: [], partialDayAllowed: true };

describe('leave policy calculation', () => {
  it('counts calendar dates inclusively: Monday through Friday is 5 days', () => {
    expect(countLeaveDays(new Date('2026-12-21Z'), new Date('2026-12-25Z'), policy, new Set())).toBe(5);
  });

  it('counts business weekdays: Friday through Monday is 2 days when weekends are excluded', () => {
    expect(countLeaveDays(new Date('2026-12-25Z'), new Date('2026-12-28Z'), { ...policy, dayCountingMode: LeaveDayCountingMode.BUSINESS_DAYS, countWeekends: false }, new Set())).toBe(2);
  });

  it('independently respects configured weekly offs and holidays', () => {
    const holiday = new Set(['2026-12-22']);
    expect(countLeaveDays(new Date('2026-12-21Z'), new Date('2026-12-23Z'), { ...policy, countWeeklyOffs: false, weeklyOffDays: [1], countHolidays: false }, holiday)).toBe(1);
  });

  it('allows half-day only with explicit eligibility and returns 0.5', () => {
    expect(countLeaveDays(new Date('2026-12-21Z'), new Date('2026-12-21Z'), policy, new Set(), true)).toBe(0.5);
    expect(() => countLeaveDays(new Date('2026-12-21Z'), new Date('2026-12-21Z'), { ...policy, partialDayAllowed: false }, new Set(), true)).toThrow('does not allow half-day');
  });

  it('requires a configured expiry when carry-forward is enabled and a zero cap when disabled', () => {
    expect(validateLeavePolicy({ ...policy, carryForwardEligible: true, carryForwardCapDays: 3, carryForwardExpiryMonths: null })).toContain('expiry');
    expect(validateLeavePolicy({ ...policy, carryForwardEligible: false, carryForwardCapDays: 1 })).toContain('zero cap');
  });

  it('accrues 2.5 of 30 annual days after one monthly installment and zero before the policy date', () => {
    expect(accruedEntitlementDays(30, LeaveAccrualFrequency.MONTHLY, new Date('2026-01-15Z'), new Date('2026-02-14Z'), null, { monthlyAccrualPostingDay: 15, effectiveDateRule: 'ON_EFFECTIVE_DATE', joinerProrationRule: 'NONE', exitProrationRule: 'NONE', prorationRounding: 'NEAREST' })).toBe(2.5);
    expect(accruedEntitlementDays(30, LeaveAccrualFrequency.MONTHLY, new Date('2026-01-15Z'), new Date('2026-01-14Z'), null, { monthlyAccrualPostingDay: 15, effectiveDateRule: 'ON_EFFECTIVE_DATE', joinerProrationRule: 'NONE', exitProrationRule: 'NONE', prorationRounding: 'NEAREST' })).toBe(0);
  });

  it('posts annual entitlement only on the effective date anniversary', () => {
    expect(accruedEntitlementDays(18, LeaveAccrualFrequency.ANNUAL, new Date('2026-03-01Z'), new Date('2027-02-28Z'))).toBe(0);
    expect(accruedEntitlementDays(18, LeaveAccrualFrequency.ANNUAL, new Date('2026-03-01Z'), new Date('2027-03-01Z'))).toBe(18);
  });

  it('uses explicit posting boundaries: Jan 15 monthly posting is unavailable on Feb 14 and available on Feb 15', () => {
    const rules = { monthlyAccrualPostingDay: 15, effectiveDateRule: 'ON_EFFECTIVE_DATE' as const, joinerProrationRule: 'NONE' as const, exitProrationRule: 'NONE' as const, prorationRounding: 'NEAREST' as const };
    expect(accruedEntitlementDays(24, LeaveAccrualFrequency.MONTHLY, new Date('2026-01-01Z'), new Date('2026-02-14Z'), null, rules)).toBe(2);
    expect(accruedEntitlementDays(24, LeaveAccrualFrequency.MONTHLY, new Date('2026-01-01Z'), new Date('2026-02-15Z'), null, rules)).toBe(4);
  });

  it('prorates 24 days for a joiner from July 1 as 12 monthly days and rounds daily accrual to hundredths', () => {
    expect(proratedAnnualEntitlement(24, 2026, new Date('2026-07-01Z'), null, 'MONTHLY', 'NONE', 'NEAREST')).toBe(12);
    expect(proratedAnnualEntitlement(20, 2026, new Date('2026-07-01Z'), null, 'DAILY', 'NONE', 'NEAREST')).toBe(10.08);
  });

  it('prorates exits and applies configured rounding: Nov 1 exit yields 22 monthly days; 10.082 daily rounds down/up', () => {
    const calc = proratedAnnualEntitlement;
    expect(calc(24, 2026, new Date('2020-01-01Z'), new Date('2026-11-01Z'), 'NONE', 'MONTHLY', 'NEAREST')).toBe(22);
    expect(calc(20, 2026, new Date('2026-07-01Z'), null, 'DAILY', 'NONE', 'DOWN')).toBe(10.08);
    expect(calc(20.01, 2026, new Date('2026-07-01Z'), null, 'DAILY', 'NONE', 'UP')).toBe(10.09);
  });

  it('applies joiner and exit monthly rules to their own boundaries: Jul through Nov is 5/12 of 24 = 10', () => {
    expect(proratedAnnualEntitlement(24, 2026, new Date('2026-07-15Z'), new Date('2026-11-03Z'), 'MONTHLY', 'MONTHLY', 'NEAREST')).toBe(10);
  });

  it('keeps a fully entitled joiner boundary while independently prorating a monthly exit: 11/12 of 24 = 22', () => {
    expect(proratedAnnualEntitlement(24, 2026, new Date('2020-01-01Z'), new Date('2026-11-01Z'), 'NONE', 'MONTHLY', 'NEAREST')).toBe(22);
  });

  it('prorates a monthly joiner boundary and keeps full exit entitlement: 6/12 of 24 = 12', () => {
    expect(proratedAnnualEntitlement(24, 2026, new Date('2026-07-15Z'), null, 'MONTHLY', 'NONE', 'NEAREST')).toBe(12);
  });

  it('combines monthly joiner and daily exit boundaries once: Jul 1 through Nov 1 is 124/365 of 24 = 8.15', () => {
    expect(proratedAnnualEntitlement(24, 2026, new Date('2026-07-15Z'), new Date('2026-11-01Z'), 'MONTHLY', 'DAILY', 'NEAREST')).toBe(8.15);
  });

  it('calculates monthly accrual from the one-time mixed-boundary entitlement: 8.15 / 12 = 0.68 on the posting date', () => {
    expect(accruedEntitlementDays(24, LeaveAccrualFrequency.MONTHLY, new Date('2026-01-01Z'), new Date('2026-07-15Z'), new Date('2026-07-15Z'), { monthlyAccrualPostingDay: 15, effectiveDateRule: 'ON_EFFECTIVE_DATE', joinerProrationRule: 'MONTHLY', exitProrationRule: 'DAILY', prorationRounding: 'NEAREST' }, new Date('2026-11-01Z'))).toBe(0.68);
  });

  it('stops monthly posting after the configured exit boundary: four 0.68 installments = 2.72 even when viewed later', () => {
    expect(accruedEntitlementDays(24, LeaveAccrualFrequency.MONTHLY, new Date('2026-01-01Z'), new Date('2026-12-15Z'), new Date('2026-07-15Z'), { monthlyAccrualPostingDay: 15, effectiveDateRule: 'ON_EFFECTIVE_DATE', joinerProrationRule: 'MONTHLY', exitProrationRule: 'DAILY', prorationRounding: 'NEAREST' }, new Date('2026-11-01Z'))).toBe(2.72);
  });

  it('posts the prior mixed-boundary policy-year entitlement across a calendar year: 24 * 124/365 = 8.15', () => {
    expect(accruedEntitlementDays(24, LeaveAccrualFrequency.ANNUAL, new Date('2026-01-01Z'), new Date('2027-02-01Z'), new Date('2026-07-15Z'), { annualAccrualMonth: 2, annualAccrualDay: 1, effectiveDateRule: 'ON_EFFECTIVE_DATE', joinerProrationRule: 'MONTHLY', exitProrationRule: 'DAILY', prorationRounding: 'NEAREST' }, new Date('2026-11-01Z'))).toBe(8.15);
  });

  it('does not prorate a full entitlement period twice when both boundaries are prorated', () => {
    // The single service interval is 124 inclusive days. Applying a second ratio would produce ~4.13 days.
    expect(proratedAnnualEntitlement(24, 2026, new Date('2026-07-01Z'), new Date('2026-11-01Z'), 'DAILY', 'DAILY', 'NEAREST')).toBe(8.15);
  });

  it('uses configured business-day proration and holidays: 9 eligible weekdays / 260 annual weekdays * 24 = 0.83', () => {
    expect(accruedEntitlementDays(24, LeaveAccrualFrequency.NONE, new Date('2026-01-01Z'), new Date('2026-12-31Z'), new Date('2026-07-06Z'), { joinerProrationRule: 'DAILY', exitProrationRule: 'DAILY', prorationRounding: 'NEAREST', dayCountingMode: LeaveDayCountingMode.BUSINESS_DAYS, countWeekends: false, countWeeklyOffs: true, weeklyOffDays: [0, 6], countHolidays: false, holidayDates: new Set(['2026-07-08']) }, new Date('2026-07-17Z'))).toBe(0.83);
  });

  it('requires explicit monthly posting and proration configuration', () => {
    expect(validateLeavePolicy({ ...policy, accrualFrequency: LeaveAccrualFrequency.MONTHLY })).toContain('monthly accrual posting day');
    expect(validateLeavePolicy({ ...policy, joinerProrationRule: null })).toContain('joiner proration');
  });
});
