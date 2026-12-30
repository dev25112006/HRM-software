import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TenantGuard } from './tenant.guard';

describe('TenantGuard platform commerce routes', () => {
  const guard = new TenantGuard({ getAllAndOverride: () => false } as unknown as Reflector);
  const activate = (path: string, user: unknown) => {
    const context = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({ getRequest: () => ({ path, user }) }),
    } as unknown as ExecutionContext;
    return guard.canActivate(context);
  };

  it('lets a platform admin reach the price endpoint permission guard', () => {
    expect(activate('/api/v1/admin/plans/plan-1/prices', { role: 'platform_admin', orgId: null })).toBe(true);
  });

  it.each(['org_admin', 'hr_manager', 'employee'])('denies %s on platform commerce routes', (role) => {
    expect(activate('/api/v1/admin/plans/plan-1/prices', { role, orgId: 'org-1' })).toBe(false);
  });

  it('does not route an unscoped non-platform user into platform commerce guards', () => {
    expect(activate('/api/v1/admin/plans/plan-1/prices', { role: 'employee', orgId: null })).toBe(false);
  });
});

describe('TenantGuard platform settings route', () => {
  const makeContext = (path: string, user?: Record<string, unknown>) => ({
    switchToHttp: () => ({ getRequest: () => ({ path, user }) }),
    getHandler: () => ({}),
    getClass: () => ({}),
  }) as unknown as ExecutionContext;

  const makeGuard = () => new TenantGuard({ getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector);

  it('lets a platform-scoped Super Admin reach the protected settings controller', () => {
    expect(makeGuard().canActivate(makeContext('/api/v1/settings/platform', { sub: 'platform-admin', role: 'platform_admin', orgId: null }))).toBe(true);
    expect(makeGuard().canActivate(makeContext('/settings/platform', { sub: 'platform-admin', role: 'platform_admin', orgId: null }))).toBe(true);
  });

  it.each(['org_admin', 'hr_manager', 'employee'])('denies organization-scoped %s access to platform settings', (role) => {
    expect(makeGuard().canActivate(makeContext('/api/v1/settings/platform', { sub: 'tenant-user', role, orgId: 'org-1', permissions: ['platform.tenants.view'] }))).toBe(false);
  });

  it('denies unauthenticated access to platform settings', () => {
    expect(makeGuard().canActivate(makeContext('/api/v1/settings/platform'))).toBe(false);
  });

  it('does not broaden access to neighboring settings endpoints', () => {
    expect(makeGuard().canActivate(makeContext('/api/v1/settings/organization', { sub: 'platform-admin', role: 'platform_admin', orgId: null }))).toBe(false);
  });
});
