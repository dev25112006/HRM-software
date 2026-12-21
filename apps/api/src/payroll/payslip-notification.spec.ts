import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PayrollService } from './payroll.service';

describe('payslip notifications', () => {
  it('notifies employees after their organization payroll period is finalized', async () => {
    const tx = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'period-1' }]), payrollPeriod: { findFirst: jest.fn().mockResolvedValue({ id: 'period-1', status: 'APPROVED' }), update: jest.fn().mockResolvedValue({ id: 'period-1', status: 'FINALIZED' }) }, payrollRecord: { findMany: jest.fn().mockResolvedValue([]) }, auditLog: { create: jest.fn() } };
    const prisma = { $transaction: jest.fn(async (callback: any) => callback(tx)), payrollRecord: { findMany: jest.fn().mockResolvedValue([{ id: 'record-1', employeeProfile: { userId: 'employee-1' } }]) } };
    const notifications = { createForRecipients: jest.fn() };
    const service = new PayrollService(prisma as unknown as PrismaService, undefined, notifications as unknown as NotificationsService);
    const user = { sub: 'hr-1', email: 'hr@example.test', orgId: 'org-1', role: 'hr_manager', permissions: ['payroll.finalize'], iat: 1, exp: 2 };
    await expect(service.transitionPayrollPeriod(user, 'period-1', 'FINALIZED')).resolves.toMatchObject({ status: 'FINALIZED' });
    expect(notifications.createForRecipients).toHaveBeenCalledWith([expect.objectContaining({ organizationId: 'org-1', recipientUserId: 'employee-1', relatedEntityId: 'record-1', eventType: 'PAYSLIP_AVAILABLE' })]);
  });
});
