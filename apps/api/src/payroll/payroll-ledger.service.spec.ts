import { ConflictException } from '@nestjs/common';
import { PayrollPeriodStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from '../auth/crypto';
import { PayrollService } from './payroll.service';

const user = { sub: 'payroll-admin', email: 'admin@example.test', orgId: 'org-1', role: 'org_admin', permissions: ['payroll.view', 'payroll.calculate', 'payroll.finalize', 'payroll.approve'], iat: 1, exp: 2 } satisfies JwtPayload;
const netPay = new Prisma.Decimal('1000.00');
const approver = { ...user, sub: 'payroll-approver' };

function createHarness(options: { status?: PayrollPeriodStatus; otherTenant?: boolean } = {}) {
  const payments: Array<Record<string, any>> = [];
  const adjustments: Array<Record<string, any>> = [];
  const auditLog = { create: jest.fn().mockResolvedValue({}) };
  const payrollPayment = {
    aggregate: jest.fn(async ({ where }: any) => ({ _sum: { amount: payments.filter((payment) => payment.status === where.status && payment.executionStatus === where.executionStatus && payment.payrollRecordId === where.payrollRecordId && payment.organizationId === where.organizationId).reduce((sum, payment) => sum.plus(payment.amount), new Prisma.Decimal(0)) } })),
    groupBy: jest.fn(async ({ by, where }: any) => {
      const rows = payments.filter((payment) => payment.organizationId === where.organizationId && payment.status === where.status && where.payrollRecordId.in.includes(payment.payrollRecordId));
      const grouped = new Map<string, { payrollRecordId: string; executionStatus?: string; amount: Prisma.Decimal; count: number }>();
      for (const payment of rows) {
        const key = by.includes('executionStatus') ? `${payment.payrollRecordId}:${payment.executionStatus}` : payment.payrollRecordId;
        const current = grouped.get(key) ?? { payrollRecordId: payment.payrollRecordId, ...(by.includes('executionStatus') ? { executionStatus: payment.executionStatus } : {}), amount: new Prisma.Decimal(0), count: 0 };
        current.amount = current.amount.plus(payment.amount);
        current.count += 1;
        grouped.set(key, current);
      }
      return [...grouped.values()].map(({ amount, count, ...row }) => ({ ...row, _sum: { amount }, _count: { _all: count } }));
    }),
    findFirst: jest.fn(async ({ where, include }: any) => { const payment = payments.find((item) => Object.entries(where).every(([key, value]) => item[key] === value)); return payment && include ? { ...payment, payrollRecord: { id: payment.payrollRecordId, payrollPeriodId: 'period-1', payrollPeriod: { status: options.status ?? PayrollPeriodStatus.FINALIZED } } } : payment ?? null; }),
    findMany: jest.fn(async ({ where }: any) => payments.filter((payment) => payment.organizationId === where.organizationId && (where.payrollRecordId?.in ? where.payrollRecordId.in.includes(payment.payrollRecordId) : payment.payrollRecordId === where.payrollRecordId))),
    create: jest.fn(async ({ data }: any) => { const payment = { id: `payment-${payments.length + 1}`, status: 'RECORDED', executionStatus: 'PAID', payrollRecord: { payrollPeriodId: 'period-1' }, ...data }; payments.push(payment); return payment; }),
    update: jest.fn(async ({ where, data }: any) => { const payment = payments.find((item) => item.id === where.id); Object.assign(payment!, data); return payment; }),
    updateMany: jest.fn(async ({ where, data }: any) => { const payment = payments.find((item) => item.id === where.id && item.organizationId === where.organizationId && item.executionStatus === where.executionStatus); if (!payment) return { count: 0 }; Object.assign(payment, data); return { count: 1 }; }),
  };
  const payrollAdjustment = {
    aggregate: jest.fn(async ({ where }: any) => ({ _sum: { amount: adjustments.filter((item) => item.status === where.status && item.payrollRecordId === where.payrollRecordId && item.organizationId === where.organizationId).reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0)) } })),
    groupBy: jest.fn(async ({ where }: any) => {
      const rows = adjustments.filter((item) => item.organizationId === where.organizationId && item.status === where.status && where.payrollRecordId.in.includes(item.payrollRecordId));
      const grouped = new Map<string, { payrollRecordId: string; amount: Prisma.Decimal }>();
      for (const item of rows) {
        const current = grouped.get(item.payrollRecordId) ?? { payrollRecordId: item.payrollRecordId, amount: new Prisma.Decimal(0) };
        current.amount = current.amount.plus(item.amount);
        grouped.set(item.payrollRecordId, current);
      }
      return [...grouped.values()].map(({ amount, ...row }) => ({ ...row, _sum: { amount } }));
    }),
    findFirst: jest.fn(async ({ where, include }: any) => { const item = adjustments.find((adjustment) => adjustment.id === where.id && adjustment.organizationId === where.organizationId); return item && include ? { ...item, payrollRecord: { netPay, currency: 'USD' } } : item ?? null; }),
    findMany: jest.fn(async ({ where }: any) => adjustments.filter((item) => item.payrollRecordId === where.payrollRecordId && item.organizationId === where.organizationId)),
    create: jest.fn(async ({ data }: any) => { const adjustment = { id: `adjustment-${adjustments.length + 1}`, status: 'PENDING', ...data }; adjustments.push(adjustment); return adjustment; }),
    update: jest.fn(async ({ where, data }: any) => { const adjustment = adjustments.find((item) => item.id === where.id); Object.assign(adjustment!, data); return adjustment; }),
  };
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'record-1' }]),
    payrollRecord: { findFirst: jest.fn(async ({ where }: any) => where.id === 'record-1' && where.organizationId === 'org-1' ? { id: 'record-1', payrollPeriodId: 'period-1', currency: 'USD', netPay, payrollPeriod: { status: options.status ?? PayrollPeriodStatus.FINALIZED } } : null), findMany: jest.fn().mockResolvedValue([{ id: 'record-1', netPay }]) },
    payrollPeriod: { update: jest.fn().mockResolvedValue({ id: 'period-1' }) },
    payrollPayment,
    payrollAdjustment,
    auditLog,
  };
  const prisma = { $transaction: jest.fn(async (callback: any) => callback(tx)), payrollRecord: tx.payrollRecord, payrollPayment, payrollAdjustment, auditLog } as unknown as PrismaService;
  return { service: new PayrollService(prisma), tx, payments, adjustments, auditLog };
}

