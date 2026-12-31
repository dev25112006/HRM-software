import test from 'node:test';
import assert from 'node:assert/strict';
import { localDateAfterCalendarDays } from './date-input.ts';

test('trial end dates use fourteen local calendar days and retain the local date', () => {
  const start = new Date(2026, 2, 1, 23, 30);
  assert.equal(localDateAfterCalendarDays(14, start), '2026-03-15');
});

test('calendar day offsets reject fractional values', () => {
  assert.throws(() => localDateAfterCalendarDays(14.5, new Date(2026, 0, 1)), RangeError);
});
