import { Test, TestingModule } from '@nestjs/testing';
import { LeaveService } from './leave.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { LeaveHalfDayPeriod, LeaveTransactionType, LeaveStatus, LeaveApprovalStatus } from '@prisma/client';

describe('LeaveService', () => {
  let service: LeaveService;
  let prisma: any;

  const user: any = { sub: 'user-1', email: 'employee@example.com', orgId: 'org-1', role: 'employee', permissions: [] };
  const employee: any = { id: 'emp-1', organizationId: 'org-1', userId: 'user-1', employeeId: 'E001', user: { id: 'user-1', timeZone: 'UTC', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com' } };
  const otherEmployee: any = { id: 'emp-2', organizationId: 'org-1', userId: 'user-2', employeeId: 'E002', user: { id: 'user-2', timeZone: 'UTC', firstName: 'John', lastName: 'Smith', email: 'john@example.com' } };
  const leaveType: any = { id: 'lt-1', organizationId: 'org-1', code: 'AL', name: 'Annual Leave', paid: true, annualEntitlementDays: 20, carryForwardDays: 5, maxConsecutiveDays: null, advanceNoticeDays: 0, requiresDocument: false, isActive: true, deletedAt: null };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg))),
      auditLog: { create: jest.fn().mockResolvedValue({}) },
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
      organizationMembership: { findMany: jest.fn().mockResolvedValue([]) },
      leaveType: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      leaveBalance: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn().mockResolvedValue(0), upsert: jest.fn(), create: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn().mockResolvedValue({}) },
      leaveBalanceLedger: { create: jest.fn().mockResolvedValue({}) },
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
      data: { entitlementDays: 12, availableDays: 9 },
    }));
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ transactionType: LeaveTransactionType.ENTITLEMENT, days: 2, balanceAfter: 9 }),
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

  // ---- Leave applications ----
  it('submits a valid application and reserves balance atomically', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 10, pendingDays: 0 });
    prisma.leaveApplication.create.mockResolvedValue({ id: 'app-1' });

    const result = await service.createApplication(user, {
      leaveTypeId: 'lt-1',
      startDate: '2024-06-10',
      endDate: '2024-06-12',
      reason: 'vacation',
    } as any);

    expect(result.id).toBe('app-1');
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ pendingDays: { increment: 3 }, availableDays: { decrement: 3 } }),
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
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 10, pendingDays: 0 });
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
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 1, pendingDays: 0 });
    await expect(
      service.createApplication(user, { leaveTypeId: 'lt-1', startDate: '2024-06-10', endDate: '2024-06-15', reason: 'vacation' } as any),
    ).rejects.toThrow('Insufficient leave balance');
  });

  it('rejects an application when no balance exists for the requested period', async () => {
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue(null);
    await expect(
      service.createApplication(user, { leaveTypeId: 'lt-1', startDate: '2024-06-10', endDate: '2024-06-10', reason: 'vacation' } as any),
    ).rejects.toThrow('No leave allocation is configured for this leave type and period');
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
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 10, pendingDays: 0 });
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
    const balance: any = { id: 'bal-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', availableDays: 10, adjustmentDays: 0 };
    prisma.leaveType.findFirst.mockResolvedValue(leaveType);
    prisma.leaveBalance.findFirst.mockResolvedValue(balance);
    const result = await service.adjustBalance(user, { employeeId: 'emp-1', leaveTypeId: 'lt-1', amount: -4, reason: 'correction' } as any);
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ transactionType: LeaveTransactionType.ADJUSTMENT, days: -4, balanceAfter: 6 }),
    }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'leave.balance.adjust' }) }));
    expect(result).toBe(balance);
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
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 2, adjustmentDays: 0 });
    await expect(
      service.adjustBalance(user, { employeeId: 'emp-1', leaveTypeId: 'lt-1', amount: -5, reason: 'correction' } as any),
    ).rejects.toThrow('Insufficient available balance for adjustment');
  });
  // ---- Phase 5C approvals ----
  it('approves a pending application and finalizes balance and attendance', async () => {
    const approval: any = { id: 'appr-1', approverId: 'user-1', status: LeaveApprovalStatus.PENDING, level: 1 };
    const application: any = { id: 'app-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', startDate: new Date('2024-06-10T00:00:00Z'), endDate: new Date('2024-06-10T00:00:00Z'), halfDayPeriod: LeaveHalfDayPeriod.FULL_DAY, daysRequested: 1, status: LeaveStatus.PENDING, approvals: [approval], employeeProfile: { userId: 'user-1' } };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    prisma.leaveApproval.updateMany.mockResolvedValue({ count: 1 });
    prisma.leaveApplication.update.mockResolvedValue({ id: 'app-1', status: LeaveStatus.APPROVED });
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 9, pendingDays: 1, usedDays: 0 });
    prisma.leaveApplication.findFirst
      .mockResolvedValueOnce(application)
      .mockResolvedValueOnce({ id: 'app-1', status: LeaveStatus.APPROVED });

    const result = await service.approveApplication(user, 'app-1', 'ok');
    expect(result.status).toBe(LeaveStatus.APPROVED);
    expect(prisma.leaveBalance.update).toHaveBeenCalled();
    expect(prisma.leaveBalanceLedger.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ transactionType: LeaveTransactionType.USAGE_CONFIRMATION }) }));
    expect(prisma.attendanceRecord.create).toHaveBeenCalled();
  });

  it('rejects an application and releases reserved balance', async () => {
    const approval: any = { id: 'appr-1', approverId: 'user-1', status: LeaveApprovalStatus.PENDING, level: 1 };
    const application: any = { id: 'app-1', organizationId: 'org-1', employeeProfileId: 'emp-1', leaveTypeId: 'lt-1', startDate: new Date('2024-06-10T00:00:00Z'), endDate: new Date('2024-06-10T00:00:00Z'), halfDayPeriod: LeaveHalfDayPeriod.FULL_DAY, daysRequested: 1, status: LeaveStatus.PENDING, approvals: [approval] };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    prisma.leaveApproval.updateMany.mockResolvedValue({ count: 1 });
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 9, pendingDays: 1, usedDays: 0 });
    prisma.leaveApplication.findFirst.mockResolvedValueOnce(application).mockResolvedValueOnce({ id: 'app-1', status: LeaveStatus.REJECTED });

    const result = await service.rejectApplication(user, 'app-1', 'no');
    expect(result.status).toBe(LeaveStatus.REJECTED);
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
    expect(prisma.leaveApplication.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'app-2' }, data: expect.objectContaining({ status: LeaveStatus.CANCELLED }) }),
    );
  });

  it('cancels an approved application and removes system attendance', async () => {
    const application: any = { id: 'app-1', organizationId: 'org-1', employeeProfileId: 'emp-1', employeeProfile: { userId: 'user-1' }, leaveTypeId: 'lt-1', startDate: new Date('2024-06-10T00:00:00Z'), endDate: new Date('2024-06-10T00:00:00Z'), daysRequested: 1, status: LeaveStatus.APPROVED, halfDayPeriod: LeaveHalfDayPeriod.FULL_DAY };
    prisma.leaveApplication.findFirst.mockResolvedValue(application);
    prisma.leaveBalance.findFirst.mockResolvedValue({ id: 'bal-1', availableDays: 9, pendingDays: 0, usedDays: 1 });
    prisma.leaveApplication.findFirst.mockResolvedValueOnce(application).mockResolvedValueOnce({ id: 'app-1', status: LeaveStatus.CANCELLED });
    const result = await service.cancelApplication(user, 'app-1');
    expect(result.status).toBe(LeaveStatus.CANCELLED);
    expect(prisma.attendanceRecord.deleteMany).toHaveBeenCalled();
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
    prisma.leaveApproval.findMany.mockResolvedValue([{ id: 'appr-1' }]);
    const result = await service.listPendingApprovals(user);
    expect(result).toHaveLength(1);
  });

});
