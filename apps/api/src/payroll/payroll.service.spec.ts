import { PayrollPeriodStatus, Prisma } from '@prisma/client';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from '../auth/crypto';
import { PayrollService } from './payroll.service';

const user = {
  sub: 'payroll-manager',
  email: 'payroll@example.test',
  orgId: 'org-1',
  role: 'org_admin',
  permissions: ['payroll.view', 'payroll.calculate', 'payroll.review', 'payroll.approve', 'payroll.finalize'],
  iat: 1,
  exp: 2,
} satisfies JwtPayload;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function createConcurrencyHarness(
  initialStatus: PayrollPeriodStatus,
  options: {
    beforeEmployees?: () => Promise<void>;
    failCreateRecords?: boolean;
    onLockAcquired?: () => void;
    employeeHireDate?: Date;
    employeeExitDate?: Date | null;
    employmentRecords?: Array<{ effectiveFrom: Date; employmentStatus: string | null }>;
    employmentStatus?: string;
    salaryAssignments?: Array<Record<string, unknown>>;
    salaryAssignmentsByEmployee?: Record<string, Array<Record<string, unknown>>>;
    employees?: Array<Record<string, unknown>>;
    periodMissing?: boolean;
    failSalaryAssignmentQuery?: boolean;
    completeAttendance?: boolean;
    attendanceRows?: Array<Record<string, unknown>>;
    shiftAssignments?: Array<Record<string, unknown>>;
    approvedLeaves?: Array<Record<string, unknown>>;
    holidays?: Array<Record<string, unknown>>;
    organizationSettings?: Record<string, unknown>;
    statutoryProfile?: Record<string, unknown> | null;
    syntheticPayrollTestOnly?: boolean;
    statutoryRuleVersions?: Array<Record<string, unknown>>;
    approvedVariablePay?: Array<Record<string, unknown>>;
    periodStart?: Date;
    periodEnd?: Date;
    timeZone?: string;
  } = {},
) {
  let status = initialStatus;
  let records: Array<Record<string, unknown>> = [{ id: 'existing-record' }];
  let lockTail = Promise.resolve();
  let activeLocks = 0;
  let maximumActiveLocks = 0;
  let employeeQueryCount = 0;
  let lastEmployeeWhere: unknown;
  let lastPayrollDeleteWhere: unknown;
  let lastTransactionOptions: unknown;
  let lastTransaction: {
    payrollRecord: { deleteMany: jest.Mock; createMany: jest.Mock };
    payrollPeriod: { update: jest.Mock; findFirst: jest.Mock };
    attendanceRecord: { findMany: jest.Mock };
    overtimeRequest: { findMany: jest.Mock };
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
  } | undefined;

  const employeeProfile = {
    findMany: jest.fn(async ({ where }: { where: unknown }) => {
      lastEmployeeWhere = where;
      employeeQueryCount++;
      await options.beforeEmployees?.();
      const allEmployees = options.employees ?? [{ id: 'employee-1', employeeId: 'EMP-1', user: { firstName: 'Ada', lastName: 'Lovelace' }, hireDate: options.employeeHireDate, profileDetails: { exitDate: options.employeeExitDate ?? null }, employmentStatus: options.employmentStatus ?? 'ACTIVE', employmentRecords: options.employmentRecords ?? [] }];
      const ids = (where as { id?: { in?: string[] } }).id?.in;
      return ids ? allEmployees.filter((employee) => ids.includes(String(employee.id))) : allEmployees;
    }),
  };
  const organization = { findUnique: jest.fn().mockResolvedValue({ settings: { attendancePolicy: { workdays: [1, 2, 3, 4, 5] }, ...(options.organizationSettings ?? {}), ...(options.timeZone ? { timezone: options.timeZone } : {}) }, syntheticPayrollTestOnly: options.syntheticPayrollTestOnly ?? false }) };
  const organizationHoliday = { findMany: jest.fn().mockResolvedValue(options.holidays ?? []) };
  const employeeSalaryAssignment = {
    findMany: jest.fn().mockImplementation(async ({ where }: { where: { employeeProfileId: string } }) => {
      if (options.failSalaryAssignmentQuery) throw new Error('database unavailable');
      return options.salaryAssignmentsByEmployee?.[where.employeeProfileId] ?? options.salaryAssignments ?? [{
        id: 'assignment-1',
        effectiveFrom: new Date('2024-02-01T00:00:00.000Z'),
        effectiveTo: null,
        monthlyBaseSalaryOverride: null,
        salaryStructure: {
          id: 'structure-1',
          name: 'Monthly',
          currency: 'USD',
          monthlyBaseSalary: new Prisma.Decimal('1000.00'),
          components: [],
        },
      }];
    }),
  };
  const attendanceRecord = { findMany: jest.fn().mockImplementation(async ({ where }: { where: { employeeProfileId: string } }) => options.attendanceRows ?? (options.completeAttendance ? Array.from({ length: 29 }, (_, index) => new Date(Date.UTC(2024, 1, index + 1))).filter((date) => ![0, 6].includes(date.getUTCDay())).map((date) => ({ date, employeeProfileId: where.employeeProfileId, status: 'PRESENT', checkInAt: new Date(`${date.toISOString().slice(0, 10)}T09:00:00.000Z`), checkOutAt: new Date(`${date.toISOString().slice(0, 10)}T17:00:00.000Z`), lateMinutes: 0, breaks: [] })) : [])) };
  const leaveApplication = { findMany: jest.fn().mockResolvedValue(options.approvedLeaves ?? []) };
  const auditLog = { create: jest.fn().mockResolvedValue(undefined) };

  const prisma = {
    $transaction: jest.fn(async (callback: (tx: Record<string, unknown>) => Promise<unknown>, transactionOptions?: unknown) => {
      lastTransactionOptions = transactionOptions;
      const originalStatus = status;
      const originalRecords = records;
      let releaseLock: (() => void) | undefined;
      const tx = {
        $executeRaw: jest.fn().mockResolvedValue(0),
        $queryRaw: jest.fn(async (query: TemplateStringsArray) => {
          if (!query.join(' ').includes('FOR UPDATE')) {
            throw new Error('Payroll period transactions must take a row-level lock');
          }
          const previous = lockTail;
          let unlock!: () => void;
          lockTail = new Promise<void>((resolve) => { unlock = resolve; });
          await previous;
          activeLocks++;
          maximumActiveLocks = Math.max(maximumActiveLocks, activeLocks);
          releaseLock = () => {
            activeLocks--;
            unlock();
          };
          options.onLockAcquired?.();
          return [{ id: 'period-1' }];
        }),
        payrollPeriod: {
          findFirst: jest.fn().mockImplementation(async () => options.periodMissing ? null : ({
            id: 'period-1',
            status,
            startDate: options.periodStart ?? new Date('2024-02-01T00:00:00.000Z'),
            endDate: options.periodEnd ?? new Date('2024-02-29T00:00:00.000Z'),
          })),
          update: jest.fn().mockImplementation(async ({ data }: { data: { status: PayrollPeriodStatus } }) => {
            status = data.status;
            return { id: 'period-1', status };
          }),
        },
        employeeProfile,
        organization,
        organizationPayrollStatutoryProfile: { findUnique: jest.fn().mockResolvedValue(options.statutoryProfile === undefined ? { state: 'Test State', taxYear: '2026-27', pfApplicable: false, pfApplicabilityStatus: 'NOT_APPLICABLE', pfApplicabilityReason: 'Test organization is not covered', esiApplicable: false, esiApplicabilityStatus: 'NOT_APPLICABLE', esiApplicabilityReason: 'Test organization is not covered', professionTaxApplicable: false, professionTaxApplicabilityStatus: 'NOT_APPLICABLE', professionTaxApplicabilityReason: 'Test jurisdiction does not levy PT', tdsApplicable: false, tdsApplicabilityStatus: 'NOT_APPLICABLE', tdsApplicabilityReason: 'Test TDS profile is not applicable' } : options.statutoryProfile) },
        payrollStatutoryRuleVersion: { findMany: jest.fn().mockImplementation(async ({ where }: { where: { scheme: string; jurisdiction: string } }) => (options.statutoryRuleVersions ?? []).filter((item) => item.scheme === where.scheme && item.jurisdiction === where.jurisdiction)) },
        employeePayrollPrivateDetails: { findUnique: jest.fn().mockResolvedValue(null) },
        organizationHoliday,
        employeeShiftAssignment: { findMany: jest.fn().mockResolvedValue(options.shiftAssignments ?? []) },
        employeeSalaryAssignment,
        attendanceRecord,
        leaveApplication,
        overtimeRequest: { findMany: jest.fn().mockResolvedValue([]) },
        payrollVariablePay: { findMany: jest.fn().mockResolvedValue(options.approvedVariablePay ?? []) },
        payrollRecord: {
          findMany: jest.fn().mockResolvedValue([]),
          deleteMany: jest.fn().mockImplementation(async ({ where }: { where: unknown }) => {
            lastPayrollDeleteWhere = where;
            records = [];
            return { count: 1 };
          }),
          createMany: jest.fn().mockImplementation(async ({ data }: { data: Array<Record<string, unknown>> }) => {
            if (options.failCreateRecords) throw new Error('simulated record insert failure');
            records = [...records, ...data];
            return { count: data.length };
          }),
        },
        auditLog,
      };
      lastTransaction = tx;
      try {
        return await callback(tx);
      } catch (error) {
        status = originalStatus;
        records = originalRecords;
        throw error;
      } finally {
        releaseLock?.();
      }
    }),
  } as unknown as PrismaService;

  return {
    service: new PayrollService(prisma),
    prisma,
    getStatus: () => status,
    getRecords: () => records,
    getMaximumActiveLocks: () => maximumActiveLocks,
    getEmployeeQueryCount: () => employeeQueryCount,
    getLastEmployeeWhere: () => lastEmployeeWhere,
    getLastPayrollDeleteWhere: () => lastPayrollDeleteWhere,
    getLastTransaction: () => lastTransaction,
    getLastTransactionOptions: () => lastTransactionOptions,
  };
}

