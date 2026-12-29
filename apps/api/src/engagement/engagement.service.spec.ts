import { ForbiddenException } from '@nestjs/common';
import { EngagementService } from './engagement.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('EngagementService', () => {
  const prisma = {
    organization: { findFirst: jest.fn().mockResolvedValue({ settings: { timezone: 'UTC' } }) },
    tenantSubscription: { findMany: jest.fn() },
    engagementPost: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn() },
    employeeProfile: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn() },
    organizationMembership: { findMany: jest.fn() },
    department: { findMany: jest.fn(), count: jest.fn() },
    designation: { findMany: jest.fn(), count: jest.fn() },
    role: { findMany: jest.fn(), count: jest.fn() },
    $transaction: jest.fn(),
  };
  const notifications = { createForRecipients: jest.fn() };
  const service = new EngagementService(prisma as unknown as PrismaService, notifications as unknown as NotificationsService);
  const employee = { sub: 'user-a', email: 'a@example.test', orgId: 'org-a', role: 'employee', permissions: ['engagement.view', 'employees.view'], iat: 0, exp: 0 };

  beforeEach(() => jest.clearAllMocks());

  it('loads only published content and birthdays from the active tenant', async () => {
    prisma.engagementPost.findMany.mockResolvedValue([]);
    prisma.engagementPost.count.mockResolvedValue(0);
    prisma.employeeProfile.findMany.mockResolvedValue([]);
    prisma.employeeProfile.findFirst.mockResolvedValue({ id: 'profile-a', departmentId: 'dept-a', designationId: 'designation-a' });
    prisma.organizationMembership.findMany.mockResolvedValue([{ roleId: 'role-a' }]);
    await service.list(employee, { page: 1, limit: 20 });
    expect(prisma.engagementPost.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-a', status: 'PUBLISHED', deletedAt: null }),
    }));
    expect(prisma.employeeProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-a', employmentStatus: 'ACTIVE' }),
    }));
    expect(prisma.engagementPost.count).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: 'org-a', status: 'PUBLISHED', deletedAt: null }),
    }));
  });

  it('keeps the published metric separate from manager drafts, scheduled and archived posts', async () => {
    prisma.engagementPost.findMany.mockResolvedValue([]);
    prisma.engagementPost.count.mockImplementation(({ where }: { where: Record<string, unknown> }) => {
      if (where.status === 'DRAFT') return Promise.resolve(2);
      if (where.status === 'ARCHIVED') return Promise.resolve(4);
      if (where.status === 'PUBLISHED' && where.publishAt) return Promise.resolve(1);
      if (where.status === 'PUBLISHED') return Promise.resolve(6);
      return Promise.resolve(13);
    });
    prisma.employeeProfile.findMany.mockResolvedValue([]);
    const manager = { ...employee, role: 'hr_manager', permissions: ['engagement.manage'] };

    const result = await service.list(manager, { page: 1, limit: 20 });

    expect(result.stats).toEqual({ published: 6, drafts: 2, scheduled: 1, archived: 4 });
    expect(result.meta.total).toBe(13);
  });

  it('does not include scheduled posts in an employee feed or published count', async () => {
    prisma.engagementPost.findMany.mockResolvedValue([]);
    prisma.engagementPost.count.mockResolvedValue(3);
    prisma.employeeProfile.findMany.mockResolvedValue([]);
    prisma.employeeProfile.findFirst.mockResolvedValue({ id: 'profile-a', departmentId: 'dept-a', designationId: 'designation-a' });
    prisma.organizationMembership.findMany.mockResolvedValue([{ roleId: 'role-a' }]);

    const result = await service.list(employee, { page: 1, limit: 20 });

    const where = prisma.engagementPost.findMany.mock.calls[0]?.[0].where;
    expect(where).toEqual(expect.objectContaining({ status: 'PUBLISHED', AND: expect.arrayContaining([expect.objectContaining({ OR: [{ publishAt: null }, { publishAt: { lte: expect.any(Date) } }] })]) }));
    expect(result.stats).toEqual({ published: 3, drafts: 0, scheduled: 0, archived: 0 });
  });

  it('requires engagement.manage before publishing organization content', async () => {
    await expect(service.create(employee, { type: 'ANNOUNCEMENT', title: 'Update', content: 'Company update' } as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.audienceOptions(employee)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('archives a tenant-owned announcement and removes it from the active feed', async () => {
    const manager = { ...employee, permissions: ['engagement.manage'] };
    const tx = { engagementPost: { update: jest.fn().mockResolvedValue({}) }, auditLog: { create: jest.fn().mockResolvedValue({}) } };
    prisma.engagementPost.findFirst.mockResolvedValue({ id: 'post-a', status: 'PUBLISHED' });
    prisma.$transaction.mockImplementation((callback: (client: typeof tx) => Promise<unknown>) => callback(tx));

    await expect(service.archive(manager, 'post-a')).resolves.toEqual({ archived: true });

    expect(prisma.engagementPost.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'post-a', organizationId: 'org-a', deletedAt: null } }));
    expect(tx.engagementPost.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'post-a' }, data: expect.objectContaining({ status: 'ARCHIVED', deletedAt: expect.any(Date) }) }));
    expect(tx.auditLog.create).toHaveBeenCalled();
  });

  it('limits birthday results to the next seven days for engagement viewers without requiring employee directory access', async () => {
    const now = new Date();
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const inSevenDays = new Date(today + 7 * 86_400_000);
    const inEightDays = new Date(today + 8 * 86_400_000);
    prisma.employeeProfile.findMany.mockResolvedValue([
      { id: 'today', dateOfBirth: new Date(Date.UTC(now.getUTCFullYear() - 30, now.getUTCMonth(), now.getUTCDate())), department: null, user: { firstName: 'Today', lastName: 'Person' } },
      { id: 'soon', dateOfBirth: new Date(Date.UTC(now.getUTCFullYear() - 30, inSevenDays.getUTCMonth(), inSevenDays.getUTCDate())), department: null, user: { firstName: 'Soon', lastName: 'Person' } },
      { id: 'later', dateOfBirth: new Date(Date.UTC(now.getUTCFullYear() - 30, inEightDays.getUTCMonth(), inEightDays.getUTCDate())), department: null, user: { firstName: 'Later', lastName: 'Person' } },
    ]);

    await expect(service.listBirthdays('org-a', undefined, employee)).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'today', daysUntil: 0 }),
      expect.objectContaining({ id: 'soon', daysUntil: 7 }),
    ]));
    await expect(service.listBirthdays('org-a', undefined, { ...employee, permissions: ['engagement.view'] })).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'today', daysUntil: 0 }),
      expect.objectContaining({ id: 'soon', daysUntil: 7 }),
    ]));
    await expect(service.listBirthdays('org-a', undefined, { ...employee, role: 'org_admin', permissions: [] })).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'today', daysUntil: 0 }),
      expect.objectContaining({ id: 'soon', daysUntil: 7 }),
    ]));
    expect(prisma.employeeProfile.findMany).toHaveBeenCalledTimes(3);
  });

  it('rejects birthday queries outside the active tenant and invalid month boundaries', async () => {
    await expect(service.listBirthdays('org-b', 1, employee)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.listBirthdays('org-a', 0, employee)).rejects.toThrow('Month must be a number from 1 to 12');
    await expect(service.listBirthdays('org-a', 13, employee)).rejects.toThrow('Month must be a number from 1 to 12');
    await expect(service.listBirthdays('org-a', 1, { ...employee, permissions: [] })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.employeeProfile.findMany).not.toHaveBeenCalled();
  });

  it('sends one idempotent annual greeting to the birthday employee and team notices to coworkers', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-14T12:00:00.000Z'));
    prisma.tenantSubscription.findMany.mockResolvedValue([{ organizationId: 'org-a', status: 'ACTIVE', endsAt: new Date('2027-12-31T00:00:00Z'), trialEndsAt: null, entitlements: null, plan: { key: 'enterprise', entitlements: { modules: ['employee-engagement'] } }, organization: { settings: { timezone: 'UTC' } } }]);
    prisma.employeeProfile.findMany.mockResolvedValue([{ id: 'profile-a', organizationId: 'org-a', userId: 'birthday-user', dateOfBirth: new Date('1990-12-14T00:00:00Z'), user: { firstName: 'Asha', lastName: 'Rao' } }]);
    prisma.organizationMembership.findMany.mockResolvedValue([{ organizationId: 'org-a', userId: 'birthday-user' }, { organizationId: 'org-a', userId: 'coworker' }]);
    notifications.createForRecipients.mockResolvedValue([]);

    await service.sendBirthdayNotifications();

    const messages = notifications.createForRecipients.mock.calls[0]?.[0] as Array<{ recipientUserId: string; eventKey: string; title: string }>;
    expect(messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ recipientUserId: 'birthday-user', eventKey: 'engagement:birthday:self:profile-a:2026', title: 'Happy birthday!' }),
      expect.objectContaining({ recipientUserId: 'coworker', eventKey: 'engagement:birthday:profile-a:2026', title: 'Team birthday today' }),
    ]));
    jest.useRealTimers();
  });

  it('filters the employee feed by specific employee, department, designation and organization role', async () => {
    prisma.engagementPost.findMany.mockResolvedValue([]);
    prisma.engagementPost.count.mockResolvedValue(0);
    prisma.employeeProfile.findMany.mockResolvedValue([]);
    prisma.employeeProfile.findFirst.mockResolvedValue({ id: 'profile-a', departmentId: 'dept-a', designationId: 'designation-a' });
    prisma.organizationMembership.findMany.mockResolvedValue([{ roleId: 'role-a' }]);

    await service.list(employee, { page: 1, limit: 20 });

    const where = prisma.engagementPost.findMany.mock.calls[0]?.[0].where as { AND: Array<{ OR?: unknown[] }> };
    const audience = where.AND.find((condition) => Array.isArray(condition.OR) && condition.OR.some((candidate) => typeof candidate === 'object' && candidate !== null && 'audienceType' in candidate))?.OR;
    expect(audience).toEqual(expect.arrayContaining([
      { audienceType: 'ALL_EMPLOYEES' },
      { audienceType: 'SPECIFIC_EMPLOYEES', audienceMembers: { some: { employeeProfileId: 'profile-a' } } },
      { audienceType: 'DEPARTMENTS', audienceDepartments: { some: { departmentId: 'dept-a' } } },
      { audienceType: 'DESIGNATIONS', audienceDesignations: { some: { designationId: 'designation-a' } } },
      { audienceType: 'ROLES', audienceRoles: { some: { roleId: { in: ['role-a'] } } } },
    ]));
    expect(prisma.organizationMembership.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a', isActive: true, accountAccessStatus: 'ACTIVE', role: { scope: 'ORGANIZATION' } }) }));
  });

  it('supports role targeting for active organization members without an employee profile', async () => {
    prisma.engagementPost.findMany.mockResolvedValue([]);
    prisma.engagementPost.count.mockResolvedValue(0);
    prisma.employeeProfile.findMany.mockResolvedValue([]);
    prisma.employeeProfile.findFirst.mockResolvedValue(null);
    prisma.organizationMembership.findMany.mockResolvedValue([{ roleId: 'role-hr' }]);

    await service.list(employee, { page: 1, limit: 20 });

    const where = prisma.engagementPost.findMany.mock.calls[0]?.[0].where as { AND: Array<{ OR?: unknown[] }> };
    const audience = where.AND.find((condition) => Array.isArray(condition.OR) && condition.OR.some((candidate) => typeof candidate === 'object' && candidate !== null && 'audienceType' in candidate))?.OR;
    expect(audience).toContainEqual({ audienceType: 'ROLES', audienceRoles: { some: { roleId: { in: ['role-hr'] } } } });
    expect(audience).not.toContainEqual({ audienceType: 'ALL_EMPLOYEES' });
  });

  it('offers only active audience records from the requesting organization and organization roles', async () => {
    prisma.employeeProfile.findMany.mockResolvedValue([]);
    prisma.department.findMany.mockResolvedValue([]);
    prisma.designation.findMany.mockResolvedValue([]);
    prisma.role.findMany.mockResolvedValue([]);
    const manager = { ...employee, permissions: ['engagement.manage'] };
    await service.audienceOptions(manager);
    expect(prisma.role.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-a', scope: 'ORGANIZATION' } }));
    expect(prisma.employeeProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a', employmentStatus: 'ACTIVE' }) }));
  });

  it('validates saved audience IDs within the tenant and rejects unsupported mixed types', async () => {
    prisma.employeeProfile.count.mockResolvedValue(1);
    prisma.department.count.mockResolvedValue(0);
    prisma.designation.count.mockResolvedValue(0);
    prisma.role.count.mockResolvedValue(0);
    const resolveAudience = (service as unknown as { resolveAudience: (organizationId: string, selection: object) => Promise<unknown> }).resolveAudience.bind(service);
    await expect(resolveAudience('org-a', { audienceType: 'SPECIFIC_EMPLOYEES', employeeProfileIds: ['profile-a'] })).resolves.toMatchObject({ audienceType: 'SPECIFIC_EMPLOYEES', employeeProfileIds: ['profile-a'] });
    await expect(resolveAudience('org-a', { audienceType: 'ALL_EMPLOYEES', departmentIds: ['dept-other'] })).rejects.toThrow('Audience selections do not match the selected audience type');
    expect(prisma.employeeProfile.count).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a', id: { in: ['profile-a'] } }) }));
  });

  it('rejects employee audience IDs that are not active in the current organization', async () => {
    prisma.employeeProfile.count.mockResolvedValue(0);
    const resolveAudience = (service as unknown as { resolveAudience: (organizationId: string, selection: object) => Promise<unknown> }).resolveAudience.bind(service);
    await expect(resolveAudience('org-a', { audienceType: 'SPECIFIC_EMPLOYEES', employeeProfileIds: ['profile-from-another-org'] })).rejects.toThrow('outside this organization');
  });

  it.each([
    ['DEPARTMENTS', 'departmentIds', 'department'],
    ['DESIGNATIONS', 'designationIds', 'designation'],
    ['ROLES', 'roleIds', 'role'],
  ] as const)('accepts tenant-scoped %s audience targets', async (audienceType, field, model) => {
    prisma.employeeProfile.count.mockResolvedValue(0);
    prisma.department.count.mockResolvedValue(0);
    prisma.designation.count.mockResolvedValue(0);
    prisma.role.count.mockResolvedValue(0);
    prisma[model].count.mockResolvedValue(1);
    const resolveAudience = (service as unknown as { resolveAudience: (organizationId: string, selection: object) => Promise<unknown> }).resolveAudience.bind(service);
    await expect(resolveAudience('org-a', { audienceType, [field]: [`${model}-a`] })).resolves.toMatchObject({ audienceType, [field]: [`${model}-a`] });
    expect(prisma[model].count).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-a', id: { in: [`${model}-a`] } }) }));
  });

  it('combines custom audience conditions with AND semantics and does not reveal target IDs to employees', async () => {
    const employeePost = {
      id: 'post-a', organizationId: 'org-a', type: 'ANNOUNCEMENT', status: 'PUBLISHED', audienceType: 'CUSTOM', title: 'Sales update', content: 'Message', publishAt: null, expiresAt: null, createdAt: new Date(), createdBy: { firstName: 'HR', lastName: 'Manager' }, updatedBy: null,
      audienceMembers: [{ employeeProfile: { id: 'profile-selected', employeeId: 'EMP-1', user: { firstName: 'A', lastName: 'Employee' }, department: { name: 'Sales' }, designation: { name: 'Executive' } } }], audienceDepartments: [], audienceDesignations: [], audienceRoles: [],
    };
    prisma.engagementPost.findMany.mockResolvedValue([employeePost]);
    prisma.engagementPost.count.mockResolvedValue(1);
    prisma.employeeProfile.findMany.mockResolvedValue([]);
    prisma.employeeProfile.findFirst.mockResolvedValue({ id: 'profile-a', departmentId: 'dept-a', designationId: 'designation-a' });
    prisma.organizationMembership.findMany.mockResolvedValue([{ roleId: 'role-a' }]);

    const result = await service.list(employee, { page: 1, limit: 20 });
    const where = prisma.engagementPost.findMany.mock.calls[0]?.[0].where as { AND: Array<{ OR?: unknown[] }> };
    const audience = where.AND.find((condition) => Array.isArray(condition.OR) && condition.OR.some((candidate) => typeof candidate === 'object' && candidate !== null && 'audienceType' in candidate))?.OR;
    const custom = audience?.find((candidate) => typeof candidate === 'object' && candidate !== null && 'audienceType' in candidate && (candidate as { audienceType?: string }).audienceType === 'CUSTOM') as { AND?: unknown[] } | undefined;
    expect(custom?.AND).toHaveLength(4);
    expect(result.data[0]).not.toHaveProperty('audience');
    expect(result.data[0]).not.toHaveProperty('audienceMembers');
  });

  it('persists selected employee audience IDs on the organization-scoped announcement', async () => {
    prisma.employeeProfile.count.mockResolvedValue(1);
    const createdPost = { id: 'post-a', type: 'ANNOUNCEMENT', status: 'DRAFT', audienceType: 'SPECIFIC_EMPLOYEES', title: 'Update', content: 'For the selected employee', publishAt: null, expiresAt: null };
    const hydratedPost = { ...createdPost, createdBy: { firstName: 'HR', lastName: 'Manager' }, updatedBy: null, audienceMembers: [{ employeeProfile: { id: 'profile-a', employeeId: 'EMP-1', user: { firstName: 'Asha', lastName: 'Rao' }, department: { name: 'Sales' }, designation: { name: 'Executive' } } }], audienceDepartments: [], audienceDesignations: [], audienceRoles: [] };
    const tx = {
      engagementPost: { create: jest.fn().mockResolvedValue(createdPost), findUniqueOrThrow: jest.fn().mockResolvedValue(hydratedPost) },
      engagementAudienceMember: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      engagementAudienceDepartment: { createMany: jest.fn(), deleteMany: jest.fn() },
      engagementAudienceDesignation: { createMany: jest.fn(), deleteMany: jest.fn() },
      engagementAudienceRole: { createMany: jest.fn(), deleteMany: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    prisma.$transaction.mockImplementation((callback: (client: typeof tx) => Promise<unknown>) => callback(tx));
    const manager = { ...employee, permissions: ['engagement.manage'] };

    const result = await service.create(manager, { type: 'ANNOUNCEMENT', status: 'DRAFT', title: 'Update', content: 'For the selected employee', audienceType: 'SPECIFIC_EMPLOYEES', employeeProfileIds: ['profile-a'], departmentIds: [], designationIds: [], roleIds: [] });

    expect(tx.engagementAudienceMember.createMany).toHaveBeenCalledWith({ data: [{ postId: 'post-a', organizationId: 'org-a', employeeProfileId: 'profile-a' }] });
    expect(result.audience).toMatchObject({ type: 'SPECIFIC_EMPLOYEES', employeeProfileIds: ['profile-a'], summary: '1 selected employee: Asha Rao (EMP-1)' });
    expect(notifications.createForRecipients).not.toHaveBeenCalled();
  });
});
