const DAY_MS = 86_400_000;

function dayOnly(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function dateKey(date: Date): string {
  return dayOnly(date).toISOString().slice(0, 10);
}

export function dateOnlyInTimeZone(instant: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
  const year = part('year'); const month = part('month'); const day = part('day');
  if (!year || !month || !day) throw new RangeError(`Unable to determine the current date in ${timeZone}`);
  return new Date(`${year}-${month}-${day}T00:00:00.000Z`);
}

export type PayrollEmployeeDateWindow = {
  eligibleStart: Date | null;
  eligibleEnd: Date | null;
  requiredAttendanceStart: Date | null;
  requiredAttendanceEnd: Date | null;
  projectedStart: Date | null;
  projectedEnd: Date | null;
};

/** Date-only, inclusive payroll/employment bounds for calendar-day proration and attendance checks. */
export function payrollEmployeeDateWindow(input: {
  periodStart: Date;
  periodEnd: Date;
  hireDate: Date;
  exitDate?: Date | null;
  asOfDate: Date;
}): PayrollEmployeeDateWindow {
  const periodStart = dayOnly(input.periodStart);
  const periodEnd = dayOnly(input.periodEnd);
  const hireDate = dayOnly(input.hireDate);
  const exitDate = input.exitDate ? dayOnly(input.exitDate) : periodEnd;
  const asOfDate = dayOnly(input.asOfDate);
  const eligibleStart = new Date(Math.max(periodStart.getTime(), hireDate.getTime()));
  const eligibleEnd = new Date(Math.min(periodEnd.getTime(), exitDate.getTime()));
  if (eligibleStart > eligibleEnd) return { eligibleStart: null, eligibleEnd: null, requiredAttendanceStart: null, requiredAttendanceEnd: null, projectedStart: null, projectedEnd: null };

  const requiredAttendanceEnd = new Date(Math.min(eligibleEnd.getTime(), asOfDate.getTime()));
  const hasAttendanceWindow = eligibleStart <= requiredAttendanceEnd;
  const projectedStart = new Date(Math.max(eligibleStart.getTime(), asOfDate.getTime() + DAY_MS));
  const hasProjection = projectedStart <= eligibleEnd;
  return {
    eligibleStart,
    eligibleEnd,
    requiredAttendanceStart: hasAttendanceWindow ? eligibleStart : null,
    requiredAttendanceEnd: hasAttendanceWindow ? requiredAttendanceEnd : null,
    projectedStart: hasProjection ? projectedStart : null,
    projectedEnd: hasProjection ? eligibleEnd : null,
  };
}

export function payrollPeriodIsProjected(periodEnd: Date, asOfDate: Date): boolean {
  return dayOnly(asOfDate) <= dayOnly(periodEnd);
}

export function payrollWindowDateKeys(start: Date | null, end: Date | null): string[] {
  if (!start || !end || start > end) return [];
  const keys: string[] = [];
  for (let day = start.getTime(); day <= end.getTime(); day += DAY_MS) keys.push(dateKey(new Date(day)));
  return keys;
}
