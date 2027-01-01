import { Injectable, NotFoundException, BadRequestException, ForbiddenException, ConflictException, HttpException, HttpStatus } from '@nestjs/common';
import { OrganizationStatus, Prisma, SubscriptionStatus, PublicDemoRequestStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload, hashPassword, randomToken, randomTokenBase64Url, sha256 } from '../auth/crypto';
import { PlanEntitlementService, billableEmployeeMembershipWhere } from './plan-entitlement.service';
import { assertSellablePlan, validatePlanEntitlements } from './plan-configuration';
import { findLatestPlanChange, parseScheduledDowngrade } from './scheduled-plan-change';
import { CommerceService } from '../commerce/commerce.service';
import { isCatalogPlanSalesEnabled, isPlan2SalesEnabled } from '../commerce/approved-pricing';
import { CreateManualWorkspaceDto, CreateProvisionedAdminDto } from './dto/manual-provisioning.dto';
import { ProvisioningService } from '../provisioning/provisioning.service';
import { AuthService } from '../auth/auth.service';
import { EmailService } from '../email/email.service';
import { PlatformOrganizationsQueryDto } from './dto/platform-organizations-query.dto';
import { PlatformSubscriptionsQueryDto } from './dto/platform-subscriptions-query.dto';
import { calculateBillingBreakdownMinor, calculateBillingTotalMinor, calculateMonthlyTotalMinor, getConfiguredEmployeeLimit, getConfiguredUserLimit, getPerUserMonthlyFeeMinor, getPricingRules } from './subscription-billing';

