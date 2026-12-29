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
  'updatePayrollPaymentStatus',
  'refreshPayrollPaymentStatus',
  'reconcilePayrollPayment',
  'preparePayrollBankExport',
  'updatePayrollBankConfiguration',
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
    const expectedPermission = handlerName === 'updatePayrollBankConfiguration' ? 'payroll.manage.salary' : handlerName.includes('approve') || handlerName.includes('reject') ? 'payroll.approve' : 'payroll.finalize';
    expect(Reflect.getMetadata('permissions', handler)).toContain(expectedPermission);
    expect(guard.canActivate(context(handlerName, 'org_admin'))).toBe(true);
  });

  it.each(financialApprovalHandlers)('%s denies HR even when a role has been granted the financial permission', (handlerName) => {
    expect(() => guard.canActivate(context(handlerName, 'hr_manager'))).toThrow(ForbiddenException);
  });

  it('separates variable-pay preparation and approval permissions', () => {
    expect(Reflect.getMetadata('permissions', PayrollController.prototype.createVariablePay)).toContain('payroll.calculate');
    expect(Reflect.getMetadata('permissions', PayrollController.prototype.submitVariablePay)).toContain('payroll.calculate');
    expect(Reflect.getMetadata('permissions', PayrollController.prototype.approveVariablePay)).toContain('payroll.approve');
    expect(Reflect.getMetadata('permissions', PayrollController.prototype.rejectVariablePay)).toContain('payroll.approve');
    expect(Reflect.getMetadata('roles', PayrollController.prototype.approveVariablePay)).toBeUndefined();
  });
});
