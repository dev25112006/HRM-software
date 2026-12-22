import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardAttendancePoints } from './dashboard-attendance.ts';

test('today dashboard chart and KPI share the same daily employee total', () => {
  const summary = { totalEmployees: 9, present: 5, late: 1, absent: 1, onLeave: 0, incomplete: 2 };
  const points = dashboardAttendancePoints(summary);
  const values = new Map(points.map((point) => [point.label, point.value]));

  assert.equal(points.reduce((total, point) => total + point.value, 0), summary.totalEmployees);
  assert.equal((values.get('PRESENT') ?? 0) + (values.get('LATE') ?? 0), 6);
});
