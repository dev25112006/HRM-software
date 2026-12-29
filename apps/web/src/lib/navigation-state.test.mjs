import test from 'node:test';
import assert from 'node:assert/strict';
import { isActiveNavigationPath } from './navigation-state.ts';

const navigation = ['/dashboard', '/attendance', '/attendance/shifts', '/attendance/reports', '/settings', '/settings/email'];

test('selects only the deepest matching route for nested sidebar items', () => {
  assert.equal(isActiveNavigationPath('/attendance/shifts', '/attendance', navigation), false);
  assert.equal(isActiveNavigationPath('/attendance/shifts', '/attendance/shifts', navigation), true);
  assert.equal(isActiveNavigationPath('/attendance/shifts/assignments', '/attendance/shifts', navigation), true);
});

test('matches route segments rather than similar prefixes', () => {
  assert.equal(isActiveNavigationPath('/attendance-extra', '/attendance', navigation), false);
  assert.equal(isActiveNavigationPath('/settings/emailish', '/settings/email', navigation), false);
});

test('normalizes trailing slashes, queries and fragments', () => {
  assert.equal(isActiveNavigationPath('/settings/email/?tab=sender#status', '/settings/email', navigation), true);
  assert.equal(isActiveNavigationPath('/settings/email', '/settings', navigation), false);
});

test('matches the dashboard exactly and keeps root matching exact', () => {
  assert.equal(isActiveNavigationPath('/dashboard', '/dashboard', navigation), true);
  assert.equal(isActiveNavigationPath('/dashboard/analytics', '/dashboard', navigation), true);
  assert.equal(isActiveNavigationPath('/employees', '/', ['/']), false);
});
