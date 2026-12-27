import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { EmployeesController } from './employees.controller';
import { RolesGuard } from '../auth/roles.guard';

describe('EmployeesController data-quality authorization', () => {
  const handler = EmployeesController.prototype.getDataQualityReport;
  const guard = new RolesGuard(new Reflector());

  function context(role: string): ExecutionContext {
    return {
      getHandler: () => handler,
      getClass: () => EmployeesController,
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    } as unknown as ExecutionContext;
  }

  it('requires employee view permission and limits the report to organization Admin and HR roles', () => {
    expect(Reflect.getMetadata('permissions', handler)).toEqual(['employees.view']);
    expect(Reflect.getMetadata('roles', handler)).toEqual(['org_admin', 'hr_manager']);
    expect(guard.canActivate(context('org_admin'))).toBe(true);
    expect(guard.canActivate(context('hr_manager'))).toBe(true);
    expect(() => guard.canActivate(context('employee'))).toThrow(ForbiddenException);
  });
});
