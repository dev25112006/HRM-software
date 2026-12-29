import assert from 'node:assert/strict';
import test from 'node:test';
import { formatCurrency } from './currency.ts';

test('formats INR pay with the rupee symbol and two decimal places', () => {
  const formatted = formatCurrency('10000.00', 'INR');
  assert.ok(formatted.includes(String.fromCharCode(0x20b9)));
  assert.match(formatted, /10,000\.00/);
});

test('uses Indian digit grouping and fixed two-place precision for positive and negative INR values', () => {
  const rupee = String.fromCharCode(0x20b9);
  assert.equal(formatCurrency(1234567, 'INR'), `${rupee}12,34,567.00`);
  assert.equal(formatCurrency(-50.4, 'INR'), `-${rupee}50.40`);
});

test('currency labels contain the actual Unicode symbols and punctuation', async () => {
  const { currencyLabel } = await import('./currency.ts');
  assert.equal(currencyLabel('INR'), `${String.fromCharCode(0x20b9)} — Indian Rupee`);
  assert.equal(currencyLabel('AED'), `${String.fromCharCode(0x062f, 0x002e, 0x0625)} — UAE Dirham`);
});
