import { BadRequestException } from '@nestjs/common';
import { PlanEntitlementService } from './plan-entitlement.service';

describe('PlanEntitlementService', () => {
  const configured = {
    maxEmployees: 25,
    maxStorageMb: 2500,
    modules: ['employees', 'attendance'],
  };

  it('enforces the saved employee limit from subscription entitlements', async () => {
    const prisma: any = {
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: configured, plan: { isActive: true, entitlements: configured } }) },
    };
    const service = new PlanEntitlementService(prisma);

    await expect(service.enforceEmployeeLimit(prisma, 'org-1', 26)).rejects.toThrow(BadRequestException);
    await expect(service.enforceEmployeeLimit(prisma, 'org-1', 25)).resolves.toBeUndefined();
  });

  it('counts unique registered memberships and excludes deleted and platform accounts', async () => {
    const prisma: any = { organizationMembership: { count: jest.fn().mockResolvedValue(2) } };
    const service = new PlanEntitlementService(prisma);
    await expect(service.countBillableUsers(prisma, 'org-1')).resolves.toBe(2);
    expect(prisma.organizationMembership.count).toHaveBeenCalledWith({ where: { organizationId: 'org-1', user: { deletedAt: null, platformRoleId: null } } });
  });

  it('excludes terminal employment records from active employee seat counts without deleting their profiles', async () => {
    const prisma: any = { organizationMembership: { count: jest.fn().mockResolvedValue(2) } };
    const service = new PlanEntitlementService(prisma);
    await expect(service.countBillableEmployees(prisma, 'org-1')).resolves.toBe(2);
    expect(prisma.organizationMembership.count).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        organizationId: 'org-1',
        role: { key: 'employee' },
        user: expect.objectContaining({ OR: [
          { employeeProfiles: { none: { organizationId: 'org-1' } } },
          { employeeProfiles: { some: { organizationId: 'org-1', deletedAt: null, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE'] } } } },
        ] }),
      }),
    }));
  });

  it('enforces the registered-user seat limit from the subscription snapshot', async () => {
    const subscription = { status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { maxUsers: 10 }, plan: { isActive: true, entitlements: {} } };
    const prisma: any = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue(subscription) } };
    const service = new PlanEntitlementService(prisma);
    await expect(service.enforceRegisteredUserLimit(prisma, 'org-1', 11)).rejects.toThrow('Registered user limit reached');
    await expect(service.enforceRegisteredUserLimit(prisma, 'org-1', 10)).resolves.toBeUndefined();
  });

  it('returns the saved employee, storage, and module entitlements for an organization', async () => {
    const prisma: any = {
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: configured, plan: { key: 'starter', isActive: true, entitlements: configured } }) },
      subscriptionPlan: { findUnique: jest.fn().mockResolvedValue({ key: 'starter', name: 'Starter', description: null, isActive: true, entitlements: configured }) },
    };
    const service = new PlanEntitlementService(prisma);

    const result = await service.checkOrganizationPlan('org-1');

    expect(result.entitlement).toMatchObject({ employeeLimit: 25, storageLimit: 2500, modules: ['employees', 'attendance'] });
  });
});
