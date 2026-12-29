import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PayrollService } from './payroll.service';

const manager = { sub: 'hr-1', orgId: 'org-1', role: 'hr_manager', permissions: ['payroll.view', 'payroll.calculate'], email: 'hr@example.test', iat: 1, exp: 2 } as never;
const approver = { sub: 'admin-2', orgId: 'org-1', role: 'org_admin', permissions: ['payroll.view', 'payroll.approve'], email: 'admin@example.test', iat: 1, exp: 2 } as never;
function makeService(overrides: Record<string, unknown> = {}) {
  const tx = {
    payrollPeriod: { findFirst: jest.fn().mockResolvedValue({ id: 'period-1', startDate: new Date('2026-02-01Z'), endDate: new Date('2026-02-28Z'), status: 'DRAFT' }) },
    employeeProfile: { findFirst: jest.fn().mockResolvedValue({ id: 'employee-1' }) },
    payrollVariablePay: { create: jest.fn().mockResolvedValue({ id: 'var-1' }), findFirst: jest.fn().mockResolvedValue({ id: 'var-1' }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    ...overrides,
  };
  const prisma = { $transaction: jest.fn(async (callback: (value: typeof tx) => Promise<unknown>) => callback(tx)) };
  return { service: new PayrollService(prisma as never), tx, prisma };
}

describe('payroll variable pay workflow', () => {
  it('creates organization and period scoped earning entries with decimal-safe amounts', async () => {
    const { service, tx } = makeService();
    await service.createVariablePay(manager, { employeeProfileId: 'employee-1', payrollPeriodId: 'period-1', earningType: 'Retention Bonus', amount: '125.50', currency: 'INR', effectiveDate: '2026-02-20', description: 'Approved plan milestone', supportingReference: 'HR-REF-2' });
    expect(tx.payrollVariablePay.create).toHaveBeenCalledWith({ data: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'employee-1', amount: new Prisma.Decimal('125.50'), earningType: 'Retention Bonus', currency: 'INR' }) });
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'payroll.variable_pay.create', organizationId: 'org-1' }) }));
  });

  it('rejects cross-tenant periods and employees', async () => {
    const periodHarness = makeService({ payrollPeriod: { findFirst: jest.fn().mockResolvedValue(null) } });
    await expect(periodHarness.service.createVariablePay(manager, { employeeProfileId: 'employee-1', payrollPeriodId: 'foreign-period', earningType: 'Bonus', amount: '1', currency: 'INR', effectiveDate: '2026-02-20', description: 'reason' } as never)).rejects.toBeInstanceOf(NotFoundException);
    const employeeHarness = makeService({ employeeProfile: { findFirst: jest.fn().mockResolvedValue(null) } });
    await expect(employeeHarness.service.createVariablePay(manager, { employeeProfileId: 'foreign-employee', payrollPeriodId: 'period-1', earningType: 'Bonus', amount: '1', currency: 'INR', effectiveDate: '2026-02-20', description: 'reason' } as never)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects entries outside the selected period and zero amounts', async () => {
    const { service } = makeService();
    await expect(service.createVariablePay(manager, { employeeProfileId: 'employee-1', payrollPeriodId: 'period-1', earningType: 'Bonus', amount: '0', currency: 'INR', effectiveDate: '2026-02-20', description: 'reason' } as never)).rejects.toBeInstanceOf(Error);
    await expect(service.createVariablePay(manager, { employeeProfileId: 'employee-1', payrollPeriodId: 'period-1', earningType: 'Bonus', amount: '1', currency: 'INR', effectiveDate: '2026-03-01', description: 'reason' } as never)).rejects.toThrow('Effective date must fall within');
  });

  it('prevents self approval and requires an approval permission', async () => {
    const self = makeService({ payrollVariablePay: { findFirst: jest.fn().mockResolvedValue({ id: 'var-1', status: 'PENDING_APPROVAL', createdById: 'hr-1', payrollPeriod: { status: 'DRAFT' } }) } });
    await expect(self.service.reviewVariablePay({ ...manager, permissions: ['payroll.approve'] } as never, 'var-1', true, { reason: 'reviewed' })).rejects.toBeInstanceOf(ForbiddenException);
    const unauthorized = makeService();
    await expect(unauthorized.service.reviewVariablePay(manager, 'var-1', true, { reason: 'reviewed' })).rejects.toBeInstanceOf(ForbiddenException);
    const allowed = makeService({ payrollVariablePay: { findFirst: jest.fn().mockResolvedValue({ id: 'var-1', status: 'PENDING_APPROVAL', createdById: 'hr-1', payrollPeriod: { status: 'DRAFT' } }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) } });
    await allowed.service.reviewVariablePay(approver, 'var-1', true, { reason: 'verified by authorized reviewer' });
    expect(allowed.tx.payrollVariablePay.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'var-1', organizationId: 'org-1', status: 'PENDING_APPROVAL' }, data: expect.objectContaining({ status: 'APPROVED', reviewedById: 'admin-2' }) }));
  });

  it('prevents duplicate submission and concurrent duplicate approval', async () => {
    const submit = makeService({ payrollVariablePay: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) } });
    await expect(submit.service.submitVariablePay(manager, 'var-1')).rejects.toBeInstanceOf(ConflictException);
    const approve = makeService({ payrollVariablePay: { findFirst: jest.fn().mockResolvedValue({ id: 'var-1', status: 'PENDING_APPROVAL', createdById: 'someone-else', payrollPeriod: { status: 'DRAFT' } }), updateMany: jest.fn().mockResolvedValue({ count: 0 }) } });
    await expect(approve.service.reviewVariablePay(approver, 'var-1', true, { reason: 'checked' })).rejects.toBeInstanceOf(ConflictException);
  });
});
