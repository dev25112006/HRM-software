import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { PayrollController } from './payroll.controller';
import { RolesGuard } from '../auth/roles.guard';

const financialApprovalHandlers = [
  'approvePayrollPeriod',
  'finalizePayrollPeriod',
  'recordPayrollPayment',
  'reversePayrollPayment',
  'approvePayrollAdjustment',
  'rejectPayrollAdjustment',
] as const;

describe('PayrollController financial authorization', () => {
  const guard = new RolesGuard(new Reflector());

  function context(handlerName: (typeof financialApprovalHandlers)[number], role: string): ExecutionContext {
    const handler = PayrollController.prototype[handlerName];
    return {
      getHandler: () => handler,
      getClass: () => PayrollController,
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    } as unknown as ExecutionContext;
  }

  it('applies the role guard to payroll endpoints', () => {
    expect(Reflect.getMetadata('__guards__', PayrollController)).toContain(RolesGuard);
  });

  it.each(financialApprovalHandlers)('%s permits organization admins with the required permission', (handlerName) => {
    const handler = PayrollController.prototype[handlerName];
    expect(Reflect.getMetadata('roles', handler)).toEqual(['org_admin']);
    expect(Reflect.getMetadata('permissions', handler)).toContain(handlerName.includes('approve') || handlerName.includes('reject') ? 'payroll.approve' : 'payroll.finalize');
    expect(guard.canActivate(context(handlerName, 'org_admin'))).toBe(true);
  });

  it.each(financialApprovalHandlers)('%s denies HR even when a role has been granted the financial permission', (handlerName) => {
    expect(() => guard.canActivate(context(handlerName, 'hr_manager'))).toThrow(ForbiddenException);
  });
});
