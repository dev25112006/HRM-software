import { randomBytes } from 'node:crypto';
import { provisionDemoOrganizations } from './provision-demo-organizations';
import { ProvisioningService } from '../provisioning/provisioning.service';
import { makeStagingTestEnvironment } from './staging-test-config';

describe('staging demo organization provisioning', () => {
  let cleanupTestEnvironment: (() => void) | undefined;
  afterEach(() => cleanupTestEnvironment?.());

  it('creates isolated org-scoped accounts and requests trials from the provisioning service', async () => {
    let id = 0;
    const markerFind = jest.fn().mockResolvedValue(null);
    const tx = {
      platformSetting: { findUnique: markerFind, create: jest.fn().mockResolvedValue({}) },
      permission: { findMany: jest.fn().mockResolvedValue([
        ...['reports.view', 'employees.view', 'employees.create', 'employees.update', 'employees.deactivate', 'attendance.view', 'attendance.manage', 'attendance.report', 'leave.view', 'leave.request', 'leave.approve', 'leave.manage.balances', 'leave.manage.types', 'recruitment.view.dashboard', 'recruitment.view.job-openings', 'recruitment.manage.job-openings', 'recruitment.view.candidates', 'recruitment.manage.candidates', 'recruitment.view.applications', 'recruitment.manage.applications', 'recruitment.view.interviews', 'recruitment.manage.interviews', 'recruitment.view.offers', 'payroll.view', 'payroll.manage.salary', 'payroll.manage.periods', 'payroll.calculate', 'payroll.review', 'vendors.view', 'vendors.manage', 'documents.self', 'documents.view', 'documents.upload', 'documents.review', 'documents.requirements.manage', 'documents.sensitive.view', 'attendance.checkin', 'attendance.checkout', 'training.self', 'training.manage', 'helpdesk.self', 'helpdesk.manage', 'helpdesk.internal', 'assets.self', 'assets.manage', 'lifecycle.view', 'lifecycle.manage', 'lifecycle.tasks.manage', 'lifecycle.templates.manage', 'lifecycle.offboarding.initiate', 'lifecycle.approve.manager', 'lifecycle.approve.hr', 'lifecycle.self', 'ai.chat', 'platform.tenants.manage', 'platform.plans.manage'].map((key) => ({ id: `perm-${key}`, key })),
      ]) },
      organization: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: data.slug.includes('professional') ? 'org-professional' : 'org-enterprise', ...data })) },
      user: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: `user-${++id}`, ...data })) },
      role: { create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: `role-${++id}`, ...data })) },
      rolePermission: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      organizationMembership: { create: jest.fn().mockResolvedValue({}) },
      employeeProfile: { create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: `profile-${++id}`, ...data })) },
    };
    const prisma = {
      platformSetting: { findUnique: jest.fn().mockResolvedValueOnce({ key: 'staging.platform-admin-bootstrap.v1' }).mockResolvedValue(null) },
      organization: { findUnique: jest.fn() },
      $transaction: jest.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)),
    };
    const service = { createStagingDemoTrial: jest.fn().mockResolvedValue({ status: 'TRIAL' }) };
    const staging = makeStagingTestEnvironment();
    cleanupTestEnvironment = staging.cleanup;
    const env = {
      ...staging.env,
      STAGING_DEMO_PROVISIONING_ENABLED: 'YES',
    };
    const credentials = { createdAt: new Date().toISOString(), accounts: Object.fromEntries([
      'professional.admin@peoplepilot.local', 'professional.hr@peoplepilot.local', 'professional.employee@peoplepilot.local',
      'enterprise.admin@peoplepilot.local', 'enterprise.hr@peoplepilot.local', 'enterprise.employee@peoplepilot.local',
    ].map((email) => [email, { email, password: randomBytes(36).toString('base64url') }])) };

    await expect(provisionDemoOrganizations(prisma as never, service as unknown as ProvisioningService, env, credentials as never)).resolves.toBe('created');
    expect(tx.organization.create).toHaveBeenCalledTimes(2);
    expect(tx.user.create).toHaveBeenCalledTimes(6);
    expect(tx.organizationMembership.create).toHaveBeenCalledTimes(6);
    expect(tx.employeeProfile.create).toHaveBeenCalledTimes(6);
    expect(tx.rolePermission.createMany.mock.calls.flatMap(([input]) => input.data).some(({ permissionId }: { permissionId: string }) => permissionId.startsWith('perm-platform.'))).toBe(false);
    expect(service.createStagingDemoTrial).toHaveBeenNthCalledWith(1, expect.anything(), 'org-professional', 'professional', 15);
    expect(service.createStagingDemoTrial).toHaveBeenNthCalledWith(2, expect.anything(), 'org-enterprise', 'enterprise', 60);
    expect(tx.platformSetting.create).toHaveBeenCalledTimes(1);
  });
});
