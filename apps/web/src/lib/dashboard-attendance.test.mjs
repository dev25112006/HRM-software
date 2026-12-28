import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardAttendanceOverview, dashboardAttendancePoints } from './dashboard-attendance.ts';

test('today dashboard chart and KPI share the same daily employee total', () => {
  const summary = { totalEmployees: 9, present: 3, late: 1, halfDay: 1, earlyLeave: 1, absent: 1, onLeave: 0, incomplete: 2 };
  const points = dashboardAttendancePoints(summary);
  const values = new Map(points.map((point) => [point.label, point.value]));

  assert.equal(points.reduce((total, point) => total + point.value, 0), summary.totalEmployees);
  assert.equal((values.get('PRESENT') ?? 0) + (values.get('LATE') ?? 0), 4);
  assert.equal(values.get('HALF_DAY'), 1);
  assert.equal(values.get('EARLY_LEAVE'), 1);
});

test('dashboard attendance totals match the shared report employee-day numerator and denominator', () => {
  const summary = { totalEmployees: 9, present: 3, late: 1, halfDay: 1, earlyLeave: 1, absent: 2, onLeave: 1, incomplete: 0 };
  const report = { attendanceRateNumeratorEmployeeDays: 6, attendancePercentDenominatorEmployeeDays: 9 };
  assert.deepEqual(dashboardAttendanceOverview(summary), {
    checkedIn: report.attendanceRateNumeratorEmployeeDays,
    eligibleEmployeeDays: report.attendancePercentDenominatorEmployeeDays,
  });
});
