import { calculateLeaveBalance, diagnoseLeaveBalanceDiscrepancy } from './leave-balance-calculation';

describe('calculateLeaveBalance', () => {
  it('returns a valid zero balance when every component is zero', () => {
    expect(calculateLeaveBalance({ entitlementDays: 0, accruedDays: 0, usedDays: 0, pendingDays: 0, adjustmentDays: 0 })).toMatchObject({ availableDays: 0, entitlementDays: 0, adjustmentDays: 0, valid: true });
  });

  it('keeps pending requests separate from confirmed available entitlement while reserving request capacity', () => {
    expect(calculateLeaveBalance({ entitlementDays: 20, accruedDays: 5, usedDays: 4, pendingDays: 1, adjustmentDays: 2 })).toMatchObject({ availableDays: 23, pendingDays: 1, requestableDays: 22, valid: true });
  });
  it('deducts approved usage once and does not count rejected or cancelled requests', () => {
    const balance = calculateLeaveBalance({ entitlementDays: 20, accruedDays: 0, usedDays: 3.5, pendingDays: 0, adjustmentDays: 0 });
    expect(balance.availableDays).toBe(16.5);
  });
  it('includes only unexpired carry-forward and auditable adjustments', () => {
    expect(calculateLeaveBalance({ entitlementDays: 20, accruedDays: 0, carryForwardDays: 5, expiredCarryForwardDays: 2, usedDays: 4, pendingDays: 0, adjustmentDays: 1 }).availableDays).toBe(20);
  });
  it('keeps an adjustment separate from entitlement when it supplies the available balance', () => {
    expect(calculateLeaveBalance({ entitlementDays: 0, accruedDays: 0, openingBalanceDays: 0, carryForwardDays: 0, usedDays: 0, pendingDays: 0, adjustmentDays: 48 })).toMatchObject({ entitlementDays: 0, adjustmentDays: 48, availableDays: 48, valid: true });
  });
  it('drops a 5 day carry-forward after expiry: 20 entitlement - 2 used = 18 available', () => {
    const balance = calculateLeaveBalance({ entitlementDays: 20, accruedDays: 0, carryForwardDays: 5, carryForwardExpiresAt: new Date('2026-12-20T00:00:00Z'), asOf: new Date('2026-12-21T00:00:00Z'), usedDays: 2, pendingDays: 0, adjustmentDays: 0 });
    expect(balance).toMatchObject({ availableDays: 18, carryForwardDays: 0, expiredCarryForwardDays: 5, valid: true });
  });
  it('keeps a partially consumed expired cohort excluded: 10 base + 5 grant - 2 used - 3 expired remainder = 10', () => {
    expect(calculateLeaveBalance({ entitlementDays: 10, accruedDays: 0, carryForwardDays: 5, expiredCarryForwardDays: 3, usedDays: 2, pendingDays: 0, adjustmentDays: 0 })).toMatchObject({ availableDays: 10, valid: true });
  });
  it('keeps partially consumed carry-forward separate from base usage: 10 base + 3 remaining = 13; after expiry, 10 remains', () => {
    expect(calculateLeaveBalance({ entitlementDays: 10, accruedDays: 0, carryForwardDays: 3, carryForwardConsumedDays: 2, usedDays: 2, pendingDays: 0, adjustmentDays: 0 }).availableDays).toBe(13);
    expect(calculateLeaveBalance({ entitlementDays: 10, accruedDays: 0, carryForwardDays: 0, carryForwardConsumedDays: 2, usedDays: 2, pendingDays: 0, adjustmentDays: 0 }).availableDays).toBe(10);
  });
  it('uses carry-forward already represented in approved usage when diagnosing a balance', () => {
    expect(diagnoseLeaveBalanceDiscrepancy({ reportedAvailableDays: 13, entitlementDays: 10, accruedDays: 0, carryForwardDays: 3, carryForwardConsumedDays: 2, usedDays: 2, pendingDays: 0, adjustmentDays: 0 })).toMatchObject({ calculatedAvailableDays: 13, matchesReported: true });
  });
  it('flags negative and malformed results instead of presenting them as valid balances', () => {
    expect(calculateLeaveBalance({ entitlementDays: 0, accruedDays: 0, usedDays: 2, pendingDays: 0, adjustmentDays: 0 })).toMatchObject({ availableDays: -2, valid: false });
    expect(calculateLeaveBalance({ entitlementDays: Number.NaN, accruedDays: 0, usedDays: 0, pendingDays: 0, adjustmentDays: 0 }).valid).toBe(false);
  });
  it('does not treat the reported 48/0/48 balance as verified without policy and ledger evidence', () => {
    expect(diagnoseLeaveBalanceDiscrepancy({ reportedAvailableDays: 48, entitlementDays: 0, adjustmentDays: 48 })).toMatchObject({ calculatedAvailableDays: 48, matchesReported: true, sourceVerified: false, status: 'UNRESOLVED_SOURCE_DATA' });
  });
  it('reconciles leave totals only when the calculation components have source references', () => {
    const evidence = Object.fromEntries(['policy', 'opening', 'accrual', 'carryForward', 'consumption', 'pending', 'adjustment'].map((key) => [key, ['fixture-id']])) as never;
    expect(diagnoseLeaveBalanceDiscrepancy({ reportedAvailableDays: 48, entitlementDays: 0, adjustmentDays: 48, sourceRecordIds: evidence })).toMatchObject({ matchesReported: true, sourceVerified: true, status: 'RECONCILED' });
  });
});
