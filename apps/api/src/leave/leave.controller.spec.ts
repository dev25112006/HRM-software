import { LeaveController } from './leave.controller';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Reflector } from '@nestjs/core';

describe('LeaveController', () => {
  it('delegates cancellation authorization to the service for owner checks', async () => {
    const user: any = { sub: 'user-1', orgId: 'org-1', permissions: [] };
    const service = { cancelApplication: jest.fn().mockResolvedValue({ id: 'app-1' }) };
    const controller = new LeaveController(service as any);

    expect(Reflect.getMetadata(PERMISSIONS_KEY, LeaveController.prototype.cancelApplication)).toBeUndefined();
    await expect(
      controller.cancelApplication({ user } as any, 'app-1', { reason: 'Changed plans' } as any),
    ).resolves.toEqual({ id: 'app-1' });
    expect(service.cancelApplication).toHaveBeenCalledWith(user, 'app-1', 'Changed plans');
  });

  it('allows only the specific management permission for organization-wide reads', () => {
    const service = {
      listApplications: jest.fn(),
      listBalances: jest.fn(),
    };
    const controller = new LeaveController(service as any);

    expect(() => controller.listApplications({ user: { permissions: ['leave.manage.balances'] } } as any, {} as any))
      .toThrow();
    expect(() => controller.listBalances({ user: { permissions: ['leave.approve'] } } as any, {} as any))
      .toThrow();
    controller.listApplications({ user: { permissions: ['leave.approve'] } } as any, {} as any);
    controller.listBalances({ user: { permissions: ['leave.manage.balances'] } } as any, {} as any);
    expect(service.listApplications).toHaveBeenCalledTimes(1);
    expect(service.listBalances).toHaveBeenCalledTimes(1);
  });

  it('lets the global permission guard pass cancellation to service authorization', () => {
    const guard = new PermissionsGuard(new Reflector());
    const handler = LeaveController.prototype.cancelApplication;
    const context: any = {
      getHandler: () => handler,
      getClass: () => LeaveController,
      switchToHttp: () => ({ getRequest: () => ({ user: { sub: 'user-1', permissions: [] } }) }),
    };

    expect(guard.canActivate(context)).toBe(true);
  });

  it('allows Admin, HR, and employees with leave.request to use personal leave workflows', () => {
    const controller = new LeaveController({ createApplication: jest.fn(), listMyApplications: jest.fn() } as any);
    const admin = { user: { role: 'org_admin', permissions: ['leave.view', 'leave.request'] } } as any;
    expect(() => controller.createApplication(admin, {} as any)).not.toThrow();
    expect(() => controller.listMyApplications(admin, {} as any)).not.toThrow();
    const hr = { user: { role: 'hr_manager', permissions: ['leave.view', 'leave.request'] } } as any;
    expect(() => controller.createApplication(hr, {} as any)).not.toThrow();
    const employee = { user: { role: 'employee', permissions: ['leave.view', 'leave.request'] } } as any;
    expect(() => controller.createApplication(employee, {} as any)).not.toThrow();
    expect(() => controller.listMyApplications(employee, {} as any)).not.toThrow();
    expect(() => controller.createApplication({ user: { role: 'employee', permissions: ['leave.view'] } } as any, {} as any)).toThrow('leave request permission');
  });

  it('scopes personal balance reads behind leave.request', () => {
    const service = { getMyBalances: jest.fn() };
    const controller = new LeaveController(service as any);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, LeaveController.prototype.myBalances)).toEqual(['leave.request']);
    controller.myBalances({ user: { sub: 'u-1', permissions: ['leave.request'] } } as any);
    expect(service.getMyBalances).toHaveBeenCalledWith({ sub: 'u-1', permissions: ['leave.request'] });
  });
});
