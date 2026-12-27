import { dateOnlyInTimeZone, payrollEmployeeDateWindow, payrollPeriodIsProjected, payrollWindowDateKeys } from './payroll-attendance-window';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe('payroll attendance windows', () => {
  it('requires a mid-period joiner only from the inclusive join date through the local as-of date', () => {
    const window = payrollEmployeeDateWindow({ periodStart: day('2026-12-01'), periodEnd: day('2026-12-31'), hireDate: day('2026-12-27'), asOfDate: day('2026-12-27') });
    expect(window).toMatchObject({
      eligibleStart: day('2026-12-27'), eligibleEnd: day('2026-12-31'),
      requiredAttendanceStart: day('2026-12-27'), requiredAttendanceEnd: day('2026-12-27'),
      projectedStart: day('2026-12-28'), projectedEnd: day('2026-12-31'),
    });
  });

  it.each([
    ['first-day joiner', '2026-12-01', '2026-12-01', '2026-12-31', '2026-12-01'],
    ['final-day joiner', '2026-12-31', '2026-12-31', '2026-12-31', '2026-12-31'],
  ] as const)('handles a %s with inclusive employment dates', (_label, hireDate, expectedStart, expectedEnd, expectedRequiredStart) => {
    const window = payrollEmployeeDateWindow({
      periodStart: day('2026-12-01'), periodEnd: day('2026-12-31'),
      hireDate: day(hireDate), asOfDate: day('2027-01-05'),
    });
    expect(window.eligibleStart).toEqual(day(expectedStart));
    expect(window.eligibleEnd).toEqual(day(expectedEnd));
    expect(window.requiredAttendanceStart).toEqual(day(expectedRequiredStart));
    expect(window.requiredAttendanceEnd).toEqual(day(expectedEnd));
    expect(window.projectedStart).toBeNull();
  });

  it('includes the exit date and does not require or project dates after exit', () => {
    const window = payrollEmployeeDateWindow({ periodStart: day('2026-12-01'), periodEnd: day('2026-12-31'), hireDate: day('2026-01-01'), exitDate: day('2026-12-15'), asOfDate: day('2026-12-20') });
    expect(window.eligibleEnd).toEqual(day('2026-12-15'));
    expect(window.requiredAttendanceEnd).toEqual(day('2026-12-15'));
    expect(window.projectedStart).toBeNull();
  });

  it('returns an empty valid employment window for an employee outside the payroll period', () => {
    const window = payrollEmployeeDateWindow({ periodStart: day('2026-12-01'), periodEnd: day('2026-12-31'), hireDate: day('2027-01-01'), asOfDate: day('2026-12-27') });
    expect(window).toEqual({ eligibleStart: null, eligibleEnd: null, requiredAttendanceStart: null, requiredAttendanceEnd: null, projectedStart: null, projectedEnd: null });
  });

  it('returns no eligible dates when employment ended before the payroll period', () => {
    const window = payrollEmployeeDateWindow({
      periodStart: day('2026-12-01'), periodEnd: day('2026-12-31'),
      hireDate: day('2025-01-01'), exitDate: day('2026-11-30'), asOfDate: day('2026-12-27'),
    });
    expect(window).toEqual({ eligibleStart: null, eligibleEnd: null, requiredAttendanceStart: null, requiredAttendanceEnd: null, projectedStart: null, projectedEnd: null });
  });

  it('does not require actual attendance for an entirely future period', () => {
    const window = payrollEmployeeDateWindow({ periodStart: day('2027-01-01'), periodEnd: day('2027-01-31'), hireDate: day('2026-12-01'), asOfDate: day('2026-12-27') });
    expect(window.requiredAttendanceStart).toBeNull();
    expect(window.projectedStart).toEqual(day('2027-01-01'));
  });

  it('uses inclusive leap-year period boundaries', () => {
    const start = day('2028-02-01'); const end = day('2028-02-29');
    const window = payrollEmployeeDateWindow({ periodStart: start, periodEnd: end, hireDate: start, asOfDate: end });
    expect(payrollWindowDateKeys(window.eligibleStart, window.eligibleEnd)).toHaveLength(29);
    expect(payrollWindowDateKeys(window.requiredAttendanceStart, window.requiredAttendanceEnd)).toHaveLength(29);
  });

  it.each([
    ['normal February', '2027-02-01', '2027-02-28', 28],
    ['leap February', '2028-02-01', '2028-02-29', 29],
    ['30-day month', '2026-04-01', '2026-04-30', 30],
    ['31-day month', '2026-12-01', '2026-12-31', 31],
  ] as const)('counts the inclusive dates for a %s', (_label, start, end, expectedDays) => {
    const window = payrollEmployeeDateWindow({ periodStart: day(start), periodEnd: day(end), hireDate: day(start), asOfDate: day(end) });
    expect(payrollWindowDateKeys(window.eligibleStart, window.eligibleEnd)).toHaveLength(expectedDays);
    expect(payrollWindowDateKeys(window.requiredAttendanceStart, window.requiredAttendanceEnd)).toHaveLength(expectedDays);
  });

  it('converts the current instant into the organization calendar date', () => {
    expect(dateOnlyInTimeZone(new Date('2026-12-27T20:00:00.000Z'), 'Asia/Kolkata')).toEqual(day('2026-12-28'));
  });

  it('keeps an open period projected through its end date and marks an ended period finalizable', () => {
    expect(payrollPeriodIsProjected(day('2026-12-31'), day('2026-12-27'))).toBe(true);
    expect(payrollPeriodIsProjected(day('2026-12-31'), day('2027-01-01'))).toBe(false);
  });
});
