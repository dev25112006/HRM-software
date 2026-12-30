import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from './settings.service';
import { hashPassword } from '../auth/crypto';

describe('SettingsService role boundaries', () => {
  let prisma: {
    organizationMembership: { findFirst: jest.Mock; count: jest.Mock };
    organization: { update: jest.Mock; findFirst: jest.Mock };
    platformSetting: { findUnique: jest.Mock; upsert: jest.Mock };
    role: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock; count: jest.Mock };
    permission: { findMany: jest.Mock };
    rolePermission: { findMany: jest.Mock; deleteMany: jest.Mock; createMany: jest.Mock };
    user: { findFirst: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
    session: { findMany: jest.Mock; findFirst: jest.Mock; updateMany: jest.Mock };
    auditLog: { create: jest.Mock; findMany: jest.Mock };
    department: { findFirst: jest.Mock; create: jest.Mock; update: jest.Mock; count: jest.Mock };
    branch: { findFirst: jest.Mock; count: jest.Mock };
    employeeProfile: { findFirst: jest.Mock; count: jest.Mock };
    shift: { findMany: jest.Mock };
    leavePolicy: { count: jest.Mock };
    salaryStructure: { count: jest.Mock };
    employeeProfileDetails: { upsert: jest.Mock };
    tenantSubscription: { findUnique: jest.Mock };
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };
  let service: SettingsService;
  const storage = { save: jest.fn(), remove: jest.fn(), read: jest.fn(), maxFileSizeBytes: jest.fn().mockReturnValue(10 * 1024 * 1024) };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      organizationMembership: { findFirst: jest.fn(), count: jest.fn().mockResolvedValue(1) },
      organization: { update: jest.fn(), findFirst: jest.fn() },
      platformSetting: { findUnique: jest.fn(), upsert: jest.fn() },
      role: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), count: jest.fn().mockResolvedValue(1) },
      permission: { findMany: jest.fn() },
      rolePermission: { findMany: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
      user: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
      session: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue({ organizationId: 'org-1' }), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      auditLog: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      department: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn() },
      branch: { findFirst: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      employeeProfile: { findFirst: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      shift: { findMany: jest.fn().mockResolvedValue([]) },
      leavePolicy: { count: jest.fn().mockResolvedValue(0) },
      salaryStructure: { count: jest.fn().mockResolvedValue(0) },
      employeeProfileDetails: { upsert: jest.fn() },
      tenantSubscription: { findUnique: jest.fn() },
      $queryRaw: jest.fn().mockResolvedValue([{ acquired: true }]),
      $transaction: jest.fn(async (callback: (tx: unknown) => unknown) => callback(prisma)),
    };
    service = new SettingsService(prisma as unknown as PrismaService, storage as never);
  });

  it('rejects non-platform roles from global configuration', async () => {
    await expect(service.getPlatformSettings('org_admin', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.platformSetting.findUnique).not.toHaveBeenCalled();
  });

  it('loads persisted platform profile and branding fields without exposing email credentials', async () => {
    prisma.user.findFirst.mockResolvedValue({ id: 'root-user' });
    prisma.platformSetting.findUnique.mockResolvedValue({ value: { companyName: 'People Pilot', companySlug: 'people-pilot', timezone: 'UTC', locale: 'en', emailConfig: 'must-not-be-returned' } });
    await expect(service.getPlatformSettings('platform_admin', 'root-user')).resolves.toEqual({ companyName: 'People Pilot', companySlug: 'people-pilot', timezone: 'UTC', locale: 'en' });
  });

  it('creates distinct departments for Enterprise within the authenticated tenant', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] } });
    prisma.tenantSubscription.findUnique.mockResolvedValue({ entitlements: {}, plan: { key: 'enterprise', entitlements: { maxDepartments: 1 } } });
    prisma.department.findFirst.mockResolvedValue(null);
    prisma.department.create.mockResolvedValue({ id: 'department-1', organizationId: 'org-1', name: 'People Operations', code: null, branchId: null, headId: null, parentId: null });
    prisma.auditLog.create.mockResolvedValue({});

    await expect(service.createDepartment('org-1', 'admin-1', { name: ' People Operations ' })).resolves.toMatchObject({ organizationId: 'org-1', name: 'People Operations' });
    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.department.count).not.toHaveBeenCalled();
    expect(prisma.department.create).toHaveBeenCalledWith({ data: expect.objectContaining({ organizationId: 'org-1', name: 'People Operations' }) });
  });

  it('archives a department without deleting employee or historical references', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-1', settings: {} } });
    prisma.department.findFirst.mockResolvedValue({ id: 'dept-1', name: 'Platform Operations', isActive: true });
    prisma.department.update.mockResolvedValue({ id: 'dept-1', isActive: false });

    await expect(service.deleteDepartment('org-1', 'admin-1', 'dept-1')).resolves.toEqual({ id: 'dept-1', archived: true, changed: true });
    expect(prisma.department.update).toHaveBeenCalledWith({ where: { id: 'dept-1' }, data: { isActive: false } });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'settings.department.archive', entityId: 'dept-1' }) }));
  });

  it('rejects duplicate department names in the same tenant with a useful conflict', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] } });
    prisma.tenantSubscription.findUnique.mockResolvedValue({ entitlements: {}, plan: { key: 'enterprise', entitlements: {} } });
    prisma.department.findFirst.mockResolvedValue({ id: 'department-existing' });

    await expect(service.createDepartment('org-1', 'admin-1', { name: 'People Operations' })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.department.create).not.toHaveBeenCalled();
  });

  it('persists and audits platform configuration only for a platform admin', async () => {
    prisma.user.findFirst.mockResolvedValue({ id: 'root-user' });
    prisma.platformSetting.findUnique.mockResolvedValue(null);
    prisma.platformSetting.upsert.mockResolvedValue({ value: { companyName: 'People Pilot' } });
    prisma.auditLog.create.mockResolvedValue({});
    await expect(service.updatePlatformSettings('platform_admin', 'root-user', { companyName: 'People Pilot' })).resolves.toEqual({ companyName: 'People Pilot' });
    expect(prisma.platformSetting.upsert).toHaveBeenCalled();
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'settings.platform.update', userId: 'root-user' }) }));
  });

  it('does not allow an HR manager to query an organization without a permissioned membership', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [] }, organization: { id: 'org-b', name: 'Other', settings: {} } });
    await expect(service.getOrganizationSettings('org-b', 'hr-user', 'hr_manager')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.organizationMembership.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'hr-user', organizationId: 'org-b', isActive: true, organization: { deletedAt: null } } }));
  });

  it('uses India organization defaults only when currency and timezone are not configured', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-in', name: 'India Org', settings: { companyCountry: 'India' } } });
    await expect(service.getOrganizationSettings('org-in', 'admin-in', 'org_admin')).resolves.toMatchObject({ currency: 'INR', timezone: 'Asia/Kolkata', locale: 'en-IN' });

    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-us', name: 'US Org', settings: { companyCountry: 'United States' } } });
    await expect(service.getOrganizationSettings('org-us', 'admin-us', 'org_admin')).resolves.toMatchObject({ currency: 'USD', timezone: 'UTC' });

    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-in-custom', name: 'India Org with explicit settings', settings: { companyCountry: 'India', currency: 'EUR', timezone: 'Asia/Dubai' } } });
    await expect(service.getOrganizationSettings('org-in-custom', 'admin-in', 'org_admin')).resolves.toMatchObject({ currency: 'EUR', timezone: 'Asia/Dubai', locale: 'en-IN' });
  });

  it('exposes organization locale, timezone and currency to employees without payroll access', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({
      organization: { settings: { companyCountry: 'India' } },
    });
    await expect(service.getOrganizationLanguageSettings('org-in', 'employee-1')).resolves.toMatchObject({
      defaultLanguage: 'en', currency: 'INR', timeZone: 'Asia/Kolkata', formatLocale: 'en-IN',
    });
  });

  it('preserves explicit organization currency, timezone and locale preferences', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({
      organization: { settings: { companyCountry: 'India', currency: 'EUR', timezone: 'Asia/Dubai', locale: 'en-GB' } },
    });
    await expect(service.getOrganizationLanguageSettings('org-in', 'employee-1')).resolves.toMatchObject({
      currency: 'EUR', timeZone: 'Asia/Dubai', formatLocale: 'en-GB',
    });
  });

  it('returns tenant-scoped setup readiness without treating skipped steps as completed', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-a', name: 'Acme', settings: { companyAddress: 'Address', companyCountry: 'India', timezone: 'Asia/Kolkata', currency: 'INR', __setupWizard: { currentStep: 3, skippedSteps: [2], reviewedSteps: [7, 8], updatedAt: '2026-12-22T00:00:00.000Z' } } } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-a', name: 'Acme', email: 'admin@example.test', settings: { companyAddress: 'Address', companyCountry: 'India', timezone: 'Asia/Kolkata', currency: 'INR', __setupWizard: { currentStep: 3, skippedSteps: [2], reviewedSteps: [7, 8], updatedAt: '2026-12-22T00:00:00.000Z' } }, _count: { branches: 0, departments: 0, designations: 0, shifts: 0, holidays: 0, leaveTypes: 0, employeeProfiles: 0, documentTypes: 0, policies: 0, memberships: 1 }, emailConfiguration: null });
    prisma.tenantSubscription.findUnique.mockResolvedValue({ entitlements: { modules: ['dashboard', 'employees'] }, plan: { entitlements: { modules: ['dashboard', 'employees'] } } });
    const setup = await service.getSetupWizard('org-a', 'admin-a', 'org_admin');
    expect(setup).toMatchObject({ organizationId: 'org-a', currentStep: 3, skippedSteps: [2], complete: false, payrollEntitled: false });
    expect(setup.completedSteps).not.toContain(2);
    expect(setup.items[1]).toMatchObject({ required: true, complete: false, href: '/settings/departments' });
    expect(setup.items[2]).toMatchObject({ required: false, complete: true });
    expect(setup.items[3]).toMatchObject({ complete: false });
    expect(setup.items[4]).toMatchObject({ complete: false });
    expect(setup.items[5]).toMatchObject({ complete: false });
    expect(setup.items[6]).toMatchObject({ required: false, complete: true });
    expect(setup.items[7]).toMatchObject({ complete: true });
    expect(setup.items[1]?.missing.join(' ')).toContain('active department');
    expect(prisma.salaryStructure.count).toHaveBeenCalledWith({ where: { organizationId: 'org-a', isActive: true } });
    expect(prisma.organization.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'org-a', deletedAt: null } }));
  });

  it('uses active tenant records for department, roster, and role setup completion', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-a', name: 'Acme', settings: { companyAddress: 'Address', companyCountry: 'India', timezone: 'Asia/Kolkata', currency: 'INR', __setupWizard: { reviewedSteps: [7, 8] } } } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-a', name: 'Acme', email: 'admin@example.test', settings: { companyAddress: 'Address', companyCountry: 'India', timezone: 'Asia/Kolkata', currency: 'INR', __setupWizard: { reviewedSteps: [7, 8] } }, _count: { branches: 0, departments: 0, designations: 0, shifts: 0, holidays: 0, leaveTypes: 0, employeeProfiles: 0, documentTypes: 0, policies: 0, memberships: 1 }, emailConfiguration: null });
    prisma.branch.count.mockResolvedValue(1);
    prisma.department.count.mockResolvedValue(1);
    prisma.employeeProfile.count.mockResolvedValue(1);
    prisma.organizationMembership.count.mockResolvedValue(2);

    const setup = await service.getSetupWizard('org-a', 'admin-a', 'org_admin');
    expect(setup.items[1]?.complete).toBe(true);
    expect(setup.items[3]?.complete).toBe(true);
    expect(setup.items[7]?.complete).toBe(true);
    expect(setup.counts).toMatchObject({ branches: 1, departments: 1, employeeProfiles: 1, memberships: 2, membershipsWithOrganizationRole: 2 });
    expect(prisma.organizationMembership.count).toHaveBeenCalledWith({ where: { organizationId: 'org-a', isActive: true, accountAccessStatus: 'ACTIVE', roleId: { not: null }, role: { scope: 'ORGANIZATION', permissions: { some: {} } } } });
    expect(prisma.department.count).toHaveBeenCalledWith({ where: { organizationId: 'org-a', deletedAt: null, isActive: true } });
    expect(prisma.employeeProfile.count).toHaveBeenCalledWith({ where: { organizationId: 'org-a', deletedAt: null, employmentStatus: 'ACTIVE' } });
  });

  it('recalculates readiness from live tenant configuration instead of stored navigation progress', async () => {
    const settings = { companyAddress: 'Address', companyCountry: 'Malaysia', timezone: 'Asia/Kuala_Lumpur', currency: 'MYR', attendancePolicy: { workdays: [1, 2, 3, 4, 5] }, __setupWizard: { currentStep: 8, skippedSteps: [5, 6, 7] } };
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-live', name: 'Acme', settings } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-live', name: 'Acme', settings, _count: {}, emailConfiguration: null });
    prisma.department.count.mockResolvedValue(1);
    prisma.employeeProfile.count.mockResolvedValue(1);
    prisma.organizationMembership.count.mockResolvedValue(1);
    prisma.tenantSubscription.findUnique.mockResolvedValue({ entitlements: { modules: ['payroll'] }, plan: { entitlements: { modules: ['payroll'] } } });

    prisma.salaryStructure.count.mockResolvedValue(0);
    const before = await service.getSetupWizard('org-live', 'admin-live', 'org_admin');
    expect(before.items[4]?.complete).toBe(true);
    expect(before.items[6]).toMatchObject({ required: true, complete: false });
    expect(before.completionPercent).toBe(75);

    prisma.salaryStructure.count.mockResolvedValue(1);
    const after = await service.getSetupWizard('org-live', 'admin-live', 'org_admin');
    expect(after.items[6]).toMatchObject({ required: true, complete: true });
    expect(after.completionPercent).toBe(88);
    expect(after.skippedSteps).toEqual([5, 6, 7]);
  });

  it('persists setup navigation and skipped steps only for an organization administrator', async () => {
    const settings = { __setupWizard: { currentStep: 1, skippedSteps: [], reviewedSteps: [], updatedAt: null, completedAt: null } };
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-a', name: 'Acme', settings } });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org-a', name: 'Acme', settings, _count: { branches: 0, departments: 0, designations: 0, shifts: 0, holidays: 0, leaveTypes: 0, employeeProfiles: 0, documentTypes: 0, policies: 0, memberships: 1 }, emailConfiguration: null });
    prisma.tenantSubscription.findUnique.mockResolvedValue(null);
    prisma.organization.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    await service.updateSetupWizard('org-a', 'admin-a', 'org_admin', { currentStep: 2, skipStep: 1 });
    expect(prisma.organization.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'org-a' }, data: { settings: expect.objectContaining({ __setupWizard: expect.objectContaining({ currentStep: 2, skippedSteps: [1] }) }) } }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-a', action: 'setup_wizard.progress.update' }) }));
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'settings.hr.manage' } }] }, organization: { id: 'org-a', name: 'Acme', settings } });
    await expect(service.updateSetupWizard('org-a', 'hr-user', 'hr_manager', { currentStep: 1 })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects setup progress outside the centralized eight step range', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-a', name: 'Acme', settings: {} } });
    await expect(service.updateSetupWizard('org-a', 'admin-a', 'org_admin', { currentStep: 9 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateSetupWizard('org-a', 'admin-a', 'org_admin', { skipStep: 9 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('limits HR manager writes to a field backed by the assigned permission', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'leave.manage' } }] }, organization: { id: 'org-a', name: 'Acme', settings: { leavePolicies: true, payrollConfiguration: true } } });
    await expect(service.updateOrganizationSettings('org-a', 'hr-user', 'hr_manager', { payrollConfiguration: false })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.organization.update).not.toHaveBeenCalled();
    await expect(service.updateOrganizationSettings('org-a', 'hr-user', 'hr_manager', { modulePreferences: { employees: false } })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('persists tenant module preferences only for authorized HR settings managers', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'settings.hr.manage' } }] }, organization: { id: 'org-a', name: 'Acme', settings: { modulePreferences: { reports: true, employees: true } } } });
    prisma.organization.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    await service.updateOrganizationSettings('org-a', 'hr-1', 'hr_manager', { modulePreferences: { employees: false } });
    const saved = prisma.organization.update.mock.calls[0][0].data.settings;
    expect(saved).toMatchObject({ modulePreferences: { employees: false, reports: true } });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-a', action: 'settings.organization.update' }) }));
  });

  it('merges attendance evidence policy updates without erasing other tenant attendance rules', async () => {
    const priorPolicy = { workdays: [1, 2, 3, 4, 5], lateMarkAfterMinutes: 10, maxGpsAccuracyMeters: 250 };
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-a', name: 'Acme', settings: { attendancePolicy: priorPolicy } } });
    prisma.organization.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    await service.updateOrganizationSettings('org-a', 'admin-1', 'org_admin', { attendancePolicy: { geofenceRequired: true, allowImageUploadFallback: true } } as any);
    const saved = prisma.organization.update.mock.calls[0][0].data.settings;
    expect(saved.attendancePolicy).toEqual({ ...priorPolicy, geofenceRequired: true, allowImageUploadFallback: true });
  });

  it('persists tenant SEO, record prefixes, and supported locale choices without replacing other settings', async () => {
    const prior = { companyName: 'Acme', timezone: 'UTC' };
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-a', name: 'Acme', settings: prior } });
    prisma.organization.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    await service.updateOrganizationSettings('org-a', 'admin-1', 'org_admin', {
      seoSettings: { metaTitle: 'Acme Careers' }, recordPrefixes: { employee: 'ACME-' },
      languageSettings: { defaultLanguage: 'hi', availableLanguages: ['en', 'hi'], languageSwitcher: true },
    });
    const saved = prisma.organization.update.mock.calls[0][0].data.settings;
    expect(saved).toMatchObject({ companyName: 'Acme', timezone: 'UTC', seoSettings: { metaTitle: 'Acme Careers' }, recordPrefixes: { employee: 'ACME-' }, languageSettings: { defaultLanguage: 'hi', availableLanguages: ['en', 'hi'], languageSwitcher: true } });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'settings.organization.update', organizationId: 'org-a' }) }));
  });

  it('requires the explicit HR settings permission and rejects a disabled default locale', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'settings.hr.manage' } }] }, organization: { id: 'org-a', name: 'Acme', settings: {} } });
    await expect(service.updateOrganizationSettings('org-a', 'hr-1', 'hr_manager', { languageSettings: { defaultLanguage: 'hi', availableLanguages: ['en'] } })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.organization.update).not.toHaveBeenCalled();
    await expect(service.updateOrganizationSettings('org-a', 'hr-1', 'hr_manager', { seoSettings: { metaTitle: 'Careers' } })).resolves.toBeDefined();
  });

  it('allows an organization administrator to create a tenant-scoped custom role and audits it', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] } });
    prisma.permission.findMany.mockResolvedValue([{ id: 'permission-employees-view', key: 'employees.view' }]);
    prisma.role.create.mockResolvedValue({ id: 'role-1', name: 'Support Team', key: 'custom_support_team', isSystem: false });
    prisma.rolePermission.createMany.mockResolvedValue({ count: 1 });
    prisma.auditLog.create.mockResolvedValue({});

    await expect(service.createOrganizationRole('org-a', 'admin-a', { name: ' Support Team ', permissionKeys: ['employees.view'] })).resolves.toEqual({ id: 'role-1', name: 'Support Team', key: 'custom_support_team', isSystem: false, permissionKeys: ['employees.view'] });
    expect(prisma.role.create).toHaveBeenCalledWith({ data: { name: 'Support Team', key: 'custom_support_team', scope: 'ORGANIZATION', organizationId: 'org-a', description: null, isSystem: false } });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: 'org-a', action: 'settings.role.create' }) }));
  });

  it('prevents a custom role manager from delegating permissions they do not hold', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'roles.manage' } }, { permission: { key: 'employees.view' } }] } });
    prisma.role.findFirst.mockResolvedValue({ id: 'custom-role', isSystem: false });
    await expect(service.createOrganizationRole('org-a', 'hr-a', { name: 'Escalated', permissionKeys: ['platform.tenants.manage'] })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.updateOrganizationRolePermissions('org-a', 'hr-a', 'custom-role', ['employees.delete'])).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.role.create).not.toHaveBeenCalled();
    expect(prisma.rolePermission.deleteMany).not.toHaveBeenCalled();
  });

  it('shows a delegated permission catalog to non-admin role managers', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [{ permission: { key: 'roles.manage' } }, { permission: { key: 'employees.view' } }] } });
    prisma.permission.findMany.mockResolvedValue([{ key: 'employees.view', name: 'View employees' }]);
    await expect(service.getOrganizationPermissions('org-a', 'hr-a')).resolves.toEqual([{ key: 'employees.view', name: 'View employees' }]);
    expect(prisma.permission.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { NOT: { key: { startsWith: 'platform.' } }, key: { in: ['roles.manage', 'employees.view'] } } }));
  });

  it('uses organization admin access without accepting another tenant from user input', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-a', name: 'Acme', settings: {} } });
    prisma.organization.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    await service.updateOrganizationSettings('org-a', 'admin-a', 'org_admin', { companyName: 'Acme Changed' });
    expect(prisma.organization.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'org-a' } }));
    expect(prisma.organizationMembership.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a' }) }));
  });

  it('requires the explicit role-management permission for HR managers', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'hr_manager', permissions: [] } });
    await expect(service.getOrganizationRoles('org-a', 'hr-user')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.role.findMany).not.toHaveBeenCalled();
  });

  it('rejects platform permissions when assigning an organization role', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] } });
    prisma.role.findFirst.mockResolvedValue({ id: 'custom-role', isSystem: false });
    prisma.permission.findMany.mockResolvedValue([]);
    await expect(service.updateOrganizationRolePermissions('org-a', 'admin-a', 'custom-role', ['platform.tenants.manage'])).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.permission.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { key: { in: ['platform.tenants.manage'] }, NOT: { key: { startsWith: 'platform.' } } } }));
    expect(prisma.rolePermission.deleteMany).not.toHaveBeenCalled();
  });

  it('lists only active sessions belonging to the signed-in user and marks the current device', async () => {
    prisma.session.findMany.mockResolvedValue([{ id: 'session-1', ipAddress: null, userAgent: 'Browser', createdAt: new Date(), expiresAt: new Date() }]);
    await expect(service.listPersonalSessions('user-1', 'session-1')).resolves.toEqual([
      expect.objectContaining({ id: 'session-1', isCurrent: true }),
    ]);
    expect(prisma.session.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'user-1', revokedAt: null }) }));
  });

  it('revokes only the requested user-owned session', async () => {
    prisma.session.findFirst.mockResolvedValue({ organizationId: 'org-1' });
    prisma.session.updateMany.mockResolvedValue({ count: 1 });
    await expect(service.revokePersonalSession('user-1', 'session-1')).resolves.toEqual({ revoked: true });
    expect(prisma.session.findFirst).toHaveBeenCalledWith({ where: { id: 'session-1', userId: 'user-1', revokedAt: null }, select: { organizationId: true } });
    expect(prisma.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'session-1', userId: 'user-1', revokedAt: null } }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith({ data: { userId: 'user-1', organizationId: 'org-1', action: 'session.revoke', entityType: 'Session', entityId: 'session-1' } });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('returns only the signed-in user security audit events and last recorded password change', async () => {
    const changedAt = new Date('2026-12-14T10:00:00.000Z');
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', isActive: true });
    prisma.auditLog.findMany.mockResolvedValue([{ id: 'event-1', action: 'settings.password.change', entityType: 'User', createdAt: changedAt, ipAddress: null, userAgent: null }]);
    await expect(service.listPersonalSecurityActivity('user-1')).resolves.toEqual({ lastPasswordChangedAt: changedAt, events: [expect.objectContaining({ id: 'event-1' })] });
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'user-1' }), take: 50 }));
  });

  it('audits a password update and revokes other sessions transactionally', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', isActive: true, passwordHash: hashPassword('CurrentPassword1!') });
    prisma.user.update.mockResolvedValue({});
    prisma.session.updateMany.mockResolvedValue({ count: 2 });
    prisma.auditLog.create.mockResolvedValue({});
    await expect(service.changePassword('user-1', { currentPassword: 'CurrentPassword1!', newPassword: 'BrandNewPassword2!' }, 'session-current')).resolves.toEqual({ message: 'Password changed successfully' });
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'user-1' }, data: { passwordHash: expect.any(String) } }));
    expect(prisma.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'user-1', id: { not: 'session-current' }, revokedAt: null } }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'settings.password.change', userId: 'user-1' }) }));
  });

  it('revokes other active sessions while preserving the current session', async () => {
    prisma.session.updateMany.mockResolvedValue({ count: 2 });
    await expect(service.revokeOtherSessions('user-1', 'current-session')).resolves.toEqual({ revokedCount: 2 });
    expect(prisma.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', id: { not: 'current-session' }, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    }));
  });

  it('refuses to revoke other sessions without a verified current session id', async () => {
    await expect(service.revokeOtherSessions('user-1')).rejects.toThrow('Sign in again to identify the current device securely');
    expect(prisma.session.updateMany).not.toHaveBeenCalled();
  });

  it('persists personal profile fields and records a tenant-scoped audit event', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', isActive: true, firstName: 'Asha', lastName: 'Rao', phone: null, timeZone: 'UTC', locale: 'en', avatarUrl: null });
    prisma.user.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    await service.updatePersonalSettings('user-1', { firstName: 'Asha New' }, 'org-1');
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'user-1' }, data: expect.objectContaining({ firstName: 'Asha New' }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: 'user-1', organizationId: 'org-1', action: 'settings.personal.update', entityId: 'user-1' }) }));
  });

  it('updates employee address details through the authenticated organization profile only', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', isActive: true, firstName: 'Asha', lastName: 'Rao', phone: null, timeZone: 'UTC', locale: 'en', avatarUrl: null });
    prisma.employeeProfile.findFirst.mockResolvedValue({ id: 'employee-1' });
    prisma.user.update.mockResolvedValue({});
    prisma.employeeProfileDetails.upsert.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    await service.updatePersonalSettings('user-1', { city: 'Pune', postalCode: '411001' }, 'org-1');
    expect(prisma.employeeProfile.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'user-1', organizationId: 'org-1', deletedAt: null } }));
    expect(prisma.employeeProfileDetails.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { employeeProfileId_organizationId: { employeeProfileId: 'employee-1', organizationId: 'org-1' } },
      create: expect.objectContaining({ employeeProfileId: 'employee-1', organizationId: 'org-1', city: 'Pune', postalCode: '411001' }),
    }));
  });

  it('persists the authenticated user language preference rather than organization settings', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', isActive: true, firstName: 'Asha', lastName: 'Rao', phone: null, timeZone: 'UTC', locale: 'hi', avatarUrl: null });
    prisma.user.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    await service.updatePersonalSettings('user-1', { locale: 'hi' }, 'org-1');
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'user-1' }, data: expect.objectContaining({ locale: 'hi' }) }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: 'user-1', organizationId: 'org-1' }) }));
  });

  it('updates company details only on the authenticated tenant and preserves existing settings', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-1', name: 'Old Name', email: 'old@example.com', settings: { existingSetting: true } } });
    prisma.organization.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    await service.updateOrganizationSettings('org-1', 'admin-1', 'org_admin', { companyName: 'New Name', companyEmail: 'office@example.test', companyPhone: '+1 555 123 4567', companyWebsite: 'https://example.test', companyAddress: '10 Main Street', companyCity: 'Pune', companyState: 'MH', companyCountry: 'India', companyPostalCode: '411001', timezone: 'Asia/Kolkata', currency: 'INR' });
    expect(prisma.organizationMembership.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1', userId: 'admin-1' }) }));
    expect(prisma.organization.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'org-1' }, data: expect.objectContaining({ name: 'New Name', email: 'office@example.test', settings: expect.objectContaining({ existingSetting: true, companyPhone: '+1 555 123 4567', companyWebsite: 'https://example.test', companyAddress: '10 Main Street', companyCity: 'Pune', companyState: 'MH', companyCountry: 'India', companyPostalCode: '411001', timezone: 'Asia/Kolkata', currency: 'INR' }) }) }));
  });

  it('stores a company logo against the authenticated organization membership only', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-1', name: 'Acme', email: null, settings: { previous: true, companyLogoRef: 'company-logo:image/png:old.enc' } } });
    prisma.organization.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    storage.save.mockResolvedValue({ storageKey: 'new-logo.enc' });
    const result = await service.uploadOrganizationLogo('org-1', 'admin-1', { originalname: 'brand.png', mimetype: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) });
    expect(result.companyLogoRef).toBe('company-logo:image/png:new-logo.enc');
    expect(prisma.organizationMembership.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1', userId: 'admin-1' }) }));
    expect(prisma.organization.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'org-1' }, data: { settings: expect.objectContaining({ previous: true, companyLogoRef: 'company-logo:image/png:new-logo.enc' }) } }));
    expect(storage.remove).toHaveBeenCalledWith('old.enc');
  });

  it('retrieves a logo only through an active membership in the requested organization', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ organization: { settings: { companyLogoRef: 'company-logo:image/png:11111111-1111-4111-8111-111111111111.enc' } } });
    storage.read.mockResolvedValue(Buffer.from('png'));
    await expect(service.readOrganizationLogo('org-a', 'member-a')).resolves.toEqual({ buffer: Buffer.from('png'), mimeType: 'image/png' });
    expect(prisma.organizationMembership.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-a', userId: 'member-a', isActive: true, organization: { deletedAt: null } } }));
    expect(storage.read).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111.enc');
  });

  it('rejects logo retrieval without an active organization membership', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue(null);
    await expect(service.readOrganizationLogo('org-a', 'member-b')).rejects.toBeInstanceOf(ForbiddenException);
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('retrieves a profile photo only when both users belong to the authenticated organization', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ id: 'membership-a' });
    prisma.user.findFirst.mockResolvedValue({ avatarUrl: 'profile-photo:image/jpeg:22222222-2222-4222-8222-222222222222.enc' });
    storage.read.mockResolvedValue(Buffer.from('jpeg'));
    await expect(service.readProfilePhoto({ sub: 'actor-a', orgId: 'org-a', permissions: ['employees.view'] }, 'employee-a')).resolves.toEqual({ buffer: Buffer.from('jpeg'), mimeType: 'image/jpeg' });
    expect(prisma.organizationMembership.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-a', userId: 'actor-a', isActive: true } }));
    expect(prisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'employee-a', isActive: true, memberships: { some: { organizationId: 'org-a', isActive: true } } } }));
    expect(storage.read).toHaveBeenCalledWith('22222222-2222-4222-8222-222222222222.enc');
  });

  it('rejects cross-organization profile photo reads before accessing storage', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue(null);
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.readProfilePhoto({ sub: 'actor-a', orgId: 'org-a', role: 'org_admin' }, 'employee-b')).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('rejects unsupported profile image types before storing any file', async () => {
    await expect(service.uploadOwnProfilePhoto('user-1', 'org-1', { originalname: 'avatar.svg', mimetype: 'image/svg+xml', buffer: Buffer.from('<svg/>') })).rejects.toThrow('Profile images must be PNG or JPG/JPEG files with a matching extension');
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('rejects image data whose bytes do not match its declared image type', async () => {
    await expect(service.uploadOwnProfilePhoto('user-1', 'org-1', { originalname: 'avatar.png', mimetype: 'image/png', buffer: Buffer.from('not actually png') })).rejects.toThrow('file content does not match');
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('rejects a company logo with invalid image bytes before storing it', async () => {
    prisma.organizationMembership.findFirst.mockResolvedValue({ role: { key: 'org_admin', permissions: [] }, organization: { id: 'org-1', settings: {} } });
    await expect(service.uploadOrganizationLogo('org-1', 'admin-1', { originalname: 'brand.png', mimetype: 'image/png', buffer: Buffer.from('not actually png') })).rejects.toThrow('file content does not match');
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('caps profile photos at 5 MB even if general document storage allows larger files', async () => {
    expect(service.getUploadLimitBytes()).toBe(10 * 1024 * 1024);
    expect(service.getProfilePhotoLimitBytes()).toBe(5 * 1024 * 1024);
    prisma.user.findFirst.mockResolvedValue({ avatarUrl: null });
    prisma.user.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    storage.save.mockResolvedValue({ storageKey: 'five-mb-photo.enc' });
    await expect(service.uploadOwnProfilePhoto('user-1', 'org-1', { originalname: 'avatar.png', mimetype: 'image/png', buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(5 * 1024 * 1024 - 8)]) })).resolves.toEqual({ profilePhoto: 'profile-photo:image/png:five-mb-photo.enc' });
    jest.clearAllMocks();
    await expect(service.uploadOwnProfilePhoto('user-1', 'org-1', { originalname: 'avatar.png', mimetype: 'image/png', buffer: Buffer.alloc(5 * 1024 * 1024 + 1) })).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('stores and updates only the authenticated user avatar reference', async () => {
    prisma.user.findFirst.mockResolvedValue({ avatarUrl: null });
    prisma.user.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    storage.save.mockResolvedValue({ storageKey: 'generated-photo-key.enc' });
    const result = await service.uploadOwnProfilePhoto('signed-in-user', 'org-1', { originalname: 'selfie.jpg', mimetype: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
    expect(result.profilePhoto).toBe('profile-photo:image/jpeg:generated-photo-key.enc');
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'signed-in-user' }, data: { avatarUrl: 'profile-photo:image/jpeg:generated-photo-key.enc' } });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: 'signed-in-user', organizationId: 'org-1', action: 'profile.photo.upload' }) }));
  });

  it('keeps the newly saved photo when cleanup of the previous photo fails', async () => {
    prisma.user.findFirst.mockResolvedValue({ avatarUrl: 'profile-photo:image/png:old-photo.enc' });
    prisma.user.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});
    storage.save.mockResolvedValue({ storageKey: 'new-photo.enc' });
    storage.remove.mockRejectedValueOnce(new Error('old object could not be removed'));

    await expect(service.uploadOwnProfilePhoto('user-1', 'org-1', {
      originalname: 'avatar.png',
      mimetype: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    })).resolves.toEqual({ profilePhoto: 'profile-photo:image/png:new-photo.enc' });

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { avatarUrl: 'profile-photo:image/png:new-photo.enc' },
    });
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove).toHaveBeenCalledWith('old-photo.enc');
  });
});
