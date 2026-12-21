import test from 'node:test';
import assert from 'node:assert/strict';
import { isActionBusy, updateActionBusyState } from './action-busy-state.ts';

test('an action pending state does not disable unrelated actions', () => {
  const start = new Set();
  const importing = updateActionBusyState(start, 'assets:import', true);
  assert.equal(isActionBusy(importing, 'assets:import'), true);
  assert.equal(isActionBusy(importing, 'assets:create'), false);
  assert.equal(isActionBusy(importing, 'assets:export'), false);
});

test('concurrent task actions remain independent and clear only their own key', () => {
  const first = updateActionBusyState(new Set(), 'task:one:complete', true);
  const both = updateActionBusyState(first, 'task:two:comment', true);
  const afterFirstCompletes = updateActionBusyState(both, 'task:one:complete', false);
  assert.equal(isActionBusy(afterFirstCompletes, 'task:one:complete'), false);
  assert.equal(isActionBusy(afterFirstCompletes, 'task:two:comment'), true);
});
