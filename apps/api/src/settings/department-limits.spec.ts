import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from './settings.service';

describe('SettingsService department plan limit', () => {
  it('blocks Professional department creation at three and counts inactive departments too', async () => {
    const department = { count: jest.fn().mockResolvedValue(3), findFirst: jest.fn(), create: jest.fn() };
    const tx = {
      $queryRaw: jest.fn(),
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ entitlements: { maxDepartments: 3 }, plan: { key: 'professional', entitlements: {} } }) },
      department,
      branch: { findFirst: jest.fn() },
      employeeProfile: { findFirst: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      organizationMembership: { findFirst: jest.fn().mockResolvedValue({ role: { key: 'org_admin', permissions: [] } }) },
      $transaction: jest.fn((callback: (client: unknown) => unknown) => callback(tx)),
    };
    const service = new SettingsService(prisma as unknown as PrismaService);

    await expect(service.createDepartment('org-1', 'admin-1', { name: 'Operations' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'DEPARTMENT_LIMIT_REACHED', currentCount: 3, limit: 3 }),
    });
    expect(department.count).toHaveBeenCalledWith({ where: { organizationId: 'org-1', deletedAt: null } });
    expect(department.create).not.toHaveBeenCalled();
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('allows Enterprise creation without a configured department cap', async () => {
    const created = { id: 'department-1', name: 'Operations' };
    const tx = {
      $queryRaw: jest.fn(),
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ entitlements: { modules: [] }, plan: { key: 'enterprise', entitlements: {} } }) },
      department: { count: jest.fn(), findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(created) },
      branch: { findFirst: jest.fn() },
      employeeProfile: { findFirst: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      organizationMembership: { findFirst: jest.fn().mockResolvedValue({ role: { key: 'org_admin', permissions: [] } }) },
      $transaction: jest.fn((callback: (client: unknown) => unknown) => callback(tx)),
    };
    const service = new SettingsService(prisma as unknown as PrismaService);
    await expect(service.createDepartment('org-1', 'admin-1', { name: 'Operations' })).resolves.toEqual(created);
    expect(tx.department.count).not.toHaveBeenCalled();
    expect(tx.auditLog.create).toHaveBeenCalled();
  });

  it('ignores a stale Enterprise department cap in subscription snapshots and plan catalogs', async () => {
    const created = { id: 'department-1', name: 'Operations' };
    const tx = {
      $queryRaw: jest.fn(),
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ entitlements: { maxDepartments: 1 }, plan: { key: 'enterprise', entitlements: { maxDepartments: 1 } } }) },
      department: { count: jest.fn(), findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(created) },
      branch: { findFirst: jest.fn() },
      employeeProfile: { findFirst: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      organizationMembership: { findFirst: jest.fn().mockResolvedValue({ role: { key: 'org_admin', permissions: [] } }) },
      $transaction: jest.fn((callback: (client: unknown) => unknown) => callback(tx)),
      department: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(1) },
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ entitlements: { maxDepartments: 1 }, plan: { key: 'enterprise', entitlements: { maxDepartments: 1 } } }) },
    };
    const service = new SettingsService(prisma as unknown as PrismaService);
    await expect(service.createDepartment('org-1', 'admin-1', { name: 'Operations' })).resolves.toEqual(created);
    await expect(service.listDepartments('org-1', 'admin-1')).resolves.toMatchObject({ limit: null, reached: false });
    expect(tx.department.count).not.toHaveBeenCalled();
  });
});
