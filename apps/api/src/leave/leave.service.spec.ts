import { Test, TestingModule } from '@nestjs/testing';
import { LeaveService } from './leave.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { LeaveHalfDayPeriod, LeaveTransactionType, LeaveStatus, LeaveApprovalStatus, LeaveAccrualFrequency, LeaveDayCountingMode, Prisma } from '@prisma/client';

describe('LeaveService', () => {
  let service: LeaveService;
  let prisma: any;

  const user: any = { sub: 'user-1', email: 'employee@example.com', orgId: 'org-1', role: 'employee', permissions: [] };
  const employee: any = { id: 'emp-1', organizationId: 'org-1', userId: 'user-1', employeeId: 'E001', hireDate: new Date('2020-01-01T00:00:00Z'), employmentStatus: 'ACTIVE', profileDetails: null, user: { id: 'user-1', timeZone: 'UTC', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com' } };
  const otherEmployee: any = { id: 'emp-2', organizationId: 'org-1', userId: 'user-2', employeeId: 'E002', user: { id: 'user-2', timeZone: 'UTC', firstName: 'John', lastName: 'Smith', email: 'john@example.com' } };
  const leaveType: any = { id: 'lt-1', organizationId: 'org-1', code: 'AL', name: 'Annual Leave', paid: true, annualEntitlementDays: 20, carryForwardDays: 5, maxConsecutiveDays: null, advanceNoticeDays: 0, requiresDocument: false, isActive: true, deletedAt: null };
  const leavePolicy: any = { id: 'lp-1', organizationId: 'org-1', leaveTypeId: 'lt-1', effectiveFrom: new Date('2020-01-01T00:00:00Z'), annualEntitlementDays: 20, accrualFrequency: LeaveAccrualFrequency.NONE, monthlyAccrualPostingDay: null, annualAccrualMonth: null, annualAccrualDay: null, joinerProrationRule: 'NONE', exitProrationRule: 'NONE', prorationRounding: 'NEAREST', effectiveDateRule: 'ON_EFFECTIVE_DATE', carryForwardEligible: false, carryForwardCapDays: 0, carryForwardExpiryMonths: null, dayCountingMode: LeaveDayCountingMode.CALENDAR_DAYS, countWeekends: true, countWeeklyOffs: true, countHolidays: true, weeklyOffDays: [], partialDayAllowed: true };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg))),
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      organization: { findUnique: jest.fn().mockResolvedValue({ settings: { timezone: 'UTC' } }) },
      employeeProfile: {
        findFirst: jest.fn(async ({ where }: any) => {
          if (where?.id === 'emp-1' || where?.userId === 'user-1') return employee;
          if (where?.id === 'emp-2' || where?.userId === 'user-2') return otherEmployee;
          return null;
        }),
        findUnique: jest.fn().mockResolvedValue({ manager: { userId: 'mgr-1' } }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      department: { findFirst: jest.fn().mockResolvedValue({ id: 'dept-1' }) },
      departmentLeavePolicy: { findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn().mockResolvedValue({ id: 'policy-1' }), findUnique: jest.fn() },
      leavePolicy: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(({ where }: any) => Promise.resolve(where?.effectiveFrom?.gt ? null : leavePolicy)), create: jest.fn().mockResolvedValue(leavePolicy) },
      organizationHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      organizationMembership: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue({ userId: 'mgr-1' }) },
      leaveType: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      leaveBalance: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), upsert: jest.fn(), create: jest.fn(async ({ data }: any) => ({ id: 'allocated-balance', accruedDays: 0, adjustmentDays: 0, usedDays: 0, pendingDays: 0, carryForwardDays: 0, ...data })), updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn().mockResolvedValue({}) },
      leaveBalanceLedger: { create: jest.fn().mockResolvedValue({}) },
      leaveCarryForwardLot: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({ id: 'lot-1' }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      leaveApplicationConsumption: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      leaveApplication: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue({ id: 'app-1' }), update: jest.fn().mockResolvedValue({ id: 'app-1' }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      leaveApproval: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), update: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      attendanceRecord: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [LeaveService, { provide: PrismaService, useValue: prisma }, { provide: NotificationsService, useValue: { createForRecipients: jest.fn().mockResolvedValue(undefined) } }],
    }).compile();
    service = module.get<LeaveService>(LeaveService);
  });

  // ---- Leave types ----
  it('uses the configured India business date instead of the UTC date at midnight boundaries', async () => {
    prisma.organization.findUnique.mockResolvedValue({ settings: { companyCountry: 'India' } });
    jest.useFakeTimers().setSystemTime(new Date('2026-12-28T20:00:00.000Z'));
    try {
      await expect((service as any).todayForOrganization('org-1')).resolves.toEqual(new Date('2026-12-29T00:00:00.000Z'));
      expect(prisma.organization.findUnique).toHaveBeenCalledWith({ where: { id: 'org-1' }, select: { settings: true } });
    } finally { jest.useRealTimers(); }
  });
  it('keeps inactive leave types hidden from employees even if they request them', async () => {
    await service.listLeaveTypes(user, { activeOnly: false, includeInactive: true } as any);
    expect(prisma.leaveType.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId: 'org-1', deletedAt: null, isActive: true },
    }));
  });

  it('allows a leave type manager to inspect inactive types', async () => {
    await service.listLeaveTypes({ ...user, permissions: ['leave.manage.types'] }, { includeInactive: true } as any);
    expect(prisma.leaveType.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId: 'org-1', deletedAt: null },
    }));
  });

  it('creates a leave type and records an audit log', async () => {
    prisma.leaveType.create.mockResolvedValue({ id: 'lt-1', ...leaveType });
    await service.createLeaveType(user, { code: 'al', name: ' Annual Leave ', paid: true, annualEntitlementDays: 20 } as any);
    expect(prisma.leaveType.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ code: 'AL', name: 'Annual Leave', paid: true, annualEntitlementDays: 20, organizationId: 'org-1' }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'leave.type.create' }) }));
  });

  it('rejects duplicate leave type code', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    await expect(service.createLeaveType(user, { code: 'AL', name: 'Annual Leave' } as any)).rejects.toThrow('Leave type code already exists');
  });

  it('creates an explicit policy version without rewriting an earlier version', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    await service.createPolicyVersion({ ...user, permissions: ['leave.manage.types'] }, 'lt-1', { effectiveFrom: '2027-01-01', annualEntitlementDays: 18, accrualFrequency: LeaveAccrualFrequency.MONTHLY, monthlyAccrualPostingDay: 15, annualAccrualMonth: null, annualAccrualDay: null, joinerProrationRule: 'MONTHLY', exitProrationRule: 'DAILY', prorationRounding: 'NEAREST', effectiveDateRule: 'NEXT_MONTH', carryForwardEligible: true, carryForwardCapDays: 4, carryForwardExpiryMonths: 6, dayCountingMode: LeaveDayCountingMode.BUSINESS_DAYS, countWeekends: false, countWeeklyOffs: false, countHolidays: false, weeklyOffDays: [0, 6], partialDayAllowed: true });
    expect(prisma.leavePolicy.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', leaveTypeId: 'lt-1', annualEntitlementDays: 18, carryForwardExpiryMonths: 6, weeklyOffDays: [0, 6] }) }));
  });

  it('blocks an application when the organization has no effective policy', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leavePolicy.findFirst.mockResolvedValue(null);
    await expect(service.createApplication(user, { leaveTypeId: 'lt-1', startDate: '2027-01-10', endDate: '2027-01-10', reason: 'policy missing' } as any)).rejects.toThrow('Leave policy is not configured');
    expect(prisma.leaveApplication.create).not.toHaveBeenCalled();
  });

  it('rejects leave type delete when historical applications exist', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveApplication.count.mockResolvedValue(3);
    await expect(service.deleteLeaveType(user, 'lt-1')).rejects.toThrow('historical applications');
  });

  it('soft-deletes a leave type without historical applications', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveApplication.count.mockResolvedValue(0);
    prisma.leaveType.update.mockResolvedValue({ id: 'lt-1', isActive: false, deletedAt: new Date() });
    const result = await service.deleteLeaveType(user, 'lt-1');
    expect(result.deleted).toBe(true);
    expect(prisma.leaveType.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ isActive: false }) }));
  });

  it('deactivates a leave type without deleting it or changing existing history', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveType.update.mockResolvedValue({ ...leaveType, isActive: false });

    await expect(service.updateLeaveType({ ...user, permissions: ['leave.manage.types'] }, 'lt-1', { isActive: false })).resolves.toMatchObject({ id: 'lt-1', isActive: false });

    expect(prisma.leaveType.update).toHaveBeenCalledWith({ where: { id: 'lt-1' }, data: expect.objectContaining({ isActive: false }) });
    expect(prisma.leaveApplication.count).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'leave.type.update', entityId: 'lt-1' }) }));
  });

  it('updates department allocations while preserving used, pending, and adjustment days', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'emp-1' }]);
    prisma.leaveBalance.findUnique.mockResolvedValue({
      id: 'bal-1',
      entitlementDays: 10,
      adjustmentDays: 2,
      usedDays: 4,
      pendingDays: 1,
    });

    prisma.leaveBalance.update.mockResolvedValue({ id: 'bal-1' });
    prisma.departmentLeavePolicy.upsert.mockResolvedValue({
      id: 'policy-1',
      department: { id: 'dept-1', name: 'Engineering' },
      leaveType: { id: 'lt-1', name: 'Annual Leave', code: 'AL' },
    });

    await service.setDepartmentPolicy({ ...user, permissions: ['leave.manage.balances'] }, {
      departmentId: 'dept-1',
      leaveTypeId: 'lt-1',
      year: 2027,
      entitlementDays: 12,
    } as any);

    expect(prisma.leaveBalance.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'bal-1' },
      data: { entitlementDays: 12, availableDays: 10 },
    }));
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ transactionType: LeaveTransactionType.ENTITLEMENT, days: 2, balanceAfter: 10 }),
    }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'leave.department-policy.set', entityType: 'DepartmentLeavePolicy' }),
    }));
  });

  it('initializes the selected employee balance from their current department policy when viewed', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue({ ...employee, departmentId: 'dept-1' });
    prisma.departmentLeavePolicy.findMany.mockResolvedValue([{ leaveTypeId: 'lt-1' }]);
    prisma.departmentLeavePolicy.findUnique.mockResolvedValue({ entitlementDays: 15 });
    prisma.leaveBalance.findUnique.mockResolvedValue(null);
    prisma.leaveBalance.create.mockResolvedValue({ id: 'bal-policy', entitlementDays: 15, availableDays: 15 });

    await service.listBalances(user, { page: 1, pageSize: 20 } as any);

    expect(prisma.leaveBalance.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', entitlementDays: 15, availableDays: 15 }),
    }));
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ leaveBalanceId: 'bal-policy', transactionType: LeaveTransactionType.ENTITLEMENT }),
    }));
  });

  it('calculates report balances from tenant-scoped components and keeps pending separate from available: 20 entitlement - 4 used = 16', async () => {
    prisma.leaveBalance.findMany.mockResolvedValueOnce([{ id: 'bal-report', leavePolicyId: 'lp-1', leavePolicy, entitlementDays: 20, accruedDays: 0, adjustmentDays: 0, usedDays: 4, pendingDays: 2, carryForwardDays: 0, carryForwardExpiresAt: null, leaveType: { name: 'Annual' }, employeeProfile: { hireDate: new Date('2020-01-01Z') } }]);
    await expect(service.calculateBalanceSummaryForReport('org-1', { departmentId: 'dept-1' })).resolves.toMatchObject({ availableDays: 16, usedDays: 4, pendingDays: 2, annualEntitlementDays: 20, invalidBalances: 0, byLeaveType: [{ type: 'Annual', availableDays: 16 }] });
    expect(prisma.leaveBalance.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1', employeeProfile: expect.objectContaining({ departmentId: 'dept-1' }) }), take: 500, select: expect.objectContaining({ leavePolicy: { select: expect.objectContaining({ annualEntitlementDays: true, carryForwardEligible: true, dayCountingMode: true, joinerProrationRule: true }) }, employeeProfile: { select: { hireDate: true, profileDetails: { select: { exitDate: true } } } } }) }));
  });

  it('counts linked carry-forward lots once while preserving a separate legacy remainder', async () => {
    prisma.leaveBalance.findMany
      .mockResolvedValueOnce([{ id: 'bal-carry', leavePolicyId: 'lp-1', leavePolicy: { ...leavePolicy, annualEntitlementDays: 10 }, entitlementDays: 10, accruedDays: 0, adjustmentDays: 0, usedDays: 2, carryForwardConsumedDays: 2, pendingDays: 0, carryForwardDays: 5, carryForwardExpiresAt: null, leaveType: { name: 'Annual' }, employeeProfile: { hireDate: new Date('2020-01-01Z') } }])
      .mockResolvedValueOnce([{ id: 'bal-carry', reconciledAt: new Date('2026-01-01Z'), carryForwardLots: [{ id: 'lot-1', grantDays: 4, remainingDays: 2, expiresAt: new Date(Date.now() + 30 * 86_400_000) }], ledgerEntries: [], consumptions: [] }]);

    await expect(service.calculateBalanceSummaryForReport('org-1', { employeeProfileId: 'emp-1' })).resolves.toMatchObject({
      availableDays: 13,
      invalidBalances: 0,
      byLeaveType: [{ type: 'Annual', availableDays: 13 }],
    });
  });

  it('keeps active tracked carry-forward when a separate legacy remainder has expired', async () => {
    prisma.leaveBalance.findMany
      .mockResolvedValueOnce([{ id: 'bal-mixed-expiry', leavePolicyId: 'lp-1', leavePolicy: { ...leavePolicy, annualEntitlementDays: 10 }, entitlementDays: 10, accruedDays: 0, adjustmentDays: 0, usedDays: 0, carryForwardConsumedDays: 0, pendingDays: 0, carryForwardDays: 5, carryForwardExpiresAt: new Date('2026-01-01Z'), leaveType: { name: 'Annual' }, employeeProfile: { hireDate: new Date('2020-01-01Z') } }])
      .mockResolvedValueOnce([{ id: 'bal-mixed-expiry', reconciledAt: new Date('2026-01-01Z'), carryForwardLots: [{ id: 'lot-active', grantDays: 4, remainingDays: 2, expiresAt: new Date(Date.now() + 30 * 86_400_000) }], ledgerEntries: [], consumptions: [] }]);

    await expect(service.calculateBalanceSummaryForReport('org-1', { employeeProfileId: 'emp-1' })).resolves.toMatchObject({
      availableDays: 12,
      invalidBalances: 0,
      byLeaveType: [{ type: 'Annual', availableDays: 12 }],
    });
  });

  it('marks carry-forward source totals below their linked grants as unresolved', async () => {
    prisma.leaveBalance.findMany
      .mockResolvedValueOnce([{ id: 'bal-carry-bad', leavePolicyId: 'lp-1', leavePolicy: { ...leavePolicy, annualEntitlementDays: 10 }, entitlementDays: 10, accruedDays: 0, adjustmentDays: 0, usedDays: 0, carryForwardConsumedDays: 0, pendingDays: 0, carryForwardDays: 2, carryForwardExpiresAt: null, leaveType: { name: 'Annual' }, employeeProfile: { hireDate: new Date('2020-01-01Z') } }])
      .mockResolvedValueOnce([{ id: 'bal-carry-bad', reconciledAt: null, carryForwardLots: [{ id: 'lot-1', grantDays: 4, remainingDays: 4, expiresAt: new Date('2027-01-01Z') }], ledgerEntries: [], consumptions: [] }]);

    await expect(service.calculateBalanceSummaryForReport('org-1', { employeeProfileId: 'emp-1' })).resolves.toMatchObject({
      availableDays: 0,
      invalidBalances: 1,
      annualEntitlementDays: null,
    });
  });

  it('does not present an adjustment as annual leave entitlement in report summaries', async () => {
    prisma.leaveBalance.findMany.mockResolvedValueOnce([{ id: 'bal-adjustment', leavePolicyId: 'lp-1', leavePolicy, entitlementDays: 0, accruedDays: 0, adjustmentDays: 48, usedDays: 0, pendingDays: 0, carryForwardDays: 0, carryForwardExpiresAt: null, leaveType: { name: 'Annual' }, employeeProfile: { hireDate: new Date('2020-01-01Z') } }]);
    await expect(service.calculateBalanceSummaryForReport('org-1', { employeeProfileId: 'emp-1' })).resolves.toMatchObject({ availableDays: 48, annualEntitlementDays: 0, invalidBalances: 0 });
  });

  it('previews and reconciles a legacy opening balance explicitly: 12 policy entitlement + 3 opening - 2 used = 13 available, with pending separate', async () => {
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'legacy-bal', organizationId: 'org-1', leaveTypeId: 'lt-1', leavePolicyId: null, reconciledAt: null, periodStart: new Date('2026-01-01Z'), entitlementDays: 0, accruedDays: 0, adjustmentDays: 0, openingBalanceDays: 0, usedDays: 2, pendingDays: 1, carryForwardDays: 0, carryForwardExpiresAt: null, availableDays: 0, employeeProfile: { hireDate: new Date('2020-01-01Z') } });
    prisma.leavePolicy.findFirst.mockResolvedValue({ ...leavePolicy, id: 'lp-2026', effectiveFrom: new Date('2026-01-01Z'), annualEntitlementDays: 12 });
    const dto = { balanceId: 'legacy-bal', leavePolicyId: 'lp-2026', openingBalanceDays: 3 };
    await expect(service.previewBalanceReconciliation(user, dto as any)).resolves.toMatchObject({ calculation: { availableDays: 13, requestableDays: 12 } });
    await expect(service.reconcileBalance(user, dto as any)).resolves.toMatchObject({ balanceId: 'legacy-bal', calculation: { availableDays: 13, requestableDays: 12 } });
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'legacy-bal', organizationId: 'org-1', leavePolicyId: null, reconciledAt: null }, data: expect.objectContaining({ leavePolicyId: 'lp-2026', openingBalanceDays: 3, availableDays: 13, reconciledById: 'user-1' }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'leave.balance.reconcile', entityId: 'legacy-bal' }) }));
  });

  it('rejects a policy from another tenant and prevents duplicate reconciliation', async () => {
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'legacy-bal', organizationId: 'org-1', leaveTypeId: 'lt-1', leavePolicyId: 'lp-existing', reconciledAt: new Date(), periodStart: new Date('2026-01-01Z') });
    await expect(service.reconcileBalance(user, { balanceId: 'legacy-bal', leavePolicyId: 'lp-foreign', openingBalanceDays: 0 } as any)).rejects.toThrow('already been reconciled');
    expect(prisma.leavePolicy.findFirst).not.toHaveBeenCalled();
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'legacy-bal', organizationId: 'org-1', leaveTypeId: 'lt-1', leavePolicyId: null, reconciledAt: null, periodStart: new Date('2026-01-01Z') });
    prisma.leavePolicy.findFirst.mockResolvedValue(null);
    await expect(service.reconcileBalance(user, { balanceId: 'legacy-bal', leavePolicyId: 'lp-foreign', openingBalanceDays: 0 } as any)).rejects.toThrow('effective at the balance period start');
    expect(prisma.leaveBalance.updateMany).not.toHaveBeenCalled();
  });

  // ---- Leave applications ----
  it('submits a valid application and reserves request capacity without reducing confirmed available entitlement', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', leavePolicyId: 'lp-1', entitlementDays: 10, accruedDays: 0, adjustmentDays: 0, usedDays: 0, availableDays: 10, pendingDays: 0, carryForwardDays: 0 });
    prisma.leaveApplication.create.mockResolvedValue({ id: 'app-1' });

    const result = await service.createApplication(user, {
      leaveTypeId: 'lt-1',
      startDate: '2024-06-10',
      endDate: '2024-06-12',
      reason: 'vacation',
    } as any);

    expect(result.id).toBe('app-1');
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ availableDays: 10 }),
      data: expect.objectContaining({ pendingDays: { increment: 3 } }),
    }));
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ transactionType: LeaveTransactionType.USAGE_RESERVATION, days: 3 }),
    }));
    expect(prisma.leaveApproval.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ level: 1, approverId: 'mgr-1' }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'leave.application.create' }),
    }));
  });

  it('creates an application for an explicitly identified self profile', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', leavePolicyId: 'lp-1', entitlementDays: 10, accruedDays: 0, adjustmentDays: 0, usedDays: 0, availableDays: 10, pendingDays: 0 });
    await service.createApplication(user, {
      employeeId: 'emp-1',
      leaveTypeId: 'lt-1',
      startDate: '2024-06-10',
      endDate: '2024-06-10',
      reason: 'vacation',
    } as any);
    expect(prisma.leaveApplication.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ employeeProfileId: 'emp-1' }) }),
    );
  });

  it('allows unpaid leave without inventing a paid leave allocation', async () => {
    prisma.leaveType.findFirst.mockResolvedValue({ ...leaveType, paid: false });
    prisma.leaveApplication.create.mockResolvedValue({ id: 'lwp-1' });
    await service.createApplication(user, { leaveTypeId: 'lt-1', startDate: '2024-06-10', endDate: '2024-06-10', reason: 'unpaid leave' } as any);
    expect(prisma.leaveBalanceLedger.create).not.toHaveBeenCalled();
  });

  it('rejects leave dated before employee joining', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    await expect(service.createApplication(user, { leaveTypeId: 'lt-1', startDate: '2019-12-31', endDate: '2020-01-02', reason: 'vacation' } as any)).rejects.toThrow('before the employee joining date');
  });

  it('rejects an application that overlaps a pending or approved request', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveApplication.findFirst.mockResolvedValue({ id: 'existing-app' });
    await expect(service.createApplication(user, {
      leaveTypeId: 'lt-1', startDate: '2024-06-10', endDate: '2024-06-12', reason: 'vacation',
    } as any)).rejects.toThrow('overlaps an existing pending or approved leave application');
    expect(prisma.leaveApplication.create).not.toHaveBeenCalled();
  });

  it('denies application creation for another employee without an appropriate permission', async () => {
    const approver = { ...user, permissions: ['leave.approve'] };
    await expect(
      service.createApplication(approver, {
        employeeId: 'emp-2',
        leaveTypeId: 'lt-1',
        startDate: '2024-06-10',
        endDate: '2024-06-10',
        reason: 'vacation',
      } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.leaveApplication.create).not.toHaveBeenCalled();
  });

  it('rejects an end date before the start date', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    await expect(
      service.createApplication(user, { leaveTypeId: 'lt-1', startDate: '2024-06-12', endDate: '2024-06-10', reason: 'vacation' } as any),
    ).rejects.toThrow('End date must be on or after start date');
  });

  it('rejects half-day requests spanning multiple days', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    await expect(
      service.createApplication(user, {
        leaveTypeId: 'lt-1',
        startDate: '2024-06-10',
        endDate: '2024-06-12',
        halfDayPeriod: LeaveHalfDayPeriod.FIRST_HALF,
        reason: 'vacation',
      } as any),
    ).rejects.toThrow('Half-day requests must be for a single day');
  });

  it('rejects an application for an inactive leave type', async () => {
    prisma.leaveType.findFirst.mockResolvedValue({ ...leaveType, isActive: false });
    await expect(
      service.createApplication(user, { leaveTypeId: 'lt-1', startDate: '2024-06-10', endDate: '2024-06-10', reason: 'vacation' } as any),
    ).rejects.toThrow('Leave type is inactive');
  });

  it('rejects an application when available balance is insufficient', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', leavePolicyId: 'lp-1', entitlementDays: 1, accruedDays: 0, adjustmentDays: 0, usedDays: 0, availableDays: 1, pendingDays: 0 });
    await expect(
      service.createApplication(user, { leaveTypeId: 'lt-1', startDate: '2024-06-10', endDate: '2024-06-15', reason: 'vacation' } as any),
    ).rejects.toThrow('Insufficient leave balance');
  });

  it('initializes an allocation from the effective organization policy when no balance exists', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue(null);
    await service.createApplication(user, { leaveTypeId: 'lt-1', startDate: '2024-06-10', endDate: '2024-06-10', reason: 'vacation' } as any);
    expect(prisma.leaveBalance.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ leavePolicyId: 'lp-1', entitlementDays: 20 }) }));
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ pendingDays: { increment: 1 } }) }));
  });

  it('rejects an application when balance is in the wrong tenant', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(null);
    await expect(
      service.createApplication(user, { employeeId: 'other-emp', leaveTypeId: 'lt-1', startDate: '2024-06-10', endDate: '2024-06-10', reason: 'vacation' } as any),
    ).rejects.toThrow('Employee not found');
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'other-emp', organizationId: 'org-1', deletedAt: null } }),
    );
  });

  it('scopes employee application lists to self', async () => {
    await service.listApplications(user, { page: 1, pageSize: 20 } as any);
    expect(prisma.leaveApplication.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: 'org-1', employeeProfileId: 'emp-1' },
      }),
    );
    await expect(
      service.listApplications(user, { employeeId: 'emp-2', page: 1, pageSize: 20 } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('keeps application lists organization-wide for leave.approve', async () => {
    const approver = { ...user, permissions: ['leave.approve'] };
    await service.listApplications(approver, { page: 1, pageSize: 20 } as any);
    expect(prisma.leaveApplication.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: 'org-1' } }),
    );
    await service.listApplications(approver, { employeeId: 'emp-2', page: 1, pageSize: 20 } as any);
    expect(prisma.leaveApplication.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { organizationId: 'org-1', employeeProfileId: 'emp-2' } }),
    );
  });

  it('allows employees to read only their own application details', async () => {
    prisma.leaveApplication.findFirst.mockResolvedValue({
      id: 'app-1',
      organizationId: 'org-1',
    });
    await expect(service.getApplication(user, 'app-1')).resolves.toMatchObject({ id: 'app-1' });
    expect(prisma.leaveApplication.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 'app-1', organizationId: 'org-1', employeeProfile: { userId: 'user-1' } },
      }),
    );
    prisma.leaveApplication.findFirst.mockResolvedValue(null);
    await expect(service.getApplication(user, 'app-2')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('allows leave.approve to read another employee application', async () => {
    const approver = { ...user, permissions: ['leave.approve'] };
    prisma.leaveApplication.findFirst.mockResolvedValue({
      id: 'app-2',
      organizationId: 'org-1',
    });
    await expect(service.getApplication(approver, 'app-2')).resolves.toMatchObject({ id: 'app-2' });
    expect(prisma.leaveApplication.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: 'app-2', organizationId: 'org-1' } }),
    );
  });

  it('throws a conflict on concurrent balance modification', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', leavePolicyId: 'lp-1', entitlementDays: 10, accruedDays: 0, adjustmentDays: 0, usedDays: 0, availableDays: 10, pendingDays: 0 });
    prisma.leaveBalance.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.createApplication(user, { leaveTypeId: 'lt-1', startDate: '2024-06-10', endDate: '2024-06-10', reason: 'vacation' } as any),
    ).rejects.toThrow('Concurrent modification prevented');
  });

  // ---- Balances ----
  it('rejects balance adjustment for an employee in another tenant', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(null);
    await expect(
      service.adjustBalance(user, { employeeId: 'other-emp', leaveTypeId: 'lt-1', amount: 5, reason: 'manual' } as any),
    ).rejects.toThrow('Employee not found');
  });

  it('scopes employee balance reads to self', async () => {
    await service.listBalances(user, { page: 1, pageSize: 20 } as any);
    expect(prisma.leaveBalance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: 'org-1', employeeProfileId: 'emp-1' },
      }),
    );
    await service.getEmployeeBalances(user, 'emp-1');
    expect(prisma.leaveBalance.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { organizationId: 'org-1', employeeProfileId: 'emp-1' },
      }),
    );
    await expect(service.getEmployeeBalances(user, 'emp-2')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('keeps balance reads organization-wide for leave.manage.balances', async () => {
    const balanceManager = { ...user, permissions: ['leave.manage.balances'] };
    await service.listBalances(balanceManager, { page: 1, pageSize: 20 } as any);
    expect(prisma.leaveBalance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: 'org-1' } }),
    );
    await service.getEmployeeBalances(balanceManager, 'emp-2');
    expect(prisma.leaveBalance.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { organizationId: 'org-1', employeeProfileId: 'emp-2' } }),
    );
  });

  it('adjusts an employee balance and writes a ledger entry', async () => {
    const balance: any = { id: 'bal-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', entitlementDays: 10, accruedDays: 0, usedDays: 0, pendingDays: 0, carryForwardDays: 0, availableDays: 10, adjustmentDays: 0 };
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue(balance);
    const result = await service.adjustBalance(user, { employeeId: 'emp-1', leaveTypeId: 'lt-1', amount: -4, reason: 'correction' } as any);
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ transactionType: LeaveTransactionType.ADJUSTMENT, days: -4, balanceAfter: 6 }),
    }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'leave.balance.adjust' }) }));
    expect(result).toBe(balance);
  });

  it('records accrual in accruedDays instead of treating it as a manual adjustment', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 10, entitlementDays: 10, accruedDays: 0, adjustmentDays: 0 });
    await service.adjustBalance(user, { employeeId: 'emp-1', leaveTypeId: 'lt-1', amount: 1, reason: 'monthly accrual', transactionType: LeaveTransactionType.ACCRUAL } as any);
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ accruedDays: { increment: 1 }, availableDays: { increment: 1 } }) }));
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ transactionType: LeaveTransactionType.ACCRUAL, days: 1 }) }));
  });

  it('blocks carry-forward adjustments when the policy disables carry-forward', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', leavePolicyId: 'lp-1', carryForwardDays: 0, availableDays: 10, entitlementDays: 10, accruedDays: 0, usedDays: 0, pendingDays: 0, adjustmentDays: 0 });
    await expect(service.adjustBalance(user, { employeeId: 'emp-1', leaveTypeId: 'lt-1', amount: 5, reason: 'carry', transactionType: LeaveTransactionType.CARRY_FORWARD, sourceReference: 'carry-grant-test-1' } as any)).rejects.toThrow('Carry-forward is disabled');
  });

  it('does not manually expire a tracked carry-forward lot before its recorded lot expiry', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leavePolicy.findFirst.mockResolvedValue(leavePolicy);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', carryForwardDays: 4, carryForwardExpiresAt: new Date('2026-12-01T00:00:00Z'), availableDays: 14, entitlementDays: 10, accruedDays: 0, usedDays: 0, pendingDays: 0, adjustmentDays: 0 });
    prisma.leaveCarryForwardLot.findMany.mockResolvedValue([{ id: 'lot-1', grantDays: 4, remainingDays: 4, expiresAt: new Date('2027-06-01T00:00:00Z') }]);

    await expect(service.adjustBalance({ ...user, permissions: ['leave.manage.balances'] }, { employeeId: 'emp-1', leaveTypeId: 'lt-1', amount: -1, reason: 'manual expiry', transactionType: LeaveTransactionType.EXPIRY } as any)).rejects.toThrow('tracked cohorts expire from their recorded lot dates');
    expect(prisma.leaveBalance.updateMany).not.toHaveBeenCalled();
  });

  it('consumes multiple carry-forward cohorts earliest-expiring-first with tenant-scoped conditional updates', async () => {
    prisma.leaveCarryForwardLot.findMany.mockResolvedValue([
      { id: 'lot-soon', grantDays: 3, remainingDays: 2, expiresAt: new Date('2027-01-01T00:00:00Z') },
      { id: 'lot-later', grantDays: 5, remainingDays: 5, expiresAt: new Date('2027-06-01T00:00:00Z') },
    ]);
    await (service as any).consumeCarryForwardLots(prisma, 'org-1', 'bal-1', 4, new Date('2026-12-22T00:00:00Z'));
    expect(prisma.leaveCarryForwardLot.updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: expect.objectContaining({ id: 'lot-soon', organizationId: 'org-1' }), data: { remainingDays: { decrement: 2 } } }));
    expect(prisma.leaveCarryForwardLot.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: expect.objectContaining({ id: 'lot-later', organizationId: 'org-1' }), data: { remainingDays: { decrement: 2 } } }));
  });

  it('creates a tenant-scoped carry-forward cohort with its policy expiry and idempotency reference', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leavePolicy.findFirst.mockResolvedValue({ ...leavePolicy, carryForwardEligible: true, carryForwardCapDays: 8, carryForwardExpiryMonths: 6 });
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', carryForwardDays: 0, availableDays: 10, entitlementDays: 10, accruedDays: 0, usedDays: 0, pendingDays: 0, adjustmentDays: 0 });
    await service.adjustBalance({ ...user, permissions: ['leave.manage.balances'] }, { employeeId: 'emp-1', leaveTypeId: 'lt-1', amount: 4, reason: 'approved annual carry-forward', transactionType: LeaveTransactionType.CARRY_FORWARD, sourceReference: 'CF-2026-E001' } as any);
    expect(prisma.leaveCarryForwardLot.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', leaveBalanceId: 'bal-1', grantDays: 4, remainingDays: 4, sourceReference: 'CF-2026-E001' }) }));
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ carryForwardDays: { increment: 4 }, availableDays: { increment: 4 } }) }));
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  });

  it('rejects a duplicate carry-forward grant reference without reporting a successful retry', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leavePolicy.findFirst.mockResolvedValue({ ...leavePolicy, carryForwardEligible: true, carryForwardCapDays: 8, carryForwardExpiryMonths: 6 });
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', carryForwardDays: 0, availableDays: 10, entitlementDays: 10, accruedDays: 0, usedDays: 0, pendingDays: 0, adjustmentDays: 0 });
    prisma.leaveCarryForwardLot.create.mockRejectedValueOnce({ code: 'P2002' });

    await expect(service.adjustBalance({ ...user, permissions: ['leave.manage.balances'] }, { employeeId: 'emp-1', leaveTypeId: 'lt-1', amount: 4, reason: 'approved annual carry-forward', transactionType: LeaveTransactionType.CARRY_FORWARD, sourceReference: 'CF-2026-E001' } as any)).rejects.toThrow('already been used');
    expect(prisma.leaveCarryForwardLot.create).toHaveBeenCalledTimes(1);
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'bal-1', organizationId: 'org-1' }) }));
  });

  it('does not consume expired cohorts and blocks a concurrent lot update', async () => {
    prisma.leaveCarryForwardLot.findMany.mockResolvedValue([{ id: 'expired', grantDays: 4, remainingDays: 4, expiresAt: new Date('2026-12-01T00:00:00Z') }]);
    await (service as any).consumeCarryForwardLots(prisma, 'org-1', 'bal-1', 2, new Date('2026-12-22T00:00:00Z'));
    expect(prisma.leaveCarryForwardLot.updateMany).not.toHaveBeenCalled();
    prisma.leaveCarryForwardLot.findMany.mockResolvedValue([{ id: 'lot', grantDays: 4, remainingDays: 4, expiresAt: new Date('2027-01-01T00:00:00Z') }]);
    prisma.leaveCarryForwardLot.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect((service as any).consumeCarryForwardLots(prisma, 'org-1', 'bal-1', 2, new Date('2026-12-22T00:00:00Z'))).rejects.toThrow('changed concurrently');
  });

  it('creates a current-year allocation from an explicit positive admin adjustment when no balance exists', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue(null);
    prisma.leaveBalance.upsert.mockImplementation(async ({ create }: any) => ({ id: 'bal-new', ...create, availableDays: create.availableDays }));
    const result = await service.adjustBalance({ ...user, permissions: ['leave.manage.balances'] }, { employeeId: 'emp-1', leaveTypeId: 'lt-1', amount: 12, reason: 'Initial allocation per approved HR policy' } as any);
    expect(prisma.leaveBalance.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ entitlementDays: 0, adjustmentDays: 12, availableDays: 12 }) }));
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ leaveBalanceId: 'bal-new', days: 12, balanceAfter: 12 }) }));
    expect(result.id).toBe('bal-new');
  });

  it('rejects a negative adjustment that would overdraw the balance', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', entitlementDays: 2, accruedDays: 0, usedDays: 0, pendingDays: 0, carryForwardDays: 0, availableDays: 2, adjustmentDays: 0 });
    await expect(
      service.adjustBalance(user, { employeeId: 'emp-1', leaveTypeId: 'lt-1', amount: -5, reason: 'correction' } as any),
    ).rejects.toThrow('Insufficient available balance for adjustment');
  });
  // ---- Phase 5C approvals ----
  it('approves a pending application and finalizes balance and attendance', async () => {
    const approval: any = { id: 'appr-1', approverId: 'user-1', status: LeaveApprovalStatus.PENDING, level: 1 };
    const application: any = { id: 'app-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', startDate: new Date('2024-06-10T00:00:00Z'), endDate: new Date('2024-06-10T00:00:00Z'), halfDayPeriod: LeaveHalfDayPeriod.FULL_DAY, daysRequested: 1, status: LeaveStatus.PENDING, approvals: [approval], employeeProfile: { userId: 'applicant-1' } };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    prisma.leaveApproval.updateMany.mockResolvedValue({ count: 1 });
    prisma.leaveApplication.update.mockResolvedValue({ id: 'app-1', status: LeaveStatus.APPROVED });
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 9, pendingDays: 1, usedDays: 0 });
    prisma.leaveApplication.findFirst
      .mockResolvedValueOnce(application)
      .mockResolvedValueOnce({ id: 'app-1', status: LeaveStatus.APPROVED });

    const result = await service.approveApplication(user, 'app-1', 'ok');
    expect(result.status).toBe(LeaveStatus.APPROVED);
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalled();
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ transactionType: LeaveTransactionType.USAGE_CONFIRMATION }) }));
    expect(prisma.attendanceRecord.create).toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  });

  it('records a hand-calculated approval allocation: 2 + 3 FIFO carry days, then 1 base day for a 6-day request', async () => {
    const application: any = { id: 'app-ledger', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', startDate: new Date('2026-12-22Z'), endDate: new Date('2026-12-27Z'), daysRequested: 6, status: LeaveStatus.PENDING, approvals: [{ id: 'appr-1', approverId: user.sub, status: LeaveApprovalStatus.PENDING, level: 1 }], employeeProfile: { userId: 'employee-9' }, leaveType: { paid: true } };
    prisma.leaveApplication.findFirst.mockResolvedValueOnce(application).mockResolvedValueOnce({ id: application.id, status: LeaveStatus.APPROVED });
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', pendingDays: 6, usedDays: 2 });
    prisma.leaveCarryForwardLot.findMany.mockResolvedValue([
      { id: 'lot-soon', grantDays: 2, remainingDays: 2, expiresAt: new Date(Date.now() + 30 * 86_400_000) },
      { id: 'lot-later', grantDays: 3, remainingDays: 3, expiresAt: new Date(Date.now() + 180 * 86_400_000) },
    ]);

    await service.approveApplication(user, application.id);

    expect(prisma.leaveApplicationConsumption.create).toHaveBeenCalledTimes(3);
    expect(prisma.leaveApplicationConsumption.create).toHaveBeenNthCalledWith(1, expect.objectContaining({ data: expect.objectContaining({ type: 'CARRY_FORWARD', carryForwardLotId: 'lot-soon', days: 2, allocationKey: 'LOT:lot-soon' }) }));
    expect(prisma.leaveApplicationConsumption.create).toHaveBeenNthCalledWith(2, expect.objectContaining({ data: expect.objectContaining({ type: 'CARRY_FORWARD', carryForwardLotId: 'lot-later', days: 3, allocationKey: 'LOT:lot-later' }) }));
    expect(prisma.leaveApplicationConsumption.create).toHaveBeenNthCalledWith(3, expect.objectContaining({ data: expect.objectContaining({ type: 'BASE_BALANCE', days: 1, allocationKey: 'BASE' }) }));
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ pendingDays: { decrement: 6 }, usedDays: { increment: 6 }, carryForwardConsumedDays: { increment: 5 } }) }));
  });

  it('does not approve a pending request when concurrent reservations already exceed confirmed entitlement', async () => {
    const application = { id: 'app-overreserved', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', leavePolicy, startDate: new Date('2026-12-22Z'), endDate: new Date('2026-12-23Z'), daysRequested: 2, status: LeaveStatus.PENDING, approvals: [{ id: 'appr-1', approverId: user.sub, status: LeaveApprovalStatus.PENDING, level: 1 }], employeeProfile: { userId: 'employee-9', hireDate: employee.hireDate, profileDetails: { exitDate: null } }, leaveType: { paid: true } };
    prisma.leaveApplication.findFirst.mockResolvedValueOnce(application);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-overreserved', leavePolicyId: 'lp-1', entitlementDays: 8, accruedDays: 0, adjustmentDays: 0, openingBalanceDays: 0, carryForwardDays: 0, carryForwardConsumedDays: 0, availableDays: 8, pendingDays: 12, usedDays: 0 });

    await expect(service.approveApplication(user, application.id)).rejects.toThrow('pending requests are reserved');

    expect(prisma.leaveBalance.updateMany).not.toHaveBeenCalled();
    expect(prisma.leaveApplicationConsumption.create).not.toHaveBeenCalled();
  });

  it('rejects an application and releases reserved balance', async () => {
    const approval: any = { id: 'appr-1', approverId: 'user-1', status: LeaveApprovalStatus.PENDING, level: 1 };
    const application: any = { id: 'app-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', leavePolicy, startDate: new Date('2024-06-10T00:00:00Z'), endDate: new Date('2024-06-10T00:00:00Z'), halfDayPeriod: LeaveHalfDayPeriod.FULL_DAY, daysRequested: 1, status: LeaveStatus.PENDING, approvals: [approval], employeeProfile: { ...employee, userId: 'applicant-1' }, leaveType: { paid: true } };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    prisma.leaveApproval.updateMany.mockResolvedValue({ count: 1 });
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', leavePolicyId: 'lp-1', availableDays: 1, pendingDays: 2, usedDays: 19, entitlementDays: 20, accruedDays: 0, adjustmentDays: 0, openingBalanceDays: 0, carryForwardDays: 0, carryForwardConsumedDays: 0 });
    prisma.leaveApplication.findFirst.mockResolvedValueOnce(application).mockResolvedValueOnce({ id: 'app-1', status: LeaveStatus.REJECTED });

    const result = await service.rejectApplication(user, 'app-1', 'no');
    expect(result.status).toBe(LeaveStatus.REJECTED);
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ pendingDays: { decrement: 1 }, availableDays: 1 }) }));
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ transactionType: LeaveTransactionType.USAGE_RELEASE }) }));
  });

  it('prevents duplicate approval', async () => {
    const approval: any = { id: 'appr-1', approverId: 'user-1', status: LeaveApprovalStatus.PENDING, level: 1 };
    const application: any = { id: 'app-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', startDate: new Date('2024-06-10T00:00:00Z'), endDate: new Date('2024-06-10T00:00:00Z'), halfDayPeriod: LeaveHalfDayPeriod.FULL_DAY, daysRequested: 1, status: LeaveStatus.PENDING, approvals: [approval] };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    prisma.leaveApproval.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.approveApplication(user, 'app-1')).rejects.toThrow('Approval already processed');
  });

  it('prevents unauthorized approval', async () => {
    const application: any = { id: 'app-1', organizationId: 'org-1', status: LeaveStatus.PENDING, approvals: [] };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    await expect(service.approveApplication(user, 'app-1')).rejects.toThrow('not an approver');
  });

  it('prevents an applicant from approving or rejecting their own request', async () => {
    const application: any = { id: 'app-1', organizationId: 'org-1', status: LeaveStatus.PENDING, employeeProfile: { userId: user.sub }, approvals: [{ id: 'appr-1', approverId: user.sub, status: LeaveApprovalStatus.PENDING, level: 1 }] };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    await expect(service.approveApplication(user, 'app-1')).rejects.toThrow('own leave request');
    await expect(service.rejectApplication(user, 'app-1', 'reason')).rejects.toThrow('own leave request');
    expect(prisma.leaveApproval.updateMany).not.toHaveBeenCalled();
  });

  it('cancels a pending application and releases balance', async () => {
    const application: any = { id: 'app-1', organizationId: 'org-1', employeeProfileId: 'emp-1', employeeProfile: { userId: 'user-1' }, leaveTypeId: 'lt-1', startDate: new Date('2024-06-10T00:00:00Z'), endDate: new Date('2024-06-10T00:00:00Z'), daysRequested: 1, status: LeaveStatus.PENDING };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 9, pendingDays: 1, usedDays: 0 });
    prisma.leaveApplication.findFirst.mockResolvedValueOnce(application).mockResolvedValueOnce({ id: 'app-1', status: LeaveStatus.CANCELLED });
    const result = await service.cancelApplication(user, 'app-1', 'changed mind');
    expect(result.status).toBe(LeaveStatus.CANCELLED);
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalled();
  });

  it('denies non-owner cancellation without leave.cancel', async () => {
    prisma.leaveApplication.findFirst.mockResolvedValue({
      id: 'app-2',
      organizationId: 'org-1',
      employeeProfileId: 'emp-2',
      employeeProfile: { userId: 'user-2' },
      status: LeaveStatus.PENDING,
    });
    await expect(service.cancelApplication(user, 'app-2')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.leaveBalance.update).not.toHaveBeenCalled();
  });

  it('does not treat leave.approve or leave.manage.balances as cancellation authority', async () => {
    const approver = { ...user, permissions: ['leave.approve'] };
    prisma.leaveApplication.findFirst.mockResolvedValue({
      id: 'app-2',
      organizationId: 'org-1',
      employeeProfileId: 'emp-2',
      employeeProfile: { userId: 'user-2' },
      status: LeaveStatus.PENDING,
    });
    await expect(service.cancelApplication(approver, 'app-2')).rejects.toBeInstanceOf(ForbiddenException);

    const balanceManager = { ...user, permissions: ['leave.manage.balances'] };
    await expect(service.cancelApplication(balanceManager, 'app-2')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.leaveBalance.update).not.toHaveBeenCalled();
  });

  it('allows leave.cancel to cancel another employee application', async () => {
    const cancelManager = { ...user, permissions: ['leave.cancel'] };
    const application: any = {
      id: 'app-2',
      organizationId: 'org-1',
      employeeProfileId: 'emp-2',
      employeeProfile: { userId: 'user-2' },
      leaveTypeId: 'lt-1',
      startDate: new Date('2024-06-10T00:00:00Z'),
      endDate: new Date('2024-06-10T00:00:00Z'),
      daysRequested: 1,
      status: LeaveStatus.PENDING,
    };
    prisma.leaveApplication.findFirst
      .mockResolvedValueOnce(application)
      .mockResolvedValueOnce({ id: 'app-2', status: LeaveStatus.CANCELLED });
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 9, pendingDays: 1 });
    await service.cancelApplication(cancelManager, 'app-2');
    expect(prisma.leaveApplication.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'app-2', organizationId: 'org-1', status: LeaveStatus.PENDING }, data: expect.objectContaining({ status: LeaveStatus.CANCELLED }) }));
  });

  it('cancels an approved application and removes system attendance', async () => {
    const application: any = { id: 'app-1', organizationId: 'org-1', employeeProfileId: 'emp-1', employeeProfile: { userId: 'user-1' }, leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', startDate: new Date('2024-06-10T00:00:00Z'), endDate: new Date('2024-06-10T00:00:00Z'), daysRequested: 1, status: LeaveStatus.APPROVED, halfDayPeriod: LeaveHalfDayPeriod.FULL_DAY };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 9, pendingDays: 0, usedDays: 1 });
    prisma.leaveApplicationConsumption.findMany.mockResolvedValue([{ id: 'cons-base', organizationId: 'org-1', leaveApplicationId: 'app-1', leaveBalanceId: 'bal-1', employeeProfileId: 'emp-1', leavePolicyId: 'lp-1', type: 'BASE_BALANCE', carryForwardLotId: null, days: 1, restoredAt: null }]);
    prisma.leaveApplication.findFirst.mockResolvedValueOnce(application).mockResolvedValueOnce({ id: 'app-1', status: LeaveStatus.CANCELLED });
    const result = await service.cancelApplication(user, 'app-1');
    expect(result.status).toBe(LeaveStatus.CANCELLED);
    expect(prisma.attendanceRecord.deleteMany).toHaveBeenCalled();
    expect(prisma.leaveApplicationConsumption.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-1', leaveApplicationId: 'app-1', restoredAt: null } }));
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'bal-1', usedDays: { gte: 1 } }), data: expect.objectContaining({ usedDays: { decrement: 1 }, availableDays: { increment: 1 } }) }));
  });

  it('restores exact fractional allocations and leaves an expired cohort unavailable: base .25 + active .25 + expired .50 = 1 day', async () => {
    const application: any = { id: 'app-restore', organizationId: 'org-1', employeeProfileId: 'emp-1', employeeProfile: { userId: user.sub }, leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', startDate: new Date('2026-10-01Z'), endDate: new Date('2026-10-02Z'), daysRequested: 1, status: LeaveStatus.APPROVED, halfDayPeriod: LeaveHalfDayPeriod.FULL_DAY };
    prisma.leaveApplication.findFirst.mockResolvedValueOnce(application).mockResolvedValueOnce({ id: application.id, status: LeaveStatus.CANCELLED });
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 0, pendingDays: 0, usedDays: 1, carryForwardConsumedDays: 0.75 });
    prisma.leaveApplicationConsumption.findMany.mockResolvedValue([
      { id: 'base', leaveBalanceId: 'bal-1', employeeProfileId: 'emp-1', leavePolicyId: 'lp-1', type: 'BASE_BALANCE', carryForwardLotId: null, days: 0.25 },
      { id: 'active', leaveBalanceId: 'bal-1', employeeProfileId: 'emp-1', leavePolicyId: 'lp-1', type: 'CARRY_FORWARD', carryForwardLotId: 'lot-active', days: 0.25 },
      { id: 'expired', leaveBalanceId: 'bal-1', employeeProfileId: 'emp-1', leavePolicyId: 'lp-1', type: 'CARRY_FORWARD', carryForwardLotId: 'lot-expired', days: 0.5 },
    ]);
    prisma.leaveCarryForwardLot.findFirst.mockImplementation(async ({ where }: any) => where.id === 'lot-active'
      ? { id: 'lot-active', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveBalanceId: 'bal-1', leavePolicyId: 'lp-1', grantDays: 2, remainingDays: 1, expiresAt: new Date(Date.now() + 30 * 86_400_000) }
      : { id: 'lot-expired', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveBalanceId: 'bal-1', leavePolicyId: 'lp-1', grantDays: 2, remainingDays: 0.5, expiresAt: new Date(Date.now() - 30 * 86_400_000) });
    prisma.leaveApplicationConsumption.updateMany.mockResolvedValueOnce({ count: 3 });

    await service.cancelApplication(user, application.id);

    expect(prisma.leaveCarryForwardLot.updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: expect.objectContaining({ id: 'lot-active', organizationId: 'org-1', remainingDays: { lte: 1.75 } }), data: { remainingDays: { increment: 0.25 } } }));
    expect(prisma.leaveCarryForwardLot.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: expect.objectContaining({ id: 'lot-expired' }), data: { remainingDays: { increment: 0.5 } } }));
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { usedDays: { decrement: 1 }, carryForwardConsumedDays: { decrement: 0.75 }, availableDays: { increment: 0.5 } } }));
    expect(prisma.leaveApplicationConsumption.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-1', leaveApplicationId: application.id, restoredAt: null } }));
  });

  it('blocks legacy approved leave without an allocation ledger instead of guessing a cohort', async () => {
    const application: any = { id: 'legacy-approved', organizationId: 'org-1', employeeProfileId: 'emp-1', employeeProfile: { userId: user.sub }, leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', startDate: new Date('2024-01-01Z'), daysRequested: 2, status: LeaveStatus.APPROVED, leaveType: { paid: true } };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', usedDays: 2, carryForwardConsumedDays: 1 });
    prisma.leaveApplicationConsumption.findMany.mockResolvedValue([]);

    await expect(service.cancelApplication(user, application.id)).rejects.toThrow('predates consumption tracking');
    expect(prisma.leaveCarryForwardLot.updateMany).not.toHaveBeenCalled();
    expect(prisma.leaveBalance.updateMany).not.toHaveBeenCalled();
  });

  it('prevents a concurrent cancellation from restoring allocations twice', async () => {
    prisma.leaveApplication.findFirst.mockResolvedValue({ id: 'app-race', organizationId: 'org-1', employeeProfileId: 'emp-1', employeeProfile: { userId: user.sub }, status: LeaveStatus.APPROVED, daysRequested: 1, leaveType: { paid: true } });
    prisma.leaveApplication.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.cancelApplication(user, 'app-race')).rejects.toThrow('already changed');
    expect(prisma.leaveApplicationConsumption.findMany).not.toHaveBeenCalled();
  });

  it('rejects repeated cancellation after the first reversal has committed', async () => {
    prisma.leaveApplication.findFirst.mockResolvedValue({ id: 'app-repeat', organizationId: 'org-1', status: LeaveStatus.CANCELLED, employeeProfile: { userId: user.sub } });
    await expect(service.cancelApplication(user, 'app-repeat')).rejects.toThrow('already cancelled');
    expect(prisma.leaveApplication.updateMany).not.toHaveBeenCalled();
    expect(prisma.leaveApplicationConsumption.findMany).not.toHaveBeenCalled();
  });

  it('does not read or restore a foreign-tenant application or cohort', async () => {
    prisma.leaveApplication.findFirst.mockResolvedValue(null);
    await expect(service.cancelApplication({ ...user, orgId: 'org-1' }, 'tenant-b-application')).rejects.toThrow('not found');
    expect(prisma.leaveApplication.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'tenant-b-application', organizationId: 'org-1' } }));
    expect(prisma.leaveApplicationConsumption.findMany).not.toHaveBeenCalled();
    expect(prisma.leaveCarryForwardLot.updateMany).not.toHaveBeenCalled();
  });

  it('fails safely midway through cohort restoration before changing the balance; the database transaction rolls back earlier staged writes', async () => {
    const application: any = { id: 'app-rollback', organizationId: 'org-1', employeeProfileId: 'emp-1', employeeProfile: { userId: user.sub }, leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', startDate: new Date('2026-10-01Z'), daysRequested: 1, status: LeaveStatus.APPROVED, leaveType: { paid: true } };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', usedDays: 1, carryForwardConsumedDays: 1 });
    prisma.leaveApplicationConsumption.findMany.mockResolvedValue([
      { id: 'c1', leaveBalanceId: 'bal-1', employeeProfileId: 'emp-1', leavePolicyId: 'lp-1', type: 'CARRY_FORWARD', carryForwardLotId: 'lot-1', days: 0.5 },
      { id: 'c2', leaveBalanceId: 'bal-1', employeeProfileId: 'emp-1', leavePolicyId: 'lp-1', type: 'CARRY_FORWARD', carryForwardLotId: 'lot-2', days: 0.5 },
    ]);
    prisma.leaveCarryForwardLot.findFirst.mockImplementation(async ({ where }: any) => ({ id: where.id, organizationId: 'org-1', employeeProfileId: 'emp-1', leaveBalanceId: 'bal-1', leavePolicyId: 'lp-1', grantDays: 1, remainingDays: where.id === 'lot-1' ? 0.5 : 0.75, expiresAt: new Date('2027-01-01Z') }));
    prisma.leaveApplicationConsumption.updateMany.mockResolvedValueOnce({ count: 2 });
    prisma.leaveCarryForwardLot.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(service.cancelApplication(user, application.id)).rejects.toThrow('cannot be restored');
    expect(prisma.leaveBalance.updateMany).not.toHaveBeenCalled();
  });

  it('supports multi-level approval without finalizing on first level', async () => {
    const first: any = { id: 'appr-1', approverId: 'user-1', status: LeaveApprovalStatus.PENDING, level: 1 };
    const second: any = { id: 'appr-2', approverId: 'mgr-2', status: LeaveApprovalStatus.PENDING, level: 2 };
    const application: any = { id: 'app-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', startDate: new Date('2024-06-10T00:00:00Z'), endDate: new Date('2024-06-10T00:00:00Z'), halfDayPeriod: LeaveHalfDayPeriod.FULL_DAY, daysRequested: 1, status: LeaveStatus.PENDING, approvals: [first, second] };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    prisma.leaveApproval.updateMany.mockResolvedValue({ count: 1 });
    prisma.leaveApplication.findFirst.mockResolvedValueOnce(application).mockResolvedValueOnce({ id: 'app-1', status: LeaveStatus.PENDING });
    const result = await service.approveApplication(user, 'app-1');
    expect(result.status).toBe(LeaveStatus.PENDING);
    expect(prisma.leaveBalance.update).not.toHaveBeenCalled();
  });

  it('returns pending approvals for the approver', async () => {
    prisma.leaveApproval.findMany.mockResolvedValue([{ id: 'appr-1', leaveApplication: { id: 'app-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', startDate: new Date('2026-12-21T00:00:00Z'), leavePolicy, leaveType: { paid: true }, employeeProfile: { hireDate: employee.hireDate } } }]);
    const result = await service.listPendingApprovals(user);
    expect(result).toHaveLength(1);
    expect(result[0]?.leaveApplication.balance).toMatchObject({ balanceValid: false, balanceIssue: 'No balance is allocated for this employee and leave type.' });
    expect(prisma.leaveBalance.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1' }) }));
  });

  it('returns a policy-linked balance and source diagnostic to leave approvers', async () => {
    prisma.leaveApproval.findMany.mockResolvedValue([{ id: 'appr-1', leaveApplication: { id: 'app-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', startDate: new Date('2026-12-21T00:00:00Z'), leavePolicy, leaveType: { paid: true }, employeeProfile: { hireDate: employee.hireDate, profileDetails: null } } }]);
    prisma.leaveBalance.findMany.mockResolvedValue([{ id: 'bal-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', leavePolicyId: 'lp-1', periodStart: new Date('2026-01-01Z'), periodEnd: new Date('2026-12-31Z'), entitlementDays: 10, openingBalanceDays: 0, accruedDays: 0, adjustmentDays: 0, usedDays: 2, pendingDays: 2, carryForwardDays: 0, carryForwardConsumedDays: 0, carryForwardExpiresAt: null, reconciledAt: null, carryForwardLots: [], ledgerEntries: [], consumptions: [], availableDays: 8 }]);

    const result = await service.listPendingApprovals(user);
    expect(result[0]?.leaveApplication.balance).toMatchObject({ balanceValid: true, availableDays: 8, requestableDays: 6, reconciliationDiagnostic: { formula: expect.stringContaining('requestable'), sourceRecordIds: { policy: ['lp-1'] } } });
  });

});
