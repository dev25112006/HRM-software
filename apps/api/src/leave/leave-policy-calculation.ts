import { LeaveAccrualFrequency, LeaveDayCountingMode } from '@prisma/client';

export type LeavePolicyRules = {
  annualEntitlementDays: number;
  accrualFrequency: LeaveAccrualFrequency;
  carryForwardEligible: boolean;
  carryForwardCapDays: number;
  carryForwardExpiryMonths: number | null;
  dayCountingMode: LeaveDayCountingMode;
  countWeekends: boolean;
  countWeeklyOffs: boolean;
  countHolidays: boolean;
  weeklyOffDays: number[];
  partialDayAllowed: boolean;
  monthlyAccrualPostingDay?: number | null;
  annualAccrualMonth?: number | null;
  annualAccrualDay?: number | null;
  joinerProrationRule?: 'NONE' | 'DAILY' | 'MONTHLY' | null;
  exitProrationRule?: 'NONE' | 'DAILY' | 'MONTHLY' | null;
  prorationRounding?: 'DOWN' | 'NEAREST' | 'UP' | null;
  effectiveDateRule?: 'ON_EFFECTIVE_DATE' | 'NEXT_MONTH' | null;
};

export function validateLeavePolicy(policy: LeavePolicyRules): string | null {
  if (!Number.isFinite(policy.annualEntitlementDays) || policy.annualEntitlementDays < 0) return 'Annual entitlement must be zero or greater.';
  if (!Number.isFinite(policy.carryForwardCapDays) || policy.carryForwardCapDays < 0) return 'Carry-forward cap must be zero or greater.';
  if (policy.dayCountingMode === LeaveDayCountingMode.BUSINESS_DAYS && policy.countWeekends) return 'Business-day policies cannot count Saturdays and Sundays.';
  if (policy.carryForwardEligible && (!policy.carryForwardExpiryMonths || policy.carryForwardExpiryMonths < 1 || policy.carryForwardExpiryMonths > 60)) return 'Set a carry-forward expiry from 1 to 60 months.';
  if (!policy.carryForwardEligible && (policy.carryForwardCapDays !== 0 || policy.carryForwardExpiryMonths !== null)) return 'Disabled carry-forward must have a zero cap and no expiry.';
  if (new Set(policy.weeklyOffDays).size !== policy.weeklyOffDays.length || policy.weeklyOffDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return 'Weekly off days must be unique weekday numbers from 0 to 6.';
  if (policy.accrualFrequency === LeaveAccrualFrequency.MONTHLY && (!Number.isInteger(policy.monthlyAccrualPostingDay) || Number(policy.monthlyAccrualPostingDay) < 1 || Number(policy.monthlyAccrualPostingDay) > 31)) return 'Configure a monthly accrual posting day from 1 to 31.';
  if (policy.accrualFrequency === LeaveAccrualFrequency.ANNUAL && (!Number.isInteger(policy.annualAccrualMonth) || !Number.isInteger(policy.annualAccrualDay) || Number(policy.annualAccrualMonth) < 1 || Number(policy.annualAccrualMonth) > 12 || Number(policy.annualAccrualDay) < 1 || Number(policy.annualAccrualDay) > 31)) return 'Configure the annual accrual posting month and day.';
  if (!policy.joinerProrationRule || !policy.exitProrationRule || !policy.prorationRounding || !policy.effectiveDateRule) return 'Configure joiner proration, exit proration, rounding, and effective-date behavior before using this leave policy.';
  return null;
}

/** Monthly accrual posts equal monthly portions on the policy effective-day; annual accrual posts the full grant on its anniversary. */
export function accruedEntitlementDays(annualDays: number, frequency: LeaveAccrualFrequency, effectiveFrom: Date, asOf: Date, hireDate?: Date | null, rules: Partial<Pick<LeavePolicyRules, 'monthlyAccrualPostingDay' | 'annualAccrualMonth' | 'annualAccrualDay' | 'effectiveDateRule' | 'joinerProrationRule' | 'exitProrationRule' | 'prorationRounding' | 'dayCountingMode' | 'countWeekends' | 'countWeeklyOffs' | 'weeklyOffDays' | 'countHolidays'>> & { holidayDates?: Set<string> } = {}, exitDate?: Date | null): number {
  if (!Number.isFinite(annualDays) || annualDays < 0 || asOf < effectiveFrom || (hireDate && asOf < hireDate)) return 0;
  const currentYearEntitlement = proratedEntitlementForPeriod(annualDays, new Date(Date.UTC(asOf.getUTCFullYear(), 0, 1)), new Date(Date.UTC(asOf.getUTCFullYear(), 11, 31)), hireDate ?? new Date(Date.UTC(asOf.getUTCFullYear(), 0, 1)), exitDate ?? null, rules.joinerProrationRule ?? 'NONE', rules.exitProrationRule ?? 'NONE', rules.prorationRounding ?? 'NEAREST', rules);
  if (frequency === LeaveAccrualFrequency.NONE) return currentYearEntitlement;
  const configuredStart = rules.effectiveDateRule === 'NEXT_MONTH' ? new Date(Date.UTC(effectiveFrom.getUTCFullYear(), effectiveFrom.getUTCMonth() + 1, 1)) : effectiveFrom;
  const policyAnchor = configuredStart;
  const anchor = hireDate && hireDate > configuredStart ? hireDate : configuredStart;
  if (frequency === LeaveAccrualFrequency.MONTHLY) {
    const accrualThrough = exitDate && exitDate < asOf ? exitDate : asOf;
    const postingDay = rules.monthlyAccrualPostingDay ?? anchor.getUTCDate();
    let posting = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), Math.min(postingDay, new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0)).getUTCDate())));
    if (posting < anchor) posting = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, Math.min(postingDay, new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 2, 0)).getUTCDate())));
    if (accrualThrough < posting) return 0;
    const monthPosting = new Date(Date.UTC(accrualThrough.getUTCFullYear(), accrualThrough.getUTCMonth(), Math.min(postingDay, new Date(Date.UTC(accrualThrough.getUTCFullYear(), accrualThrough.getUTCMonth() + 1, 0)).getUTCDate())));
    const completedMonths = (accrualThrough.getUTCFullYear() - posting.getUTCFullYear()) * 12 + accrualThrough.getUTCMonth() - posting.getUTCMonth() + (accrualThrough >= monthPosting ? 1 : 0);
    return Math.round((currentYearEntitlement / 12) * Math.max(0, Math.min(12, completedMonths)) * 100) / 100;
  }
  const annualMonth = (rules.annualAccrualMonth ?? (policyAnchor.getUTCMonth() + 1)) - 1;
  const annualDay = rules.annualAccrualDay ?? policyAnchor.getUTCDate();
  const postDate = (year: number) => new Date(Date.UTC(year, annualMonth, Math.min(annualDay, new Date(Date.UTC(year, annualMonth + 1, 0)).getUTCDate())));
  let firstPost = postDate(policyAnchor.getUTCFullYear());
  if (firstPost <= policyAnchor) firstPost = postDate(policyAnchor.getUTCFullYear() + 1);
  if (asOf < firstPost) return 0;
  let posting = postDate(asOf.getUTCFullYear());
  if (posting > asOf) posting = postDate(asOf.getUTCFullYear() - 1);
  if (posting < firstPost) return 0;
  const priorPosting = postDate(posting.getUTCFullYear() - 1);
  const periodStart = priorPosting < policyAnchor ? policyAnchor : new Date(priorPosting.getTime() + 86400000);
  return proratedEntitlementForPeriod(annualDays, periodStart, posting, hireDate ?? periodStart, exitDate ?? null, rules.joinerProrationRule ?? 'NONE', rules.exitProrationRule ?? 'NONE', rules.prorationRounding ?? 'NEAREST', rules);
}

