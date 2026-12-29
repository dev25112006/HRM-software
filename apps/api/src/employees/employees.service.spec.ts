import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { EmployeesService } from './employees.service';
import { PrismaService } from '../prisma/prisma.service';
import { PlanEntitlementService } from '../services/plan-entitlement.service';
import { CommerceService } from '../commerce/commerce.service';
import { EmailService } from '../email/email.service';
import { verifyPassword } from '../auth/crypto';

describe('EmployeesService', () => {
  let service: EmployeesService;
  let prisma: any;
  let planEntitlements: { enforceEmployeeCreationEntitlements: jest.Mock };
  let commerce: { sendEmployeeWelcomeInvitation: jest.Mock };
  let email: { enqueue: jest.Mock };
  let diagnosticLog: jest.SpyInstance;
  let diagnosticError: jest.SpyInstance;

  const user: any = {
    sub: 'user-1',
    email: 'admin@example.com',
    orgId: 'org-1',
    role: 'admin',
    permissions: [],
    iat: 0,
    exp: 0,
  };

  const existingProfile: any = {
    id: 'emp-1',
    userId: 'user-emp',
    organizationId: 'org-1',
    employeeId: 'EMP-0001',
    departmentId: 'dept-1',
    branchId: 'branch-1',
    designationId: 'des-1',
    employmentType: 'FULL_TIME',
    employmentStatus: 'ACTIVE',
    deletedAt: null,
    user: { id: 'user-emp', email: 'old@example.com' },
  };

  const createDto: any = {
    firstName: 'John',
    lastName: 'Doe',
    workEmail: 'john@example.com',
    hireDate: '2024-01-01',
    employmentType: 'FULL_TIME',
    branchId: 'branch-1',
    departmentId: 'dept-1',
    designationId: 'des-1',
    managerId: 'mgr-1',
    employeeId: 'EMP-0002',
  };

  beforeEach(async () => {
    commerce = { sendEmployeeWelcomeInvitation: jest.fn().mockResolvedValue({ status: 'SENT', sent: true }) };
    email = { enqueue: jest.fn().mockResolvedValue({ id: 'email-1', status: 'PENDING' }) };
    planEntitlements = { enforceEmployeeCreationEntitlements: jest.fn().mockResolvedValue(undefined) };
    prisma = {
      $transaction: jest.fn(async (cb: any, _options?: any) => cb(prisma)),
      $queryRaw: jest.fn((query: TemplateStringsArray, employeeId?: string) => {
        const sql = query.join('');
        if (sql.includes('FOR UPDATE')) {
          return Promise.resolve(employeeId === 'missing' ? [] : [{ id: employeeId, settings: {}, name: 'Acme Workspace', email: 'admin@example.com', deletedAt: null }]);
        }
        if (sql.includes('clock_timestamp')) {
          return Promise.resolve([{ now: new Date('2024-06-01T10:00:00.000Z') }]);
        }
        return Promise.resolve([]);
      }),
      user: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        delete: jest.fn().mockResolvedValue({}),
      },
      employeeProfile: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
        delete: jest.fn().mockResolvedValue({}),
      },
      employeeSalaryAssignment: { findMany: jest.fn().mockResolvedValue([]) },
      employeeProfileDetails: {
        create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'details-1', ...data })),
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockImplementation(({ create }: any) => Promise.resolve({ id: 'details-1', ...create })),
      },
      employeeProfileOption: { create: jest.fn(), findMany: jest.fn() },
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'role-employee' }) },
      organizationInvitation: { create: jest.fn().mockResolvedValue({ id: 'invite-1', expiresAt: new Date('2024-02-01T00:00:00Z') }) },
      organizationMembership: { count: jest.fn().mockResolvedValue(1), create: jest.fn().mockResolvedValue({}), findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      payrollRecord: { count: jest.fn().mockResolvedValue(0) },
      organization: { findUnique: jest.fn().mockResolvedValue({ name: 'Acme Workspace' }), findFirst: jest.fn().mockResolvedValue({ settings: {} }) },
      employmentRecord: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
      branch: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
      department: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      designation: { findFirst: jest.fn() },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };

    prisma.branch.findFirst.mockResolvedValue({ id: 'branch-1', name: 'Head Office' });
    prisma.department.findFirst.mockResolvedValue({ id: 'dept-1', name: 'Operations' });
    prisma.designation.findFirst.mockResolvedValue({ id: 'des-1', name: 'Analyst' });
    prisma.employeeProfile.findFirst.mockImplementation(async ({ where }: any) => {
      if (where?.id === 'mgr-1') return { id: 'mgr-1' };
      return null;
    });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.employeeProfile.count.mockResolvedValue(0);
    prisma.user.create.mockResolvedValue({ id: 'new-user', firstName: 'John', lastName: 'Doe', email: 'john@example.com', phone: null, avatarUrl: null });
    prisma.employeeProfile.create.mockResolvedValue({ id: 'emp-profile-1', employeeId: 'EMP-0002' });
    prisma.employmentRecord.create.mockResolvedValue({});
    prisma.employmentRecord.findFirst.mockResolvedValue(null);
    prisma.employmentRecord.update.mockResolvedValue({});
    prisma.employeeProfile.update.mockResolvedValue({ id: 'emp-1', employeeId: 'EMP-0001' });
    prisma.branch.update.mockImplementation(({ data }: any) => Promise.resolve({ id: 'branch-1', name: data.name ?? 'Head Office', ...data }));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmployeesService,
        { provide: PrismaService, useValue: prisma },
        { provide: PlanEntitlementService, useValue: planEntitlements },
        { provide: CommerceService, useValue: commerce },
        { provide: EmailService, useValue: email },
      ],
    }).compile();

    service = module.get<EmployeesService>(EmployeesService);
    diagnosticLog = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    diagnosticError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('updates location address and contact fields only after tenant-scoped lookup', async () => {
    prisma.branch.findFirst.mockResolvedValueOnce({ id: 'branch-1' }).mockResolvedValueOnce(null);
    await expect(service.updateBranch(user, 'branch-1', { address: '  10 Market Road ', city: ' Pune ', country: 'India', email: ' LOCATION@EXAMPLE.TEST ' } as any)).resolves.toMatchObject({ id: 'branch-1', address: '10 Market Road', city: 'Pune', country: 'India', email: 'location@example.test' });
    expect(prisma.branch.findFirst).toHaveBeenNthCalledWith(1, { where: { id: 'branch-1', organizationId: 'org-1', deletedAt: null }, select: { id: true, latitude: true, longitude: true, allowedRadiusMeters: true } });
    expect(prisma.branch.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'branch-1' }, data: expect.objectContaining({ address: '10 Market Road', email: 'location@example.test' }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'employee.branch.update', organizationId: 'org-1' }) }));
  });

  it('rejects a location update before changing an ID outside the organization', async () => {
    prisma.branch.findFirst.mockResolvedValueOnce(null);
    await expect(service.updateBranch(user, 'branch-foreign', { name: 'Other office' } as any)).rejects.toThrow('Location not found in this organization');
    expect(prisma.branch.update).not.toHaveBeenCalled();
  });

  it('rejects incomplete geofence configuration for a branch', async () => {
    prisma.branch.findFirst.mockResolvedValueOnce({ id: 'branch-1', latitude: null, longitude: null, allowedRadiusMeters: null });
    await expect(service.updateBranch(user, 'branch-1', { latitude: 12.9716 } as any)).rejects.toThrow('requires latitude, longitude, and an allowed radius together');
    expect(prisma.branch.update).not.toHaveBeenCalled();
  });

  it('lists detailed location records only for the authenticated organization management route', async () => {
    await expect(service.listBranchDetails(user)).resolves.toEqual([]);
    expect(prisma.branch.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-1', deletedAt: null }, select: expect.objectContaining({ address: true, email: true, latitude: true, longitude: true, allowedRadiusMeters: true }) }));
  });

  it('builds a tenant-scoped, read-only data-quality report without returning contact details', async () => {
    prisma.employeeProfile.findMany.mockResolvedValueOnce([{
      id: 'profile-1', employeeId: 'EMP-0001', hireDate: new Date('2024-01-01T00:00:00.000Z'), employmentStatus: 'ACTIVE', deletedAt: null,
      departmentId: 'department-1', department: { id: 'department-1', organizationId: 'org-1' }, managerId: null, profileDetails: { exitDate: null },
      user: { email: 'employee@example.test', phone: '+91 99999 88888' },
    }]);
    prisma.employeeSalaryAssignment.findMany.mockResolvedValueOnce([]);

    const report = await service.getDataQualityReport(user);

    expect(prisma.employeeProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-1' } }));
    expect(prisma.employeeSalaryAssignment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-1' } }));
    expect(report).toMatchObject({ dryRun: true, tenantId: 'org-1', employeeCount: 1, issueCount: 0, issues: [] });
    expect(JSON.stringify(report)).not.toContain('employee@example.test');
    expect(JSON.stringify(report)).not.toContain('+91 99999 88888');
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
    expect(prisma.employeeProfile.update).not.toHaveBeenCalled();
  });

  afterEach(() => jest.restoreAllMocks());

  describe('permanent employee deletion', () => {
    const eligibleEmployee = { id: 'delete-employee', userId: 'delete-user', user: { avatarUrl: null }, documents: [{ versions: [{ storageKey: 'private-file.enc' }] }] };

    beforeEach(() => {
      prisma.employeeProfile.findFirst.mockResolvedValue(eligibleEmployee);
      prisma.organizationMembership.findUnique.mockResolvedValue({ isActive: true, role: { key: 'employee' } });
      prisma.employeeProfile.count.mockResolvedValue(0);
      prisma.organizationMembership.count.mockResolvedValue(0);
      prisma.payrollRecord.count.mockResolvedValue(0);
    });

    it('deletes eligible tenant profile and login in the same transaction', async () => {
      await expect(service.deletePermanently({ ...user, role: 'org_admin' }, eligibleEmployee.id)).resolves.toEqual({ deleted: true, fileCleanupPending: 1 });
      expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: eligibleEmployee.id, organizationId: 'org-1' } }));
      expect(prisma.employeeProfile.delete).toHaveBeenCalledWith({ where: { id: eligibleEmployee.id } });
      expect(prisma.organizationMembership.deleteMany).toHaveBeenCalledWith({ where: { userId: 'delete-user', organizationId: 'org-1' } });
      expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: 'delete-user' } });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'employee.permanently_delete', entityId: eligibleEmployee.id, newValues: { deleted: true } }) }));
    });

    it('rejects a caller without employees.delete', async () => {
      await expect(service.deletePermanently({ ...user, role: 'hr_manager' }, eligibleEmployee.id)).rejects.toThrow('employees.delete');
      expect(prisma.employeeProfile.delete).not.toHaveBeenCalled();
    });

    it('rejects an id outside this organization', async () => {
      prisma.employeeProfile.findFirst.mockResolvedValueOnce(null);
      await expect(service.deletePermanently({ ...user, role: 'org_admin' }, 'foreign-employee')).rejects.toThrow('not found in this organization');
      expect(prisma.employeeProfile.delete).not.toHaveBeenCalled();
    });

    it('prevents self-deletion', async () => {
      prisma.employeeProfile.findFirst.mockResolvedValueOnce({ ...eligibleEmployee, userId: user.sub });
      await expect(service.deletePermanently({ ...user, role: 'org_admin' }, eligibleEmployee.id)).rejects.toThrow('cannot permanently delete your own');
    });

    it('blocks deletion when payroll retention applies', async () => {
      prisma.payrollRecord.count.mockResolvedValueOnce(2);
      await expect(service.deletePermanently({ ...user, role: 'org_admin' }, eligibleEmployee.id)).rejects.toThrow('financial and statutory retention');
      expect(prisma.employeeProfile.delete).not.toHaveBeenCalled();
    });

    it('protects the last active organization administrator', async () => {
      prisma.organizationMembership.findUnique.mockResolvedValueOnce({ isActive: true, role: { key: 'org_admin' } });
      prisma.organizationMembership.count.mockResolvedValueOnce(0);
      await expect(service.deletePermanently({ ...user, role: 'org_admin' }, eligibleEmployee.id)).rejects.toThrow('last active organization administrator');
      expect(prisma.employeeProfile.delete).not.toHaveBeenCalled();
    });

    it('does not continue account deletion when profile deletion fails in the transaction', async () => {
      prisma.employeeProfile.delete.mockRejectedValueOnce(new Error('database failure'));
      await expect(service.deletePermanently({ ...user, role: 'org_admin' }, eligibleEmployee.id)).rejects.toThrow('database failure');
      expect(prisma.user.delete).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });
  });

  it('creates an employee and initial employment record', async () => {
    const result = await service.create(user, createDto, '123e4567-e89b-42d3-a456-426614174000');

    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 10_000,
      timeout: 15_000,
    });
    expect(prisma.user.create).toHaveBeenCalled();
    expect(prisma.$queryRaw).toHaveBeenCalledWith(expect.anything(), 'org-1');
    expect(prisma.$queryRaw.mock.calls[0]![0].join(' ')).toContain('FOR UPDATE');
    expect(prisma.employeeProfile.create).toHaveBeenCalled();
    expect(prisma.employeeProfile.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', employeeId: 'EMP-0002' }) }));
    expect(prisma.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      email: 'john@example.com', isActive: false, emailVerified: false,
    }) }));
    expect(prisma.organizationMembership.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      userId: 'new-user', organizationId: 'org-1', roleId: 'role-employee', invitedById: 'user-1', isActive: true,
    }) }));
    expect(prisma.organizationInvitation.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-1', email: 'john@example.com', roleId: 'role-employee', status: 'PENDING' }) }));
    expect(prisma.employeeProfile.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      profileDetails: { create: expect.any(Object) },
      employmentRecords: { create: expect.objectContaining({ reason: 'Initial hire', changedById: 'user-1' }) },
    }) }));
    expect(prisma.employeeProfile.create.mock.calls[0]![0]).not.toHaveProperty('include');
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'employee.create', entityId: 'emp-profile-1' }),
    }));
    expect(result.id).toBe('emp-profile-1');
    expect(result).toMatchObject({
      user: { id: 'new-user', firstName: 'John', email: 'john@example.com' },
      branch: { id: 'branch-1', name: 'Head Office' },
      department: { id: 'dept-1', name: 'Operations' },
      designation: { id: 'des-1', name: 'Analyst' },
    });
    expect(result.invitation.delivery).toBe('QUEUED');
    expect(result).not.toHaveProperty('invitation.activationPath');
    expect(email.enqueue).toHaveBeenCalledTimes(2);
    expect(email.enqueue).toHaveBeenCalledWith(prisma, expect.objectContaining({ organizationId: 'org-1', recipient: 'john@example.com', category: 'ACCOUNT_ACCESS', templateKey: 'account_access', idempotencyKey: 'employee-invitation:invite-1', data: expect.objectContaining({ companyName: 'Acme Workspace', employeeName: 'John Doe', activationUrl: expect.stringContaining('#token='), expiry: '30 days' }) }));
    expect(email.enqueue).toHaveBeenCalledWith(prisma, expect.objectContaining({ organizationId: 'org-1', recipient: 'john@example.com', category: 'EMPLOYEE_WELCOME', templateKey: 'employee_welcome', idempotencyKey: 'employee-welcome:invite-1', data: expect.objectContaining({ companyName: 'Acme Workspace', employeeName: 'John Doe', loginUrl: expect.stringContaining('/login') }) }));
    expect(email.enqueue.mock.calls[0]![1].data).toHaveProperty('activationUrl');
    expect(email.enqueue.mock.calls[1]![1].data).not.toHaveProperty('activationUrl');
    const successEvent = JSON.parse(diagnosticLog.mock.calls.at(-1)![0] as string);
    expect(successEvent).toMatchObject({
      event: 'employee.create.transaction_diagnostics',
      requestId: '123e4567-e89b-42d3-a456-426614174000',
      status: 'succeeded',
      organizationLockAcquired: true,
      emailQueue: { organizationId: 'org-1', employeeId: 'EMP-0002', accountAccess: 'QUEUED', accountAccessNotificationId: 'email-1', welcome: 'QUEUED', welcomeNotificationId: 'email-1' },
    });
    expect(successEvent.totalTransactionCallbackDurationMs).toEqual(expect.any(Number));
    expect(successEvent.currentPhaseDurationMs).toEqual(expect.any(Number));
    expect(Object.values(successEvent.completedPhaseTimingsMs)).toHaveLength(9);
    expect(Object.values(successEvent.completedPhaseTimingsMs).every((value: any) => typeof value === 'number')).toBe(true);
    expect(successEvent.provisioningOperationTimingsMs).toMatchObject({
      employee_role_lookup: expect.any(Number),
      user_creation: expect.any(Number),
      membership_creation: expect.any(Number),
      invitation_creation: expect.any(Number),
    });
    expect(successEvent.profileOperationTimingsMs).toMatchObject({
      employee_profile_create_with_nested_details_and_initial_history: expect.any(Number),
    });
    expect(successEvent.currentProfileOperation).toBeNull();
    expect(successEvent.currentProvisioningOperation).toBeNull();
    expect(JSON.stringify(successEvent)).not.toContain('John');
    expect(JSON.stringify(successEvent)).not.toContain('john@example.com');
    const activationUrl = email.enqueue.mock.calls[0]![1].data.activationUrl as string;
    const rawActivationToken = new URL(activationUrl).hash.slice('#token='.length);
    expect(JSON.stringify(diagnosticLog.mock.calls)).not.toContain(decodeURIComponent(rawActivationToken));
  });

  it('requires a department when the organization has active departments', async () => {
    prisma.department.count.mockResolvedValue(1);
    await expect(service.create(user, { ...createDto, departmentId: undefined })).rejects.toThrow(
      'Select a department before creating or saving this employee',
    );
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
  });

  it('returns only active tenant departments to Admin and HR and denies the Employee department directory', async () => {
    prisma.department.findMany.mockResolvedValue([{ id: 'active-dept', name: 'Operations' }]);
    const rows = await service.listDepartments({ ...user, role: 'hr_manager', permissions: ['employees.view'] });
    expect(rows).toEqual([{ id: 'active-dept', name: 'Operations' }]);
    expect(prisma.department.findMany).toHaveBeenCalledWith({ where: { organizationId: 'org-1', deletedAt: null, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
    await expect(service.listDepartments({ ...user, role: 'employee', permissions: ['employees.view'] })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows an employee without a department when none are configured', async () => {
    prisma.department.count.mockResolvedValue(0);
    await expect(service.create(user, { ...createDto, departmentId: undefined })).resolves.toBeDefined();
  });

  it('lists unassigned employees within the authenticated organization', async () => {
    prisma.employeeProfile.findMany.mockResolvedValueOnce([]);
    prisma.employeeProfile.count.mockResolvedValueOnce(0);
    prisma.$transaction.mockImplementationOnce((operations: Promise<unknown>[]) => Promise.all(operations));
    await service.findAll(user, { unassignedDepartment: true } as any);
    expect(prisma.employeeProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-1', departmentId: null }),
    }));
    expect(prisma.employeeProfile.count).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-1', departmentId: null }),
    }));
  });

  it('logs the failing phase and completed timings, then rethrows the original error for transaction rollback', async () => {
    const originalError = new Error('employee data private@example.com Bearer very-secret-token');
    let transactionRolledBack = false;
    prisma.employeeProfile.create.mockRejectedValue(originalError);
    prisma.$transaction.mockImplementation(async (callback: any) => {
      try {
        return await callback(prisma);
      } catch (error) {
        transactionRolledBack = true;
        throw error;
      }
    });

    await expect(service.create(user, createDto, '123e4567-e89b-42d3-a456-426614174000')).rejects.toBe(originalError);

    expect(transactionRolledBack).toBe(true);
    expect(email.enqueue).not.toHaveBeenCalled();
    expect(prisma.employmentRecord.create).not.toHaveBeenCalled();
    expect(diagnosticError).toHaveBeenCalledTimes(1);
    const failureLog = diagnosticError.mock.calls[0]![0] as string;
    const failureEvent = JSON.parse(failureLog);
    expect(failureEvent).toMatchObject({
      event: 'employee.create.transaction_diagnostics',
      requestId: '123e4567-e89b-42d3-a456-426614174000',
      status: 'failed',
      currentPhase: 'employee_profile_and_related_records',
      organizationLockAcquired: true,
    });
    expect(failureEvent.currentPhaseDurationMs).toEqual(expect.any(Number));
    expect(failureEvent.currentProfileOperation).toBe('employee_profile_create_with_nested_details_and_initial_history');
    expect(failureEvent.currentProfileOperationDurationMs).toEqual(expect.any(Number));
    expect(failureEvent.profileOperationTimingsMs).toEqual({});
    expect(failureEvent.totalTransactionCallbackDurationMs).toEqual(expect.any(Number));
    expect(failureEvent.completedPhaseTimingsMs).toMatchObject({
      organization_lock_acquisition: expect.any(Number),
      identity_membership_checks: expect.any(Number),
      billable_user_and_employee_entitlement_checks: expect.any(Number),
      organization_relation_validation: expect.any(Number),
      employee_id_generation: expect.any(Number),
      user_membership_invitation_provisioning: expect.any(Number),
    });
    expect(failureEvent.completedPhaseTimingsMs).not.toHaveProperty('employee_profile_and_related_records');
    expect(failureLog).not.toContain('private@example.com');
    expect(failureLog).not.toContain('very-secret-token');
    expect(failureLog).not.toContain('John');
    expect(failureLog).not.toContain('org-1');
  });

  it('rolls back employee creation when the audit log fails', async () => {
    const originalError = new Error('audit log unavailable');
    let transactionRolledBack = false;
    prisma.auditLog.create.mockRejectedValue(originalError);
    prisma.$transaction.mockImplementation(async (callback: any, _options?: any) => {
      try {
        return await callback(prisma);
      } catch (error) {
        transactionRolledBack = true;
        throw error;
      }
    });

    await expect(service.create(user, createDto)).rejects.toBe(originalError);

    expect(transactionRolledBack).toBe(true);
    expect(prisma.employeeProfile.create).toHaveBeenCalledTimes(1);
    expect(email.enqueue).not.toHaveBeenCalled();
    const failureEvent = JSON.parse(diagnosticError.mock.calls.at(-1)![0] as string);
    expect(failureEvent).toMatchObject({
      event: 'employee.create.transaction_diagnostics',
      status: 'failed',
      currentPhase: 'audit_log_creation',
      organizationLockAcquired: true,
    });
  });

  it('stops employee provisioning when the entitlement service rejects the quota', async () => {
    const quotaError = new BadRequestException('Employee limit exceeded for the assigned plan');
    planEntitlements.enforceEmployeeCreationEntitlements.mockRejectedValue(quotaError);

    await expect(service.create(user, createDto)).rejects.toBe(quotaError);

    expect(planEntitlements.enforceEmployeeCreationEntitlements).toHaveBeenCalledWith(prisma, 'org-1', false);
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.organizationMembership.create).not.toHaveBeenCalled();
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('does not let a diagnostic logger failure replace the original transaction error', async () => {
    const originalError = new Error('database failure');
    prisma.employeeProfile.create.mockRejectedValue(originalError);
    diagnosticError.mockImplementation(() => { throw new Error('logger unavailable'); });

    await expect(service.create(user, createDto)).rejects.toBe(originalError);
  });

  it('persists personal contact and emergency details with the employee record', async () => {
    await service.create(user, {
      ...createDto,
      personalEmail: ' Personal@Example.com ',
      profileDetails: {
        emergencyContactName: 'Alex Doe',
        emergencyContactPhone: '+1 555 555 1212',
        currentAddress: '12 Main Street',
      },
    });

    expect(prisma.employeeProfile.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          profileDetails: {
            create: expect.objectContaining({
              personalEmail: 'personal@example.com',
              emergencyContactName: 'Alex Doe',
              currentAddress: '12 Main Street',
            }),
          },
        }),
      }),
    );
  });

  it('normalizes and stores organization-scoped profile options', async () => {
    prisma.employeeProfileOption.create.mockResolvedValue({ id: 'option-1', category: 'TEAM', value: 'North Region' });
    await service.createProfileOption(user, { category: 'TEAM', value: '  North   Region  ' });

    expect(prisma.employeeProfileOption.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        organizationId: 'org-1',
        category: 'TEAM',
        value: 'North Region',
        normalizedValue: 'north region',
      }),
    }));
  });

  it('maps a concurrent email uniqueness violation to a useful conflict', async () => {
    const { Prisma } = await import('@prisma/client');
    prisma.user.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test', meta: { target: ['email'] } }));
    await expect(service.create(user, createDto)).rejects.toThrow('Email already in use');
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
  });

  it('imports valid employee rows while reporting invalid rows independently', async () => {
    const csv = 'firstName,lastName,workEmail,hireDate,employmentType\nAsha,Shah,asha@example.com,2026-01-01,FULL_TIME\nNoah,Lee,not-an-email,2026-01-02,FULL_TIME\n';
    const result = await service.importCsv(user, { buffer: Buffer.from(csv), size: Buffer.byteLength(csv), mimetype: 'text/csv', originalname: 'staff.csv' });
    expect(result).toMatchObject({ total: 2, created: 1, duplicate: 0, failed: 1, accountsCreated: 1, invitationsSent: 0, invitationsQueued: 1, invitationsFailed: 0, invitations: 'queued_for_delivery' });
    expect(prisma.employeeProfile.create).toHaveBeenCalledTimes(1);
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'employee.csv_import', organizationId: 'org-1' }) }));
  });

  it('previews employee rows without writing records or audit events', async () => {
    const csv = 'firstName,lastName,workEmail,hireDate,employmentType\nAsha,Shah,asha@example.com,2026-01-01,FULL_TIME\n';
    const result = await service.previewImport(user, { buffer: Buffer.from(csv), size: Buffer.byteLength(csv), mimetype: 'text/csv', originalname: 'staff.csv' });
    expect(result).toMatchObject({ total: 1, valid: 1, created: 0, duplicate: 0, failed: 0, preview: true });
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('classifies an already linked work email as a duplicate for safe retry', async () => {
    prisma.user.findFirst.mockResolvedValueOnce({ id: 'existing-user' });
    prisma.employeeProfile.findFirst.mockImplementation(async ({ where }: any) => {
      if (where?.id === 'mgr-1') return { id: 'mgr-1' };
      if (where?.userId === 'existing-user') return { id: 'existing-profile' };
      return null;
    });
    const csv = 'firstName,lastName,workEmail,hireDate,employmentType\nAsha,Shah,asha@example.com,2026-01-01,FULL_TIME\n';
    const result = await service.importCsv(user, { buffer: Buffer.from(csv), size: Buffer.byteLength(csv), mimetype: 'text/csv', originalname: 'staff.csv' });
    expect(result).toMatchObject({ created: 0, duplicate: 1, failed: 0 });
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
  });

  it('rejects a department reference outside the current organization', async () => {
    prisma.department.findFirst.mockResolvedValueOnce(null);
    const departmentId = '99999999-9999-4999-8999-999999999999';
    const csv = `firstName,lastName,workEmail,hireDate,employmentType,departmentId\nAsha,Shah,asha@example.com,2026-01-01,FULL_TIME,${departmentId}\n`;
    const result = await service.importCsv(user, { buffer: Buffer.from(csv), size: Buffer.byteLength(csv), mimetype: 'text/csv', originalname: 'staff.csv' });
    expect(result.failed).toBe(1);
    expect(prisma.department.findFirst).toHaveBeenCalledWith({ where: { id: departmentId, organizationId: 'org-1', deletedAt: null }, select: { id: true, name: true, isActive: true } });
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
  });

  it('requires authenticated organization context for CSV imports', async () => {
    const csv = 'firstName,lastName,workEmail,hireDate,employmentType\nAsha,Shah,asha@example.com,2026-01-01,FULL_TIME\n';
    await expect(service.importCsv({ ...user, orgId: undefined }, { buffer: Buffer.from(csv), size: Buffer.byteLength(csv), mimetype: 'text/csv', originalname: 'staff.csv' })).rejects.toThrow('No organization context');
  });

  it('does not create employment record when employee profile creation fails', async () => {
    prisma.employeeProfile.create.mockRejectedValue(new Error('db fail'));

    await expect(service.create(user, createDto)).rejects.toThrow('db fail');
    expect(prisma.auditLog.create).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'employee.create' }) }));
  });

  it('creates a secure active login account and skips invitation when the admin provisions a password', async () => {
    const password = 'a-unique-secure-password-123';
    await service.create(user, { ...createDto, initialPassword: password, confirmPassword: password });
    const data = prisma.user.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ isActive: true, emailVerified: true, email: 'john@example.com' });
    expect(data.passwordHash).not.toBe(password);
    expect(verifyPassword(password, data.passwordHash)).toBe(true);
    expect(prisma.organizationInvitation.create).not.toHaveBeenCalled();
  });

  it('rejects mismatched admin-provisioned passwords before writing records', async () => {
    await expect(service.create(user, { ...createDto, initialPassword: 'a-secure-password-123', confirmPassword: 'a-different-password-456' })).rejects.toThrow('PASSWORDS_DO_NOT_MATCH');
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
  });

  it('rejects a pending existing account rather than creating a duplicate login', async () => {
    prisma.user.findFirst.mockResolvedValue({ id: 'existing-user', isActive: false, emailVerified: false, passwordHash: null });

    await expect(service.create(user, createDto)).rejects.toThrow('pending activation');
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
  });

  it('links an existing active account without creating another user or activation invite', async () => {
    prisma.user.findFirst.mockResolvedValue({ id: 'existing-user', isActive: true, emailVerified: true, passwordHash: 'secure-hash', firstName: 'John', lastName: 'Doe', email: 'john@example.com', phone: null, avatarUrl: null });
    prisma.organizationMembership.findUnique.mockResolvedValue(null);
    const result = await service.create(user, createDto);
    expect(result.accountProvisioning).toBe('LINKED_EXISTING');
    expect(result.invitation.delivery).toBe('EXISTING_ACCOUNT_LINKED');
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.organizationMembership.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: 'existing-user', organizationId: 'org-1', roleId: 'role-employee' }) }));
    expect(prisma.organizationInvitation.create).not.toHaveBeenCalled();
    expect(result.user).toMatchObject({ id: 'existing-user', firstName: 'John', email: 'john@example.com' });
    expect(email.enqueue).toHaveBeenCalledTimes(2);
    expect(email.enqueue).toHaveBeenCalledWith(prisma, expect.objectContaining({ templateKey: 'account_access', data: expect.not.objectContaining({ activationUrl: expect.anything() }) }));
    expect(result.emailQueueStatus).toEqual({ accountAccess: 'QUEUED', welcome: 'QUEUED' });
  });

  it('reuses an existing employee membership without creating a duplicate', async () => {
    prisma.user.findFirst.mockResolvedValue({ id: 'existing-user', isActive: true, emailVerified: true, passwordHash: 'secure-hash' });
    prisma.organizationMembership.findUnique.mockResolvedValue({ id: 'membership-1', role: { key: 'employee' } });

    const result = await service.create(user, createDto);

    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.organizationMembership.create).not.toHaveBeenCalled();
    expect(prisma.organizationInvitation.create).not.toHaveBeenCalled();
    expect(result.accountProvisioning).toBe('LINKED_EXISTING');
    const event = JSON.parse(diagnosticLog.mock.calls.at(-1)![0] as string);
    expect(event.provisioningOperationTimingsMs).toMatchObject({
      employee_role_lookup: expect.any(Number),
      existing_user_reuse: 0,
      existing_membership_reuse: 0,
      invitation_creation: 0,
    });
  });

  it('rolls back provisioning when membership creation fails and reports that operation', async () => {
    const originalError = new Error('membership failure with private@example.com');
    let transactionRolledBack = false;
    prisma.organizationMembership.create.mockRejectedValue(originalError);
    prisma.$transaction.mockImplementation(async (callback: any) => {
      try {
        return await callback(prisma);
      } catch (error) {
        transactionRolledBack = true;
        throw error;
      }
    });

    await expect(service.create(user, createDto)).rejects.toBe(originalError);

    expect(transactionRolledBack).toBe(true);
    expect(prisma.organizationInvitation.create).not.toHaveBeenCalled();
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
    const failureEvent = JSON.parse(diagnosticError.mock.calls.at(-1)![0] as string);
    expect(failureEvent).toMatchObject({ status: 'failed', currentPhase: 'user_membership_invitation_provisioning', currentProvisioningOperation: 'membership_creation' });
    expect(failureEvent.currentProvisioningOperationDurationMs).toEqual(expect.any(Number));
    expect(failureEvent.provisioningOperationTimingsMs).toMatchObject({ employee_role_lookup: expect.any(Number), user_creation: expect.any(Number) });
    expect(JSON.stringify(failureEvent)).not.toContain('private@example.com');
  });

  it('serializes concurrent employee creation under the organization lock and generates distinct IDs', async () => {
    let lockTail = Promise.resolve();
    const createdIds: string[] = [];
    prisma.employeeProfile.count.mockImplementation(async () => createdIds.length);
    prisma.employeeProfile.findFirst.mockImplementation(async ({ where }: any) => {
      if (where?.id === 'mgr-1') return { id: 'mgr-1' };
      return createdIds.includes(where?.employeeId) ? { id: where.employeeId } : null;
    });
    prisma.employeeProfile.create.mockImplementation(async ({ data }: any) => {
      createdIds.push(data.employeeId);
      return { id: `profile-${createdIds.length}`, employeeId: data.employeeId };
    });
    prisma.$transaction.mockImplementation(async (callback: any) => {
      let release: (() => void) | undefined;
      const tx = {
        ...prisma,
        $queryRaw: async (query: TemplateStringsArray, orgId?: string) => {
          if (query.join('').includes('FOR UPDATE')) {
            const previous = lockTail;
            lockTail = new Promise<void>((resolve) => { release = resolve; });
            await previous;
            return [{ id: orgId, settings: {}, name: 'Acme Workspace', email: null, deletedAt: null }];
          }
          return [];
        },
      };
      try {
        return await callback(tx);
      } finally {
        release?.();
      }
    });

    const [first, second] = await Promise.all([
      service.create(user, { ...createDto, employeeId: undefined, managerId: undefined, workEmail: 'one@example.com' }),
      service.create(user, { ...createDto, employeeId: undefined, managerId: undefined, workEmail: 'two@example.com' }),
    ]);

    expect([first.employeeId, second.employeeId].sort()).toEqual(['EMP-0001', 'EMP-0002']);
    expect(new Set(createdIds).size).toBe(2);
  });

  it('preserves configured employee ID prefix and the count-based next available sequence', async () => {
    prisma.$queryRaw.mockImplementation((query: TemplateStringsArray, orgId?: string) => query.join('').includes('FOR UPDATE')
      ? Promise.resolve([{ id: orgId, settings: { recordPrefixes: { employee: 'PP-' } }, name: 'Acme Workspace', email: null, deletedAt: null }])
      : Promise.resolve([]));
    prisma.employeeProfile.count.mockResolvedValue(4);
    prisma.employeeProfile.findFirst.mockImplementation(async ({ where }: any) => where?.employeeId === 'PP-0005' ? null : null);

    await service.create(user, { ...createDto, employeeId: undefined, managerId: undefined });

    expect(prisma.employeeProfile.count).toHaveBeenCalledWith({ where: { organizationId: 'org-1' } });
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-1', employeeId: 'PP-0005' } }));
    expect(prisma.employeeProfile.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ employeeId: 'PP-0005' }) }));
  });

  it('rejects an explicitly supplied duplicate employee ID before provisioning', async () => {
    prisma.employeeProfile.findFirst.mockImplementation(async ({ where }: any) => {
      if (where?.id === 'mgr-1') return { id: 'mgr-1' };
      if (where?.employeeId === 'EMP-0002') return { id: 'existing-profile' };
      return null;
    });

    await expect(service.create(user, createDto)).rejects.toThrow('Employee ID already exists');
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
  });

  it('advances the generated employee ID when a candidate is already occupied', async () => {
    prisma.$queryRaw.mockImplementation((query: TemplateStringsArray, orgId?: string) => query.join('').includes('FOR UPDATE')
      ? Promise.resolve([{ id: orgId, settings: {}, name: 'Acme Workspace', email: null, deletedAt: null }])
      : Promise.resolve([]));
    prisma.employeeProfile.count.mockResolvedValue(2);
    prisma.employeeProfile.findFirst.mockImplementation(async ({ where }: any) => where?.employeeId === 'EMP-0003' ? { id: 'existing-profile' } : null);

    await service.create(user, { ...createDto, employeeId: undefined, managerId: undefined });

    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledTimes(2);
    expect(prisma.employeeProfile.findFirst).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: { organizationId: 'org-1', employeeId: 'EMP-0003' } }));
    expect(prisma.employeeProfile.findFirst).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: { organizationId: 'org-1', employeeId: 'EMP-0004' } }));
    expect(prisma.employeeProfile.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ employeeId: 'EMP-0004' }) }));
  });

  it('does not attach an employee profile to an existing organization administrator account', async () => {
    prisma.user.findFirst.mockResolvedValue({ id: 'existing-user', isActive: true, emailVerified: true, passwordHash: 'secure-hash' });
    prisma.organizationMembership.findUnique.mockResolvedValue({ id: 'membership-1', role: { key: 'org_admin' } });

    await expect(service.create(user, createDto)).rejects.toThrow('different organization role');
    expect(prisma.employeeProfile.create).not.toHaveBeenCalled();
    expect(prisma.organizationInvitation.create).not.toHaveBeenCalled();
  });

  it('queues independent invitation and welcome emails in the employee transaction', async () => {
    const result = await service.create(user, createDto);
    expect(result.id).toBe('emp-profile-1');
    expect(result.invitation).toMatchObject({ status: 'PENDING', delivery: 'QUEUED' });
    expect(prisma.user.create).toHaveBeenCalled();
    expect(prisma.employeeProfile.create).toHaveBeenCalled();
    expect(prisma.organizationInvitation.create).toHaveBeenCalled();
    expect(email.enqueue).toHaveBeenCalledTimes(2);
    expect(email.enqueue).toHaveBeenNthCalledWith(1, expect.anything(), expect.objectContaining({ templateKey: 'account_access', category: 'ACCOUNT_ACCESS', organizationSettings: {} }));
    expect(email.enqueue).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({ templateKey: 'employee_welcome', category: 'EMPLOYEE_WELCOME', organizationSettings: {} }));
    expect(result.emailQueueStatus).toEqual({ accountAccess: 'QUEUED', welcome: 'QUEUED' });
  });

  it('rolls back employee creation if either outbox message cannot be queued', async () => {
    email.enqueue.mockResolvedValueOnce({ id: 'email-invitation', status: 'PENDING' }).mockRejectedValueOnce(new Error('welcome outbox unavailable'));

    await expect(service.create(user, createDto)).rejects.toThrow('welcome outbox unavailable');
    expect(email.enqueue).toHaveBeenCalledTimes(2);
  });

  it('tracks invitation and welcome queue outcomes independently', async () => {
    email.enqueue.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'welcome-1', status: 'PENDING' });

    const result = await service.create(user, createDto);

    expect(result.invitation.delivery).toBe('PARTIAL');
    expect(result.emailQueueStatus).toEqual({ accountAccess: 'DISABLED', welcome: 'QUEUED' });
  });

  it('rejects self-manager during update', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);

    await expect(
      service.update(user, 'emp-1', { firstName: 'New', managerId: 'emp-1' } as any),
    ).rejects.toThrow('Employee cannot be their own manager');
    expect(prisma.employeeProfile.update).not.toHaveBeenCalled();
  });

  it('records employment history for supported changes', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.department.findFirst.mockResolvedValue({ id: 'dept-2', name: 'Marketing' });

    await service.update(user, 'emp-1', { departmentId: 'dept-2' } as any);

    expect(prisma.employmentRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          departmentId: 'dept-2',
          reason: 'Profile update',
        }),
      }),
    );
  });

  it('allows assigning a tenant-owned department with a custom name and records the change', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.department.findFirst.mockResolvedValue({ id: 'dept-custom', name: 'Platform Operations', isActive: true });

    await service.update(user, 'emp-1', { departmentId: 'dept-custom' } as any);

    expect(prisma.employeeProfile.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'emp-1' }, data: expect.objectContaining({ departmentId: 'dept-custom' }) }));
    expect(prisma.employmentRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ departmentId: 'dept-custom' }) }));
  });

  it('rejects assigning a new employee to an archived department', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.department.findFirst.mockResolvedValue({ id: 'dept-archived', name: 'Old Department', isActive: false });

    await expect(service.update(user, 'emp-1', { departmentId: 'dept-archived' } as any)).rejects.toThrow('Archived departments cannot receive new employee assignments');
    expect(prisma.employeeProfile.update).not.toHaveBeenCalled();
  });

  it('does not record employment history for an unchanged update', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);

    await service.update(user, 'emp-1', { firstName: 'NewName' } as any);

    expect(prisma.employmentRecord.create).not.toHaveBeenCalled();
  });

  it('rejects identity updates for users shared across organizations', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.organizationMembership.count.mockResolvedValue(2);

    await expect(service.update(user, 'emp-1', { firstName: 'NewName' } as any)).rejects.toThrow(
      'Cannot update shared account identity from an organization profile',
    );

    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.employeeProfile.update).not.toHaveBeenCalled();
  });

  it('rolls back update when history creation fails', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.department.findFirst.mockResolvedValue({ id: 'dept-2', name: 'Marketing' });
    prisma.employmentRecord.create.mockRejectedValue(new Error('history fail'));

    await expect(service.update(user, 'emp-1', { departmentId: 'dept-2' } as any)).rejects.toThrow(
      'history fail',
    );
  });

  it('closes the previous open employment record when creating history', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.department.findFirst.mockResolvedValue({ id: 'dept-2', name: 'Marketing' });
    prisma.employmentRecord.findFirst.mockResolvedValue({
      id: 'prev-record',
      effectiveFrom: new Date('2024-01-01T00:00:00.000Z'),
      effectiveTo: null,
    });

    await service.update(user, 'emp-1', { departmentId: 'dept-2', hireDate: '2024-06-01' } as any);

    expect(prisma.employmentRecord.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'prev-record' },
        data: { effectiveTo: expect.any(Date) },
      }),
    );
  });

  it('uses a new server timestamp for a status edit without changing the original hire date', async () => {
    const originalHireDate = new Date('2024-01-01T00:00:00.000Z');
    const previousEffectiveFrom = new Date('2024-01-01T00:00:00.000Z');
    const expectedEffectiveFrom = new Date('2024-06-01T10:00:00.000Z');
    prisma.employeeProfile.findFirst.mockResolvedValue({
      ...existingProfile,
      hireDate: originalHireDate,
    });
    prisma.employmentRecord.findFirst.mockResolvedValue({
      id: 'previous-record',
      effectiveFrom: previousEffectiveFrom,
      effectiveTo: null,
    });

    await service.update(user, 'emp-1', {
      hireDate: '2024-01-01',
      employmentStatus: 'TERMINATED',
    } as any);

    expect(prisma.employeeProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ hireDate: originalHireDate }),
      }),
    );
    expect(prisma.employmentRecord.update).toHaveBeenCalledWith({
      where: { id: 'previous-record' },
      data: { effectiveTo: expectedEffectiveFrom },
    });
    expect(prisma.employmentRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          effectiveFrom: expectedEffectiveFrom,
          employmentStatus: 'TERMINATED',
        }),
      }),
    );
  });

  it('rolls back user update when profile update fails', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.employeeProfile.update.mockRejectedValue(new Error('profile fail'));

    await expect(service.update(user, 'emp-1', { firstName: 'New' } as any)).rejects.toThrow(
      'profile fail',
    );
    expect(prisma.user.update).toHaveBeenCalled();
  });

  it('rejects duplicate work email during update', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.user.findFirst.mockResolvedValue({ id: 'other-user' });

    await expect(
      service.update(user, 'emp-1', { workEmail: 'taken@example.com' } as any),
    ).rejects.toThrow('Email already in use');
    expect(prisma.employeeProfile.update).not.toHaveBeenCalled();
  });

  it('throws when user has no organization context', async () => {
    await expect(
      service.update({ ...user, orgId: null }, 'emp-1', { firstName: 'New' } as any),
    ).rejects.toThrow('No organization context');
  });

  it('rejects a future-dated open history record without updating profile or history', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.department.findFirst.mockResolvedValue({ id: 'dept-2', name: 'Marketing' });
    prisma.employmentRecord.findFirst.mockResolvedValue({
      id: 'future-record',
      effectiveFrom: new Date('2030-01-01T00:00:00.000Z'),
      effectiveTo: null,
    });

    await expect(service.update(user, 'emp-1', { departmentId: 'dept-2' } as any)).rejects.toThrow(
      new ConflictException(
        'Cannot record an employment change because the current employment history is future-dated',
      ),
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.employeeProfile.update).not.toHaveBeenCalled();
    expect(prisma.employmentRecord.update).not.toHaveBeenCalled();
    expect(prisma.employmentRecord.create).not.toHaveBeenCalled();
  });

  it('only considers the latest open record for closure', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.department.findFirst.mockResolvedValue({ id: 'dept-2', name: 'Marketing' });
    prisma.employmentRecord.findFirst.mockResolvedValue({
      id: 'latest-open-record',
      effectiveFrom: new Date('2024-01-01T00:00:00.000Z'),
      effectiveTo: null,
    });

    await service.update(user, 'emp-1', { departmentId: 'dept-2', hireDate: '2024-06-01' } as any);

    expect(prisma.employmentRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      }),
    );
    expect(prisma.employmentRecord.update).toHaveBeenCalledTimes(1);
  });

  it('records history and closes previous record on status change', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.employmentRecord.findFirst.mockResolvedValue({
      id: 'prev-status-record',
      effectiveFrom: new Date('2024-01-01T00:00:00.000Z'),
      effectiveTo: null,
    });

    await service.updateStatus(user, 'emp-1', { status: 'TERMINATED' } as any);

    expect(prisma.employmentRecord.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'prev-status-record' },
        data: { effectiveTo: expect.any(Date) },
      }),
    );
    expect(prisma.employmentRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          employmentStatus: 'TERMINATED',
          reason: 'Status change',
        }),
      }),
    );
  });

  it('records two same-day status changes in chronological order', async () => {
    const originalEffectiveFrom = new Date('2024-01-01T00:00:00.000Z');
    let currentStatus = 'ACTIVE';
    let currentRecord = {
      id: 'initial-record',
      effectiveFrom: originalEffectiveFrom,
      effectiveTo: null as Date | null,
    };
    const historyUpdates: Array<{ where: { id: string }; data: { effectiveTo: Date } }> = [];
    const historyCreates: Array<{ data: { effectiveFrom: Date; employmentStatus: string } }> = [];

    prisma.employeeProfile.findFirst.mockImplementation(async ({ where }: any) => {
      if (where?.id === 'mgr-1') return { id: 'mgr-1' };
      return { ...existingProfile, employmentStatus: currentStatus };
    });
    prisma.employeeProfile.update.mockImplementation(async ({ data }: any) => {
      currentStatus = data.employmentStatus;
      return { ...existingProfile, employmentStatus: currentStatus };
    });
    prisma.employmentRecord.findFirst.mockImplementation(async () => currentRecord);
    prisma.employmentRecord.update.mockImplementation(async (args: any) => {
      historyUpdates.push(args);
      currentRecord = { ...currentRecord, effectiveTo: args.data.effectiveTo };
      return currentRecord;
    });
    prisma.employmentRecord.create.mockImplementation(async (args: any) => {
      historyCreates.push(args);
      currentRecord = {
        id: `record-${historyCreates.length}`,
        effectiveFrom: args.data.effectiveFrom,
        effectiveTo: null,
      };
      return currentRecord;
    });

    await service.updateStatus(user, 'emp-1', { status: 'TERMINATED' } as any);
    await service.updateStatus(user, 'emp-1', { status: 'ACTIVE' } as any);

    expect(historyCreates).toHaveLength(2);
    expect(historyCreates[0].data.effectiveFrom.toISOString()).toBe('2024-06-01T10:00:00.000Z');
    expect(historyCreates[1].data.effectiveFrom.toISOString()).toBe('2024-06-01T10:00:00.001Z');
    expect(historyUpdates).toEqual([
      { where: { id: 'initial-record' }, data: { effectiveTo: historyCreates[0].data.effectiveFrom } },
      { where: { id: 'record-1' }, data: { effectiveTo: historyCreates[1].data.effectiveFrom } },
    ]);
  });

  it('advances the effective time by database precision when the clock collides', async () => {
    const clockTime = new Date('2024-06-01T10:00:00.000Z');
    const previousEffectiveFrom = new Date(clockTime);
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.employmentRecord.findFirst.mockResolvedValue({
      id: 'same-millisecond-record',
      effectiveFrom: previousEffectiveFrom,
      effectiveTo: null,
    });

    await service.updateStatus(user, 'emp-1', { status: 'TERMINATED' } as any);

    expect(prisma.employmentRecord.update).toHaveBeenCalledWith({
      where: { id: 'same-millisecond-record' },
      data: { effectiveTo: new Date('2024-06-01T10:00:00.001Z') },
    });
    expect(prisma.employmentRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          effectiveFrom: new Date('2024-06-01T10:00:00.001Z'),
        }),
      }),
    );
  });

  it('does not record history when status is unchanged', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);

    await service.updateStatus(user, 'emp-1', { status: 'ACTIVE' } as any);

    expect(prisma.employmentRecord.create).not.toHaveBeenCalled();
  });

  it('deactivates employment with a reason and writes an audit event without touching membership', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);
    prisma.employeeProfile.update.mockResolvedValue({ ...existingProfile, employmentStatus: 'INACTIVE' });

    await service.updateStatus(user, 'emp-1', { status: 'INACTIVE', reason: 'Role ended' } as any);

    expect(prisma.employeeProfile.update).toHaveBeenCalledWith(expect.objectContaining({ data: { employmentStatus: 'INACTIVE' } }));
    expect(prisma.employmentRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ reason: 'Role ended' }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'employee.deactivate', organizationId: 'org-1' }) }));
    expect(prisma.organizationMembership.update).toBeUndefined();
  });

  it('supports reactivation through the existing API transition and audits it', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue({ ...existingProfile, employmentStatus: 'INACTIVE' });
    prisma.employeeProfile.update.mockResolvedValue({ ...existingProfile, employmentStatus: 'ACTIVE' });

    await service.updateStatus(user, 'emp-1', { status: 'ACTIVE' } as any);

    expect(prisma.employeeProfile.update).toHaveBeenCalledWith(expect.objectContaining({ data: { employmentStatus: 'ACTIVE' } }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'employee.status.change', oldValues: { employmentStatus: 'INACTIVE' }, newValues: expect.objectContaining({ employmentStatus: 'ACTIVE' }) }) }));
  });

  it('archives an inactive employee softly and records the actor and reason', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue({ ...existingProfile, employmentStatus: 'INACTIVE' });
    prisma.employeeProfile.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.archive(user, 'emp-1', 'Retention cleanup');

    expect(result).toMatchObject({ changed: true, archived: true });
    expect(prisma.employeeProfile.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'emp-1', organizationId: 'org-1', deletedAt: null }, data: { deletedAt: expect.any(Date) } }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: 'user-1', action: 'employee.archive', newValues: expect.objectContaining({ reason: 'Retention cleanup' }) }) }));
  });

  it('blocks archive while organization sign-in is active', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue({ ...existingProfile, employmentStatus: 'INACTIVE' });
    prisma.organizationMembership.findMany.mockResolvedValue([{ id: 'membership-1' }]);

    await expect(service.archive(user, 'emp-1', 'Retention cleanup')).rejects.toThrow('Disable this employee');
    expect(prisma.employeeProfile.updateMany).not.toHaveBeenCalled();
  });

  it('returns an idempotent result for repeated archive requests', async () => {
    const archivedAt = new Date('2024-01-02T00:00:00Z');
    prisma.employeeProfile.findFirst.mockResolvedValue({ ...existingProfile, employmentStatus: 'INACTIVE', deletedAt: archivedAt });

    await expect(service.archive(user, 'emp-1', 'Retention cleanup')).resolves.toMatchObject({ changed: false, archived: true, deletedAt: archivedAt });
    expect(prisma.employeeProfile.updateMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('restores an archived employee without changing employment or sign-in state', async () => {
    const archivedAt = new Date('2024-01-02T00:00:00Z');
    prisma.employeeProfile.findFirst.mockResolvedValue({ ...existingProfile, employmentStatus: 'INACTIVE', deletedAt: archivedAt });
    prisma.employeeProfile.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.restore(user, 'emp-1')).resolves.toMatchObject({ changed: true, archived: false, employmentStatus: 'INACTIVE' });

    expect(prisma.employeeProfile.updateMany).toHaveBeenCalledWith({ where: { id: 'emp-1', organizationId: 'org-1', deletedAt: archivedAt }, data: { deletedAt: null } });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'employee.restore', newValues: expect.objectContaining({ accountAccessReactivated: false }) }) }));
  });

  it('treats restoring a visible employee as an idempotent no-op', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(existingProfile);

    await expect(service.restore(user, 'emp-1')).resolves.toMatchObject({ changed: false, archived: false, employmentStatus: 'ACTIVE' });
    expect(prisma.employeeProfile.updateMany).not.toHaveBeenCalled();
  });

  it('scopes archive and restore lookups to the authenticated organization', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(null);

    await expect(service.archive(user, 'foreign-employee', 'Retention cleanup')).rejects.toThrow('Employee not found');
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'foreign-employee', organizationId: 'org-1' }) }));
  });

  it('throws when employee is not found', async () => {
    prisma.employeeProfile.findFirst.mockResolvedValue(null);

    await expect(service.update(user, 'missing', { firstName: 'New' } as any)).rejects.toThrow(
      'Employee not found',
    );
    expect(prisma.employeeProfile.update).not.toHaveBeenCalled();
  });

  it('limits employee profile lookups to the authenticated employee', async () => {
    const employeeUser = {
      ...user,
      sub: 'employee-user',
      role: 'employee',
    };
    prisma.employeeProfile.findFirst.mockResolvedValue(null);

    await expect(service.findOne(employeeUser, 'another-employee')).rejects.toThrow(
      'Employee not found',
    );

    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'another-employee',
          organizationId: 'org-1',
          deletedAt: null,
          userId: 'employee-user',
        },
      }),
    );
  });

  it('loads the signed-in employee profile without accepting an employee id', async () => {
    const employeeUser = { ...user, sub: 'employee-user', role: 'employee' };
    prisma.employeeProfile.findFirst.mockResolvedValue({ id: 'self-profile', employeeId: 'EMP-0007', user: { id: 'employee-user' } });
    await expect(service.findMe(employeeUser)).resolves.toMatchObject({ id: 'self-profile' });
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'employee-user', organizationId: 'org-1', deletedAt: null } }));
  });

  it('limits manager profile reads to their reporting hierarchy', async () => {
    const managerUser = { ...user, sub: 'manager-user', role: 'manager' };
    prisma.employeeProfile.findFirst
      .mockResolvedValueOnce({ id: 'manager-profile' })
      .mockResolvedValueOnce({
        id: 'report-profile',
        shiftAssignments: [],
        user: { memberships: [] },
      });
    prisma.employeeProfile.findMany
      .mockResolvedValueOnce([{ id: 'report-profile' }])
      .mockResolvedValueOnce([]);

    await expect(service.findProfile(managerUser, 'report-profile')).resolves.toMatchObject({
      id: 'report-profile',
      employeeRole: null,
    });
    expect(prisma.employeeProfile.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'report-profile', organizationId: 'org-1' }),
    }));
  });

  it('does not allow managers to read employees outside their reporting hierarchy', async () => {
    const managerUser = { ...user, sub: 'manager-user', role: 'manager' };
    prisma.employeeProfile.findFirst.mockResolvedValueOnce({ id: 'manager-profile' });
    prisma.employeeProfile.findMany.mockResolvedValue([]);

    await expect(service.findProfile(managerUser, 'outside-profile')).rejects.toThrow('Employee not found');
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledTimes(1);
  });
});