@Injectable()
export class PlatformService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly planEntitlementService: PlanEntitlementService,
    private readonly commerce: CommerceService,
    private readonly provisioning: ProvisioningService,
    private readonly auth: AuthService,
    private readonly email?: EmailService,
  ) {}

  async getDocumentPlatformOverview(user: JwtPayload) {
    await this.assertAccess(user, 'platform.documents.view');
    const rows = await this.prisma.$queryRaw<Array<{ organizations: bigint; documents: bigint; pending: bigint; approved: bigint; rejected: bigint }>>(Prisma.sql`
      SELECT COUNT(DISTINCT d."organizationId")::bigint AS "organizations",
        COUNT(v."id")::bigint AS "documents",
        COUNT(v."id") FILTER (WHERE v."status" IN ('SUBMITTED', 'UNDER_REVIEW'))::bigint AS "pending",
        COUNT(v."id") FILTER (WHERE v."status" = 'APPROVED')::bigint AS "approved",
        COUNT(v."id") FILTER (WHERE v."status" IN ('REJECTED', 'RESUBMISSION_REQUIRED'))::bigint AS "rejected"
      FROM "EmployeeDocument" d LEFT JOIN "DocumentVersion" v ON v."employeeDocumentId" = d."id" AND v."version" = d."currentVersionNumber"`);
    const totals = rows[0];
    return { scope: 'platform_aggregate', organizationsWithDocuments: Number(totals?.organizations ?? 0), currentDocuments: Number(totals?.documents ?? 0), pendingReview: Number(totals?.pending ?? 0), approved: Number(totals?.approved ?? 0), rejectedOrResubmission: Number(totals?.rejected ?? 0), employeeRecordsExposed: false };
  }

  async getDashboardStats() {
    const now = new Date();
    const [
      totalOrganizations,
      activeOrganizations,
      suspendedOrganizations,
      trialOrganizations,
      expiredTrials,
      pendingDemos,
      activeSubscriptions,
    ] = await Promise.all([
      this.prisma.organization.count(),
      this.prisma.organization.count({ where: { status: OrganizationStatus.ACTIVE } }),
      this.prisma.organization.count({ where: { status: OrganizationStatus.SUSPENDED } }),
      this.prisma.tenantSubscription.count({ where: { status: SubscriptionStatus.TRIAL } }),
      this.prisma.tenantSubscription.count({
        where: { status: SubscriptionStatus.TRIAL, trialEndsAt: { lt: now } },
      }),
      this.prisma.publicDemoRequest.count({ where: { status: PublicDemoRequestStatus.NEW } }),
      this.prisma.tenantSubscription.count({ where: { status: SubscriptionStatus.ACTIVE } }),
    ]);

    return {
      totalOrganizations,
      activeOrganizations,
      suspendedOrganizations,
      trialOrganizations,
      expiredTrials,
      pendingDemos,
      activeSubscriptions,
    };
  }

  async getRecentActivity() {
    const recentOrgs = await this.prisma.organization.findMany({
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: { _count: { select: { memberships: true, employeeProfiles: true } } },
    });

    return recentOrgs.map((org) => ({
      id: org.id,
      name: org.name,
      status: org.status,
      employeeCount: org._count.employeeProfiles,
      memberCount: org._count.memberships,
      createdAt: org.createdAt,
    }));
  }

  async getOrganizationSummary(orgId: string) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: orgId },
      include: {
        memberships: {
          include: { role: { include: { permissions: true } } },
        },
        tenantSubscription: { include: { plan: true } },
      },
    });

    if (!organization) throw new NotFoundException('Organization not found');
    return organization;
  }

  private async assertAccess(user: JwtPayload, permission: string) {
    const dbUser = await this.prisma.user.findUnique({
      where: { id: user.sub },
      include: { platformRole: { include: { permissions: { include: { permission: true } } } } },
    });
    if (!dbUser || !dbUser.isActive) throw new ForbiddenException('Insufficient permissions');
    if (!dbUser.platformRole || dbUser.platformRole.scope !== 'PLATFORM') throw new ForbiddenException('Insufficient permissions');
    const permissions = dbUser.platformRole.permissions.map((rp) => rp.permission.key);
    if (!permissions.includes(permission)) throw new ForbiddenException('Insufficient permissions');
    return dbUser;
  }

  async listOrganizations(user: JwtPayload, query: PlatformOrganizationsQueryDto = new PlatformOrganizationsQueryDto()) {
    await this.assertAccess(user, 'platform.tenants.view');
    const search = query.search?.trim();
    const where: Prisma.OrganizationWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(search ? {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { slug: { contains: search, mode: 'insensitive' } },
        ],
      } : {}),
    };
    const pageSize = query.limit;

    return this.prisma.$transaction(async (tx) => {
      const total = await tx.organization.count({ where });
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(query.page, totalPages);
      const data = await tx.organization.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          _count: { select: { memberships: true, employeeProfiles: true } },
          tenantSubscription: {
            select: {
              billingCurrency: true,
              price: { select: { currency: true } },
              plan: { select: { id: true, key: true, name: true } },
            },
          },
        },
      });
      return {
        data,
        meta: { page, pageSize, total, totalPages },
      };
    });
  }

  async listSubscriptionsPage(user: JwtPayload, query: PlatformSubscriptionsQueryDto = new PlatformSubscriptionsQueryDto()) {
    await this.assertAccess(user, 'platform.tenants.view');
    const search = query.search?.trim();
    const now = new Date();
    const where: Prisma.OrganizationWhereInput = {
      deletedAt: null,
      ...(search ? { OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { slug: { contains: search, mode: 'insensitive' } },
      ] } : {}),
      ...(query.status === 'UNASSIGNED'
        ? { tenantSubscription: { is: null } }
        : query.status === 'EXPIRED'
          ? { tenantSubscription: { is: { OR: [
            { status: SubscriptionStatus.TRIAL, trialEndsAt: { lt: now } },
            { status: { notIn: [SubscriptionStatus.TRIAL, SubscriptionStatus.CANCELLED, SubscriptionStatus.SUSPENDED] }, endsAt: { lt: now } },
          ] } } }
        : query.status ? { tenantSubscription: { is: { status: query.status } } } : {}),
    };

    return this.prisma.$transaction(async (tx) => {
      const total = await tx.organization.count({ where });
      const totalPages = Math.max(1, Math.ceil(total / query.limit));
      const page = Math.min(query.page, totalPages);
      const organizations = await tx.organization.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true, name: true, email: true, slug: true, status: true, createdAt: true, updatedAt: true,
          tenantSubscription: {
            select: {
              id: true, organizationId: true, planId: true, priceId: true, status: true, entitlements: true,
              startsAt: true, endsAt: true, trialEndsAt: true,
              billingCountry: true, billingCurrency: true,
              suspensionReason: true,
              scheduledEmployeeCapacity: true, scheduledEmployeeCapacityAt: true, scheduledEmployeeCapacityCancelledAt: true,
              plan: { select: { id: true, key: true, name: true, description: true, entitlements: true } },
              price: { select: { id: true, billingInterval: true, amountMinor: true, currency: true, version: true, pricingKind: true } },
            },
          },
        },
      });

      const data = await Promise.all(organizations.map(async ({ tenantSubscription, ...organization }) => {
        if (!tenantSubscription) return { organization, subscription: null };
        const registeredUsers = await tx.organizationMembership.count({ where: { organizationId: organization.id, user: { deletedAt: null, platformRoleId: null } } });
        const employeeCount = await tx.employeeProfile.count({ where: { organizationId: organization.id, deletedAt: null, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE'] } } });
        const entitlements = tenantSubscription.entitlements && typeof tenantSubscription.entitlements === 'object' && !Array.isArray(tenantSubscription.entitlements)
          ? tenantSubscription.entitlements as Record<string, unknown>
          : tenantSubscription.plan.entitlements && typeof tenantSubscription.plan.entitlements === 'object' && !Array.isArray(tenantSubscription.plan.entitlements)
            ? tenantSubscription.plan.entitlements as Record<string, unknown>
            : {};
        const seatLimit = getConfiguredUserLimit(entitlements);
        const employeeLimit = getConfiguredEmployeeLimit(entitlements);
        const employeePriced = tenantSubscription.price?.pricingKind === 'BASE';
        const addOnPrice = employeePriced && tenantSubscription.price
          ? await (tx.planPrice as any).findFirst({ where: { planId: tenantSubscription.planId, isActive: true, currency: tenantSubscription.price.currency, billingInterval: tenantSubscription.price.billingInterval, pricingKind: 'ADD_ON' }, orderBy: { version: 'desc' }, select: { amountMinor: true } })
          : null;
        const perUserMonthlyFeeMinor = employeePriced ? addOnPrice?.amountMinor ?? null : getPerUserMonthlyFeeMinor(entitlements);
        const pricingRules = getPricingRules(entitlements, tenantSubscription.billingCurrency ?? tenantSubscription.price?.currency);
        const flatMonthlyFeeMinor = employeePriced ? 0 : tenantSubscription.price?.amountMinor ?? null;
        const billingInterval = tenantSubscription.price?.billingInterval ?? null;
        const latest = await findLatestPlanChange(tx, organization.id, tenantSubscription.id);
        const billingTotalMinor = tenantSubscription.price && billingInterval && (employeePriced || perUserMonthlyFeeMinor !== null)
          ? employeePriced
            ? calculateBillingTotalMinor(0, tenantSubscription.price.amountMinor, employeeCount, billingInterval as 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY', pricingRules)
            : calculateBillingTotalMinor(tenantSubscription.price.amountMinor, perUserMonthlyFeeMinor ?? 0, employeeCount, billingInterval as 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY', pricingRules)
          : null;
        const monthlyTotalMinor = employeePriced && tenantSubscription.price
          ? calculateMonthlyTotalMinor(0, tenantSubscription.price.amountMinor, employeeCount, pricingRules)
          : tenantSubscription.price?.billingInterval === 'MONTHLY' && flatMonthlyFeeMinor !== null && perUserMonthlyFeeMinor !== null
            ? calculateMonthlyTotalMinor(flatMonthlyFeeMinor, perUserMonthlyFeeMinor, employeeCount, pricingRules) : null;
        return { organization, subscription: { ...tenantSubscription, scheduledChange: parseScheduledDowngrade(latest), usage: { registeredUsers, employeeCount, seatLimit, employeeLimit, availableSeats: seatLimit === null ? null : Math.max(0, seatLimit - registeredUsers), availableEmployees: employeeLimit === null ? null : Math.max(0, employeeLimit - employeeCount), flatMonthlyFeeMinor, perUserMonthlyFeeMinor, billingInterval, billingTotalMinor, monthlyTotalMinor } } };
      }));
      return {
        data,
        meta: { page, pageSize: query.limit, total, totalPages },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async getOrganization(user: JwtPayload, id: string) {
    await this.assertAccess(user, 'platform.tenants.view');
    const organization = await this.prisma.organization.findFirst({
      where: { id, deletedAt: null },
      include: { _count: { select: { memberships: true, employeeProfiles: true } } },
    });
    if (!organization) throw new NotFoundException('Organization not found');
    return organization;
  }

  async getOrganizationLeaveTypes(user: JwtPayload, id: string) {
    await this.assertAccess(user, 'platform.tenants.view');
    const organization = await this.prisma.organization.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!organization) throw new NotFoundException('Organization not found');
    const leaveTypes = await this.prisma.leaveType.findMany({
      where: { organizationId: id, deletedAt: null },
      orderBy: { name: 'asc' },
      select: {
        id: true, code: true, name: true, description: true, paid: true,
        annualEntitlementDays: true, carryForwardDays: true, maxConsecutiveDays: true,
        advanceNoticeDays: true, requiresDocument: true, isActive: true,
        _count: { select: { applications: true, balances: true } },
      },
    });
    return {
      organization,
      data: leaveTypes.map(({ _count, ...leaveType }) => ({ ...leaveType, usage: _count })),
    };
  }

  async updateOrganizationStatus(user: JwtPayload, id: string, status: OrganizationStatus) {
    await this.assertAccess(user, 'platform.tenants.manage');
    if (!Object.values(OrganizationStatus).includes(status)) throw new BadRequestException('Invalid organization status');

    const existing = await this.prisma.organization.findFirst({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('Organization not found');

    const updated = await this.prisma.organization.update({
      where: { id },
      data: { status },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.sub,
        organizationId: id,
        action: 'platform.organization.status.update',
        entityType: 'Organization',
        entityId: id,
        oldValues: { status: existing.status } as Prisma.InputJsonValue,
        newValues: { status: updated.status } as Prisma.InputJsonValue,
      },
    });

    return updated;
  }

  async deleteOrganization(user: JwtPayload, id: string) {
    await this.assertAccess(user, 'platform.tenants.manage');
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${id} FOR UPDATE`;
        const organization = await tx.organization.findFirst({
          where: { id, deletedAt: null },
          select: { id: true, name: true, slug: true, email: true },
        });
        if (!organization) throw new NotFoundException('Organization not found');

        const [invoice, paidOrder, verifiedPayment] = await Promise.all([
          tx.commerceInvoice.findFirst({ where: { order: { organizationId: id } }, select: { id: true, invoiceNumber: true } }),
          tx.commerceOrder.findFirst({ where: { organizationId: id, status: { in: ['PAID', 'PROVISIONING', 'PROVISIONING_FAILED', 'COMPLETED'] } }, select: { id: true, status: true } }),
          tx.commercePayment.findFirst({ where: { order: { organizationId: id }, OR: [{ status: 'SUCCEEDED' }, { verifiedAt: { not: null } }] }, select: { id: true } }),
        ]);
        if (invoice || paidOrder || verifiedPayment) {
          throw new ConflictException('WORKSPACE_HAS_FINANCIAL_RECORDS; deletion is blocked to preserve invoices and payment history.');
        }

        const memberships = await tx.organizationMembership.findMany({
          where: { organizationId: id },
          select: { userId: true },
        });
        const userIds = [...new Set(memberships.map((membership) => membership.userId))];
        await tx.organizationInvitation.deleteMany({ where: { organizationId: id } });
        await tx.session.updateMany({ where: { organizationId: id, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.organizationMembership.deleteMany({ where: { organizationId: id } });

        for (const userId of userIds) {
          if (await tx.organizationMembership.count({ where: { userId } }) !== 0) continue;
          const account = await tx.user.findFirst({
            where: { id: userId, platformRoleId: null, deletedAt: null },
            select: { id: true },
          });
          if (!account) continue;
          await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
          await tx.user.update({
            where: { id: userId },
            data: { isActive: false, deletedAt: new Date(), email: `deleted+${userId}@invalid.myr` },
          });
        }

        const deletedAt = new Date();
        const tombstoneSlug = `${organization.slug}-deleted-${organization.id.replaceAll('-', '').slice(0, 12)}`;
        await tx.organization.update({
          where: { id },
          data: { status: 'CLOSED', deletedAt, slug: tombstoneSlug, email: null },
        });
        await tx.auditLog.create({
          data: {
            userId: user.sub,
            organizationId: id,
            action: 'platform.organization.delete',
            entityType: 'Organization',
            entityId: id,
            oldValues: { name: organization.name, slug: organization.slug } as Prisma.InputJsonValue,
            newValues: { deletedAt: deletedAt.toISOString(), slugReleased: true, financialRecordsPreserved: true } as Prisma.InputJsonValue,
          },
        });
        return { deleted: true as const, organizationId: id, name: organization.name, slug: organization.slug };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2003') {
        throw new ConflictException('WORKSPACE_HAS_RESTRICTED_TENANT_RECORDS; deletion was rolled back to preserve dependent data.');
      }
      throw error;
    }
  }

  private slugify(value: string): string {
    return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'organization';
  }

  private async uniqueSlug(name: string, requested?: string): Promise<string> {
    let base = this.slugify(requested || name);
    let slug = base;
    let attempt = 0;
    while (await this.prisma.organization.findUnique({ where: { slug } })) {
      attempt += 1;
      slug = `${base}-${attempt}`;
      if (attempt > 100) throw new ConflictException('Unable to generate a unique organization slug');
    }
    return slug;
  }

  async listPendingAccountProvisioning(user: JwtPayload) {
    await this.assertAccess(user, 'platform.tenants.view');
    const rows = await this.prisma.provisioningRequest.findMany({
      where: {
        status: { in: ['AWAITING_ACCOUNT_PROVISIONING', 'COMPLETED'] },
        order: { status: 'COMPLETED', payments: { some: { status: 'SUCCEEDED', verifiedAt: { not: null } } } },
      },
      orderBy: { createdAt: 'asc' },
      include: {
        order: { select: { id: true, organizationName: true, ownerName: true, ownerEmail: true, amountMinor: true, currency: true, plan: { select: { id: true, key: true, name: true } }, payments: { where: { status: 'SUCCEEDED', verifiedAt: { not: null } }, select: { provider: true, verifiedAt: true }, take: 1 }, emailAttempts: { where: { kind: 'MANUAL_WELCOME' }, orderBy: { createdAt: 'desc' }, take: 1, select: { kind: true, status: true, createdAt: true, sentAt: true } } } },
        organization: { include: { tenantSubscription: { include: { plan: { select: { id: true, key: true, name: true } } } } } },
        primaryAdmin: { select: { id: true, email: true, firstName: true, lastName: true } },
      },
    });
    const orderIds = rows.map((row) => row.order.id);
    const emails = orderIds.length ? await this.prisma.emailNotification.findMany({ where: { category: 'COMMERCE', relatedEntityType: 'CommerceOrder', relatedEntityId: { in: orderIds } }, orderBy: { createdAt: 'desc' }, select: { id: true, relatedEntityId: true, status: true, createdAt: true, sentAt: true } }) : [];
    return rows.map((row) => {
      const latest = emails.find((email) => email.relatedEntityId === row.order.id);
      return latest ? { ...row, order: { ...row.order, emailAttempts: [{ kind: 'MANUAL_WELCOME', status: latest.status, createdAt: latest.createdAt, sentAt: latest.sentAt }] } } : row;
    });
  }

  async createManualWorkspace(user: JwtPayload, dto: CreateManualWorkspaceDto) {
    await this.assertAccess(user, 'platform.tenants.manage');
    const result = await this.provisioning.createManualWorkspace(user.sub, dto);
    const emailDelivery = await this.commerce.sendManualWorkspaceInvitation({ organizationName: result.organization.name, organizationId: result.organization.id, invitationId: result.invitation.id, recipient: result.invitation.email, token: result.invitationToken, actorId: user.sub });
    return { organization: result.organization, subscription: result.subscription, invitation: result.invitation, emailDelivery };
  }

  async resendManualAdminInvitation(user: JwtPayload, organizationId: string) {
    await this.assertAccess(user, 'platform.tenants.manage');
    const invite = await this.provisioning.rotateManualAdminInvitation(user.sub, organizationId);
    const emailDelivery = await this.commerce.sendManualWorkspaceInvitation({ organizationName: invite.organizationName, organizationId, invitationId: invite.invitationId, recipient: invite.email, token: invite.token, actorId: user.sub });
    return { invitation: { email: invite.email, expiresAt: invite.expiresAt }, emailDelivery };
  }

  async createProvisionedAdmin(user: JwtPayload, orderId: string, dto: CreateProvisionedAdminDto) {
    await this.assertAccess(user, 'platform.tenants.manage');
    const adminEmail = dto.adminEmail.trim().toLowerCase();
    const organizationEmail = dto.organizationEmail.trim().toLowerCase();
    const existingUser = await this.prisma.user.findFirst({ where: { email: { equals: adminEmail, mode: 'insensitive' } }, select: { id: true } });
    if (existingUser) throw new ConflictException('ADMIN_EMAIL_ALREADY_IN_USE');
    const provisioning = await this.prisma.provisioningRequest.findUnique({ where: { orderId }, include: { organization: true, order: { include: { payments: true } }, primaryAdmin: true } });
    if (!provisioning?.organization || provisioning.status !== 'AWAITING_ACCOUNT_PROVISIONING' || provisioning.organization.status !== OrganizationStatus.PENDING_PROVISIONING) throw new ConflictException('ACCOUNT_PROVISIONING_NOT_PENDING');
    if (provisioning.primaryAdminUserId || provisioning.primaryAdmin) throw new ConflictException('PRIMARY_ADMIN_ALREADY_CREATED');
    if (provisioning.order.status !== 'COMPLETED' || !provisioning.order.payments.some((payment) => payment.status === 'SUCCEEDED' && payment.verifiedAt)) throw new ConflictException('VERIFIED_PAYMENT_REQUIRED');
    const duplicateOrganizationEmail = await this.prisma.organization.findFirst({ where: { email: { equals: organizationEmail, mode: 'insensitive' }, id: { not: provisioning.organization.id }, deletedAt: null }, select: { id: true } });
    if (duplicateOrganizationEmail) throw new ConflictException('ORGANIZATION_EMAIL_ALREADY_IN_USE');
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { id: dto.planId } });
    if (!plan) throw new NotFoundException('SUBSCRIPTION_PLAN_NOT_FOUND');
    // The account gets an undisclosed random initial password. The administrator
    // sets their own password through the existing single-use reset flow below.
    const temporaryPassword = randomToken(32);
    const [firstName = 'Admin', ...lastNameParts] = dto.adminFullName.trim().split(/\s+/);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    let created: { id: string; email: string; firstName: string; lastName: string };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const current = await tx.provisioningRequest.findUnique({ where: { orderId }, include: { organization: true, order: { include: { payments: true } } } });
        if (!current?.organization || current.status !== 'AWAITING_ACCOUNT_PROVISIONING' || current.organization.status !== OrganizationStatus.PENDING_PROVISIONING || current.primaryAdminUserId) throw new ConflictException('ACCOUNT_PROVISIONING_NOT_PENDING');
        if (current.order.status !== 'COMPLETED' || !current.order.payments.some((payment) => payment.status === 'SUCCEEDED' && payment.verifiedAt)) throw new ConflictException('VERIFIED_PAYMENT_REQUIRED');
        if (await tx.user.findFirst({ where: { email: { equals: adminEmail, mode: 'insensitive' } }, select: { id: true } })) throw new ConflictException('ADMIN_EMAIL_ALREADY_IN_USE');
        if (await tx.organization.findFirst({ where: { email: { equals: organizationEmail, mode: 'insensitive' }, id: { not: current.organization.id }, deletedAt: null }, select: { id: true } })) throw new ConflictException('ORGANIZATION_EMAIL_ALREADY_IN_USE');
        const role = await tx.role.findFirst({ where: { organizationId: current.organization.id, key: 'org_admin', scope: 'ORGANIZATION' } });
        if (!role) throw new NotFoundException('ORGANIZATION_ADMIN_ROLE_NOT_FOUND');
        const admin = await tx.user.create({ data: { email: adminEmail, passwordHash: hashPassword(temporaryPassword), firstName, lastName: lastNameParts.join(' '), isActive: true, emailVerified: true, mustChangePassword: true, temporaryPasswordExpiresAt: expiresAt } });
        await tx.organizationMembership.create({ data: { userId: admin.id, organizationId: current.organization.id, roleId: role.id, isActive: true } });
        await tx.organization.update({ where: { id: current.organization.id }, data: { name: dto.organizationName.trim(), email: organizationEmail, status: dto.organizationStatus } });
        await tx.tenantSubscription.update({ where: { organizationId: current.organization.id }, data: { planId: plan.id, priceId: null, entitlements: plan.entitlements ?? Prisma.JsonNull } });
        await tx.provisioningRequest.update({ where: { id: current.id }, data: { status: 'COMPLETED', primaryAdminUserId: admin.id } });
        await tx.auditLog.create({ data: { userId: user.sub, organizationId: current.organization.id, action: 'tenant.organization_account.created', entityType: 'Organization', entityId: current.organization.id, newValues: { orderId, organizationEmail, status: dto.organizationStatus, planId: plan.id } as Prisma.InputJsonValue } });
        await tx.auditLog.create({ data: { userId: user.sub, organizationId: current.organization.id, action: 'tenant.primary_admin.created', entityType: 'User', entityId: admin.id, newValues: { email: admin.email, role: role.key, temporaryCredentialRequired: true } as Prisma.InputJsonValue } });
        await tx.auditLog.create({ data: { userId: user.sub, organizationId: current.organization.id, action: 'tenant.credential.issued', entityType: 'User', entityId: admin.id, newValues: { delivery: 'password_setup_email', expiresAt: expiresAt.toISOString(), requiresPasswordChange: true } as Prisma.InputJsonValue } });
        return { id: admin.id, email: admin.email, firstName: admin.firstName, lastName: admin.lastName };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('ADMIN_EMAIL_ALREADY_IN_USE');
      throw error;
    }
    await this.auth.requestPasswordReset(adminEmail);
    const emailDelivery = await this.commerce.sendProvisioningWelcomeEmail({ orderId, organizationId: provisioning.organization.id, adminUserId: created.id, actorId: user.sub, organizationName: dto.organizationName.trim(), loginEmail: adminEmail });
    return { organizationId: provisioning.organization.id, admin: created, emailDelivery };
  }

  async resendProvisionedAdminCredentials(user: JwtPayload, orderId: string) {
    await this.assertAccess(user, 'platform.tenants.manage');
    const provisioning = await this.prisma.provisioningRequest.findUnique({ where: { orderId }, include: { organization: true, order: { include: { payments: true } }, primaryAdmin: true } });
    if (!provisioning?.organization || !provisioning.primaryAdmin || provisioning.status !== 'COMPLETED') throw new NotFoundException('PROVISIONED_ADMIN_NOT_FOUND');
    if (provisioning.order.status !== 'COMPLETED' || !provisioning.order.payments.some((payment) => payment.status === 'SUCCEEDED' && payment.verifiedAt)) throw new ConflictException('VERIFIED_PAYMENT_REQUIRED');
    const temporaryPassword = randomToken(32);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.provisioningRequest.findUnique({ where: { id: provisioning.id }, include: { primaryAdmin: true } });
      if (!current?.primaryAdmin || current.primaryAdmin.id !== provisioning.primaryAdmin!.id || current.status !== 'COMPLETED') throw new ConflictException('PROVISIONED_ADMIN_NOT_FOUND');
      await tx.user.update({ where: { id: current.primaryAdmin.id }, data: { passwordHash: hashPassword(temporaryPassword), mustChangePassword: true, temporaryPasswordExpiresAt: expiresAt } });
      await tx.session.updateMany({ where: { userId: current.primaryAdmin.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { userId: user.sub, organizationId: provisioning.organization!.id, action: 'tenant.credential.reset', entityType: 'User', entityId: current.primaryAdmin.id, newValues: { delivery: 'password_setup_email', expiresAt: expiresAt.toISOString(), requiresPasswordChange: true } as Prisma.InputJsonValue } });
      await tx.auditLog.create({ data: { userId: user.sub, organizationId: provisioning.organization!.id, action: 'tenant.credential.issued', entityType: 'User', entityId: current.primaryAdmin.id, newValues: { delivery: 'password_setup_email', expiresAt: expiresAt.toISOString(), requiresPasswordChange: true } as Prisma.InputJsonValue } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await this.auth.requestPasswordReset(provisioning.primaryAdmin.email);
    const emailDelivery = await this.commerce.sendProvisioningWelcomeEmail({ orderId, organizationId: provisioning.organization.id, adminUserId: provisioning.primaryAdmin.id, actorId: user.sub, organizationName: provisioning.organization.name, loginEmail: provisioning.primaryAdmin.email });
    return { organizationId: provisioning.organization.id, emailDelivery };
  }

  async createInvitation(user: JwtPayload, dto: any) {
    await this.assertAccess(user, 'platform.tenants.manage');

    const organization = await this.prisma.organization.findUnique({ where: { id: dto.organizationId } });
    if (!organization || organization.status !== 'ACTIVE') throw new BadRequestException('Organization is not active');

    let role = null;
    if (dto.roleId) {
      role = await this.prisma.role.findFirst({ where: { id: dto.roleId, organizationId: dto.organizationId, scope: 'ORGANIZATION' } });
      if (!role) throw new BadRequestException('Role does not belong to the organization');
    } else {
      role = await this.prisma.role.findFirst({ where: { organizationId: dto.organizationId, key: 'org_admin' } });
      if (!role) throw new NotFoundException('Default organization admin role not found');
    }
    if (role.key === 'org_admin') throw new BadRequestException('PRIMARY_ADMIN_REQUIRES_MANUAL_PROVISIONING');

    const existingPending = await this.prisma.organizationInvitation.findFirst({
      where: { organizationId: dto.organizationId, email: dto.email, status: 'PENDING', expiresAt: { gt: new Date() } },
    });
    if (existingPending) throw new ConflictException('A pending invitation already exists for this email');

    const rawToken = randomTokenBase64Url();
    const tokenHash = sha256(rawToken);
    const expiresInDays = dto.expiresInDays || 7;
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

    const invitation = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${dto.organizationId} FOR UPDATE`;
      const existingUser = await tx.user.findFirst({ where: { email: { equals: dto.email, mode: 'insensitive' }, deletedAt: null }, select: { id: true } });
      const existingMembership = existingUser ? await tx.organizationMembership.findUnique({ where: { userId_organizationId: { userId: existingUser.id, organizationId: dto.organizationId } }, select: { id: true } }) : null;
      if (!existingMembership) {
        const [registered, reservedInvitations] = await Promise.all([
          this.planEntitlementService.countBillableUsers(tx, dto.organizationId),
          tx.organizationInvitation.count({ where: { organizationId: dto.organizationId, status: 'PENDING', expiresAt: { gt: new Date() } } }),
        ]);
        await this.planEntitlementService.enforceRegisteredUserLimit(tx, dto.organizationId, registered + reservedInvitations + 1);
      }
      return tx.organizationInvitation.create({ data: { organizationId: dto.organizationId, email: dto.email, roleId: role.id, tokenHash, expiresAt, invitedById: user.sub, status: 'PENDING' } });
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.sub,
        organizationId: dto.organizationId,
        action: 'platform.invitation.create',
        entityType: 'OrganizationInvitation',
        entityId: invitation.id,
        newValues: { email: dto.email, roleId: role.id } as Prisma.InputJsonValue,
      },
    });

    return { invitation: { id: invitation.id, organizationId: invitation.organizationId, email: invitation.email, roleId: invitation.roleId, status: invitation.status, expiresAt: invitation.expiresAt, createdAt: invitation.createdAt } };
  }

  async acceptInvitation(dto: any) {
    if (!dto?.token || !dto?.password) throw new BadRequestException('Token and password are required');
    const tokenHash = sha256(dto.token);
    const invitation = await this.prisma.organizationInvitation.findUnique({
      where: { tokenHash },
      include: { organization: true, role: true },
    });
    if (!invitation) throw new BadRequestException('Invalid invitation token');
    if (invitation.role?.key === 'org_admin') throw new BadRequestException('PRIMARY_ADMIN_REQUIRES_MANUAL_PROVISIONING');
    if (invitation.status !== 'PENDING') throw new BadRequestException('Invitation is no longer pending');
    if (invitation.expiresAt < new Date()) {
      await this.prisma.organizationInvitation.update({ where: { id: invitation.id }, data: { status: 'EXPIRED' } });
      throw new BadRequestException('Invitation has expired');
    }
    if (!invitation.organization || invitation.organization.status !== 'ACTIVE') throw new BadRequestException('Organization is not active');

    const result = await this.prisma.$transaction(async (tx: any) => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${invitation.organizationId} FOR UPDATE`;
      const joiningUser = await tx.user.findUnique({ where: { email: invitation.email }, select: { id: true } });
      const existingMembership = joiningUser ? await tx.organizationMembership.findUnique({ where: { userId_organizationId: { userId: joiningUser.id, organizationId: invitation.organizationId } }, select: { id: true } }) : null;
      if (!existingMembership) {
        const [registered, pending] = await Promise.all([
          this.planEntitlementService.countBillableUsers(tx, invitation.organizationId),
          tx.organizationInvitation.count({ where: { organizationId: invitation.organizationId, status: 'PENDING', expiresAt: { gt: new Date() } } }),
        ]);
        await this.planEntitlementService.enforceRegisteredUserLimit(tx, invitation.organizationId, Math.max(registered + 1, registered + pending));
      }
      let user = await tx.user.findUnique({ where: { email: invitation.email } });
      if (!user) {
        user = await tx.user.create({
          data: {
            email: invitation.email,
            passwordHash: hashPassword(dto.password),
            firstName: dto.firstName || 'Organization',
            lastName: dto.lastName || 'Admin',
            isActive: true,
          },
        });
      } else if (user.passwordHash) {
        throw new ConflictException(
          'An account with this email already exists. Sign in and accept the invitation from your account.',
        );
      } else {
        user = await tx.user.update({
          where: { id: user.id },
          data: {
            passwordHash: hashPassword(dto.password),
            firstName: dto.firstName || user.firstName,
            lastName: dto.lastName || user.lastName,
            emailVerified: true,
            isActive: true,
          },
        });
      }

      await tx.organizationMembership.upsert({
        where: { userId_organizationId: { userId: user.id, organizationId: invitation.organizationId } },
        update: { roleId: invitation.roleId, isActive: true },
        create: { userId: user.id, organizationId: invitation.organizationId, roleId: invitation.roleId, isActive: true },
      });

      await tx.organizationInvitation.update({
        where: { id: invitation.id },
        data: { status: 'REDEEMED', redeemedAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          userId: user.id,
          organizationId: invitation.organizationId,
          action: 'platform.invitation.accept',
          entityType: 'OrganizationInvitation',
          entityId: invitation.id,
          newValues: { email: invitation.email } as Prisma.InputJsonValue,
        },
      });

      return { user, organization: invitation.organization };
    });

    return result;
  }

  async revokeInvitation(user: JwtPayload, id: string, reason?: string) {
    await this.assertAccess(user, 'platform.tenants.manage');
    const invitation = await this.prisma.organizationInvitation.findUnique({ where: { id } });
    if (!invitation) throw new NotFoundException('Invitation not found');
    if (invitation.status !== 'PENDING') throw new BadRequestException('Only pending invitations can be revoked');

    const updated = await this.prisma.organizationInvitation.update({
      where: { id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.sub,
        organizationId: invitation.organizationId,
        action: 'platform.invitation.revoke',
        entityType: 'OrganizationInvitation',
        entityId: id,
        newValues: { reason: reason || null } as Prisma.InputJsonValue,
      },
    });

    return { id: updated.id, organizationId: updated.organizationId, email: updated.email, roleId: updated.roleId, status: updated.status, expiresAt: updated.expiresAt, revokedAt: updated.revokedAt, createdAt: updated.createdAt };
  }

  async listInvitations(user: JwtPayload, organizationId?: string) {
    await this.assertAccess(user, 'platform.tenants.view');
    const where: any = {};
    if (organizationId) where.organizationId = organizationId;
    const invitations = await this.prisma.organizationInvitation.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: { id: true, organizationId: true, email: true, roleId: true, status: true, expiresAt: true, redeemedAt: true, revokedAt: true, createdAt: true, organization: { select: { id: true, name: true, slug: true } }, role: { select: { id: true, name: true, key: true } } },
    });
    if (!invitations.length) return [];
    const notifications = await this.prisma.emailNotification.findMany({
      where: { relatedEntityType: 'OrganizationInvitation', relatedEntityId: { in: invitations.map((item) => item.id) }, category: { in: ['PLATFORM_INVITATION', 'ACCOUNT_ACCESS'] } },
      orderBy: { createdAt: 'desc' },
      select: { relatedEntityId: true, status: true, failureReason: true, failureMessage: true, createdAt: true, sentAt: true, deliveryAttempts: { orderBy: { attemptedAt: 'desc' }, take: 1, select: { attemptedAt: true, status: true } } },
    });
    const latestByInvite = new Map<string, (typeof notifications)[number]>();
    for (const notification of notifications) if (notification.relatedEntityId && !latestByInvite.has(notification.relatedEntityId)) latestByInvite.set(notification.relatedEntityId, notification);
    return invitations.map((invitation) => {
      const latest = latestByInvite.get(invitation.id);
      return { ...invitation, status: invitation.status === 'PENDING' && invitation.expiresAt <= new Date() ? 'EXPIRED' : invitation.status, lastEmailAttemptAt: latest?.deliveryAttempts[0]?.attemptedAt ?? latest?.createdAt ?? null, deliveryStatus: latest?.status ?? 'NOT_SENT', deliveryFailureReason: latest?.failureReason ?? null, deliveryFailureMessage: latest?.failureMessage ?? null, deliveredAt: latest?.sentAt ?? null };
    });
  }

  private readonly invitationActionRateLimits = new Map<string, number[]>();

  private checkInvitationActionRateLimit(actorId: string, invitationId: string) {
    const now = Date.now();
    const key = `${actorId}:${invitationId}`;
    const recent = (this.invitationActionRateLimits.get(key) ?? []).filter((time) => now - time < 60 * 60 * 1000);
    if (recent.length >= 5) throw new HttpException('Too many invitation actions. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    recent.push(now);
    this.invitationActionRateLimits.set(key, recent);
  }

  private invitationActivationUrl(token: string) {
    const base = process.env.APP_URL?.trim() || process.env.PUBLIC_APP_URL?.trim() || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3000');
    if (!base) throw new HttpException('Application origin is not configured.', HttpStatus.SERVICE_UNAVAILABLE);
    const origin = new URL(base);
    if (process.env.NODE_ENV === 'production' && origin.protocol !== 'https:') throw new HttpException('Application origin must use HTTPS.', HttpStatus.SERVICE_UNAVAILABLE);
    const url = new URL('/activate', origin);
    url.hash = new URLSearchParams({ token }).toString();
    return url.toString();
  }

  private async rotateOrganizationInvitation(user: JwtPayload, id: string, shouldResend: boolean) {
    await this.assertAccess(user, 'platform.tenants.manage');
    this.checkInvitationActionRateLimit(user.sub, id);
    const rawToken = randomTokenBase64Url();
    const tokenHash = sha256(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const activationUrl = this.invitationActivationUrl(rawToken);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "OrganizationInvitation" WHERE "id" = ${id} FOR UPDATE`;
      const invitation = await tx.organizationInvitation.findUnique({ where: { id }, include: { organization: { select: { id: true, name: true, status: true } }, role: { select: { id: true, key: true, name: true } } } });
      if (!invitation) throw new NotFoundException('Invitation not found');
      if (invitation.status !== 'PENDING' || invitation.revokedAt || invitation.redeemedAt) throw new ConflictException('Invitation is not eligible for a new link.');
      if (!invitation.organization || invitation.organization.status !== 'ACTIVE') throw new ConflictException('Organization is not active.');
      if (shouldResend) {
        const recent = await tx.emailNotification.findFirst({ where: { relatedEntityType: 'OrganizationInvitation', relatedEntityId: id, category: 'PLATFORM_INVITATION', createdAt: { gt: new Date(Date.now() - 30_000) } }, select: { id: true } });
        if (recent) throw new HttpException('An invitation email was just queued. Check its delivery status before retrying.', HttpStatus.TOO_MANY_REQUESTS);
      }
      const updated = await tx.organizationInvitation.update({ where: { id }, data: { tokenHash, expiresAt, invitedById: user.sub } });
      await tx.emailNotification.updateMany({ where: { relatedEntityType: 'OrganizationInvitation', relatedEntityId: id, category: { in: ['PLATFORM_INVITATION', 'ACCOUNT_ACCESS'] }, status: { in: ['PENDING', 'RETRYING'] } }, data: { status: 'FAILED', encryptedPayload: '', lockedAt: null, failureReason: 'EMAIL_INVITATION_TOKEN_ROTATED', failureMessage: 'Invitation link was replaced by an administrator.' } });
      let emailNotification: { id: string; status: string; createdAt: Date } | null = null;
      if (shouldResend) {
        emailNotification = await this.email!.enqueue(tx, {
          organizationId: invitation.organizationId,
          recipient: invitation.email,
          category: 'PLATFORM_INVITATION',
          templateKey: 'account_access',
          idempotencyKey: `platform-invitation:${id}:${tokenHash}`,
          relatedEntityType: 'OrganizationInvitation',
          relatedEntityId: id,
          platformProvider: true,
          data: { companyName: invitation.organization.name, employeeName: invitation.email, loginEmail: invitation.email, activationUrl, expiry: '7 days' },
        });
        if (!emailNotification) throw new ConflictException('Invitation email could not be queued.');
      }
      await tx.auditLog.create({ data: { userId: user.sub, organizationId: invitation.organizationId, action: shouldResend ? 'platform.invitation.email_queued' : 'platform.invitation.link_issued', entityType: 'OrganizationInvitation', entityId: id, newValues: { email: invitation.email, expiresAt: expiresAt.toISOString(), deliveryStatus: emailNotification?.status ?? null } as Prisma.InputJsonValue } });
      return { invitation: updated, emailNotification };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { invitationId: result.invitation.id, expiresAt: result.invitation.expiresAt, ...(shouldResend ? { emailDelivery: { status: result.emailNotification?.status ?? 'PENDING', notificationId: result.emailNotification?.id } } : { activationUrl }) };
  }

  async issueInvitationLink(user: JwtPayload, id: string) {
    return this.rotateOrganizationInvitation(user, id, false);
  }

  async resendInvitation(user: JwtPayload, id: string) {
    return this.rotateOrganizationInvitation(user, id, true);
  }

  async reinviteOrganizationUser(user: JwtPayload, id: string) {
    await this.assertAccess(user, 'platform.tenants.manage');
    if (!this.email) throw new HttpException('Platform email delivery is not configured.', HttpStatus.SERVICE_UNAVAILABLE);
    this.checkInvitationActionRateLimit(user.sub, id);
    const result = await this.prisma.$transaction(async (tx) => {
      const previous = await tx.organizationInvitation.findUnique({
        where: { id },
        include: { organization: true, role: true },
      });
      if (!previous) throw new NotFoundException('Invitation not found');
      if (!['REVOKED', 'EXPIRED', 'FAILED', 'PENDING'].includes(previous.status) || previous.redeemedAt) {
        throw new ConflictException('Invitation cannot be reissued.');
      }
      if (!previous.organization || previous.organization.status !== 'ACTIVE' || !previous.role) {
        throw new ConflictException('Organization or invitation role is unavailable.');
      }
      const pending = await tx.organizationInvitation.findFirst({
        where: {
          organizationId: previous.organizationId,
          email: previous.email,
          status: 'PENDING',
          expiresAt: { gt: new Date() },
          id: { not: id },
        },
      });
      if (pending) throw new ConflictException('A pending invitation already exists for this email.');
      if (previous.status === 'PENDING') {
        await tx.organizationInvitation.updateMany({
          where: { id, status: 'PENDING', redeemedAt: null, revokedAt: null },
          data: { status: 'REVOKED', revokedAt: new Date() },
        });
      }
      const rawToken = randomTokenBase64Url();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const invitation = await tx.organizationInvitation.create({
        data: {
          organizationId: previous.organizationId,
          email: previous.email,
          roleId: previous.roleId,
          invitedById: user.sub,
          tokenHash: sha256(rawToken),
          expiresAt,
          status: 'PENDING',
        },
      });
      const activationUrl = this.invitationActivationUrl(rawToken);
      const emailNotification = await this.email!.enqueue(tx, {
        organizationId: previous.organizationId,
        recipient: previous.email,
        category: 'PLATFORM_INVITATION',
        templateKey: 'account_access',
        idempotencyKey: `platform-invitation:${invitation.id}:${sha256(rawToken)}`,
        relatedEntityType: 'OrganizationInvitation',
        relatedEntityId: invitation.id,
        platformProvider: true,
        data: {
          companyName: previous.organization.name,
          employeeName: previous.email,
          loginEmail: previous.email,
          activationUrl,
          expiry: '7 days',
        },
      });
      if (!emailNotification) throw new ConflictException('Invitation email could not be queued.');
      await tx.auditLog.create({
        data: {
          userId: user.sub,
          organizationId: previous.organizationId,
          action: 'platform.invitation.reissued',
          entityType: 'OrganizationInvitation',
          entityId: invitation.id,
          newValues: {
            previousInvitationId: id,
            email: previous.email,
            expiresAt: expiresAt.toISOString(),
            deliveryStatus: emailNotification.status,
          } as Prisma.InputJsonValue,
        },
      });
      return { invitation, emailNotification, activationUrl };
    });
    return {
      invitationId: result.invitation.id,
      expiresAt: result.invitation.expiresAt,
      activationUrl: result.activationUrl,
      emailDelivery: { status: result.emailNotification.status },
    };
  }

  async resetOrganizationInvitationOwner(user: JwtPayload, id: string) {
    await this.assertAccess(user, 'platform.tenants.manage');
    if (!this.email) throw new HttpException('Platform email delivery is not configured.', HttpStatus.SERVICE_UNAVAILABLE);
    const invitation = await this.prisma.organizationInvitation.findUnique({
      where: { id },
      include: { role: true },
    });
    if (!invitation) throw new NotFoundException('Invitation not found');
    if (invitation.status !== 'REDEEMED' || invitation.role?.key !== 'org_admin') {
      throw new ConflictException('Password reset is available only for a redeemed organization owner/admin invitation.');
    }
    await this.auth.requestPasswordReset(invitation.email);
    await this.prisma.auditLog.create({
      data: {
        userId: user.sub,
        organizationId: invitation.organizationId,
        action: 'platform.invitation.owner_password_reset_requested',
        entityType: 'OrganizationInvitation',
        entityId: id,
      },
    });
    return { accepted: true };
  }

  private demoRateLimits = new Map<string, number[]>();

  private checkDemoRateLimit(ip: string) {
    const now = Date.now();
    const windowMs = 15 * 60 * 1000;
    const max = 5;
    const entries = (this.demoRateLimits.get(ip) || []).filter((ts) => now - ts < windowMs);
    if (entries.length >= max) throw new HttpException('Too many demo requests', HttpStatus.TOO_MANY_REQUESTS);
    entries.push(now);
    this.demoRateLimits.set(ip, entries);
  }

  async createDemoRequest(dto: any, ip?: string, userAgent?: string) {
    if (!dto?.name || !dto?.email || !dto?.company) throw new BadRequestException('Name, email and company are required');
    this.checkDemoRateLimit(ip || 'unknown');
    const request = await this.prisma.publicDemoRequest.create({
      data: { name: dto.name, email: dto.email, company: dto.company, phone: dto.phone, message: dto.message, ipAddress: ip, userAgent, status: PublicDemoRequestStatus.NEW },
    });
    await this.prisma.auditLog.create({
      data: { action: 'platform.demo_request.create', entityType: 'PublicDemoRequest', entityId: request.id, newValues: { name: dto.name, email: dto.email, company: dto.company } as Prisma.InputJsonValue },
    });
    return request;
  }

  async listDemoRequests(user: JwtPayload) {
    await this.assertAccess(user, 'platform.tenants.view');
    return this.prisma.publicDemoRequest.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async updateDemoRequestStatus(user: JwtPayload, id: string, status: string) {
    await this.assertAccess(user, 'platform.tenants.manage');
    const allowed = ['NEW', 'REVIEWED', 'CONVERTED', 'REJECTED'];
    if (!allowed.includes(status)) throw new BadRequestException('Invalid demo request status');
    const existing = await this.prisma.publicDemoRequest.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Demo request not found');
    const updated = await this.prisma.publicDemoRequest.update({ where: { id }, data: { status: status as PublicDemoRequestStatus } });
    await this.prisma.auditLog.create({
      data: { userId: user.sub, action: 'platform.demo_request.status.update', entityType: 'PublicDemoRequest', entityId: id, oldValues: { status: existing.status } as Prisma.InputJsonValue, newValues: { status: updated.status } as Prisma.InputJsonValue },
    });
    return updated;
  }

  async listPlans() {
    return this.prisma.subscriptionPlan.findMany({
      where: { key: { in: ['professional', 'enterprise'] } },
      orderBy: [{ tierRank: 'asc' }, { name: 'asc' }],
      include: {
        prices: { orderBy: [{ currency: 'asc' }, { billingInterval: 'asc' }, { version: 'desc' }] },
        product: { select: { slug: true, name: true, isActive: true } },
      },
    });
  }

  async listPublicPlans() {
    return this.prisma.subscriptionPlan.findMany({
      where: { key: { in: ['professional', 'enterprise'] }, isActive: true, product: { slug: 'hrm', isActive: true } },
      orderBy: [{ tierRank: 'asc' }, { name: 'asc' }],
      include: { prices: { where: { isActive: true, amountMinor: { gt: 0 }, currency: { in: ['INR', 'USD', 'AED', 'SAR'] }, billingInterval: { in: ['MONTHLY', 'YEARLY', 'SIX_MONTHLY'] } }, orderBy: [{ currency: 'asc' }, { billingInterval: 'asc' }, { version: 'desc' }] } },
    });
  }

  async createPlan(user: JwtPayload, dto: any) {
    await this.assertAccess(user, 'platform.plans.manage');
    const key = String(dto.key).trim().toLowerCase();
    if (!['professional', 'enterprise'].includes(key)) throw new BadRequestException('Only the Professional and Enterprise customer plans may be configured');
    const name = key === 'professional' ? 'Professional' : 'Enterprise';
    const existing = await this.prisma.subscriptionPlan.findUnique({ where: { key } });
    if (existing) throw new ConflictException('Subscription plan key already exists');
    const product = dto.productId
      ? await this.prisma.product.findFirst({ where: { id: dto.productId, isActive: true } })
      : await this.prisma.product.findFirst({ where: { slug: 'hrm', isActive: true } });
    if (!product || product.slug !== 'hrm') throw new BadRequestException('ACTIVE_HRM_PRODUCT_REQUIRED');
    const validatedEntitlements = dto.entitlements === undefined ? undefined : validatePlanEntitlements(dto.entitlements);
    const entitlements = validatedEntitlements && { ...(validatedEntitlements as Record<string, unknown>), attendanceLocationRequired: key === 'enterprise', ...(key === 'enterprise' ? { salesEnabled: false } : {}) } as Prisma.InputJsonValue;
    if (dto.isActive) assertSellablePlan(entitlements, 0);
    const plan = await this.prisma.subscriptionPlan.create({
      data: { key, name, description: dto.description, productId: product.id, isActive: false, tierRank: dto.tierRank ?? (key === 'professional' ? 1 : 2), entitlements },
    });
    await this.prisma.auditLog.create({
      data: { userId: user.sub, action: 'platform.plan.create', entityType: 'SubscriptionPlan', entityId: plan.id, newValues: { key: plan.key } as Prisma.InputJsonValue },
    });
    return plan;
  }

  async updatePlan(user: JwtPayload, id: string, dto: any) {
    await this.assertAccess(user, 'platform.plans.manage');
    const existing = await this.prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Subscription plan not found');
    const validatedEntitlements = dto.entitlements === undefined ? existing.entitlements : validatePlanEntitlements(dto.entitlements);
    const entitlements = validatedEntitlements && typeof validatedEntitlements === 'object' && !Array.isArray(validatedEntitlements)
      ? { ...(validatedEntitlements as Record<string, unknown>), attendanceLocationRequired: existing.key === 'enterprise' } as Prisma.InputJsonValue
      : validatedEntitlements;
    const nextActive = dto.isActive ?? existing.isActive;
    if (existing.key?.toLowerCase() === 'enterprise' && (entitlements as Record<string, unknown> | null)?.salesEnabled === true && !isPlan2SalesEnabled()) {
      throw new ForbiddenException('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    }
    if (nextActive) {
      if (!['professional', 'enterprise'].includes(existing.key.toLowerCase())) throw new BadRequestException('Only Professional and Enterprise can be active customer plans');
      const activePriceCount = await (this.prisma.planPrice as any).count({ where: { planId: id, isActive: true, amountMinor: { gt: 0 }, currency: { in: ['INR', 'USD', 'AED', 'SAR'] }, billingInterval: { in: ['YEARLY', 'SIX_MONTHLY'] }, pricingKind: 'BASE' } });
      assertSellablePlan(entitlements, activePriceCount);
    }
    const updated = await this.prisma.subscriptionPlan.update({
      where: { id },
      data: { name: dto.name ?? existing.name, description: dto.description ?? existing.description, tierRank: dto.tierRank ?? existing.tierRank, entitlements: entitlements === null ? Prisma.DbNull : entitlements, isActive: nextActive },
    });
    await this.prisma.auditLog.create({
      data: { userId: user.sub, action: 'platform.plan.update', entityType: 'SubscriptionPlan', entityId: id, oldValues: { name: existing.name, description: existing.description, tierRank: existing.tierRank, isActive: existing.isActive, entitlements: existing.entitlements ?? {} } as Prisma.InputJsonValue, newValues: { name: updated.name, description: updated.description, tierRank: updated.tierRank, isActive: updated.isActive, entitlements: updated.entitlements ?? {} } as Prisma.InputJsonValue },
    });
    return updated;
  }

  async getOrganizationSubscription(user: JwtPayload, organizationId: string) {
    await this.assertAccess(user, 'platform.tenants.view');
    const subscription = await this.prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true, price: true } });
    if (!subscription) throw new NotFoundException('Subscription not found');
    const [registeredUsers, activeEmployees, payments, events, redemptions] = await Promise.all([
      this.prisma.organizationMembership.count({ where: { organizationId, user: { deletedAt: null, platformRoleId: null } } }),
      this.prisma.employeeProfile.count({ where: { organizationId, deletedAt: null, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE'] } } }),
      this.prisma.commercePayment.findMany({ where: { order: { organizationId } }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, provider: true, providerPaymentId: true, status: true, amountMinor: true, currency: true, verifiedAt: true, createdAt: true } }),
      this.prisma.tenantSubscriptionEvent.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, action: true, oldValues: true, newValues: true, createdAt: true, actor: { select: { firstName: true, lastName: true } } } }),
      (this.prisma as any).subscriptionDiscountRedemption.findMany({ where: { order: { organizationId } }, orderBy: { createdAt: 'desc' }, take: 50, include: { discount: { select: { id: true, name: true, code: true, isFoundingOffer: true, discountType: true, value: true, currency: true } }, order: { select: { id: true, status: true, amountMinor: true, currency: true, discountCode: true, discountMinor: true } } } }),
    ]);
    const entitlements = subscription.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements)
      ? subscription.entitlements as Record<string, unknown>
      : subscription.plan.entitlements as Record<string, unknown>;
    const baseEmployeeCapacity = getConfiguredEmployeeLimit(entitlements) ?? 0;
    const purchasedAdditionalEmployeeCapacity = typeof entitlements.additionalEmployeeCapacity === 'number' && Number.isSafeInteger(entitlements.additionalEmployeeCapacity)
      ? entitlements.additionalEmployeeCapacity : 0;
    return {
      ...subscription,
      usage: {
        registeredUsers,
        activeEmployees,
        baseEmployeeCapacity,
        purchasedAdditionalEmployeeCapacity,
        totalEmployeeCapacity: baseEmployeeCapacity + purchasedAdditionalEmployeeCapacity,
      },
      payments,
      events,
      redemptions,
    };
  }

  async assignSubscription(user: JwtPayload, organizationId: string, dto: { planKey: string; priceId?: string; status?: 'TRIAL' | 'ACTIVE'; trialEndsAt?: string; billingCountry?: string; billingCurrency?: 'INR' | 'USD' | 'AED' | 'SAR'; employeeCount?: number; additionalEmployeeCapacity?: number }) {
    await this.assertAccess(user, 'platform.tenants.manage');
    const organization = await this.prisma.organization.findFirst({ where: { id: organizationId, deletedAt: null } });
    if (!organization) throw new NotFoundException('Organization not found');
    const plan = await this.prisma.subscriptionPlan.findFirst({ where: { key: dto.planKey, isActive: true } });
    if (!plan || !['professional', 'enterprise'].includes(plan.key.toLowerCase())) throw new NotFoundException('Professional or Enterprise subscription plan not found');
    if (!isCatalogPlanSalesEnabled(plan)) throw new ForbiddenException('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    const subscriptionModel = this.prisma.tenantSubscription as any;
    const prior = await subscriptionModel.findUnique({
      where: { organizationId },
      select: { billingCountry: true, billingCurrency: true, price: { select: { currency: true } } },
    });
    const organizationSettings = organization.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings)
      ? organization.settings as Record<string, unknown> : {};
    const billingSettings = organizationSettings.billing && typeof organizationSettings.billing === 'object' && !Array.isArray(organizationSettings.billing)
      ? organizationSettings.billing as Record<string, unknown> : {};
    const configuredCountry = typeof billingSettings.country === 'string' ? billingSettings.country.trim().toUpperCase() : null;
    const configuredCurrency = typeof billingSettings.currency === 'string' ? billingSettings.currency.trim().toUpperCase() : null;
    const persistedPriceCurrency = prior?.price?.currency ?? null;
    if (prior?.billingCurrency && persistedPriceCurrency && prior.billingCurrency !== persistedPriceCurrency) {
      throw new ConflictException('SUBSCRIPTION_BILLING_CURRENCY_DATA_MISMATCH');
    }
    const lockedCurrency = prior?.billingCurrency ?? persistedPriceCurrency;
    const countryFromCurrency: Record<string, string> = { INR: 'IN', SAR: 'SA', AED: 'AE' };
    const billingCountryValue = dto.billingCountry ?? prior?.billingCountry ?? configuredCountry ??
      (lockedCurrency ? countryFromCurrency[lockedCurrency] : null) ?? (prior ? null : 'IN');
    if (!billingCountryValue) throw new BadRequestException('LEGACY_SUBSCRIPTION_BILLING_COUNTRY_REQUIRES_ADMIN_RESOLUTION');
    const billingCountry = billingCountryValue.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(billingCountry)) throw new BadRequestException('INVALID_BILLING_COUNTRY');
    const suggestedCurrency = billingCountry === 'IN' ? 'INR' : billingCountry === 'SA' ? 'SAR' : billingCountry === 'AE' ? 'AED' : 'USD';
    const billingCurrency = lockedCurrency ?? dto.billingCurrency ?? configuredCurrency ?? suggestedCurrency;
    if (billingCurrency !== suggestedCurrency) throw new BadRequestException('BILLING_CURRENCY_MUST_MATCH_CONFIRMED_COUNTRY');
    if (prior && lockedCurrency && lockedCurrency !== billingCurrency) throw new ConflictException('SUBSCRIPTION_BILLING_CURRENCY_IS_LOCKED');
    if (prior?.billingCountry && prior.billingCountry !== billingCountry) throw new ConflictException('SUBSCRIPTION_BILLING_COUNTRY_IS_LOCKED');
    const status = dto.status ?? 'TRIAL';
    const priceModel = this.prisma.planPrice as any;
    const price = dto.priceId ? await priceModel.findFirst({ where: { id: dto.priceId, planId: plan.id, isActive: true, amountMinor: { gt: 0 }, currency: billingCurrency, pricingKind: 'BASE', billingInterval: { in: billingCurrency === 'INR' ? ['YEARLY', 'SIX_MONTHLY'] : ['YEARLY'] } } }) : null;
    if (dto.priceId && !price) throw new BadRequestException('Select an active base price in the locked currency and a supported billing cycle');
    if (status === 'ACTIVE' && !price) throw new BadRequestException('Select an active base price before activating a subscription');
    if (price?.billingInterval === 'SIX_MONTHLY' && billingCurrency !== 'INR') throw new BadRequestException('INTERNATIONAL_BILLING_IS_ANNUAL_ONLY');
    const employeeCount = await this.planEntitlementService.countBillableEmployees(this.prisma, organizationId);
    if (dto.employeeCount !== undefined && dto.employeeCount !== employeeCount) throw new ConflictException('EMPLOYEE_COUNT_CHANGED_REFRESH_ASSIGNMENT');
    if (status === 'ACTIVE') {
      const registeredUsers = await this.planEntitlementService.countBillableUsers(this.prisma, organizationId);
      const limit = getConfiguredUserLimit(plan.entitlements);
      if (limit !== null && registeredUsers > limit) throw new BadRequestException('Workspace registered-user count exceeds the selected plan limit');
      const employeeLimit = getConfiguredEmployeeLimit(plan.entitlements);
      const extra = dto.additionalEmployeeCapacity ?? 0;
      if (employeeLimit !== null && employeeCount > employeeLimit + extra) throw new BadRequestException('Workspace employees exceed base plan plus purchased add-on capacity');
    }
    const extraCapacity = dto.additionalEmployeeCapacity ?? 0;
    if (!Number.isSafeInteger(extraCapacity) || extraCapacity < 0) throw new BadRequestException('INVALID_ADDITIONAL_EMPLOYEE_CAPACITY');
    const addOnPrice = extraCapacity > 0 && price ? await priceModel.findFirst({ where: { planId: plan.id, isActive: true, currency: billingCurrency, billingInterval: price.billingInterval, pricingKind: 'ADD_ON' }, orderBy: { version: 'desc' } }) : null;
    if (extraCapacity > 0 && (!addOnPrice || addOnPrice.amountMinor <= 0)) throw new BadRequestException('ADD_ON_PRICE_NOT_CONFIGURED_FOR_SELECTED_PLAN_CURRENCY_AND_CYCLE');
    const months = price?.billingInterval === 'YEARLY' ? 12 : price?.billingInterval === 'SIX_MONTHLY' ? 6 : 1;
    const addOnTermMinor = BigInt(addOnPrice?.amountMinor ?? 0) * BigInt(extraCapacity) * BigInt(months);
    if (addOnTermMinor > BigInt(Number.MAX_SAFE_INTEGER)) throw new BadRequestException('SUBSCRIPTION_AMOUNT_EXCEEDS_SAFE_INTEGER');
    const pricingBreakdown = price
      ? calculateBillingBreakdownMinor(Number(addOnTermMinor), price.amountMinor, employeeCount, price.billingInterval as 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY', getPricingRules(plan.entitlements, billingCurrency))
      : null;
    const totalMinor = BigInt(pricingBreakdown?.totalMinor ?? 0);
    let trialEndsAt = dto.trialEndsAt ? new Date(dto.trialEndsAt) : null;
    if (status === 'TRIAL' && !trialEndsAt) {
      trialEndsAt = new Date();
      trialEndsAt.setDate(trialEndsAt.getDate() + 14);
    }
    if (trialEndsAt && Number.isNaN(trialEndsAt.getTime())) throw new BadRequestException('INVALID_TRIAL_END_DATE');
    if (status === 'TRIAL' && trialEndsAt && trialEndsAt <= new Date()) throw new BadRequestException('Trial end date must be in the future');
    if (status === 'ACTIVE' && dto.trialEndsAt) throw new BadRequestException('An active subscription cannot have a trial end date');

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: { select: { key: true } } } });
      const source = plan.entitlements && typeof plan.entitlements === 'object' && !Array.isArray(plan.entitlements) ? plan.entitlements as Record<string, unknown> : {};
      const entitlements = { ...source, additionalEmployeeCapacity: extraCapacity, subscriptionBilling: { billingCountry, billingCurrency, employeeCountAtPurchase: employeeCount, billableEmployeesAtPurchase: pricingBreakdown?.billableEmployees ?? Math.max(10, employeeCount), amountMinor: Number(totalMinor), billingCycle: price?.billingInterval ?? null, pricingBreakdown } } as Prisma.InputJsonValue;
      const model = tx.tenantSubscription as any;
      const subscription = await model.upsert({
        where: { organizationId },
        update: { planId: plan.id, priceId: price?.id ?? null, status, trialEndsAt: status === 'TRIAL' ? trialEndsAt : null, entitlements, billingCountry, billingCurrency },
        create: { organizationId, planId: plan.id, priceId: price?.id ?? null, status, startsAt: new Date(), trialEndsAt: status === 'TRIAL' ? trialEndsAt : null, entitlements, billingCountry, billingCurrency },
        include: { plan: true, price: true },
      });
      await tx.auditLog.create({ data: { userId: user.sub, organizationId, action: existing ? 'platform.subscription.change' : 'platform.subscription.assign', entityType: 'TenantSubscription', entityId: subscription.id, oldValues: existing ? { planKey: existing.plan.key, status: existing.status } : undefined, newValues: { planKey: plan.key, priceId: subscription.priceId, billingInterval: price?.billingInterval ?? null, billingCountry, billingCurrency, additionalEmployeeCapacity: extraCapacity, amountMinor: Number(totalMinor), status: subscription.status } } });
      return subscription;
    });
  }

  async updateSubscriptionStatus(user: JwtPayload, organizationId: string, status: string) {
    await this.assertAccess(user, 'platform.tenants.manage');
    const allowed = Object.values(SubscriptionStatus);
    if (!allowed.includes(status as SubscriptionStatus)) throw new BadRequestException('Invalid subscription status');
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true, price: true } });
      if (!existing) throw new NotFoundException('Subscription not found');
      if (status === SubscriptionStatus.ACTIVE && !isCatalogPlanSalesEnabled(existing.plan)) throw new ForbiddenException('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
      if (status === SubscriptionStatus.ACTIVE) {
        if (!existing.price || existing.price.amountMinor <= 0 || existing.price.currency !== 'INR' || !['MONTHLY', 'YEARLY', 'SIX_MONTHLY'].includes(existing.price.billingInterval)) {
          throw new BadRequestException('A valid INR yearly or six-monthly plan price is required before activating this subscription.');
        }
        if (existing.endsAt && existing.endsAt <= new Date()) {
          throw new BadRequestException('This subscription has reached its renewal date. Complete a verified renewal before activating it.');
        }
        const entitlements = existing.entitlements ?? existing.plan.entitlements;
        const registeredUsers = await this.planEntitlementService.countBillableUsers(tx, organizationId);
        const userLimit = getConfiguredUserLimit(entitlements);
        if (userLimit !== null && registeredUsers > userLimit) throw new BadRequestException(`Cannot activate ${existing.plan.name}: this workspace has ${registeredUsers} registered users and the plan allows ${userLimit}.`);
        const employeeCount = await this.planEntitlementService.countBillableEmployees(tx, organizationId);
        const employeeLimit = getConfiguredEmployeeLimit(entitlements);
        if (employeeLimit !== null && employeeCount > employeeLimit) throw new BadRequestException(`Cannot activate ${existing.plan.name}: this workspace has ${employeeCount} employees and the plan allows ${employeeLimit}.`);
      }
      const updated = await tx.tenantSubscription.update({ where: { organizationId }, data: { status: status as SubscriptionStatus } });
      await tx.auditLog.create({
        data: { userId: user.sub, organizationId, action: 'platform.subscription.status.update', entityType: 'TenantSubscription', entityId: updated.id, oldValues: { status: existing.status } as Prisma.InputJsonValue, newValues: { status: updated.status } as Prisma.InputJsonValue },
      });
      return updated;
    });
  }

  async getPlatformMe(user: JwtPayload) {
    if (!user.sub || user.orgId !== null) throw new ForbiddenException('Insufficient permissions');
    const dbUser = await this.prisma.user.findUnique({
      where: { id: user.sub },
      include: { platformRole: { include: { permissions: { include: { permission: true } } } } },
    });
    if (!dbUser?.isActive || !dbUser.platformRole || dbUser.platformRole.scope !== 'PLATFORM') {
      throw new ForbiddenException('Insufficient permissions');
    }
    return {
      id: dbUser.id,
      email: dbUser.email,
      firstName: dbUser.firstName,
      lastName: dbUser.lastName,
      platformPermissions: dbUser.platformRole!.permissions.map((rp) => rp.permission.key),
    };
  }

  async getOverview(user: JwtPayload) {
    await this.assertAccess(user, 'platform.tenants.view');
    const now = new Date();
    const expiringBefore = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const trendFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
    const [
      totalOrganizations,
      activeOrganizations,
      suspendedOrganizations,
      totalUsers,
      totalEmployees,
      activeSubscriptions,
      trialSubscriptions,
      expiredSubscriptions,
      expiringSubscriptions,
      availablePlans,
      pendingPayments,
      successfulPayments,
      failedPayments,
      verifiedRevenue,
      planGroups,
      recentOrganizations,
      recentSubscriptions,
      recentPayments,
      recentActivities,
      monthlyMetrics,
    ] = await Promise.all([
      this.prisma.organization.count(),
      this.prisma.organization.count({ where: { status: 'ACTIVE' } }),
      this.prisma.organization.count({ where: { status: 'SUSPENDED' } }),
      this.prisma.user.count({ where: { deletedAt: null } }),
      this.prisma.employeeProfile.count({ where: { deletedAt: null } }),
      this.prisma.tenantSubscription.count({ where: { status: 'ACTIVE' } }),
      this.prisma.tenantSubscription.count({ where: { status: 'TRIAL' } }),
      this.prisma.tenantSubscription.count({ where: { status: { in: ['TRIAL', 'ACTIVE'] }, OR: [{ endsAt: { lt: now } }, { trialEndsAt: { lt: now } }] } }),
      this.prisma.tenantSubscription.count({ where: { status: { in: ['TRIAL', 'ACTIVE'] }, OR: [{ endsAt: { gte: now, lte: expiringBefore } }, { trialEndsAt: { gte: now, lte: expiringBefore } }] } }),
      this.prisma.subscriptionPlan.count({ where: { isActive: true } }),
      this.prisma.commercePayment.count({ where: { status: { in: ['CREATED', 'PENDING'] } } }),
      this.prisma.commercePayment.count({ where: { status: 'SUCCEEDED', verifiedAt: { not: null }, provider: { notIn: ['sandbox', 'demo'] } } }),
      this.prisma.commercePayment.count({ where: { status: 'FAILED' } }),
      this.prisma.commercePayment.aggregate({ where: { status: 'SUCCEEDED', verifiedAt: { not: null }, provider: { notIn: ['sandbox', 'demo'] }, currency: 'INR' }, _sum: { amountMinor: true } }),
      this.prisma.tenantSubscription.groupBy({ by: ['planId'], _count: { _all: true } }),
      this.prisma.organization.findMany({ orderBy: { createdAt: 'desc' }, take: 5, include: { _count: { select: { memberships: true, employeeProfiles: true } } } }),
      this.prisma.tenantSubscription.findMany({ orderBy: { updatedAt: 'desc' }, take: 5, include: { organization: { select: { id: true, name: true } }, plan: { select: { key: true, name: true } }, price: { select: { billingInterval: true, amountMinor: true, currency: true } } } }),
      this.prisma.commercePayment.findMany({ orderBy: { createdAt: 'desc' }, take: 5, include: { order: { select: { organizationName: true, ownerEmail: true, planSnapshot: true } } } }),
      this.prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 10 }),
      this.prisma.$queryRaw<Array<{ month: string; organizations: number; subscriptions: number; users: number; verifiedPayments: number; revenueMinor: bigint }>>(Prisma.sql`
        WITH months AS (
          SELECT generate_series(date_trunc('month', ${trendFrom}::timestamptz), date_trunc('month', ${now}::timestamptz), interval '1 month') AS month
        ), orgs AS (
          SELECT date_trunc('month', "createdAt") AS month, COUNT(*)::int AS value FROM "Organization" WHERE "createdAt" >= ${trendFrom} GROUP BY 1
        ), subscriptions AS (
          SELECT date_trunc('month', "createdAt") AS month, COUNT(*)::int AS value FROM "TenantSubscription" WHERE "createdAt" >= ${trendFrom} GROUP BY 1
        ), users AS (
          SELECT date_trunc('month', "createdAt") AS month, COUNT(*)::int AS value FROM "User" WHERE "createdAt" >= ${trendFrom} AND "deletedAt" IS NULL GROUP BY 1
        ), payments AS (
          SELECT date_trunc('month', "verifiedAt") AS month, COUNT(*)::int AS value, COALESCE(SUM("amountMinor"), 0)::bigint AS amount
          FROM "CommercePayment" WHERE "verifiedAt" >= ${trendFrom} AND "status" = 'SUCCEEDED' AND "provider" NOT IN ('sandbox', 'demo') AND "currency" = 'INR' GROUP BY 1
        )
        SELECT to_char(m.month, 'YYYY-MM') AS month,
          COALESCE(o.value, 0)::int AS organizations,
          COALESCE(s.value, 0)::int AS subscriptions,
          COALESCE(u.value, 0)::int AS users,
          COALESCE(p.value, 0)::int AS "verifiedPayments",
          COALESCE(p.amount, 0)::bigint AS "revenueMinor"
        FROM months m LEFT JOIN orgs o USING (month) LEFT JOIN subscriptions s USING (month)
          LEFT JOIN users u USING (month) LEFT JOIN payments p USING (month)
        ORDER BY m.month`),
    ]);

    const planIds = planGroups.map((group) => group.planId);
    const planNames = planIds.length
      ? await this.prisma.subscriptionPlan.findMany({ where: { id: { in: planIds } }, select: { id: true, name: true, key: true } })
      : [];
    const planNameById = new Map(planNames.map((plan) => [plan.id, plan]));

    return {
      totalOrganizations,
      activeOrganizations,
      suspendedOrganizations,
      totalUsers,
      totalEmployees,
      activeSubscriptions,
      trialSubscriptions,
      expiredSubscriptions,
      expiringSubscriptions,
      availablePlans,
      pendingPayments,
      successfulPayments,
      failedPayments,
      verifiedRevenueMinor: verifiedRevenue._sum.amountMinor ?? 0,
      systemStatus: await this.getSafeSystemStatus(),
      planDistribution: planGroups.map((group) => ({ ...(planNameById.get(group.planId) ?? { key: group.planId, name: 'Unknown plan' }), count: group._count._all })),
      recentOrganizations,
      recentSubscriptions,
      recentPayments,
      recentActivities,
      monthlyMetrics: monthlyMetrics.map((item) => ({ ...item, revenueMinor: Number(item.revenueMinor) })),
    };
  }

  private async getSafeSystemStatus() {
    const smtpHost = process.env.SMTP_HOST?.trim();
    const smtpPort = Number(process.env.SMTP_PORT);
    const smtpSender = process.env.SMTP_FROM_EMAIL?.trim();
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPassword = process.env.SMTP_PASSWORD;
    const smtpSecure = ['true', '1'].includes((process.env.SMTP_SECURE ?? 'false').toLowerCase());
    const smtpConfigured = Boolean(
      smtpHost &&
      Number.isInteger(smtpPort) &&
      smtpPort >= 1 &&
      smtpPort <= 65535 &&
      smtpPort !== 25 &&
      smtpSender &&
      smtpUser &&
      smtpPassword &&
      (smtpPort !== 465 || smtpSecure) &&
      (smtpPort !== 587 || !smtpSecure),
    );
    const validCallback = (value: string | undefined) => {
      try {
        const url = new URL(value ?? '');
        return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
      } catch {
        return false;
      }
    };
    const payuConfigured =
      process.env.PAYMENT_PROVIDER_MODE === 'payu' &&
      Boolean(
        process.env.PAYU_MERCHANT_KEY?.trim() &&
        process.env.PAYU_MERCHANT_SALT &&
        process.env.PUBLIC_APP_URL &&
        validCallback(process.env.PAYU_SUCCESS_URL) &&
        validCallback(process.env.PAYU_FAILURE_URL),
      );
    return {
      smtpEmail: smtpConfigured ? 'ACTIVE' : 'BLOCKED',
      payuGateway: payuConfigured ? 'CONFIGURED' : 'NOT_CONFIGURED',
    };
  }

  async listAuditLogs(user: JwtPayload, query: any) {
    await this.assertAccess(user, 'platform.tenants.view');
    const page = Math.max(1, Number(query?.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query?.pageSize) || 20));
    const skip = (page - 1) * pageSize;
    const where: any = {};
    if (query?.organizationId) where.organizationId = query.organizationId;
    if (query?.action) where.action = { contains: query.action, mode: 'insensitive' };
    if (query?.entityType) where.entityType = { contains: query.entityType, mode: 'insensitive' };
    if (query?.search) {
      where.OR = [
        { action: { contains: query.search, mode: 'insensitive' } },
        { entityType: { contains: query.search, mode: 'insensitive' } },
        { entityId: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const [data, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: {
          user: { select: { email: true, firstName: true, lastName: true } },
          organization: { select: { name: true, slug: true } },
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return {
      data: data.map((row: any) => ({
        id: row.id,
        userId: row.userId,
        organizationId: row.organizationId,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        createdAt: row.createdAt,
        ipAddress: row.ipAddress,
        user: row.user,
        organization: row.organization,
        metadata: this.sanitizeAuditPayload({ oldValues: row.oldValues, newValues: row.newValues }),
      })),
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
  }

  private sanitizeAuditPayload(value: unknown): unknown {
    const blocked = /password|secret|token|credential|authorization|salt|hash/i;
    const walk = (input: unknown, depth = 0): unknown => {
      if (depth > 8) return '[depth limited]';
      if (Array.isArray(input)) return input.slice(0, 200).map((item) => walk(item, depth + 1));
      if (input && typeof input === 'object') {
        return Object.fromEntries(
          Object.entries(input as Record<string, unknown>)
            .slice(0, 200)
            .map(([key, item]) => [key, blocked.test(key) ? '[redacted]' : walk(item, depth + 1)]),
        );
      }
      if (typeof input === 'string' && input.length > 4000) return `${input.slice(0, 4000)}… [truncated]`;
      return input;
    };
    return walk(value);
  }

  async listPlatformRoles(user: JwtPayload) {
    await this.assertAccess(user, 'platform.users.view');
    return this.prisma.role.findMany({ where: { scope: 'PLATFORM', organizationId: null }, orderBy: { name: 'asc' }, include: { permissions: { include: { permission: true } } } });
  }

  private platformUserSelect() {
    return {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      phone: true,
      avatarUrl: true,
      timeZone: true,
      locale: true,
      isActive: true,
      lastLoginAt: true,
      createdAt: true,
      updatedAt: true,
      platformRoleId: true,
      platformRole: { select: { id: true, key: true, name: true, scope: true } },
    };
  }

  async listPlatformUsers(user: JwtPayload, query: any) {
    await this.assertAccess(user, 'platform.users.view');
    const page = Math.max(1, Number(query?.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query?.pageSize) || 20));
    const skip = (page - 1) * pageSize;
    const where: any = { platformRoleId: { not: null }, platformRole: { scope: 'PLATFORM' } };
    if (query?.search) {
      where.OR = [
        { email: { contains: query.search, mode: 'insensitive' } },
        { firstName: { contains: query.search, mode: 'insensitive' } },
        { lastName: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const [data, total] = await Promise.all([
      this.prisma.user.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: pageSize, select: this.platformUserSelect() }),
      this.prisma.user.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  async getPlatformUser(user: JwtPayload, id: string) {
    await this.assertAccess(user, 'platform.users.view');
    const dbUser = await this.prisma.user.findFirst({ where: { id, platformRoleId: { not: null }, platformRole: { scope: 'PLATFORM' } }, select: this.platformUserSelect() });
    if (!dbUser) throw new NotFoundException('Platform user not found');
    return dbUser;
  }

  async updatePlatformUser(user: JwtPayload, id: string, dto: any) {
    await this.assertAccess(user, 'platform.users.manage');
    const existing = await this.prisma.user.findFirst({ where: { id, platformRoleId: { not: null }, platformRole: { scope: 'PLATFORM' } } });
    if (!existing) throw new NotFoundException('Platform user not found');

    const data: any = {};
    if (dto.firstName !== undefined) data.firstName = dto.firstName;
    if (dto.lastName !== undefined) data.lastName = dto.lastName;
    if (dto.phone !== undefined) data.phone = dto.phone;
    if (dto.avatarUrl !== undefined) data.avatarUrl = dto.avatarUrl;
    if (dto.timeZone !== undefined) data.timeZone = dto.timeZone;
    if (dto.locale !== undefined) data.locale = dto.locale;

    if (dto.platformRoleId !== undefined) {
      const role = await this.prisma.role.findUnique({ where: { id: dto.platformRoleId } });
      if (!role || role.scope !== 'PLATFORM' || role.organizationId !== null) throw new BadRequestException('Invalid platform role');
      data.platformRoleId = dto.platformRoleId;
    }

    const updated = await this.prisma.user.update({ where: { id }, data, select: this.platformUserSelect() });

    await this.prisma.auditLog.create({
      data: {
        userId: user.sub,
        action: 'platform.user.update',
        entityType: 'User',
        entityId: id,
        oldValues: { firstName: existing.firstName, lastName: existing.lastName, platformRoleId: existing.platformRoleId } as Prisma.InputJsonValue,
        newValues: { firstName: updated.firstName, lastName: updated.lastName, platformRoleId: updated.platformRoleId } as Prisma.InputJsonValue,
      },
    });

    return updated;
  }

  async updatePlatformUserStatus(user: JwtPayload, id: string, isActive: boolean) {
    await this.assertAccess(user, 'platform.users.manage');
    if (id === user.sub && !isActive) throw new BadRequestException('You cannot deactivate your own platform account');

    const existing = await this.prisma.user.findFirst({ where: { id, platformRoleId: { not: null }, platformRole: { scope: 'PLATFORM' } } });
    if (!existing) throw new NotFoundException('Platform user not found');

    if (!isActive && existing.isActive) {
      const activeCount = await this.prisma.user.count({ where: { isActive: true, platformRoleId: { not: null }, platformRole: { scope: 'PLATFORM' } } });
      if (activeCount <= 1) throw new BadRequestException('Cannot deactivate the last active platform administrator');
    }

    const updated = await this.prisma.user.update({ where: { id }, data: { isActive }, select: this.platformUserSelect() });

    await this.prisma.auditLog.create({
      data: {
        userId: user.sub,
        action: isActive ? 'platform.user.activate' : 'platform.user.deactivate',
        entityType: 'User',
        entityId: id,
        oldValues: { isActive: existing.isActive } as Prisma.InputJsonValue,
        newValues: { isActive: updated.isActive } as Prisma.InputJsonValue,
      },
    });

    return updated;
  }

  async resetPlatformUserPassword(user: JwtPayload, id: string) {
    await this.assertAccess(user, 'platform.users.manage');
    const target = await this.prisma.user.findFirst({
      where: {
        id,
        platformRoleId: { not: null },
        platformRole: { scope: 'PLATFORM' },
        isActive: true,
        deletedAt: null,
      },
      select: { id: true, email: true },
    });
    if (!target) throw new NotFoundException('Active platform user not found');
    await this.auth.requestPasswordReset(target.email);
    await this.prisma.auditLog.create({
      data: {
        userId: user.sub,
        action: 'platform.user.password_reset_requested',
        entityType: 'User',
        entityId: target.id,
        newValues: { targetEmail: target.email, method: 'time_limited_email_token' } as Prisma.InputJsonValue,
      },
    });
    return { accepted: true };
  }

  private platformInvitationRateLimits = new Map<string, number[]>();

  private checkPlatformInvitationRateLimit(key: string, max: number) {
    const now = Date.now();
    const windowMs = 15 * 60 * 1000;
    const entries = (this.platformInvitationRateLimits.get(key) || []).filter((ts) => now - ts < windowMs);
    if (entries.length >= max) throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    entries.push(now);
    this.platformInvitationRateLimits.set(key, entries);
  }

  async listPlatformInvitations(user: JwtPayload, query: any) {
    await this.assertAccess(user, 'platform.users.view');
    const page = Math.max(1, Number(query?.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query?.pageSize) || 20));
    const skip = (page - 1) * pageSize;
    const where: any = {};
    if (query?.email) where.email = { contains: String(query.email).toLowerCase(), mode: 'insensitive' };
    if (query?.status) where.status = query.status;
    const [data, total] = await Promise.all([
      this.prisma.platformInvitation.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: { platformRole: { select: { id: true, key: true, name: true } }, invitedBy: { select: { id: true, email: true, firstName: true, lastName: true } } },
      }),
      this.prisma.platformInvitation.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  async createPlatformInvitation(user: JwtPayload, dto: any) {
    await this.assertAccess(user, 'platform.users.manage');
    if (process.env.NODE_ENV === 'production') {
      throw new BadRequestException('Platform invitation email delivery is not configured');
    }

    const email = String(dto.email || '').trim().toLowerCase();
    if (!email) throw new BadRequestException('Email is required');

    const role = await this.prisma.role.findUnique({ where: { id: dto.platformRoleId } });
    if (!role || role.scope !== 'PLATFORM' || role.organizationId !== null) throw new BadRequestException('Invalid platform role');

    const existingPending = await this.prisma.platformInvitation.findFirst({
      where: { email, status: 'PENDING', expiresAt: { gt: new Date() } },
    });
    if (existingPending) throw new ConflictException('A pending platform invitation already exists for this email');

    const rawToken = randomTokenBase64Url();
    const tokenHash = sha256(rawToken);
    const expiresInDays = dto.expiresInDays || 7;
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

    const invitation = await this.prisma.platformInvitation.create({
      data: {
        email,
        platformRoleId: role.id,
        tokenHash,
        expiresAt,
        invitedById: user.sub,
        status: 'PENDING',
      },
      include: { platformRole: { select: { id: true, key: true, name: true } } },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.sub,
        action: 'platform.invitation.create',
        entityType: 'PlatformInvitation',
        entityId: invitation.id,
        newValues: { email, platformRoleId: role.id } as Prisma.InputJsonValue,
      },
    });

    return { invitation, invitationToken: rawToken };
  }

  async revokePlatformInvitation(user: JwtPayload, id: string, reason?: string) {
    await this.assertAccess(user, 'platform.users.manage');
    const invitation = await this.prisma.platformInvitation.findUnique({ where: { id } });
    if (!invitation) throw new NotFoundException('Platform invitation not found');
    if (invitation.status !== 'PENDING') throw new BadRequestException('Only pending invitations can be revoked');

    const updated = await this.prisma.platformInvitation.update({
      where: { id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.sub,
        action: 'platform.invitation.revoke',
        entityType: 'PlatformInvitation',
        entityId: id,
        newValues: { reason: reason || null } as Prisma.InputJsonValue,
      },
    });

    return updated;
  }

  async validatePlatformInvitation(token: string) {
    this.checkPlatformInvitationRateLimit('validate:' + (token ? token.slice(0, 8) : 'unknown'), 20);
    const tokenHash = sha256(token);
    const invitation = await this.prisma.platformInvitation.findUnique({
      where: { tokenHash },
      include: { platformRole: { select: { id: true, key: true, name: true, scope: true } } },
    });
    if (!invitation) throw new BadRequestException('Invalid invitation');
    if (invitation.status !== 'PENDING') throw new BadRequestException('Invitation is no longer valid');
    if (invitation.revokedAt) throw new BadRequestException('Invitation has been revoked');
    if (invitation.expiresAt < new Date()) {
      await this.prisma.platformInvitation.update({ where: { id: invitation.id }, data: { status: 'EXPIRED' } }).catch(() => undefined);
      throw new BadRequestException('Invitation has expired');
    }
    if (!invitation.platformRole || invitation.platformRole.scope !== 'PLATFORM') throw new BadRequestException('Invalid invitation role');

    return {
      email: invitation.email,
      role: { id: invitation.platformRole.id, key: invitation.platformRole.key, name: invitation.platformRole.name },
      expiresAt: invitation.expiresAt,
    };
  }

  async listPublicDemoRequests(user: JwtPayload, status?: string) {
    await this.assertAccess(user, 'platform.tenants.view');
    const search: any = {};
    if (status) search.status = status;
    return this.prisma.publicDemoRequest.findMany({ where: search, orderBy: { createdAt: 'desc' } });
  }

  async getPublicDemoRequest(user: JwtPayload, id: string) {
    await this.assertAccess(user, 'platform.tenants.view');
    const request = await this.prisma.publicDemoRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Demo request not found');
    return request;
  }

  async updatePublicDemoRequestStatus(user: JwtPayload, id: string, status: string) {
    await this.assertAccess(user, 'platform.tenants.manage');
    const validStatuses: PublicDemoRequestStatus[] = ['NEW', 'REVIEWED', 'CONVERTED', 'REJECTED'];
    if (!(validStatuses as string[]).includes(status)) throw new BadRequestException('Invalid status');
    return this.prisma.publicDemoRequest.update({ where: { id }, data: { status: status as PublicDemoRequestStatus } });
  }

  // ---- Subscription Management ----
  async listSubscriptions(user: JwtPayload, organizationId?: string) {
    await this.assertAccess(user, 'platform.tenants.view');
    const search: any = {};
    if (organizationId) search.organizationId = organizationId;
    return this.prisma.tenantSubscription.findMany({ where: search, include: { plan: true, organization: true }, orderBy: { startsAt: 'desc' } });
  }

  async getSubscription(user: JwtPayload, organizationId: string) {
    await this.assertAccess(user, 'platform.tenants.view');
    const subscription = await this.prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true } });
    if (!subscription) throw new NotFoundException('Subscription not found');
    return subscription;
  }

  async listPlansAdmin(user: JwtPayload) {
    await this.assertAccess(user, 'platform.plans.manage');
    return this.prisma.subscriptionPlan.findMany({ orderBy: { key: 'asc' } });
  }

  async createPlanAdmin(user: JwtPayload, dto: { key: string; name: string; description?: string; isActive?: boolean }) {
    await this.assertAccess(user, 'platform.plans.manage');
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { key: dto.key } });
    if (plan) throw new ConflictException('Plan already exists');
    return this.prisma.subscriptionPlan.create({
      data: { key: dto.key, name: dto.name, description: dto.description, isActive: dto.isActive ?? true },
    });
  }

  async updatePlanAdmin(user: JwtPayload, dto: { key: string; name?: string; description?: string; isActive?: boolean }) {
    await this.assertAccess(user, 'platform.plans.manage');
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { key: dto.key } });
    if (!plan) throw new NotFoundException('Plan not found');
    return this.prisma.subscriptionPlan.update({ where: { key: dto.key }, data: { name: dto.name, description: dto.description, isActive: dto.isActive } });
  }

  // ---- Employee Usage Overview ----
  async listOrganizationEmployees(user: JwtPayload, organizationId: string, status?: string) {
    await this.assertAccess(user, 'platform.tenants.view');
    const where: any = { organizationId };
    if (status) where.employmentStatus = status;
    return this.prisma.employeeProfile.findMany({ where, include: { user: true }, orderBy: { createdAt: 'desc' } });
  }

  async getOrganizationUsage(user: JwtPayload, organizationId: string) {
    await this.assertAccess(user, 'platform.tenants.view');

    const [employeeCount, subscription] = await Promise.all([
      this.planEntitlementService.countBillableEmployees(this.prisma, organizationId),
      this.prisma.tenantSubscription.findUnique({
        where: { organizationId },
        include: { plan: true },
      }),
    ]);

    if (!subscription) {
      return {
        employeeCount,
        planKey: null,
        planName: null,
        employeeLimit: null,
        isWithinLimit: false,
        trialDaysRemaining: null,
        isActive: false,
      };
    }

    const entitlement = await this.planEntitlementService.getPlanEntitlement(subscription.plan.key);
    const limit = entitlement?.employeeLimit ?? null;
    const isWithinLimit = !!entitlement && entitlement.isActive &&
      (limit === null || employeeCount <= limit);

    const trialDaysRemaining =
      subscription.status === SubscriptionStatus.TRIAL && subscription.trialEndsAt
        ? Math.max(0, Math.ceil(
            (subscription.trialEndsAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24),
          ))
        : null;

    return {
      employeeCount,
      planKey: subscription.plan.key,
      planName: subscription.plan.name,
      employeeLimit: limit,
      isWithinLimit,
      trialDaysRemaining,
      isActive: subscription.status === SubscriptionStatus.ACTIVE,
    };
  }

  // ---- Global Settings ----
  async getGlobalSettings(user: JwtPayload) {
    await this.assertAccess(user, 'platform.settings.view');
    // Return default settings - in production, these would be stored in a settings table
    return {
      companyName: 'People Pilot',
      supportEmail: 'support@myhrm.com',
      maintenanceMode: false,
      logoUrl: null,
    };
  }

  async updateGlobalSettings(user: JwtPayload, dto: { companyName?: string; supportEmail?: string; maintenanceMode?: boolean; logoUrl?: string }) {
    await this.assertAccess(user, 'platform.settings.manage');
    // In production, update a settings table
    return this.getGlobalSettings(user);
  }

  async acceptPlatformInvitation(dto: { token: string; password: string; confirmPassword: string; firstName?: string; lastName?: string }) {
    this.checkPlatformInvitationRateLimit('accept:' + (dto.token ? String(dto.token).slice(0, 8) : 'unknown'), 10);
    if (dto.password !== dto.confirmPassword) throw new BadRequestException('Passwords do not match');

    const tokenHash = sha256(dto.token);
    const invitation = await this.prisma.platformInvitation.findUnique({
      where: { tokenHash },
      include: { platformRole: true },
    });
    if (!invitation) throw new BadRequestException('Invalid invitation');
    if (invitation.status !== 'PENDING') throw new BadRequestException('Invitation is no longer valid');
    if (invitation.revokedAt) throw new BadRequestException('Invitation has been revoked');
    if (invitation.expiresAt < new Date()) {
      await this.prisma.platformInvitation.update({ where: { id: invitation.id }, data: { status: 'EXPIRED' } }).catch(() => undefined);
      throw new BadRequestException('Invitation has expired');
    }
    if (!invitation.platformRole || invitation.platformRole.scope !== 'PLATFORM') throw new BadRequestException('Invalid invitation role');

    const result = await this.prisma.$transaction(async (tx: any) => {
      const existingUser = await tx.user.findUnique({ where: { email: invitation.email } });
      if (existingUser) throw new ConflictException('An account with this email already exists');

      const user = await tx.user.create({
        data: {
          email: invitation.email,
          passwordHash: hashPassword(dto.password),
          firstName: dto.firstName || 'Platform',
          lastName: dto.lastName || 'Administrator',
          isActive: true,
          platformRoleId: invitation.platformRoleId,
        },
      });

      const updated = await tx.platformInvitation.updateMany({
        where: { id: invitation.id, status: 'PENDING', redeemedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { status: 'REDEEMED', redeemedAt: new Date() },
      });
      if (updated.count !== 1) throw new ConflictException('Invitation has already been used');

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'platform.invitation.accept',
          entityType: 'PlatformInvitation',
          entityId: invitation.id,
          newValues: { email: invitation.email } as Prisma.InputJsonValue,
        },
      });

      return user;
    });

    return { id: result.id, email: result.email };
  }
}

