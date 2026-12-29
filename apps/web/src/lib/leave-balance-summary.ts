export type LeaveBalanceSummaryRow = {
  periodStart: string;
  periodEnd: string;
  entitlementDays: number;
  annualEntitlementDays?: number;
  accruedDays: number;
  usedDays: number;
  pendingDays: number;
  availableDays: number | null;
  balanceValid?: boolean;
};

export function summarizeCurrentLeaveBalances<T extends LeaveBalanceSummaryRow>(balances: T[], dateKey: string) {
  const currentBalances = balances.filter((balance) => balance.periodStart.slice(0, 10) <= dateKey && balance.periodEnd.slice(0, 10) >= dateKey);
  const totals = currentBalances.reduce((result, balance) => {
    result.annualEntitlement += Number(balance.annualEntitlementDays ?? balance.entitlementDays ?? 0);
    if (balance.availableDays === null || balance.balanceValid === false) {
      result.invalid += 1;
      return result;
    }
    result.available += Number(balance.availableDays);
    result.used += Number(balance.usedDays || 0);
    result.pending += Number(balance.pendingDays || 0);
    return result;
  }, { annualEntitlement: 0, available: 0, used: 0, pending: 0, invalid: 0 });
  return { currentBalances, totals };
}
