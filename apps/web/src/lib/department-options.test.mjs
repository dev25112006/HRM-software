import assert from 'node:assert/strict';
import test from 'node:test';
import { standardDepartmentOptions } from './department-options.ts';

test('department filters retain custom tenant departments and preserve their IDs', () => {
  assert.deepEqual(standardDepartmentOptions([
    { id: 'dept-finance', name: 'Finance' },
    { id: 'dept-custom', name: 'Platform Operations' },
  ]), [
    { id: 'dept-finance', name: 'Finance & Accounting' },
    { id: 'dept-custom', name: 'Platform Operations' },
  ]);
});

test('department option normalization does not duplicate standard rows', () => {
  assert.deepEqual(standardDepartmentOptions([{ id: 'dept-it', name: 'IT' }]), [
    { id: 'dept-it', name: 'Information Technology (IT)' },
  ]);
});
