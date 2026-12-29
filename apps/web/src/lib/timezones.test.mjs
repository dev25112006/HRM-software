import test from 'node:test';
import assert from 'node:assert/strict';
import { getIanaTimeZones } from './timezones.ts';

test('provides a broad IANA timezone list and preserves the organization current value', () => {
  const values = getIanaTimeZones('Pacific/Chatham');
  assert.equal(values[0], 'UTC');
  assert.ok(values.includes('Asia/Tokyo'));
  assert.ok(values.includes('Pacific/Chatham'));
  assert.equal(new Set(values).size, values.length);
});
