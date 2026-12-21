import test from 'node:test';
import assert from 'node:assert/strict';
import { isCurrentEmployeeSearchRequest } from './employee-search-state.ts';

test('stale employee search responses cannot replace the latest query result', () => {
  assert.equal(isCurrentEmployeeSearchRequest(8, 8), true);
  assert.equal(isCurrentEmployeeSearchRequest(7, 8), false);
});
