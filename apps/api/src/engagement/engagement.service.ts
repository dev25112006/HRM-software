import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EngagementAudienceType, EngagementContentStatus, Prisma } from '@prisma/client';
import { JwtPayload } from '../auth/crypto';
import { getSubscriptionLifecycle } from '../auth/subscription-lifecycle';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateEngagementPostDto, EngagementAudienceSelectionDto, EngagementQueryDto, UpdateEngagementPostDto } from './engagement.dto';

const audienceRelations = {
  audienceMembers: { include: { employeeProfile: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } }, department: { select: { name: true } }, designation: { select: { name: true } } } } } },
  audienceDepartments: { include: { department: { select: { id: true, name: true } } } },
  audienceDesignations: { include: { designation: { select: { id: true, name: true } } } },
  audienceRoles: { include: { role: { select: { id: true, key: true, name: true } } } },
} satisfies Prisma.EngagementPostInclude;

type AudienceSelection = { audienceType: EngagementAudienceType; employeeProfileIds: string[]; departmentIds: string[]; designationIds: string[]; roleIds: string[] };

@Injectable()
export class EngagementService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EngagementService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    void this.sendBirthdayNotifications().catch((error: unknown) => this.logger.error('Birthday notification run failed', error instanceof Error ? error.stack : undefined));
    // Hourly checks cover organizations in different timezones. Notification event keys make re-runs idempotent.
    this.timer = setInterval(() => { void this.sendBirthdayNotifications().catch((error: unknown) => this.logger.error('Birthday notification run failed', error instanceof Error ? error.stack : undefined)); }, 60 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private organizationId(user: JwtPayload) {
    if (!user.orgId) throw new ForbiddenException('Organization membership required');
    return user.orgId;
  }

  private canManage(user: JwtPayload) { return user.permissions?.includes('engagement.manage') ?? false; }

  async audienceOptions(user: JwtPayload) {
    const organizationId = this.organizationId(user);
    if (!this.canManage(user)) throw new ForbiddenException('Engagement management permission required');
    const [employees, departments, designations, roles] = await Promise.all([
      this.prisma.employeeProfile.findMany({ where: { organizationId, deletedAt: null, employmentStatus: 'ACTIVE', user: { is: { isActive: true, deletedAt: null } } }, orderBy: [{ user: { firstName: 'asc' } }, { user: { lastName: 'asc' } }], select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true } }, department: { select: { id: true, name: true } }, designation: { select: { id: true, name: true } } } }),
      this.prisma.department.findMany({ where: { organizationId, deletedAt: null, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      this.prisma.designation.findMany({ where: { organizationId, deletedAt: null, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, department: { select: { name: true } } } }),
      this.prisma.role.findMany({ where: { organizationId, scope: 'ORGANIZATION' }, orderBy: { name: 'asc' }, select: { id: true, key: true, name: true } }),
    ]);
    return { employees: employees.map((employee) => ({ ...employee, name: `${employee.user.firstName} ${employee.user.lastName}` })), departments, designations, roles };
  }

  private async resolveAudience(organizationId: string, selection: EngagementAudienceSelectionDto, fallbackType?: EngagementAudienceType): Promise<AudienceSelection> {
    const audienceType = selection.audienceType ?? fallbackType ?? EngagementAudienceType.ALL_EMPLOYEES;
    const values = {
      employeeProfileIds: [...new Set(selection.employeeProfileIds ?? [])],
      departmentIds: [...new Set(selection.departmentIds ?? [])],
      designationIds: [...new Set(selection.designationIds ?? [])],
      roleIds: [...new Set(selection.roleIds ?? [])],
    };
    const has = (key: keyof typeof values) => values[key].length > 0;
    const allowed: Record<EngagementAudienceType, (keyof typeof values)[]> = {
      ALL_EMPLOYEES: [], SPECIFIC_EMPLOYEES: ['employeeProfileIds'], DEPARTMENTS: ['departmentIds'], DESIGNATIONS: ['designationIds'], ROLES: ['roleIds'], CUSTOM: ['employeeProfileIds', 'departmentIds', 'designationIds', 'roleIds'],
    };
    if (Object.keys(values).some((key) => has(key as keyof typeof values) && !allowed[audienceType].includes(key as keyof typeof values))) {
      throw new BadRequestException('Audience selections do not match the selected audience type');
    }
    if (audienceType !== 'CUSTOM' && audienceType !== 'ALL_EMPLOYEES' && !allowed[audienceType].some(has)) throw new BadRequestException('Select at least one audience target');
    if (audienceType === 'CUSTOM' && !Object.keys(values).some((key) => has(key as keyof typeof values))) throw new BadRequestException('Select at least one custom audience condition');

    const checks = await Promise.all([
      values.employeeProfileIds.length ? this.prisma.employeeProfile.count({ where: { id: { in: values.employeeProfileIds }, organizationId, deletedAt: null, employmentStatus: 'ACTIVE', user: { is: { isActive: true, deletedAt: null } } } }) : 0,
      values.departmentIds.length ? this.prisma.department.count({ where: { id: { in: values.departmentIds }, organizationId, deletedAt: null, isActive: true } }) : 0,
      values.designationIds.length ? this.prisma.designation.count({ where: { id: { in: values.designationIds }, organizationId, deletedAt: null, isActive: true } }) : 0,
      values.roleIds.length ? this.prisma.role.count({ where: { id: { in: values.roleIds }, organizationId, scope: 'ORGANIZATION' } }) : 0,
    ]);
    if (checks[0] !== values.employeeProfileIds.length || checks[1] !== values.departmentIds.length || checks[2] !== values.designationIds.length || checks[3] !== values.roleIds.length) {
      throw new BadRequestException('One or more audience targets are inactive, unavailable, or outside this organization');
    }
    return { audienceType, ...values };
  }

  private async employeeRoleIds(userId: string, organizationId: string) {
    const memberships = await this.prisma.organizationMembership.findMany({ where: { userId, organizationId, isActive: true, accountAccessStatus: 'ACTIVE', role: { scope: 'ORGANIZATION' } }, select: { roleId: true } });
    return memberships.flatMap(({ roleId }) => roleId ? [roleId] : []);
  }

  private async audienceVisibility(user: JwtPayload, organizationId: string): Promise<Prisma.EngagementPostWhereInput | null> {
    if (this.canManage(user)) return null;
    const profile = await this.prisma.employeeProfile.findFirst({ where: { organizationId, userId: user.sub, deletedAt: null, employmentStatus: 'ACTIVE', user: { is: { isActive: true, deletedAt: null } } }, select: { id: true, departmentId: true, designationId: true } });
    const roleIds = await this.employeeRoleIds(user.sub, organizationId);
    const customOptional = (relation: 'audienceMembers' | 'audienceDepartments' | 'audienceDesignations' | 'audienceRoles', where: Record<string, unknown>): Prisma.EngagementPostWhereInput => ({ OR: [{ [relation]: { none: {} } }, { [relation]: { some: where } }] } as Prisma.EngagementPostWhereInput);
    return { OR: [
      ...(profile ? [{ audienceType: 'ALL_EMPLOYEES' as const }] : []),
      ...(profile ? [{ audienceType: 'SPECIFIC_EMPLOYEES' as const, audienceMembers: { some: { employeeProfileId: profile.id } } }] : []),
      ...(profile?.departmentId ? [{ audienceType: 'DEPARTMENTS' as const, audienceDepartments: { some: { departmentId: profile.departmentId } } }] : []),
      ...(profile?.designationId ? [{ audienceType: 'DESIGNATIONS' as const, audienceDesignations: { some: { designationId: profile.designationId } } }] : []),
      ...(roleIds.length ? [{ audienceType: 'ROLES' as const, audienceRoles: { some: { roleId: { in: roleIds } } } }] : []),
      { audienceType: 'CUSTOM', AND: [
        customOptional('audienceMembers', { employeeProfileId: profile?.id ?? '__no_employee_profile__' }),
        customOptional('audienceDepartments', { departmentId: profile?.departmentId ?? '__no_department__' }),
        customOptional('audienceDesignations', { designationId: profile?.designationId ?? '__no_designation__' }),
        customOptional('audienceRoles', { roleId: { in: roleIds.length ? roleIds : ['__no_role__'] } }),
      ] },
    ] };
  }

  private audienceSummary(post: { audienceType: EngagementAudienceType; audienceMembers: { employeeProfile: { employeeId: string; user: { firstName: string; lastName: string }; department: { name: string } | null; designation: { name: string } | null } }[]; audienceDepartments: { department: { name: string } }[]; audienceDesignations: { designation: { name: string } }[]; audienceRoles: { role: { key: string; name: string } }[] }) {
    const employeeLabel = (member: typeof post.audienceMembers[number]) => `${member.employeeProfile.user.firstName} ${member.employeeProfile.user.lastName} (${member.employeeProfile.employeeId})`;
    return {
      type: post.audienceType,
      employeeProfiles: post.audienceMembers.map(({ employeeProfile }) => ({ employeeId: employeeProfile.employeeId, name: `${employeeProfile.user.firstName} ${employeeProfile.user.lastName}`, department: employeeProfile.department?.name ?? null, designation: employeeProfile.designation?.name ?? null })),
      departments: post.audienceDepartments.map(({ department }) => department.name),
      designations: post.audienceDesignations.map(({ designation }) => designation.name),
      roles: post.audienceRoles.map(({ role }) => role.name),
      summary: post.audienceType === 'ALL_EMPLOYEES' ? 'All employees' : post.audienceType === 'SPECIFIC_EMPLOYEES' ? `${post.audienceMembers.length} selected employee${post.audienceMembers.length === 1 ? '' : 's'}: ${post.audienceMembers.map(employeeLabel).join(', ')}` : post.audienceType === 'DEPARTMENTS' ? `Departments: ${post.audienceDepartments.map(({ department }) => department.name).join(', ')}` : post.audienceType === 'DESIGNATIONS' ? `Designations: ${post.audienceDesignations.map(({ designation }) => designation.name).join(', ')}` : post.audienceType === 'ROLES' ? `Roles: ${post.audienceRoles.map(({ role }) => role.name).join(', ')}` : `Custom AND conditions: ${[post.audienceMembers.length ? `Employees: ${post.audienceMembers.map(employeeLabel).join(', ')}` : '', post.audienceDepartments.length ? `Departments: ${post.audienceDepartments.map(({ department }) => department.name).join(', ')}` : '', post.audienceDesignations.length ? `Designations: ${post.audienceDesignations.map(({ designation }) => designation.name).join(', ')}` : '', post.audienceRoles.length ? `Roles: ${post.audienceRoles.map(({ role }) => role.name).join(', ')}` : ''].filter(Boolean).join('; ')}`,
    };
  }

  private serializePost<T extends { audienceType: EngagementAudienceType; audienceMembers: { employeeProfile: { id: string; employeeId: string; user: { firstName: string; lastName: string }; department: { name: string } | null; designation: { name: string } | null } }[]; audienceDepartments: { department: { id: string; name: string } }[]; audienceDesignations: { designation: { id: string; name: string } }[]; audienceRoles: { role: { id: string; key: string; name: string } }[] }>(post: T, manager: boolean) {
    if (!manager) {
      const employeePost = { ...post } as T & Record<string, unknown>;
      for (const field of ['audienceType', 'audience', 'audienceMembers', 'audienceDepartments', 'audienceDesignations', 'audienceRoles']) delete employeePost[field];
      return employeePost;
    }
    return { ...post, audience: { ...this.audienceSummary(post), employeeProfileIds: post.audienceMembers.map(({ employeeProfile }) => employeeProfile.id), departmentIds: post.audienceDepartments.map(({ department }) => department.id), designationIds: post.audienceDesignations.map(({ designation }) => designation.id), roleIds: post.audienceRoles.map(({ role }) => role.id) } };
  }

  private async audienceRecipientIds(organizationId: string, selection: AudienceSelection) {
    const memberships = selection.roleIds.length ? await this.prisma.organizationMembership.findMany({ where: { organizationId, roleId: { in: selection.roleIds }, isActive: true, accountAccessStatus: 'ACTIVE', user: { isActive: true, deletedAt: null } }, select: { userId: true } }) : [];
    if (selection.audienceType === 'ROLES') return [...new Set(memberships.map(({ userId }) => userId))];
    const profileWhere: Prisma.EmployeeProfileWhereInput = {
      organizationId, deletedAt: null, employmentStatus: 'ACTIVE', user: { is: { isActive: true, deletedAt: null, memberships: { some: { organizationId, isActive: true, accountAccessStatus: 'ACTIVE' } } } },
      ...(selection.audienceType === 'SPECIFIC_EMPLOYEES' ? { id: { in: selection.employeeProfileIds } } : {}),
      ...(selection.audienceType === 'DEPARTMENTS' ? { departmentId: { in: selection.departmentIds } } : {}),
      ...(selection.audienceType === 'DESIGNATIONS' ? { designationId: { in: selection.designationIds } } : {}),
      ...(selection.audienceType === 'CUSTOM' ? { AND: [
        ...(selection.employeeProfileIds.length ? [{ id: { in: selection.employeeProfileIds } }] : []),
        ...(selection.departmentIds.length ? [{ departmentId: { in: selection.departmentIds } }] : []),
        ...(selection.designationIds.length ? [{ designationId: { in: selection.designationIds } }] : []),
        ...(selection.roleIds.length ? [{ userId: { in: memberships.map(({ userId }) => userId) } }] : []),
      ] } : {}),
    };
    const profiles = await this.prisma.employeeProfile.findMany({ where: profileWhere, select: { userId: true } });
    return [...new Set(profiles.map(({ userId }) => userId))];
  }

  private async notifyPublishedPost(organizationId: string, postId: string, selection: AudienceSelection, title: string) {
    const recipientIds = await this.audienceRecipientIds(organizationId, selection);
    await this.notifications.createForRecipients(recipientIds.map((recipientUserId) => ({ organizationId, recipientUserId, eventKey: `engagement:announcement:${postId}:${recipientUserId}`, eventType: 'ENGAGEMENT_ANNOUNCEMENT', title: 'New company announcement', message: title, relatedEntityType: 'EngagementPost', relatedEntityId: postId })));
  }

  private isAvailableForNotification(status: EngagementContentStatus, publishAt: Date | null, expiresAt: Date | null) {
    const now = new Date();
    return status === EngagementContentStatus.PUBLISHED && (!publishAt || publishAt <= now) && (!expiresAt || expiresAt > now);
  }

  async list(user: JwtPayload, query: EngagementQueryDto) {
    const organizationId = this.organizationId(user);
    const manager = this.canManage(user);
    const visibility = await this.audienceVisibility(user, organizationId);
    const now = new Date();
    const filters: Prisma.EngagementPostWhereInput[] = [
      ...(!manager ? [{ OR: [{ publishAt: null }, { publishAt: { lte: now } }] }] : []),
      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      ...(query.search ? [{ OR: [{ title: { contains: query.search.trim(), mode: 'insensitive' as const } }, { content: { contains: query.search.trim(), mode: 'insensitive' as const } }] }] : []),
    ];
    const where: Prisma.EngagementPostWhereInput = {
      organizationId,
      deletedAt: null,
      ...(manager ? (query.status ? { status: query.status } : {}) : { status: EngagementContentStatus.PUBLISHED }),
      ...(query.type ? { type: query.type } : {}),
      AND: [...filters, ...(visibility ? [visibility] : [])],
    };
    const publishedWhere: Prisma.EngagementPostWhereInput = {
      organizationId,
      deletedAt: null,
      status: EngagementContentStatus.PUBLISHED,
      AND: [
        { OR: [{ publishAt: null }, { publishAt: { lte: now } }] },
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        ...(visibility ? [visibility] : []),
      ],
    };
    const [data, total, birthdays, publishedUpdates, drafts, scheduledUpdates, archivedUpdates] = await Promise.all([
      this.prisma.engagementPost.findMany({ where, orderBy: [{ publishAt: 'desc' }, { createdAt: 'desc' }], skip: (query.page - 1) * query.limit, take: query.limit, include: { createdBy: { select: { firstName: true, lastName: true } }, updatedBy: { select: { firstName: true, lastName: true } }, ...audienceRelations } }),
      this.prisma.engagementPost.count({ where }),
      this.listBirthdays(organizationId, undefined, user),
      this.prisma.engagementPost.count({ where: publishedWhere }),
      manager ? this.prisma.engagementPost.count({ where: { organizationId, deletedAt: null, status: EngagementContentStatus.DRAFT } }) : 0,
      manager ? this.prisma.engagementPost.count({ where: { organizationId, deletedAt: null, status: EngagementContentStatus.PUBLISHED, publishAt: { gt: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } }) : 0,
      manager ? this.prisma.engagementPost.count({ where: { organizationId, status: EngagementContentStatus.ARCHIVED } }) : 0,
    ]);
    return { data: data.map((post) => this.serializePost(post, manager)), birthdays, stats: { published: publishedUpdates, drafts, scheduled: scheduledUpdates, archived: archivedUpdates }, meta: { page: query.page, pageSize: query.limit, total, totalPages: Math.ceil(total / query.limit) } };
  }

  async listBirthdays(organizationId: string, month?: number, user?: JwtPayload) {
    if (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) throw new BadRequestException('Month must be a number from 1 to 12');
    if (user) {
      if (this.organizationId(user) !== organizationId) throw new ForbiddenException('Birthday visibility is limited to the active organization');
      if (user.role !== 'org_admin' && !user.permissions?.some((permission) => ['engagement.view', 'engagement.manage'].includes(permission))) throw new ForbiddenException('Engagement permission is required');
    }
    const today = new Date();
    const organization = await this.prisma.organization.findFirst({ where: { id: organizationId, deletedAt: null }, select: { settings: true } });
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
    const candidateTimeZone = typeof settings.timezone === 'string' ? settings.timezone : 'UTC';
    let timeZone = 'UTC';
    try { new Intl.DateTimeFormat('en-US', { timeZone: candidateTimeZone }); timeZone = candidateTimeZone; } catch { /* Invalid legacy timezone falls back to UTC. */ }
    const localParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(today).map(({ type, value }) => [type, value]));
    const localYear = Number(localParts.year); const localMonth = Number(localParts.month); const localDay = Number(localParts.day);
    const todayStart = Date.UTC(localYear, localMonth - 1, localDay);
    const employees = await this.prisma.employeeProfile.findMany({
      where: { organizationId, deletedAt: null, employmentStatus: 'ACTIVE', dateOfBirth: { not: null }, user: { isActive: true, deletedAt: null } },
      select: { id: true, dateOfBirth: true, department: { select: { name: true } }, user: { select: { firstName: true, lastName: true } } },
    });
    return employees.flatMap((employee) => {
      const birthDate = employee.dateOfBirth;
      if (!birthDate || (month !== undefined && birthDate.getUTCMonth() + 1 !== month)) return [];
      const birthMonth = birthDate.getUTCMonth();
      const birthDay = birthDate.getUTCDate();
      const nextDay = birthMonth === 1 && birthDay === 29 && !this.isLeapYear(localYear) ? 28 : birthDay;
      let next = new Date(Date.UTC(localYear, birthMonth, nextDay));
      if (next.getTime() < todayStart) {
        const nextYear = localYear + 1;
        const nextYearDay = birthMonth === 1 && birthDay === 29 && !this.isLeapYear(nextYear) ? 28 : birthDay;
        next = new Date(Date.UTC(nextYear, birthMonth, nextYearDay));
      }
      const daysUntil = Math.round((next.getTime() - todayStart) / 86_400_000);
      if (daysUntil > 7) return [];
      return [{ id: employee.id, employeeName: `${employee.user.firstName} ${employee.user.lastName}`, department: employee.department?.name ?? 'Unassigned', date: next.toISOString().slice(0, 10), daysUntil }];
    }).sort((left, right) => left.daysUntil - right.daysUntil);
  }

  async create(user: JwtPayload, dto: CreateEngagementPostDto) {
    const organizationId = this.organizationId(user);
    if (!this.canManage(user)) throw new ForbiddenException('Engagement management permission required');
    const publishAt = dto.publishAt ? new Date(dto.publishAt) : null;
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (publishAt && expiresAt && expiresAt <= publishAt) throw new BadRequestException('The expiry date must be later than the publish date');
    const audience = await this.resolveAudience(organizationId, dto);
    const post = await this.prisma.$transaction(async (tx) => {
      const created = await tx.engagementPost.create({ data: { organizationId, type: dto.type, status: dto.status ?? EngagementContentStatus.DRAFT, audienceType: audience.audienceType, title: dto.title.trim(), content: dto.content.trim(), publishAt, expiresAt, createdById: user.sub } });
      await this.writeAudience(tx, created.id, organizationId, audience);
      await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: 'engagement.post.create', entityType: 'EngagementPost', entityId: created.id, newValues: { type: created.type, status: created.status, title: created.title, audienceType: audience.audienceType, audience } } });
      return tx.engagementPost.findUniqueOrThrow({ where: { id: created.id }, include: { createdBy: { select: { firstName: true, lastName: true } }, updatedBy: { select: { firstName: true, lastName: true } }, ...audienceRelations } });
    });
    if (this.isAvailableForNotification(post.status, post.publishAt, post.expiresAt)) await this.notifyPublishedPost(organizationId, post.id, audience, post.title);
    return this.serializePost(post, true);
  }

  async update(user: JwtPayload, id: string, dto: UpdateEngagementPostDto) {
    const organizationId = this.organizationId(user);
    if (!this.canManage(user)) throw new ForbiddenException('Engagement management permission required');
    const existing = await this.prisma.engagementPost.findFirst({ where: { id, organizationId, deletedAt: null }, include: audienceRelations });
    if (!existing) throw new NotFoundException('Engagement post not found');
    const publishAt = dto.publishAt === undefined ? existing.publishAt : dto.publishAt ? new Date(dto.publishAt) : null;
    const expiresAt = dto.expiresAt === undefined ? existing.expiresAt : dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (publishAt && expiresAt && expiresAt <= publishAt) throw new BadRequestException('The expiry date must be later than the publish date');
    const hasAudienceUpdate = dto.audienceType !== undefined || dto.employeeProfileIds !== undefined || dto.departmentIds !== undefined || dto.designationIds !== undefined || dto.roleIds !== undefined;
    const audience = hasAudienceUpdate ? await this.resolveAudience(organizationId, dto, existing.audienceType) : null;
    const updated = await this.prisma.$transaction(async (tx) => {
      if (audience) await this.deleteAudience(tx, id, organizationId);
      const post = await tx.engagementPost.update({ where: { id }, data: { type: dto.type, status: dto.status, ...(audience ? { audienceType: audience.audienceType } : {}), title: dto.title?.trim(), content: dto.content?.trim(), publishAt, expiresAt, updatedById: user.sub } });
      if (audience) await this.writeAudience(tx, id, organizationId, audience);
      await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: 'engagement.post.update', entityType: 'EngagementPost', entityId: id, oldValues: { type: existing.type, status: existing.status, title: existing.title, audienceType: existing.audienceType }, newValues: { type: post.type, status: post.status, title: post.title, ...(audience ? { audienceType: audience.audienceType, audience } : {}) } } });
      return tx.engagementPost.findUniqueOrThrow({ where: { id }, include: { createdBy: { select: { firstName: true, lastName: true } }, updatedBy: { select: { firstName: true, lastName: true } }, ...audienceRelations } });
    });
    if (this.isAvailableForNotification(updated.status, updated.publishAt, updated.expiresAt) && (existing.status !== EngagementContentStatus.PUBLISHED || audience)) {
      const resolved = audience ?? this.selectionFromPost(existing);
      await this.notifyPublishedPost(organizationId, updated.id, resolved, updated.title);
    }
    return this.serializePost(updated, true);
  }

  private selectionFromPost(post: { audienceType: EngagementAudienceType; audienceMembers: { employeeProfileId: string }[]; audienceDepartments: { departmentId: string }[]; audienceDesignations: { designationId: string }[]; audienceRoles: { roleId: string }[] }): AudienceSelection {
    return { audienceType: post.audienceType, employeeProfileIds: post.audienceMembers.map(({ employeeProfileId }) => employeeProfileId), departmentIds: post.audienceDepartments.map(({ departmentId }) => departmentId), designationIds: post.audienceDesignations.map(({ designationId }) => designationId), roleIds: post.audienceRoles.map(({ roleId }) => roleId) };
  }

  private async writeAudience(tx: Prisma.TransactionClient, postId: string, organizationId: string, audience: AudienceSelection) {
    await Promise.all([
      ...(audience.employeeProfileIds.length ? [tx.engagementAudienceMember.createMany({ data: audience.employeeProfileIds.map((employeeProfileId) => ({ postId, organizationId, employeeProfileId })) })] : []),
      ...(audience.departmentIds.length ? [tx.engagementAudienceDepartment.createMany({ data: audience.departmentIds.map((departmentId) => ({ postId, organizationId, departmentId })) })] : []),
      ...(audience.designationIds.length ? [tx.engagementAudienceDesignation.createMany({ data: audience.designationIds.map((designationId) => ({ postId, organizationId, designationId })) })] : []),
      ...(audience.roleIds.length ? [tx.engagementAudienceRole.createMany({ data: audience.roleIds.map((roleId) => ({ postId, organizationId, roleId })) })] : []),
    ]);
  }

  private async deleteAudience(tx: Prisma.TransactionClient, postId: string, organizationId: string) {
    await Promise.all([
      tx.engagementAudienceMember.deleteMany({ where: { postId, organizationId } }),
      tx.engagementAudienceDepartment.deleteMany({ where: { postId, organizationId } }),
      tx.engagementAudienceDesignation.deleteMany({ where: { postId, organizationId } }),
      tx.engagementAudienceRole.deleteMany({ where: { postId, organizationId } }),
    ]);
  }

  async archive(user: JwtPayload, id: string) {
    const organizationId = this.organizationId(user);
    if (!this.canManage(user)) throw new ForbiddenException('Engagement management permission required');
    const existing = await this.prisma.engagementPost.findFirst({ where: { id, organizationId, deletedAt: null }, select: { id: true, status: true } });
    if (!existing) throw new NotFoundException('Engagement post not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.engagementPost.update({ where: { id }, data: { status: EngagementContentStatus.ARCHIVED, deletedAt: new Date(), updatedById: user.sub } });
      await tx.auditLog.create({ data: { organizationId, userId: user.sub, action: 'engagement.post.archive', entityType: 'EngagementPost', entityId: id, oldValues: { status: existing.status }, newValues: { status: EngagementContentStatus.ARCHIVED } } });
    });
    return { archived: true };
  }

  async sendBirthdayNotifications() {
    if (this.running) return;
    this.running = true;
    try {
      const subscriptions = await this.prisma.tenantSubscription.findMany({ where: { status: { in: ['ACTIVE', 'TRIAL'] }, plan: { key: 'enterprise' }, organization: { deletedAt: null } }, include: { plan: { select: { key: true, entitlements: true } }, organization: { select: { settings: true } } } });
      const organizationIds = subscriptions.filter((subscription) => {
        if (getSubscriptionLifecycle(subscription).accessRestricted) return false;
        const snapshot = subscription.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements) ? subscription.entitlements as Record<string, unknown> : {};
        const catalog = subscription.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {};
        const modules = Array.isArray(snapshot.modules) ? snapshot.modules : catalog.modules;
        return Array.isArray(modules) && modules.some((module) => ['employee-engagement', 'engagement'].includes(String(module)));
      }).map(({ organizationId }) => organizationId);
      if (!organizationIds.length) return;
      const settingsByOrganization = new Map(subscriptions.filter(({ organizationId }) => organizationIds.includes(organizationId)).map(({ organizationId, organization }) => {
        const settings = organization.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
        const candidate = typeof settings.timezone === 'string' ? settings.timezone : 'UTC';
        try { new Intl.DateTimeFormat('en-US', { timeZone: candidate }); return [organizationId, candidate] as const; } catch { return [organizationId, 'UTC'] as const; }
      }));
      const profiles = await this.prisma.employeeProfile.findMany({ where: { organizationId: { in: organizationIds }, deletedAt: null, employmentStatus: 'ACTIVE', dateOfBirth: { not: null }, user: { isActive: true, deletedAt: null } }, select: { id: true, organizationId: true, dateOfBirth: true, userId: true, user: { select: { firstName: true, lastName: true } } } });
      const today = new Date();
      const localDateByOrganization = new Map(organizationIds.map((organizationId) => {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: settingsByOrganization.get(organizationId) ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(today);
        const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
        return [organizationId, { year: Number(values.year), month: Number(values.month), day: Number(values.day) }] as const;
      }));
      const birthdays = profiles.filter((profile) => {
        if (!profile.dateOfBirth) return false;
        const local = localDateByOrganization.get(profile.organizationId);
        if (!local) return false;
        const birthMonth = profile.dateOfBirth.getUTCMonth() + 1;
        const birthDay = profile.dateOfBirth.getUTCDate();
        const leapDayObserved = birthMonth === 2 && birthDay === 29 && !this.isLeapYear(local.year) && local.month === 2 && local.day === 28;
        return leapDayObserved || (birthMonth === local.month && birthDay === local.day);
      });
      if (!birthdays.length) return;
      const members = await this.prisma.organizationMembership.findMany({ where: { organizationId: { in: [...new Set(birthdays.map((profile) => profile.organizationId))] }, isActive: true, accountAccessStatus: 'ACTIVE', user: { isActive: true, deletedAt: null }, role: { key: { in: ['org_admin', 'hr_manager', 'employee'] } } }, select: { organizationId: true, userId: true } });
      const recipientsByOrg = new Map<string, string[]>();
      for (const member of members) recipientsByOrg.set(member.organizationId, [...(recipientsByOrg.get(member.organizationId) ?? []), member.userId]);
      await this.notifications.createForRecipients(birthdays.flatMap((birthday) => {
        const year = localDateByOrganization.get(birthday.organizationId)?.year;
        if (!year) return [];
        const teamNotice = (recipientsByOrg.get(birthday.organizationId) ?? []).filter((recipientUserId) => recipientUserId !== birthday.userId).map((recipientUserId) => ({ organizationId: birthday.organizationId, recipientUserId, eventKey: `engagement:birthday:${birthday.id}:${year}`, eventType: 'ENGAGEMENT_BIRTHDAY', title: 'Team birthday today', message: `${birthday.user.firstName} ${birthday.user.lastName} is celebrating a birthday today.`, relatedEntityType: 'EmployeeProfile', relatedEntityId: birthday.id }));
        return [...teamNotice, { organizationId: birthday.organizationId, recipientUserId: birthday.userId, eventKey: `engagement:birthday:self:${birthday.id}:${year}`, eventType: 'ENGAGEMENT_BIRTHDAY', title: 'Happy birthday!', message: `Happy birthday, ${birthday.user.firstName}! Wishing you a wonderful day from everyone at your organization.`, relatedEntityType: 'EmployeeProfile', relatedEntityId: birthday.id }];
      }));
    } finally {
      this.running = false;
    }
  }

  private isLeapYear(year: number) { return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0); }

  async sendBirthdayWish(user: JwtPayload, employeeProfileId: string, dto: { message: string }) {
    const organizationId = this.organizationId(user);
    if (!this.canManage(user)) throw new ForbiddenException('Engagement management permission required');
    const message = dto.message.trim();
    if (!message) throw new BadRequestException('A birthday message is required');
    const employee = await this.prisma.employeeProfile.findFirst({ where: { id: employeeProfileId, organizationId, deletedAt: null, employmentStatus: 'ACTIVE', user: { isActive: true, deletedAt: null } }, select: { id: true, userId: true, user: { select: { firstName: true, lastName: true } } } });
    if (!employee) throw new NotFoundException('Active employee not found');
    const notification = { organizationId, recipientUserId: employee.userId, eventKey: `engagement:birthday-manual:${employee.id}:${Date.now()}`, eventType: 'ENGAGEMENT_BIRTHDAY', title: 'Birthday wishes from your HR team', message, relatedEntityType: 'EmployeeProfile', relatedEntityId: employee.id };
    await this.notifications.createForRecipients([notification]);
    await this.prisma.auditLog.create({ data: { organizationId, userId: user.sub, action: 'engagement.birthday.wish', entityType: 'EmployeeProfile', entityId: employee.id, newValues: { messageLength: message.length } } });
    return { sent: true, employee: `${employee.user.firstName} ${employee.user.lastName}` };
  }
}
