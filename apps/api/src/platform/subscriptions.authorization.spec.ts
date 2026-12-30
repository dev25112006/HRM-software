import 'reflect-metadata';
import { ROLES_KEY } from '../auth/roles.decorator';
import { PERMISSIONS_KEY } from '../auth/permissions.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { ForbiddenException } from '@nestjs/common';
import { SubscriptionsController } from './subscriptions.controller';
import { PLATFORM_PERMISSIONS_KEY } from './platform.decorator';

describe('SubscriptionsController authorization policy', () => {
  it.each(['checkout', 'addOnUsersCheckout', 'scheduleDowngrade', 'cancelDowngrade', 'scheduleEmployeeCapacity', 'cancelEmployeeCapacity'] as const)(
    '%s is restricted to tenant billing roles with billing permission',
    (method) => {
      const handler = SubscriptionsController.prototype[method];
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(['org_admin', 'hr_manager']);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual(['subscriptions.billing.manage']);
    },
  );

  it.each(['getCurrent', 'listAvailablePlans', 'history', 'payments'] as const)(
    '%s remains viewable by organization admins and HR with view permission',
    (method) => {
      const handler = SubscriptionsController.prototype[method];
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(['org_admin', 'hr_manager']);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual(['subscriptions.view']);
    },
  );

  it.each(['org_admin', 'hr_manager'])('%s can use billing routes with trusted billing permission', (role) => {
    const handler = SubscriptionsController.prototype.scheduleDowngrade;
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(['subscriptions.billing.manage']) };
    const guard = new PermissionsGuard(reflector as never);
    const context = { getHandler: () => handler, getClass: () => SubscriptionsController, switchToHttp: () => ({ getRequest: () => ({ user: { role, permissions: ['subscriptions.billing.manage'] } }) }) } as never;
    expect(guard.canActivate(context)).toBe(true);
  });

  it.each(['hr_manager', 'employee'])('%s cannot change an organization subscription', (role) => {
    const handler = SubscriptionsController.prototype.scheduleDowngrade;
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(['org_admin']) };
    const guard = new RolesGuard(reflector as never);
    const context = { getHandler: () => handler, getClass: () => SubscriptionsController, switchToHttp: () => ({ getRequest: () => ({ user: { role, permissions: ['subscriptions.billing.manage'] } }) }) } as never;
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('returns 403 when an organization admin lacks the persisted billing permission', () => {
    const handler = SubscriptionsController.prototype.checkout;
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(['subscriptions.billing.manage']) };
    const guard = new PermissionsGuard(reflector as never);
    const context = { getHandler: () => handler, getClass: () => SubscriptionsController, switchToHttp: () => ({ getRequest: () => ({ user: { role: 'org_admin', permissions: ['subscriptions.view'] } }) }) } as never;
    expect(() => guard.canActivate(context)).toThrow(new ForbiddenException('Insufficient permissions'));
  });

  it('always schedules against the authenticated membership organization', async () => {
    const subscriptions = { scheduleDowngrade: jest.fn().mockResolvedValue({ scheduledChange: {} }) };
    const controller = new SubscriptionsController(subscriptions as never, {} as never);
    await controller.scheduleDowngrade(
      { user: { sub: 'admin-a', orgId: 'org-a' } } as never,
      { planKey: 'professional' },
    );
    expect(subscriptions.scheduleDowngrade).toHaveBeenCalledWith('org-a', 'admin-a', 'professional');
    expect(subscriptions.scheduleDowngrade).not.toHaveBeenCalledWith('org-b', expect.anything(), expect.anything());
  });

  it('creates an add-on checkout for the authenticated organization and requested quantity', async () => {
    const commerce = { createAdditionalUserCheckoutSession: jest.fn().mockResolvedValue({ paymentSession: {} }) };
    const controller = new SubscriptionsController({} as never, commerce as never);
    await controller.addOnUsersCheckout(
      { user: { sub: 'hr-admin', orgId: 'org-a' } } as never,
      'request-key-123',
      { quantity: 3 },
    );
    expect(commerce.createAdditionalUserCheckoutSession).toHaveBeenCalledWith(
      { sub: 'hr-admin', orgId: 'org-a' },
      3,
      'request-key-123',
    );
  });

  it('keeps platform employee-capacity schedule and cancel operations tenant-scoped', async () => {
    const schedule = Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, SubscriptionsController.prototype.schedulePlatformEmployeeCapacity);
    const cancel = Reflect.getMetadata(PLATFORM_PERMISSIONS_KEY, SubscriptionsController.prototype.cancelPlatformEmployeeCapacity);
    expect(schedule).toEqual(['platform.tenants.manage']);
    expect(cancel).toEqual(['platform.tenants.manage']);
  });
});
