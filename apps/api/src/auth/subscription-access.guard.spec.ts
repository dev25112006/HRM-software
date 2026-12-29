import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { SubscriptionAccessGuard } from './subscription-access.guard';

describe('SubscriptionAccessGuard', () => {
  const originalPlan2Sales = process.env.PLAN_2_SALES_ENABLED;
  beforeEach(() => { process.env.PLAN_2_SALES_ENABLED = 'true'; });
  afterAll(() => { if (originalPlan2Sales === undefined) delete process.env.PLAN_2_SALES_ENABLED; else process.env.PLAN_2_SALES_ENABLED = originalPlan2Sales; });
  const context = (path: string, orgId: string | null): ExecutionContext => ({
    switchToHttp: () => ({ getRequest: () => ({ path, user: { orgId } }) }),
  }) as unknown as ExecutionContext;

  it('allows platform sessions and current subscription status reads', async () => {
    const prisma = { tenantSubscription: { findUnique: jest.fn() } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context('/employees', null))).resolves.toBe(true);
    await expect(guard.canActivate(context('/subscriptions/current', 'org-1'))).resolves.toBe(true);
    await expect(guard.canActivate(context('/subscriptions/checkout', 'org-1'))).resolves.toBe(true);
    expect(prisma.tenantSubscription.findUnique).not.toHaveBeenCalled();
  });

  it('blocks an expired organization subscription', async () => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: new Date(Date.now() - 8 * 86_400_000), trialEndsAt: null, entitlements: null, plan: { entitlements: null } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context('/employees', 'org-1'))).rejects.toThrow(ForbiddenException);
  });

  it('allows overdue workspace access during the configured grace period', async () => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'PAST_DUE', endsAt: new Date(Date.now() - 1000), trialEndsAt: null, entitlements: null, plan: { entitlements: null } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context('/employees', 'org-1'))).resolves.toBe(true);
  });

  it('blocks a module absent from persisted plan entitlements', async () => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['attendance'] }, plan: { entitlements: null } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context('/payroll/periods', 'org-1'))).rejects.toThrow(ForbiddenException);
  });

  it.each([
    ['professional', false, false], ['enterprise', false, true], ['enterprise', true, true], ['professional', true, false],
  ])('%s payroll entitlement is independent from global sales clearance (%s)', async (planKey, clearance, allowed) => {
    process.env.PLAN_2_SALES_ENABLED = String(clearance);
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: planKey === 'enterprise' ? ['payroll'] : ['employees', 'reports'] }, plan: { key: planKey, entitlements: { modules: planKey === 'enterprise' ? ['payroll'] : ['employees', 'reports'] } } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    if (allowed) await expect(guard.canActivate(context('/payroll/periods', 'org-1'))).resolves.toBe(true);
    else await expect(guard.canActivate(context('/payroll/periods', 'org-1'))).rejects.toMatchObject({ response: expect.objectContaining({ feature: 'payroll' }) });
  });

  it('allows Professional basic reports but keeps advanced overview and payroll reports blocked', async () => {
    process.env.PLAN_2_SALES_ENABLED = 'false';
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['reports', 'employees', 'attendance', 'leave'] }, plan: { key: 'professional', entitlements: null } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context('/reports/basic-overview', 'org-1'))).resolves.toBe(true);
    await expect(guard.canActivate(context('/reports/overview', 'org-1'))).rejects.toMatchObject({ response: expect.objectContaining({ feature: 'advanced-analytics' }) });
    await expect(guard.canActivate(context('/reports/payroll', 'org-1'))).rejects.toMatchObject({ response: expect.objectContaining({ feature: 'payroll' }) });
  });

  it('allows Enterprise Projects and Tasks only when the projects entitlement is present', async () => {
    const entitledPrisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['projects'] }, plan: { entitlements: { modules: ['projects'] } } }) } };
    const entitledGuard = new SubscriptionAccessGuard(entitledPrisma as never);
    await expect(entitledGuard.canActivate(context('/projects/tasks', 'org-enterprise'))).resolves.toBe(true);

    const excludedPrisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['employees'] }, plan: { entitlements: { modules: ['employees'] } } }) } };
    const excludedGuard = new SubscriptionAccessGuard(excludedPrisma as never);
    await expect(excludedGuard.canActivate(context('/projects/tasks', 'org-professional'))).rejects.toMatchObject({ response: expect.objectContaining({ feature: 'projects' }) });
  });

  it.each([
    ['/training/me', 'training-development', 'trainingDevelopment'],
    ['/helpdesk/me', 'employee-helpdesk', 'employeeHelpdesk'],
    ['/assets/me', 'asset-management', 'assetManagement'],
    ['/ai/chat', 'ai-reporting', 'aiChatbot'],
  ])('blocks Professional access to %s when its feature flag is disabled', async (path, module, flag) => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['all'] }, plan: { entitlements: { [flag]: false } } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context(path, 'org-professional'))).rejects.toMatchObject({ response: expect.objectContaining({ feature: module }) });
  });

  it.each([
    ['/training/me', 'training-development', 'trainingDevelopment'],
    ['/helpdesk/me', 'employee-helpdesk', 'employeeHelpdesk'],
    ['/assets/me', 'asset-management', 'assetManagement'],
    ['/ai/chat', 'ai-reporting', 'aiChatbot'],
  ])('allows Enterprise access to %s from its feature flag', async (path, _module, flag) => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: [] }, plan: { entitlements: { [flag]: true } } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context(path, 'org-enterprise'))).resolves.toBe(true);
  });

  it.each(['/reports/overview'])('blocks advanced reports for a Professional plan on %s', async (path) => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['reports'] }, plan: { entitlements: null } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context(path, 'org-1'))).rejects.toMatchObject({ response: expect.objectContaining({ feature: 'advanced-analytics' }) });
  });

  it.each([
    ['/reports/documents', ['reports'], 'documents'],
    ['/reports/vendors', ['reports'], 'vendors'],
  ])('requires the corresponding enterprise module for %s', async (path, modules, feature) => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules }, plan: { entitlements: null } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context(path, 'org-1'))).rejects.toMatchObject({ response: expect.objectContaining({ feature }) });
  });

  it.each([
    ['/reports/overview', ['reports', 'advanced-analytics']],
    ['/reports/documents', ['reports', 'documents']],
    ['/reports/vendors', ['reports', 'vendors']],
    ['/reports/projects', ['reports', 'projects']],
    ['/reports/assets', ['reports', 'asset-management']],
    ['/reports/helpdesk', ['reports', 'employee-helpdesk']],
    ['/reports/training', ['reports', 'training-development']],
    ['/reports/onboarding', ['reports', 'onboarding-offboarding']],
  ])('allows the correctly entitled Enterprise report endpoint %s', async (path, modules) => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules }, plan: { entitlements: null } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context(path, 'org-enterprise'))).resolves.toBe(true);
    expect(prisma.tenantSubscription.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-enterprise' } }));
  });

  it.each([
    ['projects', 'projects'], ['assets', 'asset-management'], ['helpdesk', 'employee-helpdesk'],
    ['training', 'training-development'], ['onboarding', 'onboarding-offboarding'],
  ])('requires both reports and the %s entitlement for exports', async (section, module) => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['reports'] }, plan: { entitlements: null } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    const exportContext = { switchToHttp: () => ({ getRequest: () => ({ path: '/reports/export', query: { section }, user: { orgId: 'org-1' } }) }) } as unknown as ExecutionContext;
    await expect(guard.canActivate(exportContext)).rejects.toMatchObject({ response: expect.objectContaining({ feature: module }) });
  });

  it.each([
    ['/employees', 'employees'],
    ['/attendance', 'attendance'],
    ['/leave/apply', 'leave'],
    ['/reports', 'reports'],
    ['/settings', 'settings'],
  ])('allows included %s when its existing module entitlement is present', async (path, moduleKey) => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: [moduleKey] }, plan: { key: 'professional', entitlements: null } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context(path, 'org-1'))).resolves.toBe(true);
  });

  it.each([
    ['/payroll/periods', 'payroll'], ['/recruitment', 'recruitment'], ['/training/courses', 'training-development'],
    ['/assets', 'asset-management'], ['/vendors', 'vendors'], ['/projects', 'projects'], ['/policies', 'policy-compliance'],
    ['/reports/overview', 'advanced-analytics'], ['/ai/chat', 'ai-reporting'],
  ])('rejects Plan 1 direct access to %s', async (path, feature) => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['all'] }, plan: { key: 'professional', entitlements: { modules: ['all'] } } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context(path, 'org-professional'))).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PLAN_FEATURE_UNAVAILABLE', feature }) });
  });

  it('allows already-entitled Enterprise features while the Plan 2 sales gate is closed', async () => {
    delete process.env.PLAN_2_SALES_ENABLED;
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['payroll'] }, plan: { key: 'enterprise', entitlements: { modules: ['payroll'] } } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context('/payroll/periods', 'org-enterprise'))).resolves.toBe(true);
  });

  it.each([
    '/attendance/check-in',
    '/attendance/check-out',
    '/attendance/me',
    '/attendance/requirements',
    '/attendance/break/start',
    '/attendance/break/resume',
  ])('allows core attendance action %s on a plan without the attendance module', async (path) => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['dashboard'] }, plan: { entitlements: null } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context(path, 'org-professional'))).resolves.toBe(true);
  });

  it('preserves legacy access when no subscription exists', async () => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue(null) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context('/employees', 'org-1'))).resolves.toBe(true);
  });

  it.each([
    ['/lifecycle/dashboard', 'onboarding-offboarding'],
    ['/engagement', 'employee-engagement'],
  ])('allows the included Essential feature %s', async (path, _feature) => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: ['employees'] }, plan: { key: 'professional', entitlements: { modules: ['employees'] } } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context(path, 'org-professional'))).resolves.toBe(true);
  });

  it.each([
    ['/lifecycle/dashboard', 'onboarding-offboarding'],
    ['/engagement', 'employee-engagement'],
  ])('allows the dedicated Enterprise entitlement for %s', async (path, module) => {
    const prisma = { tenantSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', endsAt: null, trialEndsAt: null, entitlements: { modules: [module] }, plan: { key: 'enterprise', entitlements: { modules: [module] } } }) } };
    const guard = new SubscriptionAccessGuard(prisma as never);
    await expect(guard.canActivate(context(path, 'org-enterprise'))).resolves.toBe(true);
  });
});
