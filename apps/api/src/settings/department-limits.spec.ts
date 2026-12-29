import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from './settings.service';

function harness(options: { activeCount?: number; limit?: number; planKey?: string; membership?: unknown } = {}) {
  const department = {
    count: jest.fn().mockResolvedValue(options.activeCount ?? 0),
    findFirst: jest.fn().mockResolvedValue(null),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ id: 'department-new', organizationId: 'org-1', name: 'Operations', isActive: true }),
    update: jest.fn().mockResolvedValue({ id: 'department-1', isActive: false }),
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ acquired: true }]),
    tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ entitlements: { maxDepartments: options.limit ?? 3 }, plan: { key: options.planKey ?? 'professional', entitlements: {} } }) },
    department,
    branch: { findFirst: jest.fn() },
    employeeProfile: { findFirst: jest.fn() },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    ...tx,
    organizationMembership: { findFirst: jest.fn().mockResolvedValue(options.membership ?? { role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-1', settings: {} } }) },
    attendanceRecord: { count: jest.fn().mockResolvedValue(7) },
    leaveApplication: { count: jest.fn().mockResolvedValue(2) },
    payrollRecord: { count: jest.fn().mockResolvedValue(4) },
    $transaction: jest.fn((callback: (client: unknown) => unknown) => callback(tx)),
  };
  return { service: new SettingsService(prisma as unknown as PrismaService), prisma, tx, department };
}

describe('SettingsService department limits and safe archive preview', () => {
  it('counts active departments only and blocks creation at the configured limit', async () => {
    const { service, department, tx } = harness({ activeCount: 3, limit: 3 });
    await expect(service.createDepartment('org-1', 'admin-1', { name: 'Operations' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'DEPARTMENT_LIMIT_REACHED', currentCount: 3, limit: 3 }),
    });
    expect(department.count).toHaveBeenCalledWith({ where: { organizationId: 'org-1', deletedAt: null, isActive: true } });
    expect(department.create).not.toHaveBeenCalled();
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('allows creation below the limit when an archived department has freed its active slot', async () => {
    const { service, department } = harness({ activeCount: 2, limit: 3 });
    await expect(service.createDepartment('org-1', 'admin-1', { name: 'Operations' })).resolves.toMatchObject({ name: 'Operations', isActive: true });
    expect(department.create).toHaveBeenCalledWith({ data: expect.objectContaining({ organizationId: 'org-1', name: 'Operations' }) });
  });

  it('keeps the active department count and limit consistent in the management response', async () => {
    const { service, prisma, department } = harness({ activeCount: 2, limit: 3 });
    department.findMany.mockResolvedValue([
      { id: 'active-1', isActive: true }, { id: 'active-2', isActive: true }, { id: 'archived-1', isActive: false },
    ]);
    prisma.department.count.mockResolvedValue(2);
    const result = await service.listDepartments('org-1', 'admin-1');
    expect(result).toMatchObject({ count: 2, limit: 3, reached: false });
    expect(prisma.department.count).toHaveBeenCalledWith({ where: { organizationId: 'org-1', deletedAt: null, isActive: true } });
  });

  it('does not let reactivation bypass the active department limit', async () => {
    const { service, department, tx } = harness({ activeCount: 3, limit: 3 });
    department.findFirst.mockResolvedValue({ id: 'department-archived', organizationId: 'org-1', name: 'Old department', isActive: false, branchId: null, headId: null, parentId: null });
    await expect(service.updateDepartment('org-1', 'admin-1', 'department-archived', { isActive: true })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(department.update).not.toHaveBeenCalled();
  });

  it('does not count inactive departments against the limit but still checks the tenant-scoped count', async () => {
    const { service, department } = harness({ activeCount: 1, limit: 2 });
    await service.createDepartment('org-1', 'admin-1', { name: 'Operations' });
    expect(department.count).toHaveBeenCalledWith({ where: { organizationId: 'org-1', deletedAt: null, isActive: true } });
    expect(department.create).toHaveBeenCalledTimes(1);
  });

  it('allows Enterprise creation without a configured department cap', async () => {
    const { service, department } = harness({ activeCount: 100, limit: 1, planKey: 'enterprise' });
    await expect(service.createDepartment('org-1', 'admin-1', { name: 'Operations' })).resolves.toMatchObject({ name: 'Operations' });
    expect(department.count).not.toHaveBeenCalled();
  });

  it('ignores a stale Enterprise department cap in subscription snapshots and plan catalogs', async () => {
    const { service, prisma, department } = harness({ planKey: 'enterprise' });
    prisma.tenantSubscription.findUnique.mockResolvedValue({ entitlements: { maxDepartments: 1 }, plan: { key: 'enterprise', entitlements: { maxDepartments: 1 } } });
    department.findMany.mockResolvedValue([]);
    prisma.department.count.mockResolvedValue(1);
    await expect(service.createDepartment('org-1', 'admin-1', { name: 'Operations' })).resolves.toMatchObject({ name: 'Operations' });
    await expect(service.listDepartments('org-1', 'admin-1')).resolves.toMatchObject({ limit: null, reached: false });
    expect(department.count).toHaveBeenCalledWith({ where: { organizationId: 'org-1', deletedAt: null, isActive: true } });
  });

  it('retains the legacy no-subscription behavior', async () => {
    const { service, tx, department } = harness();
    tx.tenantSubscription.findUnique.mockResolvedValue(null);
    await expect(service.createDepartment('org-1', 'admin-1', { name: 'Operations' })).resolves.toMatchObject({ name: 'Operations' });
    expect(department.count).not.toHaveBeenCalled();
  });

  it('provides an explicit-ID, tenant-scoped dry run with employee and historical references', async () => {
    const { service, prisma, department } = harness({ membership: { role: { key: 'hr_manager', permissions: [{ permission: { key: 'employees.view' } }, { permission: { key: 'employees.update' } }] }, organization: { id: 'org-1', settings: {} } } });
    department.findFirst.mockResolvedValue({ id: 'test-dept-id', name: 'TEST Audit Dept 20261228', code: 'TEST-AUDIT', isActive: true, _count: { employeeProfiles: 2, employmentRecords: 3, designations: 1, engagementAudience: 0, documentRequirements: 0, leavePolicies: 1, supportTickets: 0, shiftAssignments: 2, jobOpenings: 0, policyAudience: 0, holidays: 0 } });
    const result = await service.previewDepartmentArchive('org-1', 'hr-1', 'test-dept-id');
    expect(result).toMatchObject({ dryRun: true, organizationId: 'org-1', departmentId: 'test-dept-id', action: 'ARCHIVE_ONLY', willFreeActiveDepartmentSlot: true, deletesRecords: false, references: { employeeProfiles: 2, employmentRecords: 3, attendanceRecords: 7, leaveApplications: 2, payrollRecords: 4 } });
    expect(department.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'test-dept-id', organizationId: 'org-1', deletedAt: null } }));
    expect(prisma.attendanceRecord.count).toHaveBeenCalledWith({ where: { organizationId: 'org-1', employeeProfile: { organizationId: 'org-1', departmentId: 'test-dept-id' } } });
    expect(department.update).not.toHaveBeenCalled();
    expect(department.delete).toBeUndefined();
  });

  it('does not find an explicit department ID in another organization', async () => {
    const { service, department } = harness();
    department.findFirst.mockResolvedValue(null);
    await expect(service.previewDepartmentArchive('org-1', 'admin-1', 'department-from-org-2')).rejects.toBeInstanceOf(NotFoundException);
    expect(department.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'department-from-org-2', organizationId: 'org-1', deletedAt: null } }));
  });

  it('allows HR with employee management permission and denies HR without it in archive preview', async () => {
    const hr = harness({ membership: { role: { key: 'hr_manager', permissions: [{ permission: { key: 'employees.update' } }] }, organization: { id: 'org-1', settings: {} } } });
    hr.department.findFirst.mockResolvedValue({ id: 'dept-1', name: 'Operations', code: null, isActive: true, _count: {} });
    await expect(hr.service.previewDepartmentArchive('org-1', 'hr-1', 'dept-1')).resolves.toMatchObject({ dryRun: true });
    const denied = harness({ membership: { role: { key: 'hr_manager', permissions: [{ permission: { key: 'payroll.view' } }] }, organization: { id: 'org-1', settings: {} } } });
    await expect(denied.service.previewDepartmentArchive('org-1', 'hr-2', 'dept-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('denies employee and unpermissioned users access to the department directory', async () => {
    const employee = harness({ membership: { role: { key: 'employee', permissions: [{ permission: { key: 'employees.view' } }] }, organization: { id: 'org-1', settings: {} } } });
    await expect(employee.service.listDepartments('org-1', 'employee-1')).rejects.toBeInstanceOf(ForbiddenException);
    const unpermissioned = harness({ membership: { role: { key: 'hr_manager', permissions: [] }, organization: { id: 'org-1', settings: {} } } });
    await expect(unpermissioned.service.listDepartments('org-1', 'hr-2')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
