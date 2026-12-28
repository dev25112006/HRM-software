import test from 'node:test';
import assert from 'node:assert/strict';
import { canManageEmployeeRecords, canOpenApplicationRoute } from './route-access.ts';
import { summarizeCurrentLeaveBalances } from './leave-balance-summary.ts';

test('organization roles can open routes only with the module permission', () => {
  assert.equal(canOpenApplicationRoute('/attendance', 'hr_manager', ['attendance.view']), true);
  assert.equal(canOpenApplicationRoute('/attendance', 'hr_manager', ['leave.view']), false);
  assert.equal(canOpenApplicationRoute('/payroll', 'hr_manager', ['payroll.view']), true);
  assert.equal(canOpenApplicationRoute('/payroll', 'hr_manager', ['attendance.view']), false);
  assert.equal(canOpenApplicationRoute('/settings/email', 'hr_manager', ['settings.hr.manage']), true);
  assert.equal(canOpenApplicationRoute('/settings/email', 'hr_manager', ['reports.view']), false);
  assert.equal(canOpenApplicationRoute('/settings', 'employee', ['settings.hr.manage']), false);
  assert.equal(canOpenApplicationRoute('/settings/organization', 'employee', ['settings.organization.view']), false);
  assert.equal(canOpenApplicationRoute('/settings/account-access', 'employee', ['settings.hr.manage']), false);
  assert.equal(canOpenApplicationRoute('/settings', 'hr_manager', []), true);
  assert.equal(canOpenApplicationRoute('/settings', 'org_admin', []), true);
  assert.equal(canOpenApplicationRoute('/dashboard', 'employee', ['employees.view']), false);
  assert.equal(canOpenApplicationRoute('/employees', 'hr_manager', ['employees.view']), true);
  assert.equal(canOpenApplicationRoute('/employees/new', 'hr_manager', ['leave.view']), false);
  assert.equal(canOpenApplicationRoute('/settings/roles', 'hr_manager', ['settings.hr.manage']), false);
  assert.equal(canOpenApplicationRoute('/settings/roles', 'hr_manager', ['roles.manage']), true);
  assert.equal(canOpenApplicationRoute('/settings/roles', 'employee', ['roles.manage']), false);
  assert.equal(canOpenApplicationRoute('/settings/roles', 'platform_admin', ['platform.roles.manage']), false);
  assert.equal(canOpenApplicationRoute('/subscription', 'hr_manager', ['subscriptions.view']), true);
  assert.equal(canOpenApplicationRoute('/company', 'hr_manager', ['documents.view']), true);
  assert.equal(canOpenApplicationRoute('/company', 'hr_manager', ['reports.view']), false);
  assert.equal(canOpenApplicationRoute('/hub', 'hr_manager', ['documents.view']), true);
  assert.equal(canOpenApplicationRoute('/hub', 'hr_manager', ['reports.view']), false);
  assert.equal(canOpenApplicationRoute('/hub', 'employee', ['documents.self']), true);
  assert.equal(canOpenApplicationRoute('/hub', 'org_admin', []), true);
  assert.equal(canOpenApplicationRoute('/hub', 'platform_admin', ['platform.documents.view']), true);
});

test('dashboard access depends on role and remains available while setup is incomplete', () => {
  assert.equal(canOpenApplicationRoute('/dashboard', 'org_admin', []), true);
  assert.equal(canOpenApplicationRoute('/dashboard', 'hr_manager', []), true);
  assert.equal(canOpenApplicationRoute('/dashboard', 'employee', []), false);
});

test('Company Hub route exists and is permission-aware for each organization role', async () => {
  const { existsSync } = await import('node:fs');
  assert.equal(existsSync(new URL('../app/hub/page.tsx', import.meta.url)), true);
  assert.equal(canOpenApplicationRoute('/hub', 'org_admin', []), true);
  assert.equal(canOpenApplicationRoute('/hub', 'hr_manager', ['documents.view']), true);
  assert.equal(canOpenApplicationRoute('/hub', 'employee', ['documents.self']), true);
  assert.equal(canOpenApplicationRoute('/hub', 'employee', []), false);
});

