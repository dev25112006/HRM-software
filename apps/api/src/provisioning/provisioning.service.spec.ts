import { ConflictException } from '@nestjs/common';
import { ProvisioningService } from './provisioning.service';

const dto = {
  orderId: 'order_2026_001',
  organizationName: 'Acme',
  ownerEmail: 'owner@example.com',
  ownerName: 'Acme Owner',
  planKey: 'starter',
};

describe('ProvisioningService idempotency', () => {
  const request = {
    id: 'request-1',
    idempotencyKey: 'order_2026_001_hrm',
    orderId: dto.orderId,
    requestHash: '',
    status: 'AWAITING_ACCOUNT_PROVISIONING',
    organization: { id: 'org-1', name: 'Acme', slug: 'acme' },
  };
  const prisma: any = {
    commerceOrder: { findUnique: jest.fn() },
    provisioningRequest: { findUnique: jest.fn() },
  };
  const service = new ProvisioningService(prisma);

  beforeEach(() => {
    prisma.commerceOrder.findUnique.mockReset().mockResolvedValue({
      status: 'COMPLETED', organizationName: dto.organizationName,
      ownerEmail: dto.ownerEmail, plan: { key: dto.planKey },
    });
    prisma.provisioningRequest.findUnique.mockReset();
  });

  it('returns the completed organization without creating a second tenant', async () => {
    const { createHash } = await import('node:crypto');
    const requestHash = createHash('sha256').update(JSON.stringify(dto)).digest('hex');
    prisma.provisioningRequest.findUnique.mockResolvedValue({ ...request, requestHash });
    const result = await service.provision(dto, 'order_2026_001_hrm');
    expect(result.organization).toEqual(request.organization);
    expect(result.status).toBe('AWAITING_ACCOUNT_PROVISIONING');
    expect(prisma.commerceOrder.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.provisioningRequest.findUnique).toHaveBeenCalledTimes(1);
  });

  it('rejects reuse of an idempotency key for changed input', async () => {
    prisma.provisioningRequest.findUnique.mockResolvedValue({ ...request, requestHash: 'different' });
    await expect(service.provision(dto, 'order_2026_001_hrm')).rejects.toThrow(ConflictException);
  });

  it('creates a manual workspace with assigned plan, admin membership, and expiring invitation in one transaction', async () => {
    const manualPrisma: any = {
      subscriptionPlan: { findUnique: jest.fn().mockResolvedValue({ id: 'plan-1', isActive: true, product: { slug: 'hrm', isActive: true }, prices: [{ id: 'price-1', billingInterval: 'MONTHLY' }], entitlements: { maxUsers: 25, maxEmployees: 20 } }) },
      $transaction: jest.fn((callback: (value: unknown) => unknown) => callback(tx)),
    };
    const organization = { id: 'org-manual', name: 'Manual Org', slug: 'manual-org', status: 'ACTIVE' };
    const tx: any = {
      organization: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(organization) },
      user: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'user-1' }) },
      role: { create: jest.fn().mockResolvedValue({ id: 'role-1' }) },
      permission: { findMany: jest.fn().mockResolvedValue([{ id: 'permission-1' }]) },
      rolePermission: { createMany: jest.fn() }, tenantSubscription: { create: jest.fn().mockResolvedValue({ id: 'sub-1', status: 'TRIAL', trialEndsAt: new Date() }) },
      organizationMembership: { create: jest.fn() }, organizationInvitation: { create: jest.fn().mockImplementation(({ data }) => ({ id: 'invite-1', email: data.email, expiresAt: data.expiresAt })) }, auditLog: { create: jest.fn() },
    };
    const manual = new ProvisioningService(manualPrisma);
    const result = await manual.createManualWorkspace('platform-1', { organizationName: 'Manual Org', slug: 'manual-org', adminFullName: 'Alex Admin', adminEmail: 'ADMIN@example.com', planId: 'plan-1', status: 'TRIAL', trialDays: 14, billingInterval: 'MONTHLY', reason: 'Approved pilot access' });
    expect(result.organization).toMatchObject({ id: 'org-manual', slug: 'manual-org' });
    expect(result.subscription).toMatchObject({ status: 'TRIAL', planId: 'plan-1' });
    expect(result.invitationToken).toEqual(expect.any(String));
    expect(tx.tenantSubscription.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ planId: 'plan-1', status: 'TRIAL', priceId: 'price-1', entitlements: { maxUsers: 25, maxEmployees: 20 } }) }));
    expect(tx.organizationMembership.create).toHaveBeenCalledWith(expect.objectContaining({ data: { userId: 'user-1', organizationId: 'org-manual', roleId: 'role-1', isActive: false } }));
    expect(tx.organizationInvitation.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ email: 'admin@example.com', roleId: 'role-1', invitedById: 'platform-1' }) }));
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'tenant.workspace.manually_provisioned' }) }));
    expect(manualPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
  });

  it('rejects a duplicate manual workspace slug before provisioning', async () => {
    const tx: any = { organization: { findUnique: jest.fn().mockResolvedValue({ id: 'existing' }) } };
    const manual = new ProvisioningService({ subscriptionPlan: { findUnique: jest.fn().mockResolvedValue({ id: 'plan-1', isActive: true, product: { slug: 'hrm', isActive: true } }) }, $transaction: jest.fn((callback: (value: unknown) => unknown) => callback(tx)) } as any);
    await expect(manual.createManualWorkspace('platform-1', { organizationName: 'Manual Org', slug: 'taken', adminFullName: 'Alex Admin', adminEmail: 'alex@example.com', planId: 'plan-1', status: 'ACTIVE', reason: 'Approved access' })).rejects.toThrow('ORGANIZATION_SLUG_ALREADY_IN_USE');
    expect(tx.organization.create).toBeUndefined();
  });

  it('rejects a conflicting admin email without creating an organization', async () => {
    const tx: any = {
      organization: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn() },
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'existing-user' }) },
    };
    const manual = new ProvisioningService({ subscriptionPlan: { findUnique: jest.fn().mockResolvedValue({ id: 'plan-1', isActive: true, product: { slug: 'hrm', isActive: true }, prices: [] }) }, $transaction: jest.fn((callback: (value: unknown) => unknown) => callback(tx)) } as any);
    await expect(manual.createManualWorkspace('platform-1', { organizationName: 'Manual Org', slug: 'fresh-slug', adminFullName: 'Alex Admin', adminEmail: 'existing@example.com', planId: 'plan-1', status: 'ACTIVE', reason: 'Approved access' })).rejects.toThrow('ADMIN_EMAIL_ALREADY_IN_USE');
    expect(tx.organization.create).toBeUndefined();
  });

  it('creates a paid organization and subscription without creating users or invitations', async () => {
    const createdOrganization = { id: 'org-2', name: 'Acme', slug: 'acme', status: 'PENDING_PROVISIONING' };
    const tx: any = {
      commerceOrder: { findUnique: jest.fn().mockResolvedValue({ status: 'PAID' }) },
      provisioningRequest: { create: jest.fn().mockResolvedValue({ id: 'request-2' }), update: jest.fn() },
      organization: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(createdOrganization) },
      role: { create: jest.fn().mockResolvedValue({ id: 'role-2' }) },
      permission: { findMany: jest.fn().mockResolvedValue([]) },
      rolePermission: { createMany: jest.fn() },
      tenantSubscription: { create: jest.fn() },
      auditLog: { create: jest.fn() },
      user: { create: jest.fn() },
      organizationMembership: { create: jest.fn() },
      organizationInvitation: { create: jest.fn() },
    };
    prisma.commerceOrder.findUnique.mockResolvedValue({ status: 'PAID', organizationName: dto.organizationName, ownerEmail: dto.ownerEmail, plan: { key: dto.planKey } });
    prisma.provisioningRequest.findUnique.mockResolvedValue(null);
    prisma.subscriptionPlan = { findUnique: jest.fn().mockResolvedValue({ id: 'plan-1', key: 'starter', isActive: true, entitlements: {} }) };
    prisma.$transaction = jest.fn((callback: (value: unknown) => unknown) => callback(tx));
    const result = await service.provision(dto, 'paid-order-order_2026_001');
    expect(result.status).toBe('AWAITING_ACCOUNT_PROVISIONING');
    expect(tx.organization.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PENDING_PROVISIONING', email: dto.ownerEmail }) }));
    expect(tx.tenantSubscription.create).toHaveBeenCalled();
    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.organizationMembership.create).not.toHaveBeenCalled();
    expect(tx.organizationInvitation.create).not.toHaveBeenCalled();
  });
});