export function proratedAnnualEntitlement(annualDays: number, year: number, hireDate: Date, exitDate: Date | null, joinerRule: 'NONE' | 'DAILY' | 'MONTHLY', exitRule: 'NONE' | 'DAILY' | 'MONTHLY', rounding: 'DOWN' | 'NEAREST' | 'UP'): number {
  return proratedEntitlementForPeriod(annualDays, new Date(Date.UTC(year, 0, 1)), new Date(Date.UTC(year, 11, 31)), hireDate, exitDate, joinerRule, exitRule, rounding, {});
}

function proratedEntitlementForPeriod(annualDays: number, periodStart: Date, periodEnd: Date, hireDate: Date, exitDate: Date | null, joinerRule: 'NONE' | 'DAILY' | 'MONTHLY', exitRule: 'NONE' | 'DAILY' | 'MONTHLY', rounding: 'DOWN' | 'NEAREST' | 'UP', dayRules: Partial<Pick<LeavePolicyRules, 'dayCountingMode' | 'countWeekends' | 'countWeeklyOffs' | 'weeklyOffDays' | 'countHolidays'>> & { holidayDates?: Set<string> }): number {
  const start = new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth(), periodStart.getUTCDate()));
  const end = new Date(Date.UTC(periodEnd.getUTCFullYear(), periodEnd.getUTCMonth(), periodEnd.getUTCDate()));
  const normalizedHire = new Date(Date.UTC(hireDate.getUTCFullYear(), hireDate.getUTCMonth(), hireDate.getUTCDate()));
  const normalizedExit = exitDate ? new Date(Date.UTC(exitDate.getUTCFullYear(), exitDate.getUTCMonth(), exitDate.getUTCDate())) : null;
  if (normalizedHire > end || (normalizedExit && normalizedExit < start)) return 0;
  const hasJoinerBoundary = normalizedHire > start;
  const hasExitBoundary = Boolean(normalizedExit && normalizedExit < end);
  let eligibleStart = hasJoinerBoundary ? normalizedHire : start;
  let eligibleEnd = hasExitBoundary ? normalizedExit! : end;
  // Each boundary rule independently adjusts only its own edge. We then prorate
  // the single resulting service interval once, so joiner and exit rules never
  // multiply or prorate the same entitlement twice.
  if (hasJoinerBoundary) {
    if (joinerRule === 'NONE') eligibleStart = start;
    else if (joinerRule === 'MONTHLY') eligibleStart = new Date(Date.UTC(normalizedHire.getUTCFullYear(), normalizedHire.getUTCMonth(), 1));
  }
  if (hasExitBoundary && normalizedExit) {
    if (exitRule === 'NONE') eligibleEnd = end;
    else if (exitRule === 'MONTHLY') eligibleEnd = new Date(Date.UTC(normalizedExit.getUTCFullYear(), normalizedExit.getUTCMonth() + 1, 0));
  }
  if (eligibleStart < start) eligibleStart = start;
  if (eligibleEnd > end) eligibleEnd = end;
  if (eligibleEnd < eligibleStart) return 0;
  const boundaryRules = [hasJoinerBoundary ? joinerRule : 'NONE', hasExitBoundary ? exitRule : 'NONE'];
  const hasProration = boundaryRules.some((rule) => rule !== 'NONE');
  const usesDailyCounting = boundaryRules.includes('DAILY');
  let raw = annualDays;
  if (hasProration && usesDailyCounting) {
    const countDays = (from: Date, through: Date) => {
      let count = 0;
      for (let cursor = new Date(from); cursor <= through; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
        const weekday = cursor.getUTCDay();
        const weekend = weekday === 0 || weekday === 6;
        const weeklyOff = (dayRules.weeklyOffDays ?? []).includes(weekday);
        const date = cursor.toISOString().slice(0, 10);
        const excluded = (dayRules.dayCountingMode === LeaveDayCountingMode.BUSINESS_DAYS && weekend)
          || (dayRules.countWeekends === false && weekend)
          || (dayRules.countWeeklyOffs === false && weeklyOff)
          || (dayRules.countHolidays === false && dayRules.holidayDates?.has(date));
        if (!excluded) count += 1;
      }
      return count;
    };
    const yearDays = countDays(start, end);
    const employedDays = countDays(eligibleStart, eligibleEnd);
    if (yearDays === 0) return 0;
    raw = annualDays * employedDays / yearDays;
  } else if (hasProration) {
    const months = (eligibleEnd.getUTCFullYear() - eligibleStart.getUTCFullYear()) * 12 + eligibleEnd.getUTCMonth() - eligibleStart.getUTCMonth() + 1;
    const periodMonths = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth() + 1;
    raw = annualDays * Math.min(periodMonths, months) / Math.max(1, periodMonths);
  }
  const scaled = raw * 100;
  return (rounding === 'DOWN' ? Math.floor(scaled) : rounding === 'UP' ? Math.ceil(scaled) : Math.round(scaled)) / 100;
}

export function countLeaveDays(start: Date, end: Date, policy: LeavePolicyRules, holidayDates: Set<string>, halfDay = false): number {
  if (end < start) throw new Error('End date must be on or after start date.');
  if (halfDay && !policy.partialDayAllowed) throw new Error('This leave policy does not allow half-day requests.');
  if (halfDay && start.getTime() !== end.getTime()) throw new Error('Half-day requests must be for a single day.');
  let count = 0;
  for (let day = new Date(start); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
    const weekday = day.getUTCDay();
    const isWeekend = weekday === 0 || weekday === 6;
    const isWeeklyOff = policy.weeklyOffDays.includes(weekday);
    const isHoliday = holidayDates.has(day.toISOString().slice(0, 10));
    const excluded = policy.dayCountingMode === LeaveDayCountingMode.BUSINESS_DAYS && isWeekend
      || !policy.countWeekends && isWeekend
      || (!policy.countWeeklyOffs && isWeeklyOff)
      || !policy.countHolidays && isHoliday;
    if (!excluded) count += 1;
  }
  return halfDay ? (count ? 0.5 : 0) : count;
}