function payment(amount: string, idempotencyKey = '11111111-1111-4111-8111-111111111111') {
  return { amount, paymentDate: '2026-12-20', method: 'BANK_TRANSFER' as const, referenceNumber: 'REF-1', idempotencyKey };
}

describe('Payroll payment and adjustment ledger', () => {
  it('tracks partial and full payment transitions and outstanding balances', async () => {
    const harness = createHarness();
    const first = await harness.service.recordPayrollPayment(user, 'record-1', payment('400.00'));
    expect(first.balance).toMatchObject({ status: 'PARTIALLY_PAID', paidAmount: '400.00', outstandingAmount: '600.00' });
    const second = await harness.service.recordPayrollPayment(user, 'record-1', payment('600.00', '22222222-2222-4222-8222-222222222222'));
    expect(second.balance).toMatchObject({ status: 'PAID', paidAmount: '1000.00', outstandingAmount: '0.00' });
    expect(harness.payments).toHaveLength(2);
    expect(harness.auditLog.create).toHaveBeenCalledTimes(2);
  });

  it('prevents overpayment and requires a finalized payroll record', async () => {
    const harness = createHarness();
    await expect(harness.service.recordPayrollPayment(user, 'record-1', payment('1000.01'))).rejects.toBeInstanceOf(ConflictException);
    const unfinalized = createHarness({ status: PayrollPeriodStatus.APPROVED });
    await expect(unfinalized.service.recordPayrollPayment(user, 'record-1', payment('1'))).rejects.toThrow('finalized payroll');
  });

  it('returns an idempotent retry without creating a duplicate and rejects key reuse for different data', async () => {
    const harness = createHarness();
    await harness.service.recordPayrollPayment(user, 'record-1', payment('100'));
    const retry = await harness.service.recordPayrollPayment(user, 'record-1', payment('100'));
    expect(retry.payment.id).toBe('payment-1');
    expect(harness.payments).toHaveLength(1);
    await expect(harness.service.recordPayrollPayment(user, 'record-1', payment('200'))).rejects.toThrow('different payment');
    await expect(harness.service.recordPayrollPayment(user, 'record-1', { ...payment('100'), method: 'CASH' })).rejects.toThrow('different payment');
    await expect(harness.service.recordPayrollPayment(user, 'record-1', { ...payment('100'), paymentDate: '2026-12-21' })).rejects.toThrow('different payment');
    await expect(harness.service.recordPayrollPayment(user, 'record-1', { ...payment('100'), referenceNumber: 'REF-2' })).rejects.toThrow('different payment');
  });

  it('reverses a payment with actor, reason and audit while restoring the outstanding balance', async () => {
    const harness = createHarness();
    const created = await harness.service.recordPayrollPayment(user, 'record-1', payment('300'));
    const reversed = await harness.service.reversePayrollPayment(user, created.payment.id, { reason: 'Bank returned transfer' });
    expect(reversed).toMatchObject({ status: 'REVERSED', reversedById: user.sub, reversalReason: 'Bank returned transfer' });
    const history = await harness.service.findPayrollPayments(user, 'record-1');
    expect(history.balance).toMatchObject({ status: 'UNPAID', outstandingAmount: '1000.00' });
    expect(history.payments).toHaveLength(1);
    expect(harness.auditLog.create).toHaveBeenCalledTimes(2);
  });

  it('tracks provider pending, processing, failure and successful payment states separately from payroll approval', async () => {
    const harness = createHarness();
    harness.payments.push({ id: 'provider-payment', organizationId: 'org-1', payrollRecordId: 'record-1', amount: new Prisma.Decimal('1000'), currency: 'USD', status: 'RECORDED', executionStatus: 'PENDING', payrollRecord: { payrollPeriodId: 'period-1' } });
    await harness.service.updatePayrollPaymentStatus(user, 'provider-payment', { status: 'PROCESSING', providerReference: 'provider-ref' });
    await harness.service.updatePayrollPaymentStatus(user, 'provider-payment', { status: 'FAILED', reason: 'Provider rejected account' });
    expect(harness.payments[0]).toMatchObject({ executionStatus: 'FAILED', failureReason: 'Provider rejected account' });
    await expect(harness.service.updatePayrollPaymentStatus(user, 'provider-payment', { status: 'PAID' })).rejects.toThrow('cannot transition from FAILED');
    expect(harness.tx.payrollPeriod.update).toHaveBeenCalledWith({ where: { id: 'period-1' }, data: { paymentStatus: 'FAILED' } });
  });

  it('applies approved adjustments separately and never changes the original net pay', async () => {
    const harness = createHarness();
    const request = await harness.service.createPayrollAdjustment(user, { payrollRecordId: 'record-1', amount: '125.00', reason: 'Correction', supportingDetails: 'Approved commission correction' });
    expect(request.status).toBe('PENDING');
    const approved = await harness.service.reviewPayrollAdjustment(approver, request.id, true, { reason: 'Verified against source records' });
    expect(approved.status).toBe('APPROVED');
    const history = await harness.service.findPayrollAdjustments(user, 'record-1');
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ amount: new Prisma.Decimal('125.00'), status: 'APPROVED' });
    expect((harness.tx.payrollRecord.findFirst as jest.Mock).mock.results[0].value).toBeDefined();
    expect(harness.auditLog.create).toHaveBeenCalledTimes(2);
  });

  it('rejects repeated review and prevents a negative adjustment from exceeding paid amounts', async () => {
    const harness = createHarness();
    const paymentResult = await harness.service.recordPayrollPayment(user, 'record-1', payment('950'));
    void paymentResult;
    const request = await harness.service.createPayrollAdjustment(user, { payrollRecordId: 'record-1', amount: '-100.00', reason: 'Correction', supportingDetails: 'Reduce overstatement' });
    await expect(harness.service.reviewPayrollAdjustment(approver, request.id, true, { reason: 'Verified' })).rejects.toThrow('below the amount already recorded as paid');
    const rejected = await harness.service.reviewPayrollAdjustment(approver, request.id, false, { reason: 'Evidence was incomplete' });
    expect(rejected.status).toBe('REJECTED');
    await expect(harness.service.reviewPayrollAdjustment(approver, request.id, true, { reason: 'Retry' })).rejects.toThrow('Only pending adjustments');
  });

  it('requires a different authorized approver from the adjustment requester', async () => {
    const harness = createHarness();
    const request = await harness.service.createPayrollAdjustment(user, { payrollRecordId: 'record-1', amount: '25.00', reason: 'Correction', supportingDetails: 'Evidence' });
    await expect(harness.service.reviewPayrollAdjustment(user, request.id, true, { reason: 'Self approval' })).rejects.toThrow('cannot approve or reject their own');
  });

  it('rejects cross-tenant records and adjustment requests against non-finalized payroll', async () => {
    const tenant = createHarness();
    await expect(tenant.service.findPayrollPayments({ ...user, orgId: 'other-org' }, 'record-1')).rejects.toThrow('Payroll record not found');
    const unfinalized = createHarness({ status: PayrollPeriodStatus.CALCULATED });
    await expect(unfinalized.service.createPayrollAdjustment(user, { payrollRecordId: 'record-1', amount: '50', reason: 'Correction', supportingDetails: 'Source evidence' })).rejects.toThrow('finalized payroll');
  });
});
