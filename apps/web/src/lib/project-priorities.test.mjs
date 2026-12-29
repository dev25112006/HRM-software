import assert from 'node:assert/strict';
import test from 'node:test';
import { PROJECT_PRIORITIES, projectPriorityLabel } from './project-priorities.ts';

test('project priority choices show Urgent exactly once and preserve enum values', () => {
  const labels = PROJECT_PRIORITIES.map(projectPriorityLabel);
  assert.equal(labels.filter((label) => label.toLowerCase() === 'urgent').length, 1);
  assert.equal(projectPriorityLabel('URGENT'), 'Urgent');
  assert.equal(projectPriorityLabel('CRITICAL'), 'Critical');
});
