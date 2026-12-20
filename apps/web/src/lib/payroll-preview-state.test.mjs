import assert from 'node:assert/strict';
import test from 'node:test';
import { initialPayrollPreviewState, payrollPreviewReducer } from './payroll-preview-state.ts';

test('preview enters a loading state for the selected period and employee set', () => {
  const state = payrollPreviewReducer(initialPayrollPreviewState, { type: 'start', key: '2026-12:employee-1' });
  assert.deepEqual(state, { status: 'loading', key: '2026-12:employee-1' });
});

test('preview success retains ready and blocked employee results for the UI', () => {
  const loading = { status: 'loading', key: 'december' };
  const result = { employees: [{ status: 'READY' }, { status: 'BLOCKED', blockingIssues: [{ code: 'MISSING_SALARY_ASSIGNMENT' }] }] };
  const state = payrollPreviewReducer(loading, { type: 'success', key: 'december', data: result });
  assert.equal(state.status, 'success');
  assert.deepEqual(state.data, result);
});

test('a retry returns to loading and replaces the prior API error on success', () => {
  const failed = { status: 'error', key: 'december', error: 'Network unavailable' };
  const loading = payrollPreviewReducer(failed, { type: 'start', key: 'december' });
  assert.deepEqual(loading, { status: 'loading', key: 'december' });
  assert.deepEqual(payrollPreviewReducer(loading, { type: 'success', key: 'december', data: { employees: [] } }), { status: 'success', key: 'december', data: { employees: [] } });
});

test('preview API failure is shown as an error and stale responses are ignored', () => {
  const loading = { status: 'loading', key: 'current' };
  const failed = payrollPreviewReducer(loading, { type: 'failure', key: 'current', message: 'Payroll period not found' });
  assert.deepEqual(failed, { status: 'error', key: 'current', error: 'Payroll period not found' });
  assert.equal(payrollPreviewReducer(loading, { type: 'success', key: 'old', data: {} }), loading);
});
