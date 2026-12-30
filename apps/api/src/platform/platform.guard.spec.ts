import { ExecutionContext } from '@nestjs/common';
import 'reflect-metadata';
import { CommerceController } from '../commerce/commerce.controller';
import { PlatformController } from './platform.controller';
import { PlansController } from './plans.controller';
import { SubscriptionsController } from './subscriptions.controller';
import { SettingsController } from '../settings/settings.controller';
import { PLATFORM_PERMISSIONS_KEY } from './platform.decorator';
import { PlatformGuard } from './platform.guard';

describe('PlatformGuard plan management permission', () => {
  const context = (user: Record<string, unknown>): ExecutionContext => ({
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => ({}),
    getClass: () => ({}),
  }) as unknown as ExecutionContext;

  const makeGuard = (dbUser: unknown) => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(['platform.plans.manage']) };
    const prisma = { user: { findUnique: jest.fn().mockResolvedValue(dbUser) } };
    return { guard: new PlatformGuard(reflector as never, prisma as never), prisma };
  };

  it('allows a persisted platform_admin grant without trusting JWT permission claims', async () => {
    const { guard } = makeGuard({ id: 'super-admin', isActive: true, platformRole: { key: 'platform_admin', scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.plans.manage' } }] } });
    const requestUser: Record<string, unknown> = { sub: 'super-admin', role: 'platform_admin', orgId: null, permissions: [] };
    await expect(guard.canActivate(context(requestUser))).resolves.toBe(true);
    expect(requestUser.platformPermissions).toEqual(['platform.plans.manage']);
  });

  it.each(['org_admin', 'hr_manager', 'employee'])('rejects an organization %s even if the client claims the plan permission', async (role) => {
    const { guard, prisma } = makeGuard({ id: 'workspace-user', isActive: true, platformRole: null });
    const requestUser = { sub: 'workspace-user', role, orgId: 'org-1', permissions: ['platform.plans.manage'] };
    await expect(guard.canActivate(context(requestUser))).rejects.toThrow('Insufficient permissions');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a platform role without the plan management grant', async () => {
    const { guard } = makeGuard({ id: 'auditor', isActive: true, platformRole: { key: 'platform_auditor', scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    await expect(guard.canActivate(context({ sub: 'auditor', role: 'platform_auditor', orgId: null }))).rejects.toThrow('Insufficient permissions');
  });

  it('rejects an organization-scoped session even when the account has an active platform role and grant', async () => {
    const { guard, prisma } = makeGuard({ id: 'dual-scope-user', isActive: true, platformRole: { key: 'platform_admin', scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.plans.manage' } }] } });
    await expect(guard.canActivate(context({ sub: 'dual-scope-user', role: 'platform_admin', orgId: 'org-a' }))).rejects.toThrow('Insufficient permissions');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('protects plan creation, editing, and monthly price versions with the dedicated permission', () => {
    const handlers = [
      CommerceController.prototype.createPlan,
      CommerceController.prototype.createPrice,
      CommerceController.prototype.planStatus,
      PlatformController.prototype.createPlan,
      PlatformController.prototype.updatePlan,
    ];
    for (const handler of handlers) {
      expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, handler)).toEqual(['platform.plans.manage']);
    }
  });

  it('protects legacy plan and subscription endpoints with persisted platform grants', () => {
    expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, PlansController.prototype.list)).toEqual(['platform.tenants.view']);
    expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, PlansController.prototype.changePlan)).toEqual(['platform.plans.manage']);
    expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, SubscriptionsController.prototype.list)).toEqual(['platform.tenants.view']);
    expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, SubscriptionsController.prototype.updateStatus)).toEqual(['platform.tenants.manage']);
  });

  it('protects platform settings reads and updates with separate view and manage grants', () => {
    expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, SettingsController.prototype.getPlatformSettings)).toEqual(['platform.tenants.view']);
    expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, SettingsController.prototype.updatePlatformSettings)).toEqual(['platform.tenants.manage']);
    expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, CommerceController.prototype.payuConfigurationStatus)).toEqual(['platform.tenants.view']);
    expect(Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, CommerceController.prototype.updatePayuConfiguration)).toEqual(['platform.tenants.manage']);
  });
});
