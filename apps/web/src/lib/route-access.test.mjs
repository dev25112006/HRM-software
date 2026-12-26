import test from 'node:test';
import assert from 'node:assert/strict';
import { canOpenApplicationRoute } from './route-access.ts';

test('organization roles can open routes only with the module permission', () => {
  assert.equal(canOpenApplicationRoute('/attendance', 'hr_manager', ['attendance.view']), true);
  assert.equal(canOpenApplicationRoute('/attendance', 'hr_manager', ['leave.view']), false);
  assert.equal(canOpenApplicationRoute('/payroll', 'hr_manager', ['payroll.view']), true);
  assert.equal(canOpenApplicationRoute('/payroll', 'hr_manager', ['attendance.view']), false);
  assert.equal(canOpenApplicationRoute('/settings/email', 'hr_manager', ['settings.hr.manage']), true);
  assert.equal(canOpenApplicationRoute('/settings/email', 'hr_manager', ['reports.view']), false);
  assert.equal(canOpenApplicationRoute('/dashboard', 'employee', ['employees.view']), false);
  assert.equal(canOpenApplicationRoute('/employees', 'hr_manager', ['employees.view']), true);
  assert.equal(canOpenApplicationRoute('/employees/new', 'hr_manager', ['leave.view']), false);
  assert.equal(canOpenApplicationRoute('/settings/roles', 'hr_manager', ['settings.hr.manage']), false);
  assert.equal(canOpenApplicationRoute('/subscription', 'hr_manager', ['subscriptions.view']), true);
  assert.equal(canOpenApplicationRoute('/company', 'hr_manager', ['documents.view']), true);
  assert.equal(canOpenApplicationRoute('/company', 'hr_manager', ['reports.view']), false);
});

test('employee routes preserve self-service and reject management report sections', () => {
  assert.equal(canOpenApplicationRoute('/attendance', 'employee', ['attendance.checkin']), true);
  assert.equal(canOpenApplicationRoute('/leave', 'employee', ['leave.request']), true);
  assert.equal(canOpenApplicationRoute('/payroll', 'employee', []), true);
  assert.equal(canOpenApplicationRoute('/documents', 'employee', ['documents.self']), true);
  assert.equal(canOpenApplicationRoute('/reports', 'employee', []), true);
  assert.equal(canOpenApplicationRoute('/reports/personal', 'employee', []), true);
  assert.equal(canOpenApplicationRoute('/reports/payroll', 'employee', ['payroll.view']), false);
  assert.equal(canOpenApplicationRoute('/employees', 'employee', ['employees.view']), true);
});

test('platform and tenant route scopes cannot be crossed by role or path', () => {
  assert.equal(canOpenApplicationRoute('/reports/platform', 'platform_admin', ['platform.tenants.view']), true);
  assert.equal(canOpenApplicationRoute('/reports/platform', 'hr_manager', ['reports.view']), false);
  assert.equal(canOpenApplicationRoute('/payroll', 'platform_admin', ['platform.tenants.view']), false);
  assert.equal(canOpenApplicationRoute('/platform/users', 'employee', ['platform.users.manage']), false);
  assert.equal(canOpenApplicationRoute('/platform/users', 'platform_admin', ['platform.users.manage']), true);
  assert.equal(canOpenApplicationRoute('/projects', 'employee', ['projects.view']), true);
});

test('expanded report categories resolve through permissions from their source modules', () => {
  assert.equal(canOpenApplicationRoute('/reports/departments', 'hr_manager', ['attendance.view']), true);
  assert.equal(canOpenApplicationRoute('/reports/departments', 'hr_manager', ['payroll.view']), false);
  assert.equal(canOpenApplicationRoute('/reports/lifecycle', 'hr_manager', ['employees.view']), true);
  assert.equal(canOpenApplicationRoute('/reports/recruitment-onboarding', 'hr_manager', ['lifecycle.view']), true);
  assert.equal(canOpenApplicationRoute('/reports/offboarding', 'hr_manager', ['lifecycle.view']), true);
  assert.equal(canOpenApplicationRoute('/reports/engagement', 'hr_manager', ['engagement.view']), true);
  assert.equal(canOpenApplicationRoute('/reports/performance', 'hr_manager', ['reports.view']), true);
});
