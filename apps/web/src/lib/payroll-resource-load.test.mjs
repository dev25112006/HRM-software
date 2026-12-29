import assert from 'node:assert/strict';
import { canCalculatePayroll, loadPayrollResource, shouldShowPayrollInitialLoading } from './payroll-resource-load.ts';

const loaded = await loadPayrollResource(Promise.resolve({ count: 3 }), 'Dashboard unavailable.');
assert.deepEqual(loaded, { ok: true, value: { count: 3 } });

const failed = await loadPayrollResource(Promise.reject(new Error('Statutory profile unavailable.')), 'Settings unavailable.');
assert.deepEqual(failed, { ok: false, error: 'Statutory profile unavailable.' });

const unknownFailure = await loadPayrollResource(Promise.reject('offline'), 'Periods unavailable.');
assert.deepEqual(unknownFailure, { ok: false, error: 'Periods unavailable.' });

const [independentSuccess, independentFailure] = await Promise.all([
  loadPayrollResource(Promise.resolve('period-data'), 'Periods unavailable.'),
  loadPayrollResource(Promise.reject(new Error('Statutory profile unavailable.')), 'Statutory profile unavailable.'),
]);
assert.deepEqual(independentSuccess, { ok: true, value: 'period-data' });
assert.deepEqual(independentFailure, { ok: false, error: 'Statutory profile unavailable.' });

const readyPreview = { summary: { selectedEmployees: 1, readyEmployees: 1, blockedEmployees: 0 } };
assert.equal(canCalculatePayroll({ requiredDataLoaded: true, preview: readyPreview }), true);
assert.equal(canCalculatePayroll({ requiredDataLoaded: false, preview: readyPreview }), false);
assert.equal(canCalculatePayroll({ requiredDataLoaded: true, preview: null }), false);
assert.equal(canCalculatePayroll({ requiredDataLoaded: true, preview: { summary: { selectedEmployees: 1, readyEmployees: 0, blockedEmployees: 1 } } }), false);
assert.equal(canCalculatePayroll({ requiredDataLoaded: true, preview: { summary: { selectedEmployees: 0, readyEmployees: 0, blockedEmployees: 0 } } }), false);

assert.equal(shouldShowPayrollInitialLoading(true, 'loading'), true);
assert.equal(shouldShowPayrollInitialLoading(true, 'manager'), false);
assert.equal(shouldShowPayrollInitialLoading(true, 'employee'), false);
assert.equal(shouldShowPayrollInitialLoading(false, 'loading'), false);

console.log('Payroll resource isolation tests passed.');
