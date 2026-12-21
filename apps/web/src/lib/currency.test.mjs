import assert from 'node:assert/strict';
import test from 'node:test';
import { formatCurrency } from './currency.ts';

test('formats INR pay with the rupee symbol and two decimal places', () => {
  const formatted = formatCurrency('10000.00', 'INR');
  assert.match(formatted, /₹/);
  assert.match(formatted, /10,000\.00/);
});