test('employee routes preserve self-service and reject management report sections', () => {
  assert.equal(canOpenApplicationRoute('/attendance', 'employee', ['attendance.checkin']), true);
  assert.equal(canOpenApplicationRoute('/leave', 'employee', ['leave.request']), true);
  assert.equal(canOpenApplicationRoute('/payroll', 'employee', []), true);
  assert.equal(canOpenApplicationRoute('/documents', 'employee', ['documents.self']), true);
  assert.equal(canOpenApplicationRoute('/reports', 'employee', []), true);
  assert.equal(canOpenApplicationRoute('/reports/personal', 'employee', []), true);
  assert.equal(canOpenApplicationRoute('/reports/payroll', 'employee', ['payroll.view']), false);
  assert.equal(canOpenApplicationRoute('/employees', 'employee', ['employees.view']), false);
  assert.equal(canOpenApplicationRoute('/employees/new', 'employee', ['employees.create']), false);
  assert.equal(canOpenApplicationRoute('/employees/emp-1/edit', 'employee', ['employees.update']), false);
  assert.equal(canOpenApplicationRoute('/leave/approvals', 'employee', ['leave.approve']), false);
  assert.equal(canOpenApplicationRoute('/leave/types', 'employee', ['leave.view']), false);
  assert.equal(canOpenApplicationRoute('/leave/apply', 'employee', ['leave.request']), true);
});

test('employee management routes require the organization role and the matching grant', () => {
  assert.equal(canManageEmployeeRecords('employee', ['employees.create']), false);
  assert.equal(canManageEmployeeRecords('org_admin', ['employees.create']), true);
  assert.equal(canManageEmployeeRecords('hr_manager', ['employees.view']), false);
  assert.equal(canOpenApplicationRoute('/employees/new', 'org_admin', ['employees.create']), true);
  assert.equal(canOpenApplicationRoute('/employees/new', 'hr_manager', ['employees.create']), true);
  assert.equal(canOpenApplicationRoute('/employees/new', 'hr_manager', ['employees.view']), false);
  assert.equal(canOpenApplicationRoute('/employees/emp-1/edit', 'hr_manager', ['employees.update']), true);
  assert.equal(canOpenApplicationRoute('/leave/approvals', 'hr_manager', ['leave.approve']), true);
  assert.equal(canOpenApplicationRoute('/leave/types', 'hr_manager', ['leave.manage.types']), true);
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

test('leave overview uses the active period and annual entitlement instead of zero accrual bucket', () => {
  const result = summarizeCurrentLeaveBalances([
    { periodStart: '2025-01-01T00:00:00.000Z', periodEnd: '2025-12-31T00:00:00.000Z', entitlementDays: 20, accruedDays: 20, usedDays: 2, pendingDays: 1, availableDays: 17 },
    { periodStart: '2026-01-01T00:00:00.000Z', periodEnd: '2026-12-31T00:00:00.000Z', entitlementDays: 0, annualEntitlementDays: 24, accruedDays: 23.5, usedDays: 0, pendingDays: 0, availableDays: 47.5 },
  ], '2026-12-26');

  assert.equal(result.currentBalances.length, 1);
  assert.deepEqual(result.totals, { annualEntitlement: 24, available: 47.5, used: 0, pending: 0, invalid: 0 });
});

test('leave overview excludes invalid balances from available totals', () => {
  const result = summarizeCurrentLeaveBalances([
    { periodStart: '2026-01-01', periodEnd: '2026-12-31', entitlementDays: 0, accruedDays: 0, usedDays: 0, pendingDays: 0, availableDays: null, balanceValid: false },
  ], '2026-12-26');

  assert.deepEqual(result.totals, { annualEntitlement: 0, available: 0, used: 0, pending: 0, invalid: 1 });
});
