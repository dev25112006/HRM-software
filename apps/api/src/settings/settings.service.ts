import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, RoleScope } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { hashPassword, verifyPassword } from '../auth/crypto';
import { OrganizationSettingsDto } from './organization-settings.dto';
import { PersonalSettingsDto } from './personal-settings.dto';
import { PlatformSettingsDto } from './platform-settings.dto';
import { CreateDepartmentDto, UpdateDepartmentDto } from './department.dto';
import { buildSetupReadiness, SETUP_STEP_COUNT, type StoredSetupProgress } from './setup-readiness';
import { DocumentStorage } from '../documents/document-storage';
import { UploadedFile } from '../common/uploaded-file';
import { organizationPreferences } from '../common/organization-preferences';

export const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
type SetupWizardProgress = {
  currentStep: number;
  skippedSteps: number[];
  reviewedSteps: number[];
  dismissed: boolean;
  updatedAt: string;
  completedAt: string | null;
};

function matchesImageSignature(file: UploadedFile): boolean {
  if (file.mimetype === 'image/png') return file.buffer.length >= PNG_SIGNATURE.length && file.buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
  if (file.mimetype === 'image/jpeg') return file.buffer.length >= 4 && file.buffer[0] === 0xff && file.buffer[1] === 0xd8 && file.buffer[2] === 0xff && file.buffer.at(-2) === 0xff && file.buffer.at(-1) === 0xd9;
  return false;
}

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService, private readonly documentStorage?: DocumentStorage) {}

  private getDocumentStorage(): DocumentStorage {
    if (!this.documentStorage) throw new BadRequestException('Secure profile photo storage is unavailable');
    return this.documentStorage;
  }

  getUploadLimitBytes(): number { return this.getDocumentStorage().maxFileSizeBytes('company-branding'); }
  getProfilePhotoLimitBytes(): number { return Math.min(PROFILE_PHOTO_MAX_BYTES, this.getDocumentStorage().maxFileSizeBytes('profile-photos')); }

  async uploadOwnProfilePhoto(userId: string, organizationId: string | null, file?: UploadedFile) {
    const storage = this.getDocumentStorage();
    if (!file?.buffer?.length) throw new BadRequestException('Select a PNG or JPG profile image');
    if (file.buffer.length > this.getProfilePhotoLimitBytes()) throw new BadRequestException(`Profile images must be ${(this.getProfilePhotoLimitBytes() / (1024 * 1024)).toFixed(0)} MB or smaller`);
    const extension = /\.([a-z0-9]+)$/i.exec(file.originalname)?.[1]?.toLowerCase();
    if (!['image/png', 'image/jpeg'].includes(file.mimetype) || !['png', 'jpg', 'jpeg'].includes(extension ?? '') || (file.mimetype === 'image/png' && extension !== 'png') || (file.mimetype === 'image/jpeg' && !['jpg', 'jpeg'].includes(extension ?? ''))) throw new BadRequestException('Profile images must be PNG or JPG/JPEG files with a matching extension');
    if (!matchesImageSignature(file)) throw new BadRequestException('The selected file content does not match a PNG or JPG image');
    const stored = await storage.save(file, { organizationId, ownerId: userId, category: 'profile-photos' });
    const reference = `profile-photo:${file.mimetype}:${stored.storageKey}`;
    const previousAvatarRef: { value: string | null } = { value: null };
    try {
      await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.findFirst({ where: { id: userId, isActive: true }, select: { avatarUrl: true } });
        if (!user) throw new NotFoundException('Active user not found');
        previousAvatarRef.value = user.avatarUrl;
        await tx.user.update({ where: { id: userId }, data: { avatarUrl: reference } });
        await tx.auditLog.create({ data: { userId, organizationId, action: 'profile.photo.upload', entityType: 'User', entityId: userId, newValues: { mimeType: file.mimetype, size: file.buffer.length } } });
      });
    } catch (error) {
      await storage.remove(stored.storageKey);
      throw error;
    }
    // The new reference is committed at this point. A failure to remove the old
    // object must not delete the object the database now points at.
    if (previousAvatarRef.value?.startsWith('profile-photo:')) {
      await storage.remove(previousAvatarRef.value.split(':').at(-1)!).catch(() => undefined);
    }
    return { profilePhoto: reference };
  }

  async removeOwnProfilePhoto(userId: string, organizationId: string | null) {
    const storage = this.getDocumentStorage();
    const user = await this.prisma.user.findFirst({ where: { id: userId, isActive: true }, select: { avatarUrl: true } });
    if (!user) throw new NotFoundException('Active user not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { avatarUrl: null } });
      await tx.auditLog.create({ data: { userId, organizationId, action: 'profile.photo.remove', entityType: 'User', entityId: userId } });
    });
    if (user.avatarUrl?.startsWith('profile-photo:')) await storage.remove(user.avatarUrl.split(':').at(-1)!);
    return { success: true };
  }

  async readProfilePhoto(actor: { sub: string; orgId?: string | null; role?: string | null; permissions?: string[] }, targetUserId: string) {
    if (actor.sub !== targetUserId) {
      if (!actor.orgId || (actor.role !== 'org_admin' && !actor.permissions?.includes('employees.view'))) throw new ForbiddenException('You cannot view this profile image');
      const [actorMembership, target] = await Promise.all([
        this.prisma.organizationMembership.findFirst({ where: { organizationId: actor.orgId, userId: actor.sub, isActive: true }, select: { id: true } }),
        this.prisma.user.findFirst({ where: { id: targetUserId, isActive: true, memberships: { some: { organizationId: actor.orgId, isActive: true } } }, select: { avatarUrl: true } }),
      ]);
      if (!actorMembership || !target) throw new NotFoundException('Profile image not found');
      return this.readStoredProfilePhoto(target.avatarUrl);
    }
    const target = await this.prisma.user.findFirst({ where: { id: targetUserId, isActive: true }, select: { avatarUrl: true } });
    if (!target) throw new NotFoundException('Profile image not found');
    return this.readStoredProfilePhoto(target.avatarUrl);
  }

  async uploadOrganizationLogo(organizationId: string, userId: string, file?: UploadedFile) {
    const storage = this.getDocumentStorage();
    const membership = await this.getAuthorizedMembership(organizationId, userId);
    if (membership.role?.key !== 'org_admin') throw new ForbiddenException('Only the organization administrator can change company branding');
    if (!file?.buffer?.length) throw new BadRequestException('Select a PNG or JPG company logo');
    const extension = /\.([a-z0-9]+)$/i.exec(file.originalname)?.[1]?.toLowerCase();
    if (!['image/png', 'image/jpeg'].includes(file.mimetype) || !['png', 'jpg', 'jpeg'].includes(extension ?? '') || (file.mimetype === 'image/png' && extension !== 'png') || (file.mimetype === 'image/jpeg' && !['jpg', 'jpeg'].includes(extension ?? ''))) throw new BadRequestException('Company logos must be PNG or JPG/JPEG files with a matching extension');
    if (!matchesImageSignature(file)) throw new BadRequestException('The selected file content does not match a PNG or JPG image');
    const stored = await storage.save(file, { organizationId, ownerId: userId, category: 'company-branding' });
    const reference = `company-logo:${file.mimetype}:${stored.storageKey}`;
    const current = this.getSettingsObject(membership.organization.settings);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.organization.update({ where: { id: organizationId }, data: { settings: { ...current, companyLogoRef: reference } as Prisma.InputJsonValue } });
        await tx.auditLog.create({ data: { organizationId, userId, action: 'settings.organization.logo.upload', entityType: 'Organization', entityId: organizationId, newValues: { mimeType: file.mimetype, size: file.buffer.length } } });
      });
    } catch (error) { await storage.remove(stored.storageKey); throw error; }
    if (typeof current.companyLogoRef === 'string' && current.companyLogoRef.startsWith('company-logo:')) await storage.remove(current.companyLogoRef.split(':').at(-1)!);
    return { companyLogoRef: reference };
  }

  async removeOrganizationLogo(organizationId: string, userId: string) {
    const storage = this.getDocumentStorage();
    const membership = await this.getAuthorizedMembership(organizationId, userId);
    if (membership.role?.key !== 'org_admin') throw new ForbiddenException('Only the organization administrator can change company branding');
    const current = this.getSettingsObject(membership.organization.settings);
    await this.prisma.$transaction(async (tx) => {
      const updated = { ...current }; delete updated.companyLogoRef;
      await tx.organization.update({ where: { id: organizationId }, data: { settings: updated as Prisma.InputJsonValue } });
      await tx.auditLog.create({ data: { organizationId, userId, action: 'settings.organization.logo.remove', entityType: 'Organization', entityId: organizationId } });
    });
    if (typeof current.companyLogoRef === 'string' && current.companyLogoRef.startsWith('company-logo:')) await storage.remove(current.companyLogoRef.split(':').at(-1)!);
    return { success: true };
  }

  async readOrganizationLogo(organizationId: string, userId: string) {
    const membership = await this.prisma.organizationMembership.findFirst({ where: { organizationId, userId, isActive: true, organization: { deletedAt: null } }, select: { organization: { select: { settings: true } } } });
    if (!membership) throw new ForbiddenException('Organization membership is required');
    const settings = this.getSettingsObject(membership.organization.settings);
    return this.readStoredOrganizationLogo(typeof settings.companyLogoRef === 'string' ? settings.companyLogoRef : null);
  }

  async readPublicOrganizationLogo(slug: string) {
    const organization = await this.prisma.organization.findFirst({ where: { slug, deletedAt: null, status: 'ACTIVE' }, select: { settings: true } });
    if (!organization) throw new NotFoundException('Organization branding not found');
    const settings = this.getSettingsObject(organization.settings);
    return this.readStoredOrganizationLogo(typeof settings.companyLogoRef === 'string' ? settings.companyLogoRef : null);
  }

  async readPublicOrganizationBranding(slug: string) {
    const organization = await this.prisma.organization.findFirst({ where: { slug, deletedAt: null, status: 'ACTIVE' }, select: { id: true, name: true, settings: true } });
    if (!organization) throw new NotFoundException('Organization branding not found');
    const settings = this.getSettingsObject(organization.settings);
    return { companyName: typeof settings.companyName === 'string' ? settings.companyName : organization.name, hasLogo: typeof settings.companyLogoRef === 'string' && settings.companyLogoRef.startsWith('company-logo:') };
  }

  private async readStoredOrganizationLogo(reference: string | null) {
    const storage = this.getDocumentStorage();
    const match = /^company-logo:(image\/(?:png|jpeg)):([0-9a-f-]{36}\.enc)$/i.exec(reference ?? '');
    if (!match) throw new NotFoundException('Company logo not found');
    return { buffer: await storage.read(match[2]!), mimeType: match[1]! };
  }

  private async readStoredProfilePhoto(reference: string | null) {
    const storage = this.getDocumentStorage();
    const match = /^profile-photo:(image\/(?:png|jpeg)):([0-9a-f-]{36}\.enc)$/i.exec(reference ?? '');
    if (!match) throw new NotFoundException('Profile image not found');
    return { buffer: await storage.read(match[2]!), mimeType: match[1]! };
  }

  private async validateDepartmentRelations(
    client: Prisma.TransactionClient,
    organizationId: string,
    input: { branchId?: string | null; headId?: string | null; parentId?: string | null },
    departmentId?: string,
  ) {
    if (input.branchId && !await client.branch.findFirst({ where: { id: input.branchId, organizationId, deletedAt: null }, select: { id: true } })) throw new BadRequestException('Branch not found in this organization');
    if (input.headId && !await client.employeeProfile.findFirst({ where: { id: input.headId, organizationId, deletedAt: null }, select: { id: true } })) throw new BadRequestException('Department head not found in this organization');
    if (input.parentId && (input.parentId === departmentId || !await client.department.findFirst({ where: { id: input.parentId, organizationId, deletedAt: null }, select: { id: true } }))) throw new BadRequestException('Parent department not found in this organization');
  }

  private async enforceDepartmentLimit(client: Prisma.TransactionClient, organizationId: string) {
    // Serialize creates per tenant so concurrent requests cannot both pass the final-slot check.
    // A raw SELECT of the lock function itself returns PostgreSQL `void`, which
    // Prisma cannot deserialize. Test the result for NULL so the query returns a
    // supported boolean while still invoking the lock inside this transaction.
    await client.$queryRaw<Array<{ acquired: boolean }>>`SELECT pg_advisory_xact_lock(hashtext(${organizationId})) IS NULL AS acquired`;
    const subscription = await client.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: { select: { key: true, entitlements: true } } } });
    if (!subscription) return; // Preserve legacy organizations that have not been assigned a plan.
    const snapshot = subscription.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements) ? subscription.entitlements as Record<string, unknown> : {};
    const catalog = subscription.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {};
    if (subscription.plan.key.toLowerCase() === 'enterprise') return;
    const limit = typeof snapshot.maxDepartments === 'number' ? snapshot.maxDepartments : catalog.maxDepartments;
    if (typeof limit !== 'number') return;
    const count = await client.department.count({ where: { organizationId, deletedAt: null, isActive: true } });
    if (count >= limit) throw new BadRequestException({ code: 'DEPARTMENT_LIMIT_REACHED', currentCount: count, limit, message: `Department limit reached (${count}/${limit}). Upgrade your plan to create more departments.` });
  }

  async listDepartments(organizationId: string, userId: string) {
    const membership = await this.getAuthorizedMembership(organizationId, userId);
    if (membership.role?.key === 'employee' || (membership.role?.key !== 'org_admin' && !membership.role?.permissions.some(({ permission }) => ['employees.view', 'employees.create', 'employees.update'].includes(permission.key)))) throw new ForbiddenException('Department access requires employee management permission');
    const [departments, activeCount, subscription] = await Promise.all([
      this.prisma.department.findMany({
        where: { organizationId, deletedAt: null },
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
        include: {
          branch: { select: { id: true, name: true } },
          head: { select: { id: true, employeeId: true, user: { select: { firstName: true, lastName: true, email: true } } } },
          parent: { select: { id: true, name: true } },
          employeeProfiles: { where: { deletedAt: null }, select: { id: true, employeeId: true, employmentStatus: true, user: { select: { firstName: true, lastName: true, email: true } } }, orderBy: { employeeId: 'asc' } },
        },
      }),
      this.prisma.department.count({ where: { organizationId, deletedAt: null, isActive: true } }),
      this.prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: { select: { key: true, entitlements: true } } } }),
    ]);
    const snapshot = subscription?.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements) ? subscription.entitlements as Record<string, unknown> : {};
    const catalog = subscription?.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {};
    if (subscription?.plan.key.toLowerCase() === 'enterprise') return { data: departments, count: activeCount, limit: null, reached: false };
    const configuredLimit = typeof snapshot.maxDepartments === 'number' ? snapshot.maxDepartments : catalog.maxDepartments;
    const limit = typeof configuredLimit === 'number' ? configuredLimit : null;
    return { data: departments, count: activeCount, limit, reached: limit !== null && activeCount >= limit };
  }

  async createDepartment(organizationId: string, userId: string, dto: CreateDepartmentDto) {
    await this.getAuthorizedMembership(organizationId, userId);
    const name = dto.name.trim();
    if (name.length < 2) throw new BadRequestException('Department name must contain at least 2 non-space characters');
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.enforceDepartmentLimit(tx, organizationId);
        await this.validateDepartmentRelations(tx, organizationId, dto);
        const duplicate = await tx.department.findFirst({ where: { organizationId, deletedAt: null, name: { equals: name, mode: 'insensitive' } }, select: { id: true } });
        if (duplicate) throw new ConflictException('A department with this name already exists');
        const department = await tx.department.create({ data: { organizationId, name, code: dto.code?.trim() || null, description: dto.description?.trim() || null, branchId: dto.branchId ?? null, headId: dto.headId ?? null, parentId: dto.parentId ?? null } });
        await tx.auditLog.create({ data: { organizationId, userId, action: 'settings.department.create', entityType: 'Department', entityId: department.id, newValues: { name, code: department.code, branchId: department.branchId, headId: department.headId, parentId: department.parentId } } });
        return department;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Department code already exists in this organization');
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw new BadRequestException('The selected branch, department head, or parent department is no longer available in this organization');
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Department data changed at the same time. Refresh the list and retry.');
      throw error;
    }
  }

  async updateDepartment(organizationId: string, userId: string, departmentId: string, dto: UpdateDepartmentDto) {
    await this.getDepartmentManagerMembership(organizationId, userId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.department.findFirst({ where: { id: departmentId, organizationId, deletedAt: null } });
        if (!existing) throw new NotFoundException('Department not found');
        if (!existing.isActive && dto.isActive === true) await this.enforceDepartmentLimit(tx, organizationId);
        await this.validateDepartmentRelations(tx, organizationId, { branchId: dto.branchId === undefined ? existing.branchId : dto.branchId, headId: dto.headId === undefined ? existing.headId : dto.headId, parentId: dto.parentId === undefined ? existing.parentId : dto.parentId }, departmentId);
        const name = dto.name?.trim();
        if (name && name.toLowerCase() !== existing.name.toLowerCase()) {
          const duplicate = await tx.department.findFirst({ where: { organizationId, deletedAt: null, id: { not: departmentId }, name: { equals: name, mode: 'insensitive' } }, select: { id: true } });
          if (duplicate) throw new ConflictException('A department with this name already exists');
        }
        const updated = await tx.department.update({ where: { id: departmentId }, data: { name, code: dto.code === undefined ? undefined : dto.code?.trim() || null, description: dto.description === undefined ? undefined : dto.description?.trim() || null, branchId: dto.branchId === undefined ? undefined : dto.branchId, headId: dto.headId === undefined ? undefined : dto.headId, parentId: dto.parentId === undefined ? undefined : dto.parentId, isActive: dto.isActive } });
        await tx.auditLog.create({ data: { organizationId, userId, action: 'settings.department.update', entityType: 'Department', entityId: updated.id, oldValues: { name: existing.name, code: existing.code, branchId: existing.branchId, headId: existing.headId, parentId: existing.parentId, isActive: existing.isActive }, newValues: { name: updated.name, code: updated.code, branchId: updated.branchId, headId: updated.headId, parentId: updated.parentId, isActive: updated.isActive } } });
        return updated;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Department code already exists in this organization');
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw new BadRequestException('The selected branch, department head, or parent department is no longer available in this organization');
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Department data changed at the same time. Refresh the list and retry.');
      throw error;
    }
  }

  async deleteDepartment(organizationId: string, userId: string, departmentId: string) {
    await this.getDepartmentManagerMembership(organizationId, userId);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.department.findFirst({ where: { id: departmentId, organizationId, deletedAt: null } });
      if (!existing) throw new NotFoundException('Department not found');
      if (!existing.isActive) return { id: existing.id, archived: true, changed: false };
      const updated = await tx.department.update({ where: { id: departmentId }, data: { isActive: false } });
      await tx.auditLog.create({ data: { organizationId, userId, action: 'settings.department.archive', entityType: 'Department', entityId: departmentId, oldValues: { name: existing.name, isActive: existing.isActive }, newValues: { name: existing.name, isActive: false } } });
      return { id: updated.id, archived: true, changed: true };
    });
  }

  async previewDepartmentArchive(organizationId: string, userId: string, departmentId: string) {
    await this.getDepartmentManagerMembership(organizationId, userId);
    const department = await this.prisma.department.findFirst({
      where: { id: departmentId, organizationId, deletedAt: null },
      select: {
        id: true, name: true, code: true, isActive: true,
        _count: { select: {
          employeeProfiles: true, employmentRecords: true, designations: true,
          engagementAudience: true, documentRequirements: true, leavePolicies: true,
          supportTickets: true, shiftAssignments: true, jobOpenings: true,
          policyAudience: true, holidays: true,
        } },
      },
    });
    if (!department) throw new NotFoundException('Department not found');
    const [attendanceRecords, leaveApplications, payrollRecords] = await Promise.all([
      this.prisma.attendanceRecord.count({ where: { organizationId, employeeProfile: { organizationId, departmentId } } }),
      this.prisma.leaveApplication.count({ where: { organizationId, employeeProfile: { organizationId, departmentId } } }),
      this.prisma.payrollRecord.count({ where: { organizationId, employeeProfile: { organizationId, departmentId } } }),
    ]);
    return {
      dryRun: true,
      organizationId,
      departmentId: department.id,
      department: { id: department.id, name: department.name, code: department.code, isActive: department.isActive },
      action: 'ARCHIVE_ONLY' as const,
      willFreeActiveDepartmentSlot: department.isActive,
      deletesRecords: false as const,
      references: { ...department._count, attendanceRecords, leaveApplications, payrollRecords },
    };
  }

  private async requirePlatformAdmin(role: string | null, userId: string) {
    if (role !== 'platform_admin') throw new ForbiddenException('Platform administrator access required');
    const user = await this.prisma.user.findFirst({
      where: { id: userId, isActive: true, deletedAt: null, platformRole: { key: 'platform_admin', scope: RoleScope.PLATFORM } },
      select: { id: true },
    });
    if (!user) throw new ForbiddenException('Active platform administrator access is required');
  }

  async getPlatformSettings(role: string | null, userId: string) {
    await this.requirePlatformAdmin(role, userId);
    const setting = await this.prisma.platformSetting.findUnique({ where: { key: 'platform' } });
    const value = setting?.value && typeof setting.value === 'object' && !Array.isArray(setting.value)
      ? { ...setting.value } as Record<string, unknown> : {};
    delete value.emailConfig;
    return value;
  }

  async updatePlatformSettings(role: string | null, userId: string, dto: PlatformSettingsDto) {
    await this.requirePlatformAdmin(role, userId);
    if (dto.emailConfig !== undefined) throw new BadRequestException('Email provider credentials must be configured through server environment settings');
    const current = await this.prisma.platformSetting.findUnique({ where: { key: 'platform' } });
    const currentValue = current?.value && typeof current.value === 'object' && !Array.isArray(current.value)
      ? current.value as Record<string, unknown> : {};
    const value = { ...currentValue, ...Object.fromEntries(Object.entries(dto).filter(([, item]) => item !== undefined)) };
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.platformSetting.upsert({ where: { key: 'platform' }, create: { key: 'platform', value: value as Prisma.InputJsonValue, updatedBy: userId }, update: { value: value as Prisma.InputJsonValue, updatedBy: userId } });
      await tx.auditLog.create({ data: { userId, action: 'settings.platform.update', entityType: 'PlatformSetting', entityId: 'platform', oldValues: currentValue as Prisma.InputJsonValue, newValues: value as Prisma.InputJsonValue } });
      return result.value;
    });
  }

  private async getAuthorizedMembership(
    organizationId: string,
    userId: string,
  ) {
    const membership =
      await this.prisma.organizationMembership.findFirst({
        where: {
          userId,
          organizationId,
          isActive: true,
          organization: {
            deletedAt: null,
          },
        },
        include: {
          role: {
            include: {
              permissions: {
                include: {
                  permission: true,
                },
              },
            },
          },
          organization: {
            select: {
              id: true,
              name: true,
              email: true,
              settings: true,
            },
          },
        },
      });

    if (!membership) {
      throw new ForbiddenException(
        'No active organization membership',
      );
    }

    const isOrganizationAdmin =
      membership.role?.key === 'org_admin';

    const viewPermissions = new Set([
      'settings.organization.view', 'settings.hr.manage', 'hr:manage',
      'attendance.manage', 'attendance.view', 'leave.manage', 'leave.view',
      'payroll.view', 'payroll.manage.salary', 'recruitment.view.dashboard',
      'recruitment.manage.job-openings',
    ]);
    const hasHrPermission = membership.role?.permissions.some(
      (item) => viewPermissions.has(item.permission.key),
    ) ?? false;

    if (!isOrganizationAdmin && !hasHrPermission) {
      throw new ForbiddenException(
        'Insufficient permissions to manage organization settings',
      );
    }

    return membership;
  }

  private async getDepartmentManagerMembership(organizationId: string, userId: string) {
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { userId, organizationId, isActive: true, accountAccessStatus: 'ACTIVE' },
      include: { role: { include: { permissions: { include: { permission: true } } } } },
    });
    if (!membership) throw new ForbiddenException('No active organization membership');
    const roleKey = membership.role?.key;
    const canManage = roleKey === 'org_admin' || membership.role?.permissions.some(
      ({ permission }) => ['employees.view', 'employees.update'].includes(permission.key),
    );
    if (!canManage) throw new ForbiddenException('Department access requires employee management permission');
    return membership;
  }

  private getSettingsObject(
    value: Prisma.JsonValue,
  ): Record<string, unknown> {
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      return value as Record<string, unknown>;
    }

    return {};
  }

  async getSetupWizard(organizationId: string, userId: string, role: string | null) {
    if (role === 'platform_admin') throw new ForbiddenException('Organization setup is available to organization administrators');
    const membership = await this.getAuthorizedMembership(organizationId, userId);
    if (membership.role?.key !== 'org_admin') throw new ForbiddenException('Only organization administrators can manage setup readiness');

    const organization = await this.prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { id: true, name: true, settings: true, _count: { select: { branches: true, departments: true, designations: true, shifts: true, holidays: true, leaveTypes: true, employeeProfiles: true, documentTypes: true, policies: true, memberships: true } } },
    });
    if (!organization) throw new NotFoundException('Organization not found');
    const settings = this.getSettingsObject(organization.settings);
    const [subscription, activeBranches, activeDepartments, activeEmployees, activeMembers, activeMembersWithRole, designationUsageCount, employeesWithActiveDesignation, activeShifts, currentLeavePolicies, permissionedOrganizationRoles, activeSalaryStructures] = await Promise.all([
      this.prisma.tenantSubscription.findUnique({ where: { organizationId }, select: { entitlements: true, plan: { select: { entitlements: true } } } }),
      this.prisma.branch.count({ where: { organizationId, deletedAt: null, isActive: true } }),
      this.prisma.department.count({ where: { organizationId, deletedAt: null, isActive: true } }),
      this.prisma.employeeProfile.count({ where: { organizationId, deletedAt: null, employmentStatus: 'ACTIVE' } }),
      this.prisma.organizationMembership.count({ where: { organizationId, isActive: true, accountAccessStatus: 'ACTIVE' } }),
      this.prisma.organizationMembership.count({ where: { organizationId, isActive: true, accountAccessStatus: 'ACTIVE', roleId: { not: null }, role: { scope: RoleScope.ORGANIZATION, permissions: { some: {} } } } }),
      this.prisma.employeeProfile.count({ where: { organizationId, deletedAt: null, employmentStatus: 'ACTIVE', designationId: { not: null } } }),
      this.prisma.employeeProfile.count({ where: { organizationId, deletedAt: null, employmentStatus: 'ACTIVE', designationId: { not: null }, designation: { is: { isActive: true, deletedAt: null } } } }),
      this.prisma.shift.findMany({ where: { organizationId, isActive: true }, select: { workdays: true } }),
      this.prisma.leavePolicy.count({ where: { organizationId, effectiveFrom: { lte: new Date() }, leaveType: { is: { organizationId, isActive: true, deletedAt: null } } } }),
      this.prisma.role.count({ where: { organizationId, scope: RoleScope.ORGANIZATION, permissions: { some: {} } } }),
      this.prisma.salaryStructure.count({ where: { organizationId, isActive: true } }),
    ]);
    const planEntitlements = subscription?.plan?.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements)
      ? subscription.plan.entitlements as Record<string, unknown> : {};
    const tenantEntitlements = subscription?.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements)
      ? subscription.entitlements as Record<string, unknown> : {};
    const modules = { ...planEntitlements, ...tenantEntitlements }.modules;
    const payrollEntitled = Array.isArray(modules) && modules.some((module) => typeof module === 'string' && ['payroll', 'payroll-management'].includes(module));
    const isIndia = typeof settings.companyCountry === 'string' && ['india', 'भारत'].includes(settings.companyCountry.trim().toLowerCase());
    const organizationProfileComplete = Boolean(organization.name.trim() && typeof settings.companyAddress === 'string' && settings.companyAddress.trim() && typeof settings.companyCountry === 'string' && settings.companyCountry.trim() && typeof settings.timezone === 'string' && settings.timezone.trim() && typeof settings.currency === 'string' && settings.currency.trim() && (!isIndia || settings.timezone === 'Asia/Kolkata'));
    const hasWorkdays = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every((day) => Number.isInteger(day) && day >= 0 && day <= 6);
    const attendancePolicy = settings.attendancePolicy && typeof settings.attendancePolicy === 'object' && !Array.isArray(settings.attendancePolicy) ? settings.attendancePolicy as Record<string, unknown> : {};
    const attendanceConfigured = hasWorkdays(attendancePolicy.workdays) || hasWorkdays(settings.workingDays) || activeShifts.some((shift) => hasWorkdays(shift.workdays));
    const stored = settings.__setupWizard && typeof settings.__setupWizard === 'object' && !Array.isArray(settings.__setupWizard)
      ? settings.__setupWizard as StoredSetupProgress : {};
    const readiness = buildSetupReadiness({
      organizationProfileComplete,
      activeDepartments,
      designationUsageCount,
      employeesWithActiveDesignation,
      activeEmployees,
      attendanceConfigured,
      leavePoliciesConfigured: currentLeavePolicies > 0,
      payrollEntitled,
      payrollConfigured: activeSalaryStructures > 0,
      activeMemberships: activeMembers,
      activeMembershipsWithPermissionedOrganizationRole: activeMembersWithRole,
      permissionedOrganizationRoles,
    }, stored);
    return {
      organizationId: organization.id,
      ...readiness,
      counts: { ...organization._count, branches: activeBranches, departments: activeDepartments, employeeProfiles: activeEmployees, memberships: activeMembers, membershipsWithOrganizationRole: activeMembersWithRole, designationUsage: designationUsageCount, employeesWithActiveDesignation, currentLeavePolicies, permissionedOrganizationRoles, activeSalaryStructures },
      payrollEntitled,
    };
  }
  async updateSetupWizard(organizationId: string, userId: string, role: string | null, input: { currentStep?: number; skipStep?: number; reviewStep?: number; dismiss?: boolean }) {
    if (role === 'platform_admin') throw new ForbiddenException('Organization setup is available to organization administrators');
    const membership = await this.getAuthorizedMembership(organizationId, userId);
    if (membership.role?.key !== 'org_admin') throw new ForbiddenException('Only organization administrators can manage setup readiness');
    if (input.currentStep !== undefined && (!Number.isInteger(input.currentStep) || input.currentStep < 1 || input.currentStep > SETUP_STEP_COUNT)) throw new BadRequestException(`Choose a setup step from 1 to ${SETUP_STEP_COUNT}`);
    for (const step of [input.skipStep, input.reviewStep]) if (step !== undefined && (!Number.isInteger(step) || step < 1 || step > SETUP_STEP_COUNT)) throw new BadRequestException(`Choose a setup step from 1 to ${SETUP_STEP_COUNT}`);
    if (input.reviewStep !== undefined && ![4, 8].includes(input.reviewStep)) throw new BadRequestException('Only employee roster and role review can be confirmed manually');
    const settings = this.getSettingsObject(membership.organization.settings);
    const existing = settings.__setupWizard && typeof settings.__setupWizard === 'object' && !Array.isArray(settings.__setupWizard)
      ? settings.__setupWizard as Partial<SetupWizardProgress> : {};
    const skippedSteps = new Set(Array.isArray(existing.skippedSteps) ? existing.skippedSteps.filter(Number.isInteger) as number[] : []);
    const reviewedSteps = new Set(Array.isArray(existing.reviewedSteps) ? existing.reviewedSteps.filter(Number.isInteger) as number[] : []);
    if (input.skipStep !== undefined) skippedSteps.add(input.skipStep);
    if (input.reviewStep !== undefined) { reviewedSteps.add(input.reviewStep); skippedSteps.delete(input.reviewStep); }
    const next: SetupWizardProgress = {
      currentStep: input.currentStep ?? existing.currentStep ?? 1,
      skippedSteps: [...skippedSteps].filter((step) => step >= 1 && step <= SETUP_STEP_COUNT).sort((a, b) => a - b),
      reviewedSteps: [...reviewedSteps].filter((step) => step >= 1 && step <= SETUP_STEP_COUNT).sort((a, b) => a - b),
      dismissed: input.dismiss ?? existing.dismissed === true,
      updatedAt: new Date().toISOString(),
      completedAt: existing.completedAt ?? null,
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.organization.update({ where: { id: organizationId }, data: { settings: { ...settings, __setupWizard: next } as Prisma.InputJsonValue } });
      await tx.auditLog.create({ data: { organizationId, userId, action: 'setup_wizard.progress.update', entityType: 'Organization', entityId: organizationId, newValues: { currentStep: next.currentStep, skippedSteps: next.skippedSteps, reviewedSteps: next.reviewedSteps } } });
    });
    const result = await this.getSetupWizard(organizationId, userId, role);
    if (result.complete && !next.completedAt) {
      next.completedAt = new Date().toISOString();
      await this.prisma.organization.update({ where: { id: organizationId }, data: { settings: { ...settings, __setupWizard: next } as Prisma.InputJsonValue } });
    }
    return result;
  }

  async getOrganizationSettings(
    organizationId: string,
    userId: string,
    role: string | null,
  ) {
    if (role === 'platform_admin') throw new ForbiddenException('Use platform organization administration for tenant configuration');
    const membership = await this.getAuthorizedMembership(
      organizationId,
      userId,
    );

    const settings = this.getSettingsObject(
      membership.organization.settings,
    );
    const preferences = organizationPreferences(settings);

    const result = {
      organizationId: membership.organization.id,
      companyName:
        settings.companyName ?? membership.organization.name,
      companyEmail: membership.organization.email ?? '',
      companyPhone: typeof settings.companyPhone === 'string' ? settings.companyPhone : '',
      companyAddress: typeof settings.companyAddress === 'string' ? settings.companyAddress : '',
      companyCity: typeof settings.companyCity === 'string' ? settings.companyCity : '',
      companyState: typeof settings.companyState === 'string' ? settings.companyState : '',
      companyCountry: typeof settings.companyCountry === 'string' ? settings.companyCountry : '',
      companyPostalCode: typeof settings.companyPostalCode === 'string' ? settings.companyPostalCode : '',
      companyWebsite: typeof settings.companyWebsite === 'string' ? settings.companyWebsite : '',
      companyLogoRef: typeof settings.companyLogoRef === 'string' ? settings.companyLogoRef : null,
      timezone: preferences.timeZone,
      currency: preferences.currency,
      locale: preferences.locale,
      seoSettings: settings.seoSettings ?? { metaTitle: '', metaKeywords: '', metaDescription: '', canonicalUrl: '', ogTitle: '', ogDescription: '', ogImageUrl: '' },
      recordPrefixes: settings.recordPrefixes ?? { employee: 'EMP-', invoice: 'INV-', candidate: 'CAND-', referral: 'REF-', client: 'CLI-', ticket: 'TIC-', job: 'JOB-', asset: 'AST-' },
      languageSettings: settings.languageSettings ?? { defaultLanguage: 'en', availableLanguages: ['en'], languageSwitcher: false, timezone: preferences.timeZone, dateFormat: 'DD/MM/YYYY', timeFormat: '24h', financialYearStart: 'APRIL', startingMonth: 'JANUARY' },
      modulePreferences: settings.modulePreferences ?? { employees: true, clients: true, projects: true, contacts: true, companies: true, deals: true, leads: true, pipeline: true, activities: true, sales: true, accounting: true, reports: true },
      branchManagement: settings.branchManagement ?? true,
      departmentManagement: settings.departmentManagement ?? true,
      designationManagement: settings.designationManagement ?? true,
      employeeConfiguration: settings.employeeConfiguration ?? true,
      workSchedules: settings.workSchedules ?? true,
      shiftManagement: settings.shiftManagement ?? true,
      attendancePolicies: settings.attendancePolicies ?? true,
      attendancePolicy: settings.attendancePolicy ?? {},
      leavePolicies: settings.leavePolicies ?? true,
      holidayCalendar: settings.holidayCalendar ?? true,
      payrollConfiguration: settings.payrollConfiguration ?? true,
      recruitmentConfiguration:
        settings.recruitmentConfiguration ?? true,
      userInvitations: settings.userInvitations ?? true,
      rolePermissionManagement:
        settings.rolePermissionManagement ?? false,
      notificationConfiguration:
        settings.notificationConfiguration ?? true,
      organizationSecurity:
        settings.organizationSecurity ?? true,
      subscriptionBilling: settings.subscriptionBilling ?? true,
      auditLogs: settings.auditLogs ?? true,
    };
    if (membership.role?.key === 'org_admin') return result;
    const keys = new Set(membership.role?.permissions.map((item) => item.permission.key) ?? []);
    return {
      organizationId: result.organizationId,
      companyName: result.companyName,
      companyEmail: result.companyEmail,
      companyPhone: result.companyPhone,
      companyAddress: result.companyAddress,
      companyCity: result.companyCity,
      companyState: result.companyState,
      companyCountry: result.companyCountry,
      companyPostalCode: result.companyPostalCode,
      companyWebsite: result.companyWebsite,
      companyLogoRef: result.companyLogoRef,
      timezone: result.timezone,
      locale: result.locale,
      ...(keys.has('settings.hr.manage') ? { seoSettings: result.seoSettings, recordPrefixes: result.recordPrefixes, languageSettings: result.languageSettings, modulePreferences: result.modulePreferences } : {}),
      ...(keys.has('attendance.manage') || keys.has('attendance.view') ? { workSchedules: result.workSchedules, shiftManagement: result.shiftManagement, attendancePolicies: result.attendancePolicies } : {}),
      ...(keys.has('attendance.manage') || keys.has('settings.attendance.manage') ? { attendancePolicy: result.attendancePolicy } : {}),
      ...(keys.has('leave.manage') || keys.has('leave.view') ? { leavePolicies: result.leavePolicies, holidayCalendar: result.holidayCalendar } : {}),
      ...(keys.has('payroll.manage.salary') || keys.has('payroll.view') || keys.has('settings.payroll.manage') ? { payrollConfiguration: result.payrollConfiguration, currency: result.currency } : {}),
      ...(keys.has('recruitment.manage.job-openings') || keys.has('recruitment.view.dashboard') ? { recruitmentConfiguration: result.recruitmentConfiguration } : {}),
    };
  }

  async getOrganizationLanguageSettings(organizationId: string, userId: string) {
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { organizationId, userId, isActive: true, organization: { deletedAt: null } },
      select: { organization: { select: { settings: true } } },
    });
    if (!membership) throw new ForbiddenException('No active organization membership');
    const settings = this.getSettingsObject(membership.organization.settings);
    const preferences = organizationPreferences(settings);
    const language = settings.languageSettings && typeof settings.languageSettings === 'object' && !Array.isArray(settings.languageSettings)
      ? settings.languageSettings as Record<string, unknown> : {};
    const requested = Array.isArray(language.availableLanguages) ? language.availableLanguages : ['en'];
    const availableLanguages = requested.filter((value): value is 'en' | 'hi' => value === 'en' || value === 'hi');
    const safeLanguages = availableLanguages.length ? availableLanguages : ['en'];
    const defaultLanguage = safeLanguages.includes(language.defaultLanguage as 'en' | 'hi') ? language.defaultLanguage as 'en' | 'hi' : safeLanguages[0]!;
    return { defaultLanguage, availableLanguages: safeLanguages, languageSwitcher: language.languageSwitcher === true, currency: preferences.currency, timeZone: preferences.timeZone, formatLocale: preferences.locale };
  }

  async updateOrganizationSettings(
    organizationId: string,
    userId: string,
    role: string | null,
    dto: OrganizationSettingsDto,
  ) {
    if (role === 'platform_admin') throw new ForbiddenException('Use platform organization administration for tenant configuration');
    const membership = await this.getAuthorizedMembership(
      organizationId,
      userId,
    );

    const currentSettings = this.getSettingsObject(
      membership.organization.settings,
    );

    const isOrganizationAdmin = membership.role?.key === 'org_admin';
    const permissions = new Set(membership.role?.permissions.map((item) => item.permission.key) ?? []);
    const fieldPermissions: Record<string, string[]> = {
      workSchedules: ['attendance.manage', 'settings.attendance.manage'],
      shiftManagement: ['attendance.manage', 'settings.attendance.manage'],
      attendancePolicies: ['attendance.manage', 'settings.attendance.manage'],
      attendancePolicy: ['attendance.manage', 'settings.attendance.manage'],
      timezone: ['payroll.manage.salary', 'settings.payroll.manage'],
      currency: ['payroll.manage.salary', 'settings.payroll.manage'],
      leavePolicies: ['leave.manage', 'settings.leave.manage'],
      holidayCalendar: ['leave.manage', 'settings.leave.manage'],
      payrollConfiguration: ['payroll.manage.salary', 'settings.payroll.manage'],
      recruitmentConfiguration: ['recruitment.manage.job-openings', 'settings.hr.manage'],
      seoSettings: ['settings.hr.manage'],
      recordPrefixes: ['settings.hr.manage'],
      languageSettings: ['settings.hr.manage'],
      modulePreferences: ['settings.hr.manage'],
    };
    const updates = Object.fromEntries(Object.entries(dto).filter(([key, value]) => {
      if (value === undefined) return false;
      if (isOrganizationAdmin) return true;
      const allowed = fieldPermissions[key];
      if (!allowed || !allowed.some((permission) => permissions.has(permission))) {
        throw new ForbiddenException(`No permission to change organization setting: ${key}`);
      }
      return true;
    }));
    if (dto.currency !== undefined) {
      const supportedCurrencies = Intl.supportedValuesOf('currency');
      if (!supportedCurrencies.includes(dto.currency)) throw new BadRequestException('Select a supported ISO 4217 currency');
    }
    if (dto.timezone !== undefined) {
      try {
        new Intl.DateTimeFormat('en', { timeZone: dto.timezone });
      } catch {
        throw new BadRequestException('Select a valid IANA time zone');
      }
    }
    if (dto.languageSettings?.timezone !== undefined) {
      try { new Intl.DateTimeFormat('en', { timeZone: dto.languageSettings.timezone }); }
      catch { throw new BadRequestException('Select a valid IANA time zone'); }
    }
    const storedLanguage = currentSettings.languageSettings && typeof currentSettings.languageSettings === 'object' && !Array.isArray(currentSettings.languageSettings)
      ? currentSettings.languageSettings as Record<string, unknown> : {};
    const nextLanguages = { ...storedLanguage, ...dto.languageSettings };
    const enabledLanguages: unknown[] = Array.isArray(nextLanguages.availableLanguages) ? nextLanguages.availableLanguages : ['en'];
    const defaultLanguage = typeof nextLanguages.defaultLanguage === 'string' ? nextLanguages.defaultLanguage : 'en';
    if (dto.languageSettings && (!enabledLanguages.length || !enabledLanguages.includes(defaultLanguage))) {
      throw new BadRequestException('The default language must be enabled in the available language list');
    }
    if (!isOrganizationAdmin && typeof dto.companyName === 'string') {
      throw new ForbiddenException('Only organization administrators can change the organization profile');
    }

    const { companyEmail, ...settingUpdates } = updates;
    const updatedSettings: Record<string, unknown> = {
      ...currentSettings,
      ...settingUpdates,
      ...(dto.seoSettings ? { seoSettings: { ...(currentSettings.seoSettings as object ?? {}), ...dto.seoSettings } } : {}),
      ...(dto.recordPrefixes ? { recordPrefixes: { ...(currentSettings.recordPrefixes as object ?? {}), ...dto.recordPrefixes } } : {}),
      ...(dto.languageSettings ? { languageSettings: { ...(currentSettings.languageSettings as object ?? {}), ...dto.languageSettings } } : {}),
      ...(dto.modulePreferences ? { modulePreferences: { ...(currentSettings.modulePreferences as object ?? {}), ...dto.modulePreferences } } : {}),
      ...(dto.attendancePolicy ? { attendancePolicy: { ...(currentSettings.attendancePolicy as object ?? {}), ...dto.attendancePolicy } } : {}),
    };

    const changedKeys = Object.keys(updates);
    const changedBefore = Object.fromEntries(changedKeys.map((key) => [key, currentSettings[key]]));
    const changedAfter = Object.fromEntries(changedKeys.map((key) => [key, updatedSettings[key]]));
    if (typeof dto.companyName === 'string') {
      changedBefore.companyName = membership.organization.name;
      changedAfter.companyName = dto.companyName;
    }
    if (typeof dto.companyEmail === 'string' || dto.companyEmail === null) {
      changedBefore.companyEmail = membership.organization.email;
      changedAfter.companyEmail = dto.companyEmail;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.organization.update({ where: { id: organizationId }, data: { name: isOrganizationAdmin && typeof dto.companyName === 'string' ? dto.companyName : undefined, email: isOrganizationAdmin ? companyEmail as string | null | undefined : undefined, settings: updatedSettings as Prisma.InputJsonValue } });
      await tx.auditLog.create({ data: { organizationId, userId, action: 'settings.organization.update', entityType: 'Organization', entityId: organizationId, oldValues: changedBefore as Prisma.InputJsonValue, newValues: changedAfter as Prisma.InputJsonValue } });
    });

    return this.getOrganizationSettings(
      organizationId,
      userId,
      role,
    );
  }

  async getPersonalSettings(userId: string, organizationId: string | null = null) {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        email: true,
        emailVerified: true,
        firstName: true,
        lastName: true,
        phone: true,
        timeZone: true,
        locale: true,
        avatarUrl: true,
        isActive: true,
      },
    });

    if (!user || !user.isActive) {
      throw new NotFoundException('Active user not found');
    }

    const employee = organizationId ? await this.prisma.employeeProfile.findFirst({
      where: { userId, organizationId, deletedAt: null },
      select: { profileDetails: { select: { currentAddress: true, city: true, state: true, country: true, postalCode: true } } },
    }) : null;
    return {
      email: user.email,
      emailVerified: user.emailVerified,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone ?? '',
      timeZone: user.timeZone,
      locale: user.locale,
      profilePhoto: user.avatarUrl,
      currentAddress: employee?.profileDetails?.currentAddress ?? '',
      city: employee?.profileDetails?.city ?? '',
      state: employee?.profileDetails?.state ?? '',
      country: employee?.profileDetails?.country ?? '',
      postalCode: employee?.profileDetails?.postalCode ?? '',
      employeeProfileAddressAvailable: Boolean(employee),
    };
  }

  private async requireRoleManager(organizationId: string | null, userId: string) {
    if (!organizationId) throw new ForbiddenException('Organization context is required');
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { organizationId, userId, isActive: true, organization: { deletedAt: null } },
      include: { role: { include: { permissions: { include: { permission: true } } } } },
    });
    if (!membership) throw new ForbiddenException('No active organization membership');
    const isAdmin = membership.role?.key === 'org_admin';
    const hasPermission = membership.role?.permissions.some(({ permission }) => ['roles.manage', 'settings.roles.manage'].includes(permission.key)) ?? false;
    if (!isAdmin && !hasPermission) throw new ForbiddenException('Role management permission required');
    return { organizationId, membership };
  }

  async getOrganizationRoles(organizationId: string | null, userId: string) {
    const { organizationId: tenantId } = await this.requireRoleManager(organizationId, userId);
    const roles = await this.prisma.role.findMany({
      where: { organizationId: tenantId, scope: RoleScope.ORGANIZATION },
      orderBy: [{ isSystem: 'asc' }, { name: 'asc' }],
      include: { permissions: { include: { permission: { select: { key: true } } } } },
    });
    return roles.map((role) => ({ id: role.id, name: role.name, key: role.key, isSystem: role.isSystem, permissionKeys: role.permissions.map((item) => item.permission.key) }));
  }

  async getOrganizationPermissions(organizationId: string | null, userId: string) {
    const { membership } = await this.requireRoleManager(organizationId, userId);
    const isAdmin = membership.role?.key === 'org_admin';
    const delegatedKeys = new Set(membership.role?.permissions.map(({ permission }) => permission.key) ?? []);
    return this.prisma.permission.findMany({
      where: { NOT: { key: { startsWith: 'platform.' } }, ...(!isAdmin ? { key: { in: [...delegatedKeys] } } : {}) },
      orderBy: [{ module: 'asc' }, { key: 'asc' }],
      select: { key: true, name: true, description: true, module: true, action: true },
    });
  }

  async createOrganizationRole(organizationId: string | null, userId: string, input: { name: string; description?: string | null; permissionKeys: string[] }) {
    const { organizationId: tenantId, membership } = await this.requireRoleManager(organizationId, userId);
    const name = input.name.trim();
    const key = `custom_${name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48)}`;
    if (key === 'custom_') throw new BadRequestException('Role name must contain letters or numbers');
    const keys = [...new Set(input.permissionKeys)];
    const isAdmin = membership.role?.key === 'org_admin';
    const delegatedKeys = new Set(membership.role?.permissions.map(({ permission }) => permission.key) ?? []);
    if (!isAdmin && keys.some((permissionKey) => !delegatedKeys.has(permissionKey))) throw new ForbiddenException('You cannot delegate permissions you do not hold');
    const permissions = await this.prisma.permission.findMany({ where: { key: { in: keys }, NOT: { key: { startsWith: 'platform.' } }, ...(!isAdmin ? { key: { in: keys.filter((permissionKey) => delegatedKeys.has(permissionKey)) } } : {}) }, select: { id: true, key: true } });
    if (permissions.length !== keys.length) throw new ForbiddenException('Unknown or platform-scoped permissions cannot be assigned');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const role = await tx.role.create({ data: { name, key, scope: RoleScope.ORGANIZATION, organizationId: tenantId, description: input.description?.trim() || null, isSystem: false } });
        if (permissions.length) await tx.rolePermission.createMany({ data: permissions.map(({ id }) => ({ roleId: role.id, permissionId: id })) });
        await tx.auditLog.create({ data: { organizationId: tenantId, userId, action: 'settings.role.create', entityType: 'Role', entityId: role.id, newValues: { key, permissionKeys: keys } } });
        return { id: role.id, name: role.name, key: role.key, isSystem: role.isSystem, permissionKeys: keys };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('A role with this name already exists');
      throw error;
    }
  }

  async updateOrganizationRolePermissions(organizationId: string | null, userId: string, roleId: string, permissionKeys: string[]) {
    const { organizationId: tenantId, membership } = await this.requireRoleManager(organizationId, userId);
    const role = await this.prisma.role.findFirst({ where: { id: roleId, organizationId: tenantId, scope: RoleScope.ORGANIZATION } });
    if (!role) throw new NotFoundException('Organization role not found');
    if (role.isSystem) throw new ForbiddenException('Built-in roles cannot be edited');
    const keys = [...new Set(permissionKeys)];
    const isAdmin = membership.role?.key === 'org_admin';
    const delegatedKeys = new Set(membership.role?.permissions.map(({ permission }) => permission.key) ?? []);
    if (!isAdmin && keys.some((permissionKey) => !delegatedKeys.has(permissionKey))) throw new ForbiddenException('You cannot delegate permissions you do not hold');
    const permissions = await this.prisma.permission.findMany({ where: { key: { in: keys }, NOT: { key: { startsWith: 'platform.' } } }, select: { id: true, key: true } });
    if (permissions.length !== keys.length) throw new ForbiddenException('Unknown or platform-scoped permissions cannot be assigned');
    const previous = await this.prisma.rolePermission.findMany({ where: { roleId }, include: { permission: { select: { key: true } } } });
    return this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId } });
      if (permissions.length) await tx.rolePermission.createMany({ data: permissions.map(({ id }) => ({ roleId, permissionId: id })) });
      await tx.auditLog.create({ data: { organizationId: tenantId, userId, action: 'settings.role.permissions.update', entityType: 'Role', entityId: roleId, oldValues: { permissionKeys: previous.map((item) => item.permission.key) }, newValues: { permissionKeys: keys } } });
      return { roleId, permissionKeys: keys };
    });
  }

  async updatePersonalSettings(
    userId: string,
    dto: PersonalSettingsDto,
    organizationId: string | null = null,
  ) {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        isActive: true,
        firstName: true,
        lastName: true,
        phone: true,
        timeZone: true,
        locale: true,
        avatarUrl: true,
      },
    });

    if (!user || !user.isActive) {
      throw new NotFoundException('Active user not found');
    }

    const updates = {
      firstName: dto.firstName,
      lastName: dto.lastName,
      phone: dto.phone,
      timeZone: dto.timeZone,
      locale: dto.locale,
    };
    const addressFields = ['currentAddress', 'city', 'state', 'country', 'postalCode'] as const;
    const hasAddressUpdate = addressFields.some((key) => dto[key] !== undefined);
    const employee = hasAddressUpdate && organizationId ? await this.prisma.employeeProfile.findFirst({
      where: { userId, organizationId, deletedAt: null }, select: { id: true },
    }) : null;
    if (hasAddressUpdate && !employee) throw new ForbiddenException('A current organization employee profile is required to update address information');
    const changedFields = [
      ...Object.keys(updates).filter((key) => updates[key as keyof typeof updates] !== undefined),
      ...addressFields.filter((key) => dto[key] !== undefined),
    ];
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: updates });
      if (employee && hasAddressUpdate) {
        const address = Object.fromEntries(addressFields.map((key) => [key, dto[key] === undefined ? undefined : dto[key]?.trim() || null]));
        await tx.employeeProfileDetails.upsert({
          where: { employeeProfileId_organizationId: { employeeProfileId: employee.id, organizationId: organizationId! } },
          create: { employeeProfileId: employee.id, organizationId: organizationId!, ...address },
          update: address,
        });
      }
      if (changedFields.length) {
        await tx.auditLog.create({
          data: {
            userId,
            organizationId,
            action: 'settings.personal.update',
            entityType: 'User',
            entityId: userId,
            newValues: { changedFields },
          },
        });
      }
    });

    return this.getPersonalSettings(userId, organizationId);
  }

  async changePassword(
    userId: string,
    dto: {
      currentPassword: string;
      newPassword: string;
    },
    sessionId?: string,
  ) {
    if (!dto.currentPassword || !dto.newPassword || dto.newPassword.length < 12 ||
      !/[a-z]/.test(dto.newPassword) || !/[A-Z]/.test(dto.newPassword) ||
      !/\d/.test(dto.newPassword) || !/[^A-Za-z\d]/.test(dto.newPassword)) {
      throw new BadRequestException('Use at least 12 characters with lower-case, upper-case, number, and symbol characters');
    }

    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        passwordHash: true,
        isActive: true,
      },
    });

    if (!user || !user.isActive) {
      throw new NotFoundException('Active user not found');
    }

    if (!user.passwordHash) {
      throw new UnauthorizedException(
        'No password is configured for this account',
      );
    }

    if (
      !verifyPassword(dto.currentPassword, user.passwordHash)
    ) {
      throw new UnauthorizedException(
        'Current password is incorrect',
      );
    }

    if (
      verifyPassword(dto.newPassword, user.passwordHash)
    ) {
      throw new ForbiddenException(
        'New password must be different from the current password',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash: hashPassword(dto.newPassword) } });
      await tx.session.updateMany({ where: { userId, revokedAt: null, ...(sessionId ? { id: { not: sessionId } } : {}) }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { userId, action: 'settings.password.change', entityType: 'User', entityId: userId, newValues: { passwordChanged: true, otherSessionsRevoked: true } } });
    });

    return {
      message: 'Password changed successfully',
    };
  }

  async listPersonalSessions(userId: string, currentSessionId?: string) {
    const now = new Date();
    const sessions = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, ipAddress: true, userAgent: true, createdAt: true, expiresAt: true },
    });
    return sessions.map((session) => ({ ...session, isCurrent: Boolean(currentSessionId && session.id === currentSessionId) }));
  }

  async revokePersonalSession(userId: string, sessionId: string) {
    return this.prisma.$transaction(async (tx) => {
      const session = await tx.session.findFirst({ where: { id: sessionId, userId, revokedAt: null }, select: { organizationId: true } });
      if (!session) throw new NotFoundException('Active session not found');
      const result = await tx.session.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
      if (result.count !== 1) throw new NotFoundException('Active session not found');
      await tx.auditLog.create({ data: { userId, organizationId: session.organizationId, action: 'session.revoke', entityType: 'Session', entityId: sessionId } });
      return { revoked: true };
    });
  }

  async listPersonalSecurityActivity(userId: string) {
    const account = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, isActive: true } });
    if (!account?.isActive) throw new NotFoundException('Active user not found');
    const events = await this.prisma.auditLog.findMany({
      where: { userId, OR: [
        { action: { startsWith: 'auth.' } }, { action: { startsWith: 'settings.password.' } },
        { action: { startsWith: 'security.' } }, { action: { startsWith: 'session.' } },
      ] },
      orderBy: { createdAt: 'desc' }, take: 50,
      select: { id: true, action: true, entityType: true, createdAt: true, ipAddress: true, userAgent: true },
    });
    const passwordChange = events.find((event) => ['settings.password.change', 'auth.first_login_password_change', 'auth.password_reset.completed'].includes(event.action));
    return { lastPasswordChangedAt: passwordChange?.createdAt ?? null, events };
  }

  async revokeOtherSessions(userId: string, currentSessionId?: string) {
    if (!currentSessionId) throw new BadRequestException('Sign in again to identify the current device securely');
    const result = await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.session.updateMany({ where: { userId, id: { not: currentSessionId }, revokedAt: null }, data: { revokedAt: new Date() } });
      if (revoked.count > 0) await tx.auditLog.create({ data: { userId, action: 'session.revoke_others', entityType: 'Session', entityId: currentSessionId, newValues: { revokedCount: revoked.count } } });
      return revoked;
    });
    return { revokedCount: result.count };
  }
}
