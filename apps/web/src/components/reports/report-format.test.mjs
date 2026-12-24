import test from 'node:test';
import assert from 'node:assert/strict';
import { formatReportValue } from './report-format.mjs';

test('formats nested report values as readable labels instead of JSON', () => {
  const formatted = formatReportValue({ employeeProfile: { employeeId: 'EMP-7', user: { firstName: 'Mina', lastName: 'Rao' } }, tasks: [{ status: 'COMPLETED' }] });
  assert.equal(formatted, 'employee Profile: employee Id: EMP-7 · user: Mina Rao · tasks: status: COMPLETED');
  assert.equal(formatted.includes('first Name'), false);
  assert.equal(formatted.includes('last Name'), false);
  assert.equal(formatted.startsWith('{'), false);
});

test('handles empty, null, primitive, date and array report values', () => {
  assert.equal(formatReportValue(null), '—');
  assert.equal(formatReportValue(42), '42');
  assert.equal(formatReportValue(['A', 'B']), 'A · B');
  assert.equal(formatReportValue('2026-12-20'), '2026-12-20');
  assert.equal(formatReportValue('2026-12-20T10:00:00.000Z'), '2026-12-20');
  assert.match(formatReportValue('2026-12-20T10:00:00.000Z', 'checkInAt'), /\d{1,2}:\d{2}\s?(AM|PM)/i);
  assert.match(formatReportValue(new Date('2026-12-20T10:00:00Z')), /2026/);
});

test('formats payroll amounts with their own reported currency', () => {
  const formatted = formatReportValue({ currency: 'INR', grossEarnings: '10000.00', netPay: '9000.00' });
  assert.match(formatted, /₹|INR/);
  assert.match(formatted, /10,000/);
  assert.match(formatted, /9,000/);
});
