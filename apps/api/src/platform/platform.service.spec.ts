import { Test, TestingModule } from '@nestjs/testing';
import { PlatformService } from './platform.service';
import { PrismaService } from '../prisma/prisma.service';
import { PlanEntitlementService } from './plan-entitlement.service';
import { CommerceService } from '../commerce/commerce.service';
import { ProvisioningService } from '../provisioning/provisioning.service';
import { AuthService } from '../auth/auth.service';
import { EmailService } from '../email/email.service';
import { PLAN_MODULES } from './plan-configuration';

describe('PlatformService', () => {
  let service: PlatformService;
  let prisma: any;
  let previousNodeEnv: string | undefined;

  const platformUser: any = { sub: 'platform-user', orgId: null, permissions: [] };

  beforeEach(async () => {
    previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    prisma = {
      $queryRaw: jest.fn(),
      $transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg))),
      user: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      organization: {
        count: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn(),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn(), count: jest.fn() },
      platformSetting: { findUnique: jest.fn() },
      organizationInvitation: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        update: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn(),
      },
      publicDemoRequest: {
        create: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
      },
      subscriptionPlan: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      product: { findFirst: jest.fn() },
      tenantSubscription: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
        update: jest.fn(),
      },
      tenantSubscriptionEvent: { findFirst: jest.fn().mockResolvedValue(null) },
      planPrice: { findFirst: jest.fn(), count: jest.fn() },
      role: {
        findFirst: jest.fn(),
        create: jest.fn(),
        upsert: jest.fn(),
        findUnique: jest.fn(),
      },
      platformInvitation: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      permission: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      rolePermission: {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      organizationMembership: {
        upsert: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        count: jest.fn().mockResolvedValue(3),
      },
      commerceInvoice: { findFirst: jest.fn().mockResolvedValue(null) },
      commerceOrder: { findFirst: jest.fn().mockResolvedValue(null) },
      commercePayment: { findFirst: jest.fn().mockResolvedValue(null) },
      employeeProfile: { count: jest.fn().mockResolvedValue(3) },
      provisioningRequest: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
      emailNotification: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      session: { updateMany: jest.fn() },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PlatformService,
        { provide: PrismaService, useValue: prisma },
        { provide: CommerceService, useValue: { sendProvisioningWelcomeEmail: jest.fn().mockResolvedValue({ status: 'SENT', sent: true }), sendManualWorkspaceInvitation: jest.fn().mockResolvedValue({ status: 'SENT', sent: true }) } },
        { provide: ProvisioningService, useValue: { createManualWorkspace: jest.fn() } },
        { provide: AuthService, useValue: { requestPasswordReset: jest.fn().mockResolvedValue({ accepted: true }) } },
        { provide: EmailService, useValue: { enqueue: jest.fn().mockResolvedValue({ id: 'email-1', status: 'PENDING', createdAt: new Date() }) } },
        { provide: PlanEntitlementService, useValue: { getPlanEntitlement: jest.fn().mockResolvedValue({ isActive: true, employeeLimit: null }), countBillableUsers: jest.fn().mockResolvedValue(0), countBillableEmployees: jest.fn().mockResolvedValue(0), enforceRegisteredUserLimit: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile();

    service = module.get<PlatformService>(PlatformService);
  });

  it('shows the central email outbox status for provisioning welcome messages', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    const createdAt = new Date('2026-12-28T12:00:00Z');
    prisma.provisioningRequest.findMany.mockResolvedValue([{ id: 'provision-1', order: { id: 'order-1', emailAttempts: [] }, organization: {}, primaryAdmin: null }]);
    prisma.emailNotification.findMany.mockResolvedValue([{ id: 'email-1', relatedEntityId: 'order-1', status: 'PENDING', createdAt, sentAt: null }]);
    const rows = await service.listPendingAccountProvisioning(platformUser);
    expect(rows[0].order.emailAttempts).toEqual([{ kind: 'MANUAL_WELCOME', status: 'PENDING', createdAt, sentAt: null }]);
  });

  it('returns audit context with secret-bearing payload keys redacted', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    prisma.auditLog.findMany.mockResolvedValue([{ id: 'log-1', userId: 'actor-1', organizationId: 'org-1', action: 'workspace.updated', entityType: 'Organization', entityId: 'org-1', createdAt: new Date(), ipAddress: '127.0.0.1', oldValues: { name: 'Old', resetToken: 'unsafe' }, newValues: { name: 'New', passwordHash: 'unsafe-too' }, user: { email: 'admin@example.test' }, organization: { name: 'Acme', slug: 'acme' } }]);
    prisma.auditLog.count.mockResolvedValue(1);
    const result = await service.listAuditLogs(platformUser, { page: 1, pageSize: 10 });
    expect(result.data[0]).toMatchObject({ user: { email: 'admin@example.test' }, organization: { name: 'Acme' }, metadata: { oldValues: { resetToken: '[redacted]' }, newValues: { passwordHash: '[redacted]' } } });
    expect(result.data[0]).not.toHaveProperty('oldValues');
  });

  it('returns only safe platform configuration state booleans', async () => {
    const prior = { SMTP_HOST: process.env.SMTP_HOST, SMTP_PORT: process.env.SMTP_PORT, SMTP_SECURE: process.env.SMTP_SECURE, SMTP_USER: process.env.SMTP_USER, SMTP_PASSWORD: process.env.SMTP_PASSWORD, SMTP_FROM_EMAIL: process.env.SMTP_FROM_EMAIL, PAYMENT_PROVIDER_MODE: process.env.PAYMENT_PROVIDER_MODE, PAYU_MERCHANT_KEY: process.env.PAYU_MERCHANT_KEY, PAYU_MERCHANT_SALT: process.env.PAYU_MERCHANT_SALT, PAYU_SUCCESS_URL: process.env.PAYU_SUCCESS_URL, PAYU_FAILURE_URL: process.env.PAYU_FAILURE_URL, PUBLIC_APP_URL: process.env.PUBLIC_APP_URL };
    Object.assign(process.env, { SMTP_HOST: 'smtp.test', SMTP_PORT: '587', SMTP_SECURE: 'false', SMTP_USER: 'mailer', SMTP_PASSWORD: 'test-only-password', SMTP_FROM_EMAIL: 'no-reply@example.test', PAYMENT_PROVIDER_MODE: 'payu', PAYU_MERCHANT_KEY: 'test-key', PAYU_MERCHANT_SALT: 'test-salt', PAYU_SUCCESS_URL: 'https://x.test/success', PAYU_FAILURE_URL: 'https://x.test/failure', PUBLIC_APP_URL: 'https://app.example.test' });
    const status = await (service as any).getSafeSystemStatus();
    expect(status).toEqual({ smtpEmail: 'ACTIVE', payuGateway: 'CONFIGURED' });
    expect(JSON.stringify(status)).not.toMatch(/encrypted-secret|salt|key/);
    for (const [key, value] of Object.entries(prior)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    expect(prisma.platformSetting.findUnique).not.toHaveBeenCalled();
  });

  it('marks SMTP blocked and PayU unconfigured when required environment settings are absent', async () => {
    const keys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_EMAIL', 'PAYMENT_PROVIDER_MODE', 'PAYU_MERCHANT_KEY', 'PAYU_MERCHANT_SALT', 'PAYU_SUCCESS_URL', 'PAYU_FAILURE_URL', 'PUBLIC_APP_URL'] as const;
    const prior = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    for (const key of keys) delete process.env[key];
    await expect((service as any).getSafeSystemStatus()).resolves.toEqual({ smtpEmail: 'BLOCKED', payuGateway: 'NOT_CONFIGURED' });
    for (const key of keys) { const value = prior[key]; if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  });

  afterEach(() => {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  });

  it('allows an authorized platform tenant manager to create a manual workspace without returning the invite token', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    const provisioning = (service as any).provisioning;
    provisioning.createManualWorkspace.mockResolvedValue({ organization: { id: 'org-manual', name: 'Manual', slug: 'manual', status: 'ACTIVE' }, subscription: { status: 'TRIAL', planId: 'plan-1' }, invitation: { id: 'invite-1', email: 'admin@example.com', expiresAt: new Date() }, invitationToken: 'secret-token' });
    const result = await service.createManualWorkspace(platformUser, { organizationName: 'Manual', slug: 'manual', adminFullName: 'Admin User', adminEmail: 'admin@example.com', planId: 'plan-1', status: 'TRIAL', trialDays: 14, reason: 'Approved pilot' } as any);
    expect(result).not.toHaveProperty('invitationToken');
    expect(result.emailDelivery).toEqual({ status: 'SENT', sent: true });
    expect(provisioning.createManualWorkspace).toHaveBeenCalledWith('platform-user', expect.objectContaining({ slug: 'manual' }));
  });

  it('forbids non-platform users from manually creating workspaces', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: null });
    await expect(service.createManualWorkspace(platformUser, { organizationName: 'Manual', slug: 'manual', adminFullName: 'Admin User', adminEmail: 'admin@example.com', planId: 'plan-1', status: 'ACTIVE', reason: 'Approved access' } as any)).rejects.toThrow('Insufficient permissions');
    expect((service as any).provisioning.createManualWorkspace).not.toHaveBeenCalled();
  });

  it('rejects users without a platform role', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: null });
    await expect(service.listOrganizations(platformUser)).rejects.toThrow('Insufficient permissions');
  });

  it.each(['professional', 'enterprise'])('creates %s with selected supported modules and returns its entitlement object', async (key) => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.plans.manage' } }] } });
    prisma.subscriptionPlan.findUnique.mockResolvedValue(null);
    prisma.product.findFirst.mockResolvedValue({ id: 'product-1', slug: 'hrm', isActive: true });
    const modules = key === 'professional' ? ['dashboard', 'employees', 'attendance', 'leave', 'recruitment', 'payroll', 'reports', 'settings'] : PLAN_MODULES.map(({ key: moduleKey }) => moduleKey);
    const entitlements = { maxUsers: key === 'professional' ? 15 : 60, maxEmployees: key === 'professional' ? 15 : 60, perUserMonthlyFeeMinor: key === 'professional' ? 4900 : 5900, modules, attendanceLocationRequired: key === 'enterprise' };
    const savedEntitlements = { ...entitlements, minimumBillableEmployees: 10, attendanceLocationRequired: key === 'enterprise', ...(key === 'enterprise' ? { salesEnabled: false } : {}) };
    prisma.subscriptionPlan.create.mockResolvedValue({ id: `${key}-id`, key, name: key, entitlements: savedEntitlements, isActive: false });

    const result = await service.createPlan(platformUser, { key, name: key, isActive: false, entitlements });

    expect(prisma.subscriptionPlan.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ key, entitlements: savedEntitlements }) }));
    expect(result.entitlements).toEqual(savedEntitlements);
  });

  it('updates an existing plan and returns normalized entitlements', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.plans.manage' } }] } });
    prisma.subscriptionPlan.findUnique.mockResolvedValue({ id: 'plan-1', name: 'Growth', description: null, tierRank: 2, isActive: false, entitlements: {} });
    const entitlements = { maxEmployees: 125, maxStorageMb: 25000, modules: ['employees', 'attendance', 'leave', 'payroll'], attendanceLocationRequired: false };
    const savedEntitlements = { ...entitlements, minimumBillableEmployees: 10, attendanceLocationRequired: false };
    prisma.subscriptionPlan.update.mockResolvedValue({ id: 'plan-1', name: 'Growth', entitlements: savedEntitlements, isActive: false });

    const result = await service.updatePlan(platformUser, 'plan-1', { entitlements, isActive: false });

    expect(prisma.subscriptionPlan.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ entitlements: savedEntitlements }) }));
    expect(result.entitlements).toEqual(savedEntitlements);
  });

  it('rejects inactive platform users', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: false, platformRole: { scope: 'PLATFORM', permissions: [] } });
    await expect(service.listOrganizations(platformUser)).rejects.toThrow('Insufficient permissions');
  });

  it('rejects platform users missing the required permission', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [] } });
    await expect(service.listOrganizations(platformUser)).rejects.toThrow('Insufficient permissions');
  });

  it('requires the explicit documents overview permission and returns aggregate-only metrics', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.documents.view' } }] } });
    prisma.$queryRaw.mockResolvedValue([{ organizations: 3n, documents: 14n, pending: 2n, approved: 10n, rejected: 2n }]);

    await expect(service.getDocumentPlatformOverview(platformUser)).resolves.toEqual({ scope: 'platform_aggregate', organizationsWithDocuments: 3, currentDocuments: 14, pendingReview: 2, approved: 10, rejectedOrResubmission: 2, employeeRecordsExposed: false });
  });

  it('does not disclose the document aggregate without platform.documents.view', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });

    await expect(service.getDocumentPlatformOverview(platformUser)).rejects.toThrow('Insufficient permissions');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('lists organizations for authorized platform users', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    prisma.organization.findMany.mockResolvedValue([{ id: 'org-1' }]);
    prisma.organization.count.mockResolvedValue(1);
    const result = await service.listOrganizations(platformUser);
    expect(result).toEqual({ data: [{ id: 'org-1' }], meta: { page: 1, pageSize: 25, total: 1, totalPages: 1 } });
    expect(prisma.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 25 }));
    expect(prisma.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({ include: expect.objectContaining({ tenantSubscription: expect.objectContaining({ select: expect.objectContaining({ billingCurrency: true, plan: expect.any(Object) }) }) }) }));
  });

  it('applies identical search and status filters to count and page data', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    prisma.organization.count.mockResolvedValue(54);
    prisma.organization.findMany.mockResolvedValue([{ id: 'org-26' }]);

    const result = await service.listOrganizations(platformUser, { page: 2, limit: 25, search: 'Acme', status: 'ACTIVE' });

    const where = {
      deletedAt: null,
      status: 'ACTIVE',
      OR: [
        { name: { contains: 'Acme', mode: 'insensitive' } },
        { slug: { contains: 'Acme', mode: 'insensitive' } },
      ],
    };
    expect(prisma.organization.count).toHaveBeenCalledWith({ where });
    expect(prisma.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({ where, skip: 25, take: 25 }));
    expect(result).toEqual({ data: [{ id: 'org-26' }], meta: { page: 2, pageSize: 25, total: 54, totalPages: 3 } });
  });

  it('clamps a page beyond the last page to the last available page', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    prisma.organization.count.mockResolvedValue(101);
    prisma.organization.findMany.mockResolvedValue([{ id: 'org-101' }]);

    const result = await service.listOrganizations(platformUser, { page: 99, limit: 100, search: undefined, status: undefined });

    expect(prisma.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 100, take: 100 }));
    expect(result).toEqual({ data: [{ id: 'org-101' }], meta: { page: 2, pageSize: 100, total: 101, totalPages: 2 } });
  });

  it('returns an empty first page with useful metadata when no organizations match', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { permissions: [{ permission: { key: 'platform.tenants.view' } }], scope: 'PLATFORM' } });
    prisma.organization.count.mockResolvedValue(0);
    prisma.organization.findMany.mockResolvedValue([]);

    await expect(service.listOrganizations(platformUser, { page: 1, limit: 25, search: 'not-found', status: undefined }))
      .resolves.toEqual({ data: [], meta: { page: 1, pageSize: 25, total: 0, totalPages: 1 } });
    expect(prisma.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 25 }));
  });

  it('uses the authoritative billable employee count for organization usage', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    prisma.tenantSubscription.findUnique.mockResolvedValue({ status: 'ACTIVE', trialEndsAt: null, plan: { key: 'professional', name: 'Professional' } });
    prisma.employeeProfile = { count: jest.fn().mockResolvedValue(99) };
    jest.spyOn((service as any).planEntitlementService, 'countBillableEmployees').mockResolvedValue(7);
    jest.spyOn((service as any).planEntitlementService, 'getPlanEntitlement').mockResolvedValue({ isActive: true, employeeLimit: 10 });

    await expect(service.getOrganizationUsage(platformUser, 'org-1')).resolves.toMatchObject({ employeeCount: 7, employeeLimit: 10, isWithinLimit: true });
    expect(prisma.employeeProfile.count).not.toHaveBeenCalled();
  });

  it('returns a bounded joined subscription page with stable organization sorting', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    prisma.organization.count.mockResolvedValue(26);
    const row = { id: 'org-26', name: 'Acme', slug: 'acme', tenantSubscription: { id: 'sub-1', status: 'ACTIVE', plan: { id: 'plan-1', name: 'Starter' }, price: { id: 'price-1', amountMinor: 1200 } } };
    prisma.organization.findMany.mockResolvedValue([row]);

    const result = await service.listSubscriptionsPage(platformUser, { page: 2, limit: 25, search: ' acme ', status: 'ACTIVE' });

    const where = {
      deletedAt: null,
      OR: [
        { name: { contains: 'acme', mode: 'insensitive' } },
        { slug: { contains: 'acme', mode: 'insensitive' } },
      ],
      tenantSubscription: { is: { status: 'ACTIVE' } },
    };
    expect(prisma.organization.count).toHaveBeenCalledWith({ where });
    expect(prisma.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: 25, take: 25,
      select: expect.objectContaining({ tenantSubscription: expect.any(Object) }),
    }));
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'RepeatableRead' });
    expect(result).toEqual({ data: [{ organization: expect.objectContaining({ id: 'org-26' }), subscription: expect.objectContaining({ id: 'sub-1', usage: expect.objectContaining({ registeredUsers: 3 }) }) }], meta: { page: 2, pageSize: 25, total: 26, totalPages: 2 } });
  });

  it('filters unassigned organizations and clamps pages after filtered counts', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    prisma.organization.count.mockResolvedValue(1);
    prisma.organization.findMany.mockResolvedValue([{ id: 'org-free', name: 'Free', tenantSubscription: null }]);

    const result = await service.listSubscriptionsPage(platformUser, { page: 9, limit: 25, search: undefined, status: 'UNASSIGNED' });

    const where = { deletedAt: null, tenantSubscription: { is: null } };
    expect(prisma.organization.count).toHaveBeenCalledWith({ where });
    expect(prisma.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({ where, skip: 0, take: 25 }));
    expect(result).toEqual({ data: [{ organization: { id: 'org-free', name: 'Free' }, subscription: null }], meta: { page: 1, pageSize: 25, total: 1, totalPages: 1 } });
  });

  it('filters expired trials and non-trial subscriptions using the displayed expiry rules', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    prisma.organization.count.mockResolvedValue(2);
    prisma.organization.findMany.mockResolvedValue([]);

    await service.listSubscriptionsPage(platformUser, { page: 1, limit: 25, status: 'EXPIRED' });

    const where = prisma.organization.count.mock.calls.at(-1)?.[0].where;
    const expiryFilters = where.tenantSubscription.is.OR as Array<{
      status?: 'TRIAL' | { notIn: string[] };
      trialEndsAt?: { lt: Date };
      endsAt?: { lt: Date };
    }>;
    const expiredTrial = expiryFilters.find((filter) => filter.status === 'TRIAL');
    const expiredNonTrial = expiryFilters.find((filter) => filter.status !== undefined && typeof filter.status !== 'string');
    expect(expiredTrial.trialEndsAt.lt).toBeInstanceOf(Date);
    expect(expiredTrial.trialEndsAt.lt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(expiredNonTrial.status.notIn).toEqual(['TRIAL', 'CANCELLED', 'SUSPENDED']);
    expect(expiredNonTrial.endsAt.lt).toEqual(expiredTrial.trialEndsAt.lt);
    expect(prisma.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
  });

  it('uses strict past-date comparisons so subscriptions expiring now or later are not expired', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    prisma.organization.count.mockResolvedValue(0);
    prisma.organization.findMany.mockResolvedValue([]);

    await service.listSubscriptionsPage(platformUser, { page: 1, limit: 25, status: 'EXPIRED' });

    const where = prisma.organization.count.mock.calls.at(-1)?.[0].where;
    const expiryFilters = where.tenantSubscription.is.OR as Array<{
      status?: 'TRIAL' | { notIn: string[] };
      trialEndsAt?: { lt: Date };
      endsAt?: { lt: Date };
    }>;
    const matchesExpiredFilter = (subscription: { status: string; trialEndsAt?: Date; endsAt?: Date }) => expiryFilters.some((filter) => {
      if (filter.status === 'TRIAL') {
        return subscription.status === 'TRIAL' && !!subscription.trialEndsAt && subscription.trialEndsAt < filter.trialEndsAt!.lt;
      }
      if (filter.status && 'notIn' in filter.status) {
        return !filter.status.notIn.includes(subscription.status) && !!subscription.endsAt && subscription.endsAt < filter.endsAt!.lt;
      }
      return false;
    });
    const threshold = expiryFilters[0].trialEndsAt!.lt;
    expect(matchesExpiredFilter({ status: 'TRIAL', trialEndsAt: new Date(threshold.getTime() - 1) })).toBe(true);
    expect(matchesExpiredFilter({ status: 'TRIAL', trialEndsAt: threshold })).toBe(false);
    expect(matchesExpiredFilter({ status: 'ACTIVE', endsAt: new Date(threshold.getTime() - 1) })).toBe(true);
    expect(matchesExpiredFilter({ status: 'ACTIVE', endsAt: new Date(threshold.getTime() + 1) })).toBe(false);
    expect(matchesExpiredFilter({ status: 'CANCELLED', endsAt: new Date(threshold.getTime() - 1) })).toBe(false);
  });

  it('denies users without platform tenant view permission before querying subscription rows', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'member', isActive: true, platformRole: null });
    await expect(service.listSubscriptionsPage(platformUser)).rejects.toThrow('Insufficient permissions');
    expect(prisma.organization.findMany).not.toHaveBeenCalled();
    expect(prisma.organization.count).not.toHaveBeenCalled();
  });

  it('updates organization status and records an audit log', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-1', status: 'ACTIVE' });
    prisma.organization.update.mockResolvedValue({ id: 'org-1', status: 'SUSPENDED' });
    const result = await service.updateOrganizationStatus(platformUser, 'org-1', 'SUSPENDED' as any);
    expect(result.status).toBe('SUSPENDED');
    expect(prisma.auditLog.create).toHaveBeenCalled();
  });
  it('rejects primary-admin invitation links', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findUnique.mockResolvedValue({ id: 'org-1', status: 'ACTIVE' });
    prisma.role.findFirst.mockResolvedValue({ id: 'role-1', key: 'org_admin' });
    await expect(service.createInvitation(platformUser, { organizationId: 'org-1', email: 'admin@acme.com' })).rejects.toThrow('PRIMARY_ADMIN_REQUIRES_MANUAL_PROVISIONING');
    expect(prisma.organizationInvitation.create).not.toHaveBeenCalled();
  });

  it('rejects duplicate pending invitations', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findUnique.mockResolvedValue({ id: 'org-1', status: 'ACTIVE' });
    prisma.role.findFirst.mockResolvedValue({ id: 'role-1' });
    prisma.organizationInvitation.findFirst.mockResolvedValue({ id: 'inv-1' });
    await expect(service.createInvitation(platformUser, { organizationId: 'org-1', email: 'admin@acme.com' })).rejects.toThrow('pending invitation already exists');
  });

  it('accepts an invitation and creates membership', async () => {
    prisma.organizationInvitation.findUnique.mockResolvedValue({ id: 'inv-1', email: 'admin@acme.com', status: 'PENDING', expiresAt: new Date(Date.now() + 10000), organizationId: 'org-1', roleId: 'role-1', organization: { id: 'org-1', status: 'ACTIVE' }, role: { id: 'role-1' } });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'user-1', email: 'admin@acme.com' });
    prisma.organizationInvitation.update.mockResolvedValue({ id: 'inv-1', status: 'REDEEMED' });
    const result = await service.acceptInvitation({ token: 'token', password: 'password123' });
    expect(result.user.id).toBe('user-1');
    expect(prisma.organizationMembership.upsert).toHaveBeenCalled();
  });

  it('rejects expired invitations', async () => {
    prisma.organizationInvitation.findUnique.mockResolvedValue({ id: 'inv-1', email: 'admin@acme.com', status: 'PENDING', expiresAt: new Date(Date.now() - 10000), organizationId: 'org-1', organization: { id: 'org-1', status: 'ACTIVE' } });
    prisma.organizationInvitation.update.mockResolvedValue({ id: 'inv-1', status: 'EXPIRED' });
    await expect(service.acceptInvitation({ token: 'token', password: 'password123' })).rejects.toThrow('expired');
  });

  it('issues a fresh one-use activation link while persisting only its hash', async () => {
    const priorAppUrl = process.env.APP_URL;
    process.env.APP_URL = 'https://peoplepilot.example';
    try {
      prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
      prisma.organizationInvitation.findUnique.mockResolvedValue({ id: 'inv-1', organizationId: 'org-1', email: 'member@example.test', status: 'PENDING', roleId: 'role-1', expiresAt: new Date(Date.now() - 1000), redeemedAt: null, revokedAt: null, organization: { id: 'org-1', name: 'Acme', status: 'ACTIVE' }, role: { id: 'role-1', key: 'org_admin', name: 'Organization Admin' } });
      prisma.organizationInvitation.update.mockImplementation(async ({ data }: any) => ({ id: 'inv-1', ...data }));
      const result = await service.issueInvitationLink(platformUser as any, 'inv-1');
      const parsed = new URL(result.activationUrl);
      const token = new URLSearchParams(parsed.hash.slice(1)).get('token');
      expect(parsed.origin).toBe('https://peoplepilot.example');
      expect(parsed.pathname).toBe('/activate');
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(prisma.organizationInvitation.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'inv-1' }, data: expect.objectContaining({ tokenHash: expect.any(String), expiresAt: expect.any(Date) }) }));
      const storedHash = prisma.organizationInvitation.update.mock.calls[0][0].data.tokenHash;
      expect(storedHash).not.toBe(token);
      expect(prisma.emailNotification.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ relatedEntityId: 'inv-1', status: { in: ['PENDING', 'RETRYING'] } }), data: expect.objectContaining({ encryptedPayload: '', failureReason: 'EMAIL_INVITATION_TOKEN_ROTATED' }) }));
      expect(result).not.toHaveProperty('tokenHash');
      expect(JSON.stringify(prisma.auditLog.create.mock.calls)).not.toContain(token);
    } finally {
      if (priorAppUrl === undefined) delete process.env.APP_URL; else process.env.APP_URL = priorAppUrl;
    }
  });

  it('resends through the platform provider and records only safe delivery metadata', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organizationInvitation.findUnique.mockResolvedValue({ id: 'inv-2', organizationId: 'org-2', email: 'member@example.test', status: 'PENDING', roleId: 'role-2', expiresAt: new Date(Date.now() + 10000), redeemedAt: null, revokedAt: null, organization: { id: 'org-2', name: 'Acme', status: 'ACTIVE' }, role: { id: 'role-2', key: 'employee', name: 'Employee' } });
    prisma.organizationInvitation.update.mockImplementation(async ({ data }: any) => ({ id: 'inv-2', ...data }));
    const result = await service.resendInvitation(platformUser as any, 'inv-2');
    expect(result.emailDelivery.status).toBe('PENDING');
    expect(JSON.stringify(result)).not.toMatch(/token|activationUrl/i);
    expect((service as any).email.enqueue).toHaveBeenCalledWith(prisma, expect.objectContaining({ organizationId: 'org-2', category: 'PLATFORM_INVITATION', platformProvider: true, recipient: 'member@example.test', relatedEntityId: 'inv-2' }));
  });

  it('rejects resend attempts when an invitation email was just queued', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organizationInvitation.findUnique.mockResolvedValue({ id: 'inv-3', organizationId: 'org-3', email: 'member@example.test', status: 'PENDING', roleId: 'role-3', expiresAt: new Date(Date.now() + 10000), redeemedAt: null, revokedAt: null, organization: { id: 'org-3', name: 'Acme', status: 'ACTIVE' }, role: { id: 'role-3', key: 'employee', name: 'Employee' } });
    prisma.emailNotification.findFirst.mockResolvedValue({ id: 'recent-email' });
    await expect(service.resendInvitation(platformUser as any, 'inv-3')).rejects.toMatchObject({ status: 429 });
    expect((service as any).email.enqueue).not.toHaveBeenCalled();
  });

  it('denies link issuing without the platform tenant manage permission', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'org-admin', isActive: true, platformRole: null });
    await expect(service.issueInvitationLink({ sub: 'org-admin' } as any, 'inv-4')).rejects.toThrow('Insufficient permissions');
    expect(prisma.organizationInvitation.findUnique).not.toHaveBeenCalled();
  });

  it('lists invitation delivery metadata without selecting or returning token hashes', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.view' } }] } });
    const createdAt = new Date('2026-12-30T10:00:00Z');
    const attemptedAt = new Date('2026-12-30T10:01:00Z');
    prisma.organizationInvitation.findMany.mockResolvedValue([{ id: 'inv-5', organizationId: 'org-5', email: 'solution@example.test', roleId: 'role-admin', status: 'PENDING', expiresAt: new Date(Date.now() + 60_000), redeemedAt: null, revokedAt: null, createdAt, organization: { id: 'org-5', name: 'MYR Advance Solution', slug: 'myr-advance' }, role: { id: 'role-admin', name: 'Organization Admin', key: 'org_admin' } }]);
    prisma.emailNotification.findMany.mockResolvedValue([{ relatedEntityId: 'inv-5', status: 'FAILED', failureReason: 'EMAIL_PROVIDER_EAUTH', failureMessage: 'SMTP authentication failed.', createdAt, sentAt: null, deliveryAttempts: [{ attemptedAt, status: 'FAILED' }] }]);
    const result = await service.listInvitations({ sub: 'platform-user' } as any);
    expect(result[0]).toMatchObject({ email: 'solution@example.test', organization: { name: 'MYR Advance Solution' }, role: { key: 'org_admin' }, deliveryStatus: 'FAILED', deliveryFailureMessage: 'SMTP authentication failed.', lastEmailAttemptAt: attemptedAt });
    expect(prisma.organizationInvitation.findMany.mock.calls[0][0].select).not.toHaveProperty('tokenHash');
    expect(JSON.stringify(result)).not.toMatch(/tokenHash|activationUrl/i);
  });

  it('creates the primary admin only for verified paid orders without returning credentials', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    const organization = { id: 'org-1', name: 'Acme', status: 'PENDING_PROVISIONING' };
    const order = { id: 'order-1', status: 'COMPLETED', payments: [{ status: 'SUCCEEDED', verifiedAt: new Date() }] };
    const pending = { id: 'request-1', orderId: 'order-1', status: 'AWAITING_ACCOUNT_PROVISIONING', primaryAdminUserId: null, organization, order, primaryAdmin: null };
    prisma.user.findUnique.mockResolvedValueOnce({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.provisioningRequest.findUnique.mockResolvedValue(pending);
    prisma.organization.findFirst.mockResolvedValue(null);
    prisma.subscriptionPlan.findUnique.mockResolvedValue({ id: 'plan-1', entitlements: {} });
    prisma.role.findFirst.mockResolvedValue({ id: 'role-1', key: 'org_admin' });
    prisma.user.create.mockResolvedValue({ id: 'admin-1', email: 'admin@acme.com', firstName: 'Jane', lastName: 'Owner' });
    prisma.organization.update.mockResolvedValue({});
    prisma.tenantSubscription.update.mockResolvedValue({});
    prisma.provisioningRequest.update.mockResolvedValue({});
    prisma.$transaction.mockImplementation(async (callback: any) => callback(prisma));
    const result = await service.createProvisionedAdmin(platformUser, 'order-1', { organizationName: 'Acme', organizationEmail: 'office@acme.com', adminFullName: 'Jane Owner', adminEmail: 'admin@acme.com', planId: 'plan-1', organizationStatus: 'ACTIVE' });
    expect(result.admin).toEqual({ id: 'admin-1', email: 'admin@acme.com', firstName: 'Jane', lastName: 'Owner' });
    expect(JSON.stringify(result)).not.toMatch(/password|credential/i);
    expect((service as any).auth.requestPasswordReset).toHaveBeenCalledWith('admin@acme.com');
    expect(prisma.user.create.mock.calls[0][0].data).toMatchObject({ mustChangePassword: true, email: 'admin@acme.com' });
    expect(prisma.organizationMembership.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: 'admin-1', organizationId: 'org-1', roleId: 'role-1' }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'tenant.credential.issued', newValues: expect.not.objectContaining({ password: expect.anything() }) }) }));
  });

  it('rejects an already registered primary-admin email before creating an account', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    prisma.user.findUnique.mockResolvedValueOnce({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.user.findFirst.mockResolvedValueOnce({ id: 'existing-user' });
    await expect(service.createProvisionedAdmin(platformUser, 'order-1', { organizationName: 'Acme', organizationEmail: 'office@acme.com', adminFullName: 'Jane Owner', adminEmail: 'admin@acme.com', planId: 'plan-1', organizationStatus: 'ACTIVE' })).rejects.toThrow('ADMIN_EMAIL_ALREADY_IN_USE');
    expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { email: { equals: 'admin@acme.com', mode: 'insensitive' } }, select: { id: true } });
    expect(prisma.provisioningRequest.findUnique).not.toHaveBeenCalled();
  });

  it('rejects an organization contact email already owned by another tenant', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    const organization = { id: 'org-1', name: 'Acme', status: 'PENDING_PROVISIONING' };
    const pending = { id: 'request-1', orderId: 'order-1', status: 'AWAITING_ACCOUNT_PROVISIONING', primaryAdminUserId: null, primaryAdmin: null, organization, order: { id: 'order-1', status: 'COMPLETED', payments: [{ status: 'SUCCEEDED', verifiedAt: new Date() }] } };
    prisma.user.findUnique.mockResolvedValueOnce({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.provisioningRequest.findUnique.mockResolvedValue(pending);
    prisma.organization.findFirst.mockResolvedValue({ id: 'another-org' });

    await expect(service.createProvisionedAdmin(platformUser, 'order-1', { organizationName: 'Acme', organizationEmail: 'Office@Acme.com', adminFullName: 'Jane Owner', adminEmail: 'admin@acme.com', planId: 'plan-1', organizationStatus: 'ACTIVE' })).rejects.toThrow('ORGANIZATION_EMAIL_ALREADY_IN_USE');
    expect(prisma.organization.findFirst).toHaveBeenCalledWith({ where: { email: { equals: 'office@acme.com', mode: 'insensitive' }, id: { not: 'org-1' }, deletedAt: null }, select: { id: true } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('denies organization employee and HR roles from provisioning customer organizations', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'member-user', isActive: true, platformRole: null });
    for (const role of ['employee', 'hr_manager']) {
      await expect(service.createProvisionedAdmin({ sub: 'member-user', role, permissions: ['platform.tenants.manage'] } as any, 'order-1', { organizationName: 'Acme', organizationEmail: 'office@acme.com', adminFullName: 'Jane Owner', adminEmail: 'admin@acme.com', planId: 'plan-1', organizationStatus: 'ACTIVE' })).rejects.toThrow('Insufficient permissions');
    }
    expect(prisma.provisioningRequest.findUnique).not.toHaveBeenCalled();
  });

  it('does not send welcome credentials when transactional account creation fails', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    const pending = { id: 'request-1', orderId: 'order-1', status: 'AWAITING_ACCOUNT_PROVISIONING', primaryAdminUserId: null, primaryAdmin: null, organization: { id: 'org-1', name: 'Acme', status: 'PENDING_PROVISIONING' }, order: { id: 'order-1', status: 'COMPLETED', payments: [{ status: 'SUCCEEDED', verifiedAt: new Date() }] } };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.provisioningRequest.findUnique.mockResolvedValue(pending);
    prisma.organization.findFirst.mockResolvedValue(null);
    prisma.subscriptionPlan.findUnique.mockResolvedValue({ id: 'plan-1', entitlements: {} });
    prisma.role.findFirst.mockResolvedValue({ id: 'role-1', key: 'org_admin' });
    prisma.user.create.mockRejectedValue(new Error('USER_CREATE_FAILED'));
    prisma.$transaction.mockImplementation(async (callback: any) => callback(prisma));
    const sendWelcome = jest.spyOn((service as any).commerce, 'sendProvisioningWelcomeEmail');

    await expect(service.createProvisionedAdmin(platformUser, 'order-1', { organizationName: 'Acme', organizationEmail: 'office@acme.com', adminFullName: 'Jane Owner', adminEmail: 'admin@acme.com', planId: 'plan-1', organizationStatus: 'ACTIVE' })).rejects.toThrow('USER_CREATE_FAILED');
    expect(sendWelcome).not.toHaveBeenCalled();
  });

  it('reissues credentials after email failure without creating a second admin', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    const provisioning = { id: 'request-1', orderId: 'order-1', status: 'COMPLETED', organization: { id: 'org-1', name: 'Acme' }, order: { id: 'order-1', status: 'COMPLETED', payments: [{ status: 'SUCCEEDED', verifiedAt: new Date() }] }, primaryAdmin: { id: 'admin-1', email: 'admin@acme.com', firstName: 'Jane', lastName: 'Owner' } };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.provisioningRequest.findUnique.mockResolvedValue(provisioning);
    prisma.$transaction.mockImplementation(async (callback: any) => callback(prisma));
    const sendWelcome = jest.spyOn((service as any).commerce, 'sendProvisioningWelcomeEmail').mockResolvedValue({ status: 'FAILED', sent: false });

    const result = await service.resendProvisionedAdminCredentials(platformUser, 'order-1');

    expect(result.emailDelivery.status).toBe('FAILED');
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'admin-1' }, data: expect.objectContaining({ mustChangePassword: true }) }));
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(sendWelcome).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'order-1', adminUserId: 'admin-1' }));
    expect((service as any).auth.requestPasswordReset).toHaveBeenCalledWith('admin@acme.com');
    expect(JSON.stringify(sendWelcome.mock.calls)).not.toContain(prisma.user.update.mock.calls[0][0].data.passwordHash);
  });

  it('creates and lists public demo requests', async () => {
    prisma.publicDemoRequest.create.mockResolvedValue({ id: 'demo-1', name: 'Jane', email: 'jane@example.com', company: 'Acme' });
    const result = await service.createDemoRequest({ name: 'Jane', email: 'jane@example.com', company: 'Acme' }, '127.0.0.1');
    expect(result.id).toBe('demo-1');
  });

  it('assigns a subscription plan to an organization', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-1' });
    prisma.subscriptionPlan.findFirst.mockResolvedValue({ id: 'plan-1', key: 'professional', entitlements: { maxUsers: 15, maxEmployees: 15, perUserMonthlyFeeMinor: 4900 } });
    prisma.tenantSubscription.upsert.mockResolvedValue({ id: 'sub-1', organizationId: 'org-1', planId: 'plan-1', status: 'TRIAL' });
    const result = await service.assignSubscription(platformUser, 'org-1', { planKey: 'professional' });
    expect(result.id).toBe('sub-1');
    expect(prisma.tenantSubscription.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ planId: 'plan-1', status: 'TRIAL', entitlements: expect.objectContaining({ maxUsers: 15, maxEmployees: 15, perUserMonthlyFeeMinor: 4900, additionalEmployeeCapacity: 0 }) }),
      create: expect.objectContaining({ organizationId: 'org-1', planId: 'plan-1', status: 'TRIAL', entitlements: expect.objectContaining({ maxUsers: 15, maxEmployees: 15, perUserMonthlyFeeMinor: 4900, additionalEmployeeCapacity: 0 }) }),
    }));
  });

  it('rejects invalid additional employee capacity before subscription persistence', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-1' });
    prisma.subscriptionPlan.findFirst.mockResolvedValue({ id: 'plan-1', key: 'professional', isActive: true, entitlements: { minimumBillableEmployees: 10 } });
    for (const additionalEmployeeCapacity of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(service.assignSubscription(platformUser, 'org-1', { planKey: 'professional', additionalEmployeeCapacity })).rejects.toThrow('INVALID_ADDITIONAL_EMPLOYEE_CAPACITY');
    }
    expect(prisma.tenantSubscription.upsert).not.toHaveBeenCalled();
  });

  it('defaults a trial end date to fourteen days from assignment when omitted', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-1' });
    prisma.subscriptionPlan.findFirst.mockResolvedValue({ id: 'plan-1', key: 'professional', isActive: true, entitlements: { minimumBillableEmployees: 10 } });
    prisma.tenantSubscription.upsert.mockResolvedValue({ id: 'sub-1', organizationId: 'org-1', planId: 'plan-1', status: 'TRIAL' });
    const before = Date.now();
    await service.assignSubscription(platformUser, 'org-1', { planKey: 'professional', status: 'TRIAL' });
    const saved = prisma.tenantSubscription.upsert.mock.calls.at(-1)![0].create.trialEndsAt as Date;
    expect(saved.getTime()).toBeGreaterThanOrEqual(before + 14 * 86_400_000 - 100);
    expect(saved.getTime()).toBeLessThanOrEqual(Date.now() + 14 * 86_400_000 + 100);
  });

  it.each([
    ['catalog approval', true, false],
    ['deployment safety', false, true],
  ])('blocks Enterprise assignment when the %s gate is disabled', async (_gate, deploymentEnabled, catalogApproved) => {
    const priorGate = process.env.PLAN_2_SALES_ENABLED;
    process.env.PLAN_2_SALES_ENABLED = String(deploymentEnabled);
    const admin = { sub: 'platform-user', permissions: [] };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-1' });
    prisma.subscriptionPlan.findFirst.mockResolvedValue({ id: 'enterprise-plan', key: 'enterprise', isActive: true, entitlements: { salesEnabled: catalogApproved } });
    try {
      await expect(service.assignSubscription(admin, 'org-1', { planKey: 'enterprise' })).rejects.toThrow('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
      expect(prisma.tenantSubscription.upsert).not.toHaveBeenCalled();
    } finally {
      if (priorGate === undefined) delete process.env.PLAN_2_SALES_ENABLED; else process.env.PLAN_2_SALES_ENABLED = priorGate;
    }
  });

  it('blocks activating a plan when registered workspace users exceed its seat cap', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-1' });
    prisma.subscriptionPlan.findFirst.mockResolvedValue({ id: 'plan-1', key: 'professional', isActive: true, entitlements: { maxUsers: 15, maxEmployees: 15, perUserMonthlyFeeMinor: 4900 } });
    prisma.planPrice.findFirst.mockResolvedValue({ id: 'price-1' });
    jest.spyOn((service as any).planEntitlementService, 'countBillableUsers').mockResolvedValue(16);
    jest.spyOn((service as any).planEntitlementService, 'countBillableEmployees').mockResolvedValue(0);
    await expect(service.assignSubscription(platformUser, 'org-1', { planKey: 'professional', priceId: 'price-1', status: 'ACTIVE' })).rejects.toThrow('Workspace registered-user count exceeds the selected plan limit');
    expect(prisma.tenantSubscription.upsert).not.toHaveBeenCalled();
  });

  it('rejects a billing currency that does not match the confirmed country', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-1' });
    prisma.subscriptionPlan.findFirst.mockResolvedValue({ id: 'plan-1', key: 'professional', isActive: true, entitlements: { maxUsers: 15, maxEmployees: 15 } });
    await expect(service.assignSubscription(platformUser, 'org-1', { planKey: 'professional', billingCountry: 'SA', billingCurrency: 'INR' })).rejects.toThrow('BILLING_CURRENCY_MUST_MATCH_CONFIRMED_COUNTRY');
  });

  it('only accepts a current positive recurring INR catalog price when assigning an active subscription', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-1' });
    prisma.subscriptionPlan.findFirst.mockResolvedValue({ id: 'plan-1', key: 'professional', entitlements: { maxUsers: 15, maxEmployees: 15, perUserMonthlyFeeMinor: 4900 } });
    prisma.planPrice.findFirst.mockResolvedValue(null);

    await expect(service.assignSubscription(platformUser, 'org-1', { planKey: 'professional', priceId: 'one-time-usd-price', status: 'ACTIVE' })).rejects.toThrow('Select an active base price in the locked currency and a supported billing cycle');
    expect(prisma.planPrice.findFirst).toHaveBeenCalledWith({ where: { id: 'one-time-usd-price', planId: 'plan-1', isActive: true, amountMinor: { gt: 0 }, currency: 'INR', pricingKind: 'BASE', billingInterval: { in: ['YEARLY', 'SIX_MONTHLY'] } } });
    expect(prisma.tenantSubscription.upsert).not.toHaveBeenCalled();
  });

  it('blocks workspace deletion when an invoice or verified payment exists and leaves tenant records intact', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-1', name: 'Acme', slug: 'acme' });
    prisma.commerceInvoice.findFirst.mockResolvedValue({ id: 'invoice-1', invoiceNumber: 'INV-1' });
    await expect(service.deleteOrganization(platformUser, 'org-1')).rejects.toThrow('WORKSPACE_HAS_FINANCIAL_RECORDS');
    expect(prisma.organization.update).not.toHaveBeenCalled();
    expect(prisma.organizationMembership.deleteMany).not.toHaveBeenCalled();
  });

  it('soft deletes an eligible workspace, removes invitations and memberships, and preserves its audit history', async () => {
    const actor = { sub: 'platform-user', permissions: [] };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-1', name: 'Acme', slug: 'acme', email: 'contact@acme.test' });
    prisma.organizationMembership.findMany.mockResolvedValue([{ userId: 'owner-1' }]);
    prisma.organizationMembership.count.mockResolvedValue(0);
    prisma.user.findFirst.mockResolvedValue({ id: 'owner-1' });
    const result = await service.deleteOrganization(actor as any, 'org-1');
    expect(result).toEqual({ deleted: true, organizationId: 'org-1', name: 'Acme', slug: 'acme' });
    expect(prisma.organizationInvitation.deleteMany).toHaveBeenCalledWith({ where: { organizationId: 'org-1' } });
    expect(prisma.organizationMembership.deleteMany).toHaveBeenCalledWith({ where: { organizationId: 'org-1' } });
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'owner-1' }, data: expect.objectContaining({ isActive: false, deletedAt: expect.any(Date), email: 'deleted+owner-1@invalid.myr' }) }));
    expect(prisma.organization.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'org-1' }, data: expect.objectContaining({ status: 'CLOSED', deletedAt: expect.any(Date), email: null, slug: expect.stringMatching(/^acme-deleted-/) }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'platform.organization.delete', organizationId: 'org-1' }) }));
  });

  it('requires platform tenant management permission to delete a workspace', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [] } });
    await expect(service.deleteOrganization(platformUser, 'org-1')).rejects.toThrow('Insufficient permissions');
    expect(prisma.organization.findFirst).not.toHaveBeenCalled();
  });

  it('reports restricted tenant foreign keys clearly and rolls workspace deletion back', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-1', name: 'Acme', slug: 'acme' });
    prisma.organizationMembership.deleteMany.mockRejectedValue({ code: 'P2003' });
    await expect(service.deleteOrganization(platformUser, 'org-1')).rejects.toThrow('WORKSPACE_HAS_RESTRICTED_TENANT_RECORDS');
    expect(prisma.organization.update).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('initiates a time-limited reset flow for an authorized platform user and audits it without returning a token', async () => {
    const actor = { sub: 'platform-user', permissions: [] };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.users.manage' } }] } });
    prisma.user.findFirst.mockResolvedValue({ id: 'target-user', email: 'target@example.test' });
    const result = await service.resetPlatformUserPassword(actor as any, 'target-user');
    expect(result).toEqual({ accepted: true });
    expect((service as any).auth.requestPasswordReset).toHaveBeenCalledWith('target@example.test');
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'platform.user.password_reset_requested', entityId: 'target-user' }) }));
    expect(JSON.stringify(result)).not.toMatch(/[a-f0-9]{64}/i);
  });

  it('requires platform user management permission before initiating a password reset', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [] } });
    await expect(service.resetPlatformUserPassword(platformUser, 'target-user')).rejects.toThrow('Insufficient permissions');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect((service as any).auth.requestPasswordReset).not.toHaveBeenCalled();
  });

  it('does not allow status-only activation without a valid recurring price', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.tenantSubscription.findUnique.mockResolvedValue({ id: 'sub-1', status: 'SUSPENDED', plan: { name: 'Professional', entitlements: { maxUsers: 15, maxEmployees: 15 } }, price: null, endsAt: null });

    await expect(service.updateSubscriptionStatus(platformUser, 'org-1', 'ACTIVE')).rejects.toThrow('A valid INR yearly or six-monthly plan price is required');
    expect(prisma.tenantSubscription.update).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('rechecks seat and employee limits on status-only activation', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.tenantSubscription.findUnique.mockResolvedValue({ id: 'sub-1', status: 'SUSPENDED', plan: { name: 'Professional', entitlements: { maxUsers: 15, maxEmployees: 15 } }, price: { amountMinor: 50000, currency: 'INR', billingInterval: 'YEARLY' }, endsAt: null });
    jest.spyOn((service as any).planEntitlementService, 'countBillableUsers').mockResolvedValue(16);

    await expect(service.updateSubscriptionStatus(platformUser, 'org-1', 'ACTIVE')).rejects.toThrow('has 16 registered users and the plan allows 15');
    expect(prisma.tenantSubscription.update).not.toHaveBeenCalled();
  });

  it('blocks status-only reactivation after the stored renewal date', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.tenants.manage' } }] } });
    prisma.tenantSubscription.findUnique.mockResolvedValue({ id: 'sub-1', status: 'PAST_DUE', plan: { name: 'Professional', entitlements: { maxUsers: 15, maxEmployees: 15 } }, price: { amountMinor: 50000, currency: 'INR', billingInterval: 'YEARLY' }, endsAt: new Date(Date.now() - 1000) });

    await expect(service.updateSubscriptionStatus(platformUser, 'org-1', 'ACTIVE')).rejects.toThrow('Complete a verified renewal before activating it');
    expect(prisma.tenantSubscription.update).not.toHaveBeenCalled();
  });

  it('creates a platform invitation and returns a token in non-production', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.users.manage' } }] } });
    prisma.role.findUnique.mockResolvedValue({ id: 'role-1', scope: 'PLATFORM', organizationId: null });
    prisma.platformInvitation.findFirst.mockResolvedValue(null);
    prisma.platformInvitation.create.mockResolvedValue({ id: 'inv-1', email: 'new@example.com', platformRoleId: 'role-1', status: 'PENDING' });
    const result = await service.createPlatformInvitation(platformUser, { email: 'new@example.com', platformRoleId: 'role-1' });
    expect(result.invitationToken).toBeTruthy();
  });

  it('rejects duplicate pending platform invitations', async () => {
    const platformUser = { sub: 'platform-user', permissions: [] };
    prisma.user.findUnique.mockResolvedValue({ id: 'platform-user', isActive: true, platformRole: { scope: 'PLATFORM', permissions: [{ permission: { key: 'platform.users.manage' } }] } });
    prisma.role.findUnique.mockResolvedValue({ id: 'role-1', scope: 'PLATFORM', organizationId: null });
    prisma.platformInvitation.findFirst.mockResolvedValue({ id: 'inv-1' });
    await expect(service.createPlatformInvitation(platformUser, { email: 'new@example.com', platformRoleId: 'role-1' })).rejects.toThrow('pending platform invitation already exists');
  });

  it('validates a platform invitation without exposing token hash', async () => {
    prisma.platformInvitation.findUnique.mockResolvedValue({ id: 'inv-1', email: 'new@example.com', status: 'PENDING', expiresAt: new Date(Date.now() + 1000), revokedAt: null, platformRole: { id: 'role-1', key: 'platform_admin', name: 'Platform Admin', scope: 'PLATFORM' } });
    const result = await service.validatePlatformInvitation('token');
    expect(result.email).toBe('new@example.com');
    expect((result as any).tokenHash).toBeUndefined();
  });

  it('rejects expired platform invitations', async () => {
    prisma.platformInvitation.findUnique.mockResolvedValue({ id: 'inv-1', email: 'new@example.com', status: 'PENDING', expiresAt: new Date(Date.now() - 1000), revokedAt: null, platformRole: { id: 'role-1', key: 'platform_admin', name: 'Platform Admin', scope: 'PLATFORM' } });
    prisma.platformInvitation.update.mockResolvedValue({ id: 'inv-1', status: 'EXPIRED' });
    await expect(service.validatePlatformInvitation('token')).rejects.toThrow('expired');
  });

  it('accepts a platform invitation and creates a user', async () => {
    prisma.platformInvitation.findUnique.mockResolvedValue({ id: 'inv-1', email: 'new@example.com', status: 'PENDING', expiresAt: new Date(Date.now() + 1000), revokedAt: null, platformRoleId: 'role-1', platformRole: { id: 'role-1', scope: 'PLATFORM' } });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'user-1', email: 'new@example.com' });
    prisma.platformInvitation.updateMany.mockResolvedValue({ count: 1 });
    const result = await service.acceptPlatformInvitation({ token: 'token', password: 'password123', confirmPassword: 'password123' });
    expect(result.email).toBe('new@example.com');
  });

});
