import test from 'node:test';
import assert from 'node:assert/strict';
import { exceededPlanUsage } from './plan-usage.ts';

test('compares employee and registered-user usage to their separate limits', () => {
  assert.deepEqual(exceededPlanUsage({ billableUsers: 12, employeeCount: 3 }, { maxEmployees: 5 }), { users: null, employees: null });
  assert.deepEqual(exceededPlanUsage({ billableUsers: 8, employeeCount: 6 }, { maxUsers: 10, maxEmployees: 5 }), { users: null, employees: 5 });
  assert.deepEqual(exceededPlanUsage({ billableUsers: 11, employeeCount: 6 }, { maxUsers: 10, employeeLimit: 5 }), { users: 10, employees: 5 });
});

test('allows counts exactly at configured boundaries and ignores invalid limits', () => {
  assert.deepEqual(exceededPlanUsage({ billableUsers: 10, employeeCount: 5 }, { maxUsers: 10, maxEmployees: 5 }), { users: null, employees: null });
  assert.deepEqual(exceededPlanUsage({ billableUsers: 100, employeeCount: 100 }, { maxUsers: -1, maxEmployees: '5' }), { users: null, employees: null });
});
