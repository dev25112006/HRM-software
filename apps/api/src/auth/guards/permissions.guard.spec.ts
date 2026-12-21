import { ForbiddenException, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionsGuard } from './permissions.guard';

describe('PermissionsGuard', () => {
  const handler = () => undefined;
  const reflector = {
    getAllAndOverride: jest.fn(),
  } as unknown as Reflector;
  const guard = new PermissionsGuard(reflector);

  function context(permissions: string[]): ExecutionContext {
    return {
      getHandler: () => handler,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => ({ user: { permissions } }) }),
    } as unknown as ExecutionContext;
  }

  beforeEach(() => jest.clearAllMocks());

  it.each(['attendance.checkin', 'attendance.checkout'])('lets attendance.manage satisfy %s', (required) => {
    reflector.getAllAndOverride = jest.fn().mockReturnValue([required]);
    expect(guard.canActivate(context(['attendance.manage']))).toBe(true);
  });

  it('does not imply unrelated permissions for attendance managers', () => {
    reflector.getAllAndOverride = jest.fn().mockReturnValue(['payroll.view']);
    expect(() => guard.canActivate(context(['attendance.manage']))).toThrow(ForbiddenException);
  });

  it.each(['attendance.checkin', 'attendance.checkout'])('denies users without %s or attendance.manage', (required) => {
    reflector.getAllAndOverride = jest.fn().mockReturnValue([required]);
    expect(() => guard.canActivate(context(['attendance.view']))).toThrow(ForbiddenException);
  });

  it('allows employee self-service permissions directly granted to the user', () => {
    reflector.getAllAndOverride = jest.fn().mockReturnValue(['attendance.checkin', 'attendance.checkout']);
    expect(guard.canActivate(context(['attendance.checkin', 'attendance.checkout']))).toBe(true);
  });
});
