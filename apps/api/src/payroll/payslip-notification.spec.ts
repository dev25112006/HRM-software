import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PayrollService } from './payroll.service';

describe('payslip notifications', () => {
  it('notifies employees after their organization payroll period is finalized', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-27T12:00:00.000Z'));
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'period-1' }]),
      payrollPeriod: { findFirst: jest.fn().mockResolvedValue({ id: 'period-1', status: 'APPROVED', endDate: new Date('2026-11-30T00:00:00.000Z') }), update: jest.fn().mockResolvedValue({ id: 'period-1', status: 'FINALIZED' }) },
      organization: { findUnique: jest.fn().mockResolvedValue({ settings: { timezone: 'Asia/Kolkata' } }) },
      organizationPayrollStatutoryProfile: { findUnique: jest.fn().mockResolvedValue({
        pfApplicable: false, pfApplicabilityStatus: 'NOT_APPLICABLE', pfApplicabilityReason: 'Reviewed',
        esiApplicable: false, esiApplicabilityStatus: 'NOT_APPLICABLE', esiApplicabilityReason: 'Reviewed',
        professionTaxApplicable: false, professionTaxApplicabilityStatus: 'NOT_APPLICABLE', professionTaxApplicabilityReason: 'Reviewed',
        tdsApplicable: false, tdsApplicabilityStatus: 'NOT_APPLICABLE', tdsApplicabilityReason: 'Reviewed',
      }) },
      payrollRecord: { findMany: jest.fn().mockResolvedValue([]) }, auditLog: { create: jest.fn() },
    };
    const prisma = { $transaction: jest.fn(async (callback: any) => callback(tx)), payrollRecord: { findMany: jest.fn().mockResolvedValue([{ id: 'record-1', employeeProfile: { userId: 'employee-1' } }]) } };
    const notifications = { createForRecipients: jest.fn() };
    const service = new PayrollService(prisma as unknown as PrismaService, undefined, notifications as unknown as NotificationsService);
    const user = { sub: 'admin-1', email: 'admin@example.test', orgId: 'org-1', role: 'org_admin', permissions: ['payroll.finalize'], iat: 1, exp: 2 };
    try {
      await expect(service.transitionPayrollPeriod(user, 'period-1', 'FINALIZED')).resolves.toMatchObject({ status: 'FINALIZED' });
      expect(notifications.createForRecipients).toHaveBeenCalledWith([expect.objectContaining({ organizationId: 'org-1', recipientUserId: 'employee-1', relatedEntityId: 'record-1', eventType: 'PAYSLIP_AVAILABLE' })]);
    } finally {
      jest.useRealTimers();
    }
  });
});
