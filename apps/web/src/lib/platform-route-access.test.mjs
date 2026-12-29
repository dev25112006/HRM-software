import test from 'node:test';
import assert from 'node:assert/strict';
import { canOpenPlatformRoute } from './platform-route-access.ts';

test('platform routes require a matching grant and separate view from user administration', () => {
  assert.equal(canOpenPlatformRoute('/platform/organizations', ['platform.tenants.view']), true);
  assert.equal(canOpenPlatformRoute('/platform/users', ['platform.tenants.view']), false);
  assert.equal(canOpenPlatformRoute('/platform/users/abc', ['platform.users.view']), true);
  assert.equal(canOpenPlatformRoute('/platform/admin-invitations', ['platform.users.view']), false);
  assert.equal(canOpenPlatformRoute('/platform/plans', ['platform.plans.manage']), true);
  assert.equal(canOpenPlatformRoute('/platform/documents', ['platform.documents.view']), true);
  assert.equal(canOpenPlatformRoute('/platform/settings', ['platform.tenants.view']), false);
  assert.equal(canOpenPlatformRoute('/platform/settings', ['platform.tenants.manage']), true);
  assert.equal(canOpenPlatformRoute('/platform/audit-logs', []), false);
});
