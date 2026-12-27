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

  it('converts the current instant into the organization calendar date', () => {
    expect(dateOnlyInTimeZone(new Date('2026-12-27T20:00:00.000Z'), 'Asia/Kolkata')).toEqual(day('2026-12-28'));
  });

  it('keeps an open period projected through its end date and marks an ended period finalizable', () => {
    expect(payrollPeriodIsProjected(day('2026-12-31'), day('2026-12-27'))).toBe(true);
    expect(payrollPeriodIsProjected(day('2026-12-31'), day('2027-01-01'))).toBe(false);
  });
});