describe('PayrollService', () => {
  it('keeps period payment status recalculation query count constant as record count grows', async () => {
    const records = Array.from({ length: 20 }, (_, index) => ({ id: `record-${index}`, netPay: new Prisma.Decimal('100.00') }));
    const tx = {
      payrollRecord: { findMany: jest.fn().mockResolvedValue(records) },
      payrollPayment: { groupBy: jest.fn().mockResolvedValue([
        ...records.slice(0, 10).map((record) => ({ payrollRecordId: record.id, executionStatus: 'PAID', _sum: { amount: new Prisma.Decimal('100.00') }, _count: { _all: 1 } })),
        ...records.slice(10).map((record) => ({ payrollRecordId: record.id, executionStatus: 'PENDING', _sum: { amount: new Prisma.Decimal('0.00') }, _count: { _all: 1 } })),
      ]) },
      payrollAdjustment: { groupBy: jest.fn().mockResolvedValue([]) },
      payrollPeriod: { update: jest.fn().mockResolvedValue({}) },
    };
    const service = new PayrollService({} as PrismaService);

    await (service as unknown as { syncPeriodPaymentStatus: (client: Prisma.TransactionClient, organizationId: string, periodId: string) => Promise<void> }).syncPeriodPaymentStatus(tx as unknown as Prisma.TransactionClient, 'org-1', 'period-1');

    expect(tx.payrollRecord.findMany).toHaveBeenCalledTimes(1);
    expect(tx.payrollPayment.groupBy).toHaveBeenCalledTimes(1);
    expect(tx.payrollAdjustment.groupBy).toHaveBeenCalledTimes(1);
    expect(tx.payrollPeriod.update).toHaveBeenCalledWith({ where: { id: 'period-1' }, data: { paymentStatus: 'PARTIALLY_PAID' } });
  });

  it('loads period payment summary balances with two grouped queries instead of one transaction per employee', async () => {
    const records = Array.from({ length: 20 }, (_, index) => ({ id: `record-${index}`, employeeProfile: { id: `employee-${index}`, employeeId: `E-${index}`, user: { firstName: 'Test', lastName: String(index) } }, netPay: new Prisma.Decimal('100.00'), currency: 'INR' }));
    const prisma = {
      payrollPeriod: { findFirst: jest.fn().mockResolvedValue({ id: 'period-1', status: 'FINALIZED', paymentStatus: 'PARTIALLY_PAID' }) },
      payrollRecord: { findMany: jest.fn().mockResolvedValue(records) },
      payrollPayment: { groupBy: jest.fn().mockResolvedValue([{ payrollRecordId: 'record-0', executionStatus: 'PAID', _sum: { amount: new Prisma.Decimal('100.00') }, _count: { _all: 1 } }]) },
      payrollAdjustment: { groupBy: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(),
    };
    const service = new PayrollService(prisma as unknown as PrismaService);

    const result = await service.getPeriodPaymentSummary(user, 'period-1');

    expect(result.records).toHaveLength(20);
    expect(result.records[0]).toMatchObject({ paidAmount: '100.00', outstandingAmount: '0.00', status: 'PAID' });
    expect(prisma.payrollPayment.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.payrollAdjustment.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('reports active headcount separately from employees eligible for payroll', async () => {
    const payrollPeriod = {
      groupBy: jest.fn().mockResolvedValue([{ status: PayrollPeriodStatus.DRAFT, _count: { _all: 2 } }]),
      findFirst: jest.fn().mockResolvedValue(null),
    };
    const employeeProfile = { count: jest.fn().mockResolvedValueOnce(4).mockResolvedValueOnce(7) };
    const service = new PayrollService({ payrollPeriod, employeeProfile } as unknown as PrismaService);

    await expect(service.dashboard(user)).resolves.toEqual({
      activeSalaryAssignments: 4,
      totalActiveEmployees: 7,
      periods: { DRAFT: 2 },
      latestPeriod: null,
    });
    expect(employeeProfile.count).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-1', employmentStatus: 'ACTIVE' }),
    }));
    expect(employeeProfile.count).toHaveBeenNthCalledWith(2, {
      where: { organizationId: 'org-1', deletedAt: null, employmentStatus: 'ACTIVE' },
    });
  });

  it('rejects unsupported currency codes before creating salary structures', async () => {
    const tx = {
      salaryStructure: { create: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const service = new PayrollService(prisma);

    await expect(service.createSalaryStructure(user, {
      name: 'Invalid currency',
      currency: 'ZZZ',
      monthlyBaseSalary: '1000',
    })).rejects.toThrow('Select a supported ISO 4217 currency');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('uses decimal arithmetic and avoids double-counting unpaid leave and attendance', async () => {
    const savedRecords: Array<Record<string, unknown>> = [];
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'period-1' }]),
      organization: { findUnique: jest.fn().mockResolvedValue({ settings: { attendancePolicy: { workdays: [1, 2, 3, 4, 5] } } }) },
      organizationPayrollStatutoryProfile: { findUnique: jest.fn().mockResolvedValue({ state: 'Test State', taxYear: '2023-24', pfApplicable: false, pfApplicabilityStatus: 'NOT_APPLICABLE', pfApplicabilityReason: 'Not covered', esiApplicable: false, esiApplicabilityStatus: 'NOT_APPLICABLE', esiApplicabilityReason: 'Not covered', professionTaxApplicable: false, professionTaxApplicabilityStatus: 'NOT_APPLICABLE', professionTaxApplicabilityReason: 'No PT', tdsApplicable: false, tdsApplicabilityStatus: 'NOT_APPLICABLE', tdsApplicabilityReason: 'Not applicable' }) },
      organizationHoliday: { findMany: jest.fn().mockResolvedValue([{ date: new Date('2024-02-04T00:00:00.000Z'), paid: true, branchId: null, departmentId: null }, { date: new Date('2024-02-05T00:00:00.000Z'), paid: false, branchId: null, departmentId: null }]) },
      employeeShiftAssignment: { findMany: jest.fn().mockResolvedValue([]) },
      overtimeRequest: { findMany: jest.fn().mockResolvedValue([]) },
      payrollPeriod: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'period-1',
          status: PayrollPeriodStatus.DRAFT,
          startDate: new Date('2024-02-01T00:00:00.000Z'),
          endDate: new Date('2024-02-29T00:00:00.000Z'),
        }),
        update: jest.fn().mockResolvedValue({ id: 'period-1', status: PayrollPeriodStatus.CALCULATED }),
      },
        employeeProfile: {
        findMany: jest.fn().mockResolvedValue([{ id: 'employee-1', employeeId: 'EMP-1', hireDate: new Date('2024-02-01T00:00:00.000Z') }]),
      },
      employeeSalaryAssignment: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'assignment-1',
          effectiveFrom: new Date('2024-02-01T00:00:00.000Z'),
          effectiveTo: null,
          monthlyBaseSalaryOverride: null,
          salaryStructure: {
            id: 'structure-1',
            name: 'Monthly',
            currency: 'USD',
            monthlyBaseSalary: new Prisma.Decimal('1000.00'),
            components: [
              {
                amount: new Prisma.Decimal('100.00'),
                salaryComponent: { code: 'BONUS', type: 'EARNING', calculation: 'FIXED' },
              },
              {
                amount: new Prisma.Decimal('20.00'),
                salaryComponent: { code: 'INSURANCE', type: 'DEDUCTION', calculation: 'FIXED' },
              },
            ],
          },
        }]),
      },
      attendanceRecord: {
        findMany: jest.fn().mockResolvedValue([
          ...Array.from({ length: 29 }, (_, index) => new Date(Date.UTC(2024, 1, index + 1)))
            .filter((date) => ![0, 6].includes(date.getUTCDay()) && !['2024-02-02', '2024-02-06'].includes(date.toISOString().slice(0, 10)))
            .map((date) => ({ date, status: 'PRESENT', checkInAt: new Date(`${date.toISOString().slice(0, 10)}T09:00:00.000Z`), checkOutAt: new Date(`${date.toISOString().slice(0, 10)}T17:00:00.000Z`), lateMinutes: 0, breaks: [] })),
          { date: new Date('2024-02-02T00:00:00.000Z'), status: 'ABSENT' },
          { date: new Date('2024-02-03T00:00:00.000Z'), status: 'HALF_DAY' },
          { date: new Date('2024-02-04T00:00:00.000Z'), status: 'ABSENT' },
          { date: new Date('2024-02-06T00:00:00.000Z'), status: 'ABSENT' },
        ]),
      },
      leaveApplication: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'leave-unpaid-fri', leavePolicyId: 'policy-1', leavePolicy: { dayCountingMode: 'CALENDAR_DAYS', countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: [0, 6], partialDayAllowed: true }, startDate: new Date('2024-02-02T00:00:00.000Z'), endDate: new Date('2024-02-02T00:00:00.000Z'), halfDayPeriod: 'FULL_DAY', daysRequested: new Prisma.Decimal('1.00'), leaveType: { paid: false } },
          { id: 'leave-unpaid-holiday', leavePolicyId: 'policy-1', leavePolicy: { dayCountingMode: 'CALENDAR_DAYS', countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: [0, 6], partialDayAllowed: true }, startDate: new Date('2024-02-05T00:00:00.000Z'), endDate: new Date('2024-02-05T00:00:00.000Z'), halfDayPeriod: 'FULL_DAY', daysRequested: new Prisma.Decimal('1.00'), leaveType: { paid: false } },
          { id: 'leave-paid-tue', leavePolicyId: 'policy-1', leavePolicy: { dayCountingMode: 'CALENDAR_DAYS', countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: [0, 6], partialDayAllowed: true }, startDate: new Date('2024-02-06T00:00:00.000Z'), endDate: new Date('2024-02-06T00:00:00.000Z'), halfDayPeriod: 'FULL_DAY', daysRequested: new Prisma.Decimal('1.00'), leaveType: { paid: true } },
          { id: 'leave-unpaid-sat', leavePolicyId: 'policy-1', leavePolicy: { dayCountingMode: 'CALENDAR_DAYS', countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: [0, 6], partialDayAllowed: true }, startDate: new Date('2024-02-03T00:00:00.000Z'), endDate: new Date('2024-02-03T00:00:00.000Z'), halfDayPeriod: 'FULL_DAY', daysRequested: new Prisma.Decimal('1.00'), leaveType: { paid: false } },
        ]),
      },
      payrollRecord: {
        deleteMany: jest.fn(),
        createMany: jest.fn().mockImplementation(({ data }) => {
          savedRecords.push(...data);
          return Promise.resolve({ count: data.length });
        }),
      },
      payrollVariablePay: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const service = new PayrollService(prisma);

    const result = await service.calculatePayrollPeriod(user, 'period-1');

    expect(result.recordCount).toBe(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(savedRecords[0]).toEqual(expect.objectContaining({
      basePay: new Prisma.Decimal('931.03'),
      grossEarnings: new Prisma.Decimal('1024.13'),
      totalDeductions: new Prisma.Decimal('18.62'),
      netPay: new Prisma.Decimal('1005.51'),
      unpaidDays: new Prisma.Decimal('2.0'),
    }));
    expect(tx.payrollRecord.createMany).toHaveBeenCalledTimes(1);
    const details = savedRecords[0]?.calculationDetails as { attendanceEvents?: Array<{ date: string; deductionApplied: boolean }>; attendanceIssues?: Array<{ date: string; reason: string }>; paidHolidayDates?: string[]; unpaidHolidayDates?: string[]; unpaidHolidayCount?: number; attendanceReconciliation?: { days?: Array<{ date: string; deductionDays: number; unpaidLeaveDeductionDays: number }> } };
    expect(details.attendanceEvents).toHaveLength(4);
    expect(details.attendanceEvents?.find((event) => event.date === '2024-02-04')?.deductionApplied).toBe(false);
    expect(details.attendanceEvents?.find((event) => event.date === '2024-02-06')?.deductionApplied).toBe(false);
    expect(details.paidHolidayDates).toEqual(['2024-02-04']);
    expect(details.unpaidHolidayDates).toEqual(['2024-02-05']);
    expect(details.unpaidHolidayCount).toBe(1);
    expect(details.attendanceReconciliation?.days?.find((day) => day.date === '2024-02-05')).toMatchObject({ deductionDays: 1, unpaidLeaveDeductionDays: 0 });
    expect(details.attendanceIssues).toEqual([]);
    expect(details.attendanceIssues?.some((issue) => issue.date === '2024-02-03')).toBe(false);
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'payroll.period.calculate', organizationId: 'org-1' }),
    }));
  });

  it('does not allow a finalized period to be finalized or changed again', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'period-1' }]),
      payrollPeriod: {
        findFirst: jest.fn().mockResolvedValue({ id: 'period-1', status: PayrollPeriodStatus.FINALIZED, endDate: new Date('2024-02-29T00:00:00.000Z') }),
        update: jest.fn(),
      },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const service = new PayrollService(prisma);

    await expect(service.transitionPayrollPeriod(user, 'period-1', 'FINALIZED'))
      .rejects.toBeInstanceOf(ConflictException);
    expect(tx.payrollPeriod.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('previews reviewed payroll from its persisted calculation snapshot', async () => {
    const record = {
      id: 'record-1', employeeProfileId: 'employee-1', salaryStructureId: 'structure-1', currency: 'INR',
      grossEarnings: new Prisma.Decimal('1200.00'), totalDeductions: new Prisma.Decimal('200.00'), netPay: new Prisma.Decimal('1000.00'), unpaidDays: new Prisma.Decimal('0'),
      calculationDetails: { components: [{ code: 'BASIC', type: 'EARNING', amount: '1200.00' }] },
      employeeProfile: { id: 'employee-1', employeeId: 'EMP-1', user: { firstName: 'Ada', lastName: 'Lovelace' } },
    };
    const tx = {
      $executeRaw: jest.fn(),
      payrollPeriod: { findFirst: jest.fn().mockResolvedValue({ id: 'period-1', status: PayrollPeriodStatus.REVIEWED, startDate: new Date('2024-02-01T00:00:00.000Z'), endDate: new Date('2024-02-29T00:00:00.000Z') }) },
      payrollRecord: { findMany: jest.fn().mockResolvedValue([record]), deleteMany: jest.fn(), createMany: jest.fn() },
    };
    const prisma = { $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)) } as unknown as PrismaService;
    const result = await new PayrollService(prisma).previewPayrollPeriod(user, 'period-1');
    expect(result).toMatchObject({ period: { status: PayrollPeriodStatus.REVIEWED }, source: 'persisted-payroll-snapshot', employees: [{ netPay: '1000.00', calculationDetails: record.calculationDetails }] });
    expect(tx.payrollRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-1', payrollPeriodId: 'period-1' } }));
    expect(tx.payrollRecord.deleteMany).not.toHaveBeenCalled();
    expect(tx.payrollRecord.createMany).not.toHaveBeenCalled();
  });

  it('prevents the payroll calculator from approving their own payroll', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'period-1', createdById: 'creator-1', calculatedById: user.sub }]),
      payrollPeriod: {
        findFirst: jest.fn().mockResolvedValue({ id: 'period-1', status: PayrollPeriodStatus.PENDING_APPROVAL, startDate: new Date('2024-02-01T00:00:00.000Z'), endDate: new Date('2024-02-29T00:00:00.000Z') }),
        update: jest.fn(),
      },
      auditLog: { create: jest.fn() },
    };
    const prisma = { $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)) } as unknown as PrismaService;
    await expect(new PayrollService(prisma).transitionPayrollPeriod(user, 'period-1', 'APPROVED')).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.payrollPeriod.update).not.toHaveBeenCalled();
  });

  it('blocks finalization while calculated records have unresolved attendance gaps', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'period-1' }]),
      payrollPeriod: {
        findFirst: jest.fn().mockResolvedValue({ id: 'period-1', status: PayrollPeriodStatus.APPROVED, endDate: new Date('2024-02-29T00:00:00.000Z') }),
        update: jest.fn(),
      },
      payrollRecord: { findMany: jest.fn().mockResolvedValue([{ employeeProfileId: 'employee-1', calculationDetails: { attendanceIssues: [{ date: '2024-02-01', reason: 'MISSING_ATTENDANCE' }] } }]) },
      organization: { findUnique: jest.fn().mockResolvedValue({ settings: { timezone: 'UTC' } }) },
      organizationPayrollStatutoryProfile: { findUnique: jest.fn().mockResolvedValue({
        pfApplicable: false, pfApplicabilityStatus: 'NOT_APPLICABLE', pfApplicabilityReason: 'Reviewed',
        esiApplicable: false, esiApplicabilityStatus: 'NOT_APPLICABLE', esiApplicabilityReason: 'Reviewed',
        professionTaxApplicable: false, professionTaxApplicabilityStatus: 'NOT_APPLICABLE', professionTaxApplicabilityReason: 'Reviewed',
        tdsApplicable: false, tdsApplicabilityStatus: 'NOT_APPLICABLE', tdsApplicabilityReason: 'Reviewed',
      }) },
      auditLog: { create: jest.fn() },
    };
    const prisma = { $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)) } as unknown as PrismaService;
    const service = new PayrollService(prisma);

    await expect(service.transitionPayrollPeriod(user, 'period-1', 'FINALIZED')).rejects.toThrow('missing workday attendance');
    expect(tx.payrollPeriod.update).not.toHaveBeenCalled();
  });

  it('blocks HR managers from approving payroll even if their token contains the approval permission', async () => {
    const prisma = { $transaction: jest.fn() } as unknown as PrismaService;
    const service = new PayrollService(prisma);
    const hrManager = { ...user, role: 'hr_manager', permissions: [...user.permissions, 'payroll.approve'] };

    await expect(service.transitionPayrollPeriod(hrManager, 'period-1', 'APPROVED')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.updateStatutoryConfiguration(hrManager, {} as never)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('holds the period lock while calculation completes before review and approval submission', async () => {
    const employeesStarted = deferred<void>();
    const continueCalculation = deferred<void>();
    const harness = createConcurrencyHarness(PayrollPeriodStatus.CALCULATED, {
      beforeEmployees: async () => {
        employeesStarted.resolve();
        await continueCalculation.promise;
      },
    });

    const calculation = harness.service.calculatePayrollPeriod(user, 'period-1');
    await employeesStarted.promise;
    const reviewer = { ...user, sub: 'reviewer-2' };
    const review = harness.service.transitionPayrollPeriod(reviewer, 'period-1', 'REVIEWED');

    expect(harness.getStatus()).toBe(PayrollPeriodStatus.CALCULATED);
    continueCalculation.resolve();
    await Promise.all([calculation, review]);
    await harness.service.transitionPayrollPeriod(reviewer, 'period-1', 'PENDING_APPROVAL');
    await harness.service.transitionPayrollPeriod({ ...user, sub: 'approver-3' }, 'period-1', 'APPROVED');

    expect(harness.getMaximumActiveLocks()).toBe(1);
    expect(harness.getStatus()).toBe(PayrollPeriodStatus.APPROVED);
    expect(harness.getLastTransaction()?.$queryRaw).toBeDefined();
  });

  it('prorates a mid-month joiner by eligible calendar days', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { employeeHireDate: new Date('2024-02-15T00:00:00.000Z'), completeAttendance: true });
    await harness.service.calculatePayrollPeriod(user, 'period-1');
    expect(harness.getRecords()[0]).toEqual(expect.objectContaining({ basePay: new Prisma.Decimal('517.24') }));
  });

  it.each(['Bonus', 'Incentive', 'Commission', 'Overtime', 'Performance Award', 'Organization Custom'])('adds approved %s to gross and freezes its exact details in the payroll snapshot', async (earningType) => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { approvedVariablePay: [{ id: `var-${earningType}`, employeeProfileId: 'employee-1', earningType, amount: new Prisma.Decimal('125.50'), currency: 'USD', effectiveDate: new Date('2024-02-10T00:00:00.000Z'), description: 'Approved variable pay', supportingReference: 'REF-1' }] });
    await harness.service.calculatePayrollPeriod(user, 'period-1');
    const record = harness.getRecords().at(-1)!;
    expect(record.grossEarnings).toEqual(new Prisma.Decimal('1125.50'));
    expect(record.calculationDetails).toEqual(expect.objectContaining({ variablePay: [{ id: `var-${earningType}`, earningType, amount: '125.50', currency: 'USD', effectiveDate: '2024-02-10', description: 'Approved variable pay', supportingReference: 'REF-1', statusAtCalculation: 'APPROVED' }] }));
    expect(record.netPay).toEqual(new Prisma.Decimal('1125.50'));
  });

  it('blocks payroll when one employee has duplicate attendance source rows for the same date', async () => {
    const date = new Date('2024-02-01T00:00:00.000Z');
    const row = { date, status: 'PRESENT', checkInAt: new Date('2024-02-01T09:00:00.000Z'), checkOutAt: new Date('2024-02-01T17:00:00.000Z'), lateMinutes: 0, breaks: [] };
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { employeeHireDate: date, attendanceRows: [row, row] });
    await expect(harness.service.calculatePayrollPeriod(user, 'period-1')).rejects.toThrow('duplicate attendance records on 2024-02-01');
  });

  it('does not require future or pre-joining attendance for a projected current-period preview', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-27T12:00:00.000Z'));
    try {
      const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, {
        employeeHireDate: new Date('2026-12-27T00:00:00.000Z'),
        periodStart: new Date('2026-12-01T00:00:00.000Z'),
        periodEnd: new Date('2026-12-31T00:00:00.000Z'),
        timeZone: 'Asia/Kolkata',
      });
      const result = await harness.service.previewPayrollPeriod(user, 'period-1', ['employee-1']);
      const attendanceQuery = harness.getLastTransaction()?.attendanceRecord.findMany.mock.calls[0]?.[0];
      expect(result).toMatchObject({ classification: 'PROJECTED', calculationTimeZone: 'Asia/Kolkata', actualAttendanceThroughDate: new Date('2026-12-27T00:00:00.000Z'), employees: [{ status: 'READY' }] });
      expect(attendanceQuery).toMatchObject({ where: { date: { gte: new Date('2026-12-27T00:00:00.000Z'), lte: new Date('2026-12-27T00:00:00.000Z') } } });
      expect((result.employees[0]?.calculationDetails as { attendanceWindow?: unknown }).attendanceWindow).toMatchObject({ requiredStart: '2026-12-27', requiredEnd: '2026-12-27', projectedStart: '2026-12-28', projectedEnd: '2026-12-31', projected: true });
    } finally {
      jest.useRealTimers();
    }
  });

  it('blocks normal finalization while the payroll period is open in the organization timezone', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-27T12:00:00.000Z'));
    try {
      const harness = createConcurrencyHarness(PayrollPeriodStatus.APPROVED, {
        periodStart: new Date('2026-12-01T00:00:00.000Z'),
        periodEnd: new Date('2026-12-31T00:00:00.000Z'),
        timeZone: 'Asia/Kolkata',
      });
      await expect(harness.service.transitionPayrollPeriod(user, 'period-1', 'FINALIZED')).rejects.toThrow(/before the payroll period has ended/i);
      expect(harness.getStatus()).toBe(PayrollPeriodStatus.APPROVED);
      expect(harness.getLastTransaction()?.payrollPeriod.update).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('blocks finalization if statutory applicability is unverified even after the period ends', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-27T12:00:00.000Z'));
    try {
      const harness = createConcurrencyHarness(PayrollPeriodStatus.APPROVED, {
        periodStart: new Date('2026-11-01T00:00:00.000Z'),
        periodEnd: new Date('2026-11-30T00:00:00.000Z'),
        timeZone: 'Asia/Kolkata',
        statutoryProfile: {
          state: 'Unspecified state', taxYear: '2026-27',
          pfApplicable: false, pfApplicabilityStatus: 'UNVERIFIED', pfApplicabilityReason: null,
          esiApplicable: false, esiApplicabilityStatus: 'NOT_APPLICABLE', esiApplicabilityReason: 'Evidence reviewed',
          professionTaxApplicable: false, professionTaxApplicabilityStatus: 'NOT_APPLICABLE', professionTaxApplicabilityReason: 'Evidence reviewed',
          tdsApplicable: false, tdsApplicabilityStatus: 'NOT_APPLICABLE', tdsApplicabilityReason: 'Evidence reviewed',
        },
      });
      await expect(harness.service.transitionPayrollPeriod(user, 'period-1', 'FINALIZED')).rejects.toThrow(/PF applicability is unverified/i);
      expect(harness.getStatus()).toBe(PayrollPeriodStatus.APPROVED);
      expect(harness.getLastTransaction()?.payrollPeriod.update).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('blocks finalization when an applicable scheme has no effective verified rule version', async () => {
    const applicable = { state: 'REAL-STATE', taxYear: '2023-24', pfApplicable: true, pfApplicabilityStatus: 'APPLICABLE', pfApplicabilityReason: 'verified applicability', esiApplicable: false, esiApplicabilityStatus: 'NOT_APPLICABLE', esiApplicabilityReason: 'not applicable', professionTaxApplicable: false, professionTaxApplicabilityStatus: 'NOT_APPLICABLE', professionTaxApplicabilityReason: 'not applicable', tdsApplicable: false, tdsApplicabilityStatus: 'NOT_APPLICABLE', tdsApplicabilityReason: 'not applicable' };
    const harness = createConcurrencyHarness(PayrollPeriodStatus.APPROVED, { statutoryProfile: applicable });
    await expect(harness.service.transitionPayrollPeriod(user, 'period-1', 'FINALIZED')).rejects.toThrow(/PF: No effective PF rule version covers this payroll period/i);
    expect(harness.getStatus()).toBe(PayrollPeriodStatus.APPROVED);
  });

  it('blocks payroll calculation with a clear error when mandatory workday attendance is missing', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { employeeHireDate: new Date('2024-02-01T00:00:00.000Z') });
    await expect(harness.service.calculatePayrollPeriod(user, 'period-1')).rejects.toThrow(/missing attendance.*Resolve attendance before calculating payroll/i);
    expect(harness.getStatus()).toBe(PayrollPeriodStatus.DRAFT);
    expect(harness.getRecords()).toEqual([{ id: 'existing-record' }]);
  });

  it('serializes payroll reads with attendance and leave corrections before creating a snapshot', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { completeAttendance: true });
    await harness.service.calculatePayrollPeriod(user, 'period-1');
    expect(harness.getLastTransactionOptions()).toEqual(expect.objectContaining({ isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  });

  it('blocks payroll when effective shift assignments overlap for one employee date', async () => {
    const effectiveFrom = new Date('2024-02-01T00:00:00.000Z');
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, {
      completeAttendance: true,
      shiftAssignments: [
        { id: 'shift-assignment-1', employeeProfileId: 'employee-1', departmentId: null, effectiveFrom, effectiveTo: null, shift: { id: 'shift-1', workdays: [1, 2, 3, 4, 5] } },
        { id: 'shift-assignment-2', employeeProfileId: 'employee-1', departmentId: null, effectiveFrom, effectiveTo: null, shift: { id: 'shift-2', workdays: [1, 2, 3, 4, 5] } },
      ],
    });
    await expect(harness.service.calculatePayrollPeriod(user, 'period-1')).rejects.toThrow(/overlapping shift assignments on 2024-02-01/i);
  });

  it('uses only employee-applicable holidays when validating approved leave day counts', async () => {
    const policy = { dayCountingMode: 'CALENDAR_DAYS', countWeekends: true, countWeeklyOffs: true, countHolidays: false, weeklyOffDays: [0, 6], partialDayAllowed: true };
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, {
      completeAttendance: true,
      holidays: [{ id: 'holiday-other-department', date: new Date('2024-02-05T00:00:00.000Z'), paid: false, departmentId: 'department-other', branchId: null }],
      approvedLeaves: [{ id: 'leave-unpaid-feb5', leavePolicyId: 'policy-1', leavePolicy: policy, startDate: new Date('2024-02-05T00:00:00.000Z'), endDate: new Date('2024-02-05T00:00:00.000Z'), halfDayPeriod: 'FULL_DAY', daysRequested: new Prisma.Decimal('1'), leaveType: { paid: false } }],
    });

    await harness.service.calculatePayrollPeriod(user, 'period-1');

    const saved = harness.getRecords().at(-1)?.calculationDetails as { attendanceReconciliation?: { days?: Array<{ date: string; unpaidLeaveDeductionDays: number }> } };
    expect(saved.attendanceReconciliation?.days?.find((day) => day.date === '2024-02-05')?.unpaidLeaveDeductionDays).toBe(1);
  });

  it('blocks malformed multi-date half-day leave instead of reconstructing its consumption', async () => {
    const policy = { dayCountingMode: 'CALENDAR_DAYS', countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: [0, 6], partialDayAllowed: true };
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, {
      completeAttendance: true,
      approvedLeaves: [{ id: 'leave-invalid-half-day', leavePolicyId: 'policy-1', leavePolicy: policy, startDate: new Date('2024-02-05T00:00:00.000Z'), endDate: new Date('2024-02-06T00:00:00.000Z'), halfDayPeriod: 'FIRST_HALF', daysRequested: new Prisma.Decimal('0.5'), leaveType: { paid: true } }],
    });

    await expect(harness.service.calculatePayrollPeriod(user, 'period-1')).rejects.toThrow(/half-day leave leave-invalid-half-day spans multiple dates/i);
    expect(harness.getRecords()).toEqual([{ id: 'existing-record' }]);
  });

  it('uses the legacy organization workingDays setting when attendancePolicy workdays are unset', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { completeAttendance: true, organizationSettings: { attendancePolicy: null, workingDays: [1, 2, 3, 4, 5] } });

    await harness.service.calculatePayrollPeriod(user, 'period-1');

    const saved = harness.getRecords().at(-1)?.calculationDetails as { attendanceReconciliation?: { days?: Array<{ scheduleSource: string; workdays: number[] }> } };
    expect(saved.attendanceReconciliation?.days?.find((day) => day.scheduleSource === 'organization-policy')?.workdays).toEqual([1, 2, 3, 4, 5]);
  });

  it('previews with the shared calculator in a read-only transaction and leaves payroll state untouched', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT);
    const result = await harness.service.previewPayrollPeriod(user, 'period-1', ['employee-1']);
    const tx = harness.getLastTransaction();

    expect(result).toMatchObject({
      mutating: false,
      summary: { selectedEmployees: 1, estimatedGross: '1000.00', estimatedDeductions: '0.00', estimatedNet: '1000.00' },
      employees: [{ employeeProfileId: 'employee-1', status: 'READY', netPay: '1000.00' }],
    });
    expect(tx?.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx?.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx?.payrollPeriod.findFirst.mock.invocationCallOrder[0]);
    expect(tx?.payrollRecord.deleteMany).not.toHaveBeenCalled();
    expect(tx?.payrollRecord.createMany).not.toHaveBeenCalled();
    expect(tx?.payrollPeriod.update).not.toHaveBeenCalled();
    expect(harness.getStatus()).toBe(PayrollPeriodStatus.DRAFT);
    expect(harness.getRecords()).toEqual([{ id: 'existing-record' }]);

    const generationHarness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT);
    await generationHarness.service.calculatePayrollPeriod(user, 'period-1', ['employee-1']);
    const generated = generationHarness.getRecords()[0];
    expect(result.employees[0]).toMatchObject({
      employeeName: 'Ada Lovelace',
      grossEarnings: (generated?.grossEarnings as Prisma.Decimal).toFixed(2),
      deductions: (generated?.totalDeductions as Prisma.Decimal).toFixed(2),
      netPay: (generated?.netPay as Prisma.Decimal).toFixed(2),
      calculationDetails: generated?.calculationDetails,
    });
  });

  it('returns one preview entry for each selected employee and separates ready amounts from blocked employees', async () => {
    const employees = [
      { id: 'employee-1', employeeId: 'EMP-1', user: { firstName: 'Ada', lastName: 'Lovelace' }, hireDate: new Date('2024-02-01T00:00:00.000Z'), employmentStatus: 'ACTIVE', employmentRecords: [] },
      { id: 'employee-2', employeeId: 'EMP-2', user: { firstName: 'Grace', lastName: 'Hopper' }, hireDate: new Date('2024-02-01T00:00:00.000Z'), employmentStatus: 'ACTIVE', employmentRecords: [] },
    ];
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, {
      employees,
      salaryAssignmentsByEmployee: { 'employee-2': [] },
      completeAttendance: true,
    });
    const result = await harness.service.previewPayrollPeriod(user, 'period-1', ['employee-1', 'employee-2']);

    expect(result.employees).toHaveLength(2);
    expect(result.employees).toEqual(expect.arrayContaining([
      expect.objectContaining({ employeeId: 'EMP-1', employeeName: 'Ada Lovelace', status: 'READY' }),
      expect.objectContaining({ employeeId: 'EMP-2', employeeName: 'Grace Hopper', status: 'BLOCKED', blockingIssues: [expect.objectContaining({ code: 'MISSING_SALARY_ASSIGNMENT' })] }),
    ]));
    expect(result.summary).toMatchObject({ selectedEmployees: 2, readyEmployees: 1, blockedEmployees: 1, estimatedNet: '1000.00', totalsIncludeReadyEmployeesOnly: true });
  });

  it('reports salary coverage gaps and overlaps as employee-specific blockers', async () => {
    const assignment = (id: string, from: string, to: string | null) => ({
      id,
      effectiveFrom: new Date(`${from}T00:00:00.000Z`),
      effectiveTo: to ? new Date(`${to}T00:00:00.000Z`) : null,
      monthlyBaseSalaryOverride: null,
      salaryStructure: { id: `structure-${id}`, name: id, currency: 'USD', monthlyBaseSalary: new Prisma.Decimal('1000'), components: [] },
    });
    const gap = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { salaryAssignments: [assignment('gap', '2024-02-10', null)] });
    await expect(gap.service.previewPayrollPeriod(user, 'period-1', ['employee-1'])).resolves.toMatchObject({ employees: [{ status: 'BLOCKED', blockingIssues: [expect.objectContaining({ code: 'SALARY_ASSIGNMENT_COVERAGE_GAP' })] }] });

    const overlap = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { salaryAssignments: [assignment('first', '2024-02-01', '2024-02-20'), assignment('second', '2024-02-15', null)] });
    await expect(overlap.service.previewPayrollPeriod(user, 'period-1', ['employee-1'])).resolves.toMatchObject({ employees: [{ status: 'BLOCKED', blockingIssues: [expect.objectContaining({ code: 'SALARY_ASSIGNMENT_DATE_OVERLAP' })] }] });
  });

  it('returns a stable salary assignment overlap code and correction message', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'employee-1' }]),
      salaryStructure: { findFirst: jest.fn().mockResolvedValue({ id: 'structure-1' }) },
      employeeSalaryAssignment: { findFirst: jest.fn().mockResolvedValue({ id: 'existing-assignment', effectiveFrom: new Date('2024-02-01T00:00:00.000Z'), effectiveTo: new Date('2024-02-28T00:00:00.000Z'), salaryStructure: { name: 'Existing salary' } }) },
    };
    const prisma = { $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)) } as unknown as PrismaService;
    const service = new PayrollService(prisma);
    let failure: unknown;
    try {
      await service.assignSalaryStructure(user, { employeeProfileId: 'employee-1', salaryStructureId: 'structure-1', effectiveFrom: '2024-02-15', salaryType: 'MONTHLY', salaryAmount: '1000' } as never);
    } catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(ConflictException);
    expect((failure as ConflictException).getResponse()).toMatchObject({ code: 'SALARY_ASSIGNMENT_DATE_OVERLAP', message: expect.stringContaining('Choose a non-overlapping date range'), details: { conflictingAssignment: { id: 'existing-assignment', effectiveFrom: new Date('2024-02-01T00:00:00.000Z'), effectiveTo: new Date('2024-02-28T00:00:00.000Z'), salaryStructureName: 'Existing salary' } } });
  });

  it('does not silently skip an employee with no eligible employment days', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { employmentStatus: 'TERMINATED' });
    const result = await harness.service.previewPayrollPeriod(user, 'period-1', ['employee-1']);
    expect(result.employees).toMatchObject([{ status: 'BLOCKED', blockingIssues: [expect.objectContaining({ code: 'NO_ELIGIBLE_EMPLOYMENT_DAYS' })] }]);
  });

  it('rejects selected employee IDs outside the tenant and invalid payroll period IDs', async () => {
    const foreignEmployee = createConcurrencyHarness(PayrollPeriodStatus.DRAFT);
    await expect(foreignEmployee.service.previewPayrollPeriod(user, 'period-1', ['foreign-tenant-id'])).rejects.toThrow('not found in this organization');
    const invalidPeriod = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { periodMissing: true });
    await expect(invalidPeriod.service.previewPayrollPeriod(user, 'period-1', ['employee-1'])).rejects.toThrow('Payroll period not found');
  });

  it('propagates database failures instead of reporting employee blockers', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { failSalaryAssignmentQuery: true });
    await expect(harness.service.previewPayrollPeriod(user, 'period-1', ['employee-1'])).rejects.toThrow('database unavailable');
  });

  it('blocks statutory calculations when organization applicability is not configured and when enabled schemes lack verified rules', async () => {
    const missing = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { statutoryProfile: null });
    const missingResult = await missing.service.previewPayrollPeriod(user, 'period-1', ['employee-1']);
    expect(missingResult.employees[0]?.blockingIssues).toContainEqual(expect.objectContaining({ code: 'ORGANIZATION_STATUTORY_CONFIGURATION_MISSING' }));
    await expect(missing.service.calculatePayrollPeriod(user, 'period-1', ['employee-1'])).rejects.toThrow('Payroll generation is blocked');

    const enabled = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { statutoryProfile: { state: 'Unspecified state', taxYear: '2026-27', pfApplicable: true, esiApplicable: true, professionTaxApplicable: true, tdsApplicable: true } });
    const enabledResult = await enabled.service.previewPayrollPeriod(user, 'period-1', ['employee-1']);
    expect(enabledResult.employees[0]?.blockingIssues.map((issue: { code: string }) => issue.code)).toEqual(expect.arrayContaining(['PF_MISSING_RULE_VERSION', 'ESI_MISSING_RULE_VERSION', 'PT_MISSING_RULE_VERSION', 'TDS_MISSING_RULE_VERSION', 'EMPLOYEE_PF_MEMBERSHIP_UNVERIFIED', 'EMPLOYEE_ESI_COVERAGE_UNVERIFIED', 'EMPLOYEE_TAX_REGIME_MISSING', 'EMPLOYEE_PROJECTED_TAXABLE_INCOME_MISSING']));
    await expect(enabled.service.calculatePayrollPeriod(user, 'period-1', ['employee-1'])).rejects.toThrow('Payroll generation is blocked');
  });

  it('keeps all four unverified statutory decisions as readiness blockers and does not create payroll records', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, {
      completeAttendance: true,
      statutoryProfile: {
        state: 'Uttar Pradesh', taxYear: '2026-27',
        pfApplicable: false, pfApplicabilityStatus: 'UNVERIFIED', pfApplicabilityReason: null,
        esiApplicable: false, esiApplicabilityStatus: 'UNVERIFIED', esiApplicabilityReason: null,
        professionTaxApplicable: false, professionTaxApplicabilityStatus: 'UNVERIFIED', professionTaxApplicabilityReason: null,
        tdsApplicable: false, tdsApplicabilityStatus: 'UNVERIFIED', tdsApplicabilityReason: null,
      },
    });

    const preview = await harness.service.previewPayrollPeriod(user, 'period-1', ['employee-1']);
    const blockingCodes = preview.employees[0]?.blockingIssues.map((issue: { code: string }) => issue.code) ?? [];
    expect(blockingCodes).toEqual(expect.arrayContaining([
      'PF_APPLICABILITY_UNVERIFIED',
      'ESI_APPLICABILITY_UNVERIFIED',
      'PT_APPLICABILITY_UNVERIFIED',
      'TDS_APPLICABILITY_UNVERIFIED',
    ]));

    await expect(harness.service.calculatePayrollPeriod(user, 'period-1', ['employee-1']))
      .rejects.toThrow('Payroll generation is blocked');
    expect(harness.getLastTransaction()?.payrollRecord.createMany).not.toHaveBeenCalled();
  });

  it('accepts a reasoned PT not-applicable status for Uttar Pradesh and leaves the PT deduction at zero', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, {
      completeAttendance: true,
      statutoryProfile: {
        state: 'Uttar Pradesh', taxYear: '2026-27',
        pfApplicable: false, pfApplicabilityStatus: 'UNVERIFIED', pfApplicabilityReason: null,
        esiApplicable: false, esiApplicabilityStatus: 'UNVERIFIED', esiApplicabilityReason: null,
        professionTaxApplicable: false, professionTaxApplicabilityStatus: 'NOT_APPLICABLE', professionTaxApplicabilityReason: 'Uttar Pradesh does not levy salaried employee Professional Tax.',
        tdsApplicable: false, tdsApplicabilityStatus: 'UNVERIFIED', tdsApplicabilityReason: null,
      },
    });
    const preview = await harness.service.previewPayrollPeriod(user, 'period-1', ['employee-1']);
    const employee = preview.employees[0];
    expect(employee?.blockingIssues.map((issue: { code: string }) => issue.code)).not.toContain('PT_VERIFIED_RULES_UNAVAILABLE');
    expect(employee?.deductions).toBe('0.00');
    expect(employee?.netPay).toBe(employee?.grossEarnings);
  });

  it('includes the effective exit date as the final payable calendar day', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, {
      employeeHireDate: new Date('2024-02-01T00:00:00.000Z'),
      employmentStatus: 'TERMINATED',
      employmentRecords: [{ effectiveFrom: new Date('2024-02-15T00:00:00.000Z'), employmentStatus: 'TERMINATED' }],
      completeAttendance: true,
    });
    await harness.service.calculatePayrollPeriod(user, 'period-1');
    expect(harness.getRecords()[0]).toEqual(expect.objectContaining({ basePay: new Prisma.Decimal('517.24') }));
  });

  it('splits a payroll calculation across sequential salary assignments', async () => {
    const assignment = (id: string, effectiveFrom: string, effectiveTo: string | null, salary: string) => ({
      id,
      effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`),
      effectiveTo: effectiveTo ? new Date(`${effectiveTo}T00:00:00.000Z`) : null,
      monthlyBaseSalaryOverride: null,
      salaryStructure: { id: `structure-${id}`, name: id, currency: 'USD', monthlyBaseSalary: new Prisma.Decimal(salary), components: [] },
    });
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, {
      salaryAssignments: [assignment('first', '2024-02-01', '2024-02-14', '1000'), assignment('second', '2024-02-15', null, '2000')],
    });

    await harness.service.calculatePayrollPeriod(user, 'period-1');

    expect(harness.getRecords()[0]).toEqual(expect.objectContaining({
      basePay: new Prisma.Decimal('1517.24'),
      salaryStructureId: 'structure-first',
    }));
    const details = harness.getRecords()[0]?.calculationDetails as { salarySegments?: Array<{ effectiveFrom: string; effectiveTo: string; monthlyBaseSalary: string }> };
    expect(details.salarySegments).toEqual([
      expect.objectContaining({ effectiveFrom: '2024-02-01', effectiveTo: '2024-02-14', monthlyBaseSalary: '1000.00' }),
      expect.objectContaining({ effectiveFrom: '2024-02-15', effectiveTo: '2024-02-29', monthlyBaseSalary: '2000.00' }),
    ]);
  });

  it('scopes calculation and record replacement to selected employees', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT);
    await harness.service.calculatePayrollPeriod(user, 'period-1', ['employee-1']);
    expect(harness.getLastEmployeeWhere()).toEqual(expect.objectContaining({ id: { in: ['employee-1'] } }));
    expect(harness.getLastPayrollDeleteWhere()).toEqual(expect.objectContaining({ employeeProfileId: { in: ['employee-1'] } }));
  });

  it('serializes a calculation attempted concurrently with approval of a pending period', async () => {
    const lockAcquired = deferred<void>();
    const harness = createConcurrencyHarness(PayrollPeriodStatus.PENDING_APPROVAL, {
      onLockAcquired: () => lockAcquired.resolve(),
    });

    const calculation = harness.service.calculatePayrollPeriod(user, 'period-1');
    await lockAcquired.promise;
    const approval = harness.service.transitionPayrollPeriod(user, 'period-1', 'APPROVED');

    await expect(calculation).rejects.toBeInstanceOf(ConflictException);
    await expect(approval).resolves.toEqual(expect.objectContaining({ status: PayrollPeriodStatus.APPROVED }));
    expect(harness.getStatus()).toBe(PayrollPeriodStatus.APPROVED);
    expect(harness.getLastTransaction()?.payrollRecord.deleteMany).not.toHaveBeenCalled();
  });

  it('serializes simultaneous calculations on the same payroll period', async () => {
    const firstCalculationStarted = deferred<void>();
    const continueFirstCalculation = deferred<void>();
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, {
      beforeEmployees: async () => {
        if (harness.getEmployeeQueryCount() === 1) {
          firstCalculationStarted.resolve();
          await continueFirstCalculation.promise;
        }
      },
    });

    const first = harness.service.calculatePayrollPeriod(user, 'period-1');
    await firstCalculationStarted.promise;
    const second = harness.service.calculatePayrollPeriod(user, 'period-1');
    continueFirstCalculation.resolve();
    await Promise.all([first, second]);

    expect(harness.getMaximumActiveLocks()).toBe(1);
    expect(harness.getStatus()).toBe(PayrollPeriodStatus.CALCULATED);
    expect(harness.getEmployeeQueryCount()).toBe(2);
  });

  it('rejects calculation after finalization without changing existing records', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.FINALIZED);

    await expect(harness.service.calculatePayrollPeriod(user, 'period-1'))
      .rejects.toBeInstanceOf(ConflictException);

    expect(harness.getStatus()).toBe(PayrollPeriodStatus.FINALIZED);
    expect(harness.getRecords()).toEqual([{ id: 'existing-record' }]);
  });

  it('rolls back record replacement and period status when record insertion fails', async () => {
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, { failCreateRecords: true });

    await expect(harness.service.calculatePayrollPeriod(user, 'period-1'))
      .rejects.toThrow('simulated record insert failure');

    expect(harness.getStatus()).toBe(PayrollPeriodStatus.DRAFT);
    expect(harness.getRecords()).toEqual([{ id: 'existing-record' }]);
  });

  it('returns standard payslips without detailed component breakdown on Professional', async () => {
    const record = { id: 'record-1', calculationDetails: { basePay: '1000.00', components: [{ code: 'HRA', type: 'EARNING', amount: '200.00' }] } };
    const prisma = {
      employeeProfile: { findFirst: jest.fn().mockResolvedValue({ id: 'employee-1' }) },
      payrollRecord: { findMany: jest.fn().mockResolvedValue([record]) },
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ entitlements: { detailedPayslips: false }, plan: { entitlements: { detailedPayslips: true } } }) },
    };
    const result = await new PayrollService(prisma as unknown as PrismaService).findMyPayrollRecords(user);
    expect(result[0]).toMatchObject({ id: 'record-1', payslipDetailLevel: 'STANDARD' });
    expect(result[0]).not.toHaveProperty('calculationDetails');
  });

  it('returns only persisted payroll components for Enterprise detailed payslips', async () => {
    const breakdown = { basePay: '1000.00', components: [{ code: 'HRA', type: 'EARNING', amount: '200.00' }] };
    const prisma = {
      employeeProfile: { findFirst: jest.fn().mockResolvedValue({ id: 'employee-1' }) },
      payrollRecord: { findMany: jest.fn().mockResolvedValue([{ id: 'record-1', calculationDetails: breakdown }]) },
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ entitlements: { detailedPayslips: true }, plan: { entitlements: {} } }) },
    };
    const result = await new PayrollService(prisma as unknown as PrismaService).findMyPayrollRecords(user);
    expect(result[0]).toMatchObject({ id: 'record-1', payslipDetailLevel: 'DETAILED', calculationDetails: breakdown });
  });

  it('converts an annual salary to the monthly payroll-engine base without altering the entered amount', async () => {
    let createdAssignment: Record<string, unknown> | undefined;
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'employee-1' }]),
      salaryStructure: { findFirst: jest.fn().mockResolvedValue({ id: 'structure-1' }) },
      employeeSalaryAssignment: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) => {
          createdAssignment = data;
          return Promise.resolve(data);
        }),
      },
      auditLog: { create: jest.fn().mockResolvedValue(undefined) },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const service = new PayrollService(prisma);

    await service.assignSalaryStructure(user, {
      employeeProfileId: 'employee-1',
      salaryStructureId: 'structure-1',
      effectiveFrom: '2026-01-01',
      salaryType: 'ANNUAL',
      salaryAmount: '120000',
      annualCtc: '150000',
    });

    expect(createdAssignment).toEqual(expect.objectContaining({
      effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      salaryType: 'ANNUAL',
      salaryAmount: new Prisma.Decimal('120000'),
      monthlyBaseSalaryOverride: new Prisma.Decimal('10000'),
      annualCtc: new Prisma.Decimal('150000'),
    }));
  });

  it('stores a date-only salary assignment as the selected calendar date', async () => {
    let createdAssignment: Record<string, unknown> | undefined;
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'employee-1' }]),
      salaryStructure: { findFirst: jest.fn().mockResolvedValue({ id: 'structure-1' }) },
      employeeSalaryAssignment: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) => { createdAssignment = data; return Promise.resolve(data); }),
      },
      auditLog: { create: jest.fn().mockResolvedValue(undefined) },
    };
    const service = new PayrollService({ $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)) } as unknown as PrismaService);
    await service.assignSalaryStructure(user, { employeeProfileId: 'employee-1', salaryStructureId: 'structure-1', effectiveFrom: '2026-12-20', salaryType: 'MONTHLY', salaryAmount: '10000' });
    expect(createdAssignment?.effectiveFrom).toEqual(new Date('2026-12-20T00:00:00.000Z'));
  });

  it('requires an explicit monthly equivalent for hourly payroll assignments', async () => {
    const prisma = { $transaction: jest.fn() } as unknown as PrismaService;
    const service = new PayrollService(prisma);

    await expect(service.assignSalaryStructure(user, {
      employeeProfileId: 'employee-1',
      salaryStructureId: 'structure-1',
      effectiveFrom: '2026-01-01',
      salaryType: 'HOURLY',
      salaryAmount: '50',
    })).rejects.toThrow('explicit monthly equivalent');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not expose payroll private details outside a manager reporting hierarchy', async () => {
    const privateDetails = { findUnique: jest.fn() };
    const prisma = {
      employeeProfile: {
        findFirst: jest.fn().mockResolvedValue({ id: 'manager-1' }),
        findMany: jest.fn()
          .mockResolvedValueOnce([{ id: 'report-1' }])
          .mockResolvedValueOnce([]),
      },
      employeePayrollPrivateDetails: privateDetails,
    } as unknown as PrismaService;
    const service = new PayrollService(prisma);
    const manager = { ...user, role: 'manager' };

    await expect(service.findEmployeePayrollPrivateDetails(manager, 'unrelated-employee'))
      .rejects.toThrow('Employee not found');
    expect(privateDetails.findUnique).not.toHaveBeenCalled();
  });

  it('denies HR access to employee bank and tax detail services even with payroll view permission', async () => {
    const prisma = { employeeProfile: { findFirst: jest.fn() }, employeePayrollPrivateDetails: { findUnique: jest.fn() } } as unknown as PrismaService;
    const service = new PayrollService(prisma);
    const hrUser = { ...user, role: 'hr_manager' };
    await expect(service.findEmployeePayrollPrivateDetails(hrUser, 'employee-1')).rejects.toThrow(/HR does not have access to private bank/i);
    await expect(service.getEmployeePayrollProfile(hrUser, 'employee-1')).rejects.toThrow(/HR does not have access to private payroll/i);
    expect(prisma.employeeProfile.findFirst).not.toHaveBeenCalled();
  });

  it('encrypts bank and tax details at rest and decrypts them only through the payroll service', async () => {
    const previousKey = process.env.FILE_STORAGE_ENCRYPTION_KEY;
    process.env.FILE_STORAGE_ENCRYPTION_KEY = 'c'.repeat(64);
    let encryptedDetails = '';
    const privateDetails = {
      findUnique: jest.fn().mockImplementation(async () => encryptedDetails ? { encryptedDetails } : null),
      upsert: jest.fn().mockImplementation(async ({ create, update }) => {
        encryptedDetails = create?.encryptedDetails ?? update.encryptedDetails;
        return { encryptedDetails };
      }),
    };
    const tx = {
      employeeProfile: { findFirst: jest.fn().mockResolvedValue({ id: 'employee-1' }) },
      employeePayrollPrivateDetails: privateDetails,
      auditLog: { create: jest.fn().mockResolvedValue(undefined) },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
      employeeProfile: { findFirst: jest.fn().mockResolvedValue({ id: 'employee-1' }) },
      employeePayrollPrivateDetails: privateDetails,
    } as unknown as PrismaService;
    const service = new PayrollService(prisma);
    try {
      await service.updateEmployeePayrollPrivateDetails(user, 'employee-1', {
        accountHolderName: 'Alex Doe',
        accountNumber: '1234567890',
        pan: 'ABCDE1234F',
      });

      expect(encryptedDetails).not.toContain('1234567890');
      await expect(service.findEmployeePayrollPrivateDetails(user, 'employee-1')).resolves.toEqual({
        accountHolderName: 'Alex Doe',
        accountNumber: '1234567890',
        pan: 'ABCDE1234F',
      });
      const approved = await service.updateEmployeePayrollPrivateDetails(user, 'employee-1', { taxDeclarationsStatus: 'APPROVED' });
      expect(approved).toMatchObject({ taxDeclarationsStatus: 'APPROVED', taxDeclarationsReviewedById: 'payroll-manager' });
      const employeeChange = await service.updateEmployeePayrollPrivateDetails({ ...user, role: 'employee' } as never, 'employee-1', { declared80C: '1000' });
      expect(employeeChange).toMatchObject({ declared80C: '1000', taxDeclarationsStatus: 'UNVERIFIED', taxDeclarationsReviewedById: null });
    } finally {
      if (previousKey === undefined) delete process.env.FILE_STORAGE_ENCRYPTION_KEY;
      else process.env.FILE_STORAGE_ENCRYPTION_KEY = previousKey;
    }
  });

  it('uses isolated synthetic versions in the real payroll calculation path and stores selected IDs and contribution metadata', async () => {
    const pfProfile = { state: 'TEST-UP', taxYear: '2024-test', pfApplicable: true, pfApplicabilityStatus: 'APPLICABLE', pfApplicabilityReason: 'synthetic fixture', esiApplicable: true, esiApplicabilityStatus: 'APPLICABLE', esiApplicabilityReason: 'synthetic fixture', professionTaxApplicable: true, professionTaxApplicabilityStatus: 'APPLICABLE', professionTaxApplicabilityReason: 'synthetic fixture', tdsApplicable: true, tdsApplicabilityStatus: 'APPLICABLE', tdsApplicabilityReason: 'synthetic fixture' };
    const mkRule = (id: string, scheme: string, rules: Record<string, unknown>) => ({ id, organizationId: 'org-1', scheme, jurisdiction: 'TEST-UP', sourceUrl: 'synthetic-test-fixture', classification: 'SYNTHETIC_TEST_ONLY', effectiveFrom: new Date('2024-02-01T00:00:00.000Z'), effectiveTo: new Date('2025-01-31T00:00:00.000Z'), verifiedAt: null, verifiedById: null, rules });
    const harness = createConcurrencyHarness(PayrollPeriodStatus.DRAFT, {
      statutoryProfile: pfProfile,
      syntheticPayrollTestOnly: true,
      statutoryRuleVersions: [
        mkRule('synthetic-pf', 'PF', { wageCap: 20000, employeeRate: 10, employerRate: 10, wageComponents: ['BASIC', 'DA'] }),
        mkRule('synthetic-esi', 'ESI', { grossEligibilityThreshold: 25000, employeeRate: 1, employerRate: 2 }),
        mkRule('synthetic-pt', 'PT', { slabs: [{ minimumGross: 0, maximumGross: 15000, amount: 0 }, { minimumGross: 15000.01, maximumGross: 25000, amount: 100 }, { minimumGross: 25000.01, maximumGross: null, amount: 200 }] }),
        mkRule('synthetic-tds', 'TDS', { flatRate: 5 }),
      ],
      salaryAssignments: [{ id: 'assignment-a', effectiveFrom: new Date('2024-02-01T00:00:00.000Z'), effectiveTo: null, monthlyBaseSalaryOverride: null, salaryStructure: { id: 'structure-a', name: 'Synthetic A', currency: 'INR', monthlyBaseSalary: new Prisma.Decimal('20000.00'), components: [{ amount: new Prisma.Decimal('5000'), salaryComponent: { code: 'DA', type: 'EARNING', calculation: 'FIXED' } }, { amount: new Prisma.Decimal('5000'), salaryComponent: { code: 'HRA', type: 'EARNING', calculation: 'FIXED' } }] } }],
    });
    const result = await harness.service.calculatePayrollPeriod(user, 'period-1');
    expect(result.recordCount).toBe(1);
    const record = harness.getRecords().at(-1)!;
    const details = record.calculationDetails as { statutory: { ruleVersions: Record<string, { id: string }>; employeeContributions: Record<string, number>; employerContributions: Record<string, number> } };
    expect(Object.values(details.statutory.ruleVersions).map((item) => item.id)).toEqual(['synthetic-pf', 'synthetic-esi', 'synthetic-pt', 'synthetic-tds']);
    expect(details.statutory.employeeContributions).toEqual({ PF: 2000, ESI: 0, PT: 200, TDS: 1500 });
    expect(details.statutory.employerContributions).toEqual({ PF: 2000, ESI: 0, PT: 0, TDS: 0 });
    expect(record.totalDeductions?.toString()).toBe('3700');
  });
});
