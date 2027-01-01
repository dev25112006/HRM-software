import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CommerceOrderStatus, Prisma, ProvisioningStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { randomTokenBase64Url, sha256 } from '../auth/crypto';

@Injectable()
export class ProvisioningService {
  constructor(private readonly prisma: PrismaService) {}

  async createManualWorkspace(actorId: string, dto: { organizationName: string; organizationEmail?: string; slug: string; adminFullName: string; adminEmail: string; planId: string; status: 'TRIAL' | 'ACTIVE' | 'SUSPENDED'; trialDays?: number; reason: string; billingInterval?: 'MONTHLY' | 'YEARLY' }) {
    const name = dto.organizationName.trim();
    const slug = dto.slug.trim().toLowerCase();
    const adminEmail = dto.adminEmail.trim().toLowerCase();
    const organizationEmail = dto.organizationEmail?.trim().toLowerCase() || null;
    if (name.length < 2 || dto.adminFullName.trim().length < 2 || dto.reason.trim().length < 3) throw new BadRequestException('WORKSPACE_NAME_ADMIN_NAME_AND_REASON_ARE_REQUIRED');
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 60) throw new BadRequestException('INVALID_ORGANIZATION_SLUG');
    if (dto.status === 'TRIAL' && (!Number.isInteger(dto.trialDays) || (dto.trialDays ?? 0) < 1 || (dto.trialDays ?? 0) > 90)) throw new BadRequestException('TRIAL_DAYS_MUST_BE_BETWEEN_1_AND_90');
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { id: dto.planId }, include: { product: true, prices: { where: { isActive: true, currency: 'INR', amountMinor: { gt: 0 } }, orderBy: { version: 'desc' } } } });
    if (!plan?.isActive || !plan.product?.isActive || plan.product.slug !== 'hrm') throw new NotFoundException('ACTIVE_HRM_PLAN_NOT_FOUND');
    const price = dto.billingInterval ? plan.prices.find((item) => item.billingInterval === dto.billingInterval) : null;
    if (dto.billingInterval && !price) throw new BadRequestException('ACTIVE_PRICE_NOT_FOUND_FOR_BILLING_INTERVAL');
    const token = randomTokenBase64Url();
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        if (await tx.organization.findUnique({ where: { slug }, select: { id: true } })) throw new ConflictException('ORGANIZATION_SLUG_ALREADY_IN_USE');
        if (await tx.user.findFirst({ where: { email: { equals: adminEmail, mode: 'insensitive' } }, select: { id: true } })) throw new ConflictException('ADMIN_EMAIL_ALREADY_IN_USE');
        if (organizationEmail && await tx.organization.findFirst({ where: { email: { equals: organizationEmail, mode: 'insensitive' }, deletedAt: null }, select: { id: true } })) throw new ConflictException('ORGANIZATION_EMAIL_ALREADY_IN_USE');
        const organization = await tx.organization.create({ data: { name, slug, email: organizationEmail, status: dto.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE' } });
        const now = new Date();
        const trialEndsAt = dto.status === 'TRIAL' ? new Date(now.getTime() + (dto.trialDays ?? 0) * 24 * 60 * 60 * 1000) : null;
        const { role, tenantSubscription: subscription } = await this.initializeTenant(tx, organization.id, plan, { status: dto.status, startsAt: now, trialEndsAt, priceId: price?.id });
        const [adminFirstName = 'Admin', ...adminLastName] = dto.adminFullName.trim().split(/\s+/);
        const admin = await tx.user.create({ data: { email: adminEmail, passwordHash: null, firstName: adminFirstName, lastName: adminLastName.join(' ') || 'Admin', isActive: false, emailVerified: false } });
        await tx.organizationMembership.create({ data: { userId: admin.id, organizationId: organization.id, roleId: role.id, isActive: false } });
        const invitation = await tx.organizationInvitation.create({ data: { organizationId: organization.id, email: adminEmail, roleId: role.id, tokenHash: sha256(token), expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000), invitedById: actorId, status: 'PENDING' } });
        await tx.auditLog.create({ data: { userId: actorId, organizationId: organization.id, action: 'tenant.workspace.manually_provisioned', entityType: 'Organization', entityId: organization.id, newValues: { slug, planId: plan.id, subscriptionStatus: dto.status, billingInterval: price?.billingInterval ?? null, priceId: price?.id ?? null, trialEndsAt: trialEndsAt?.toISOString() ?? null, adminEmail, reason: dto.reason.trim(), invitationId: invitation.id } as Prisma.InputJsonValue } });
        await tx.auditLog.create({ data: { userId: actorId, organizationId: organization.id, action: 'tenant.primary_admin.invited', entityType: 'OrganizationInvitation', entityId: invitation.id, newValues: { email: adminEmail, role: role.key, expiresAt: invitation.expiresAt.toISOString() } as Prisma.InputJsonValue } });
        return { organization: { id: organization.id, name: organization.name, slug: organization.slug, status: organization.status }, subscription: { id: subscription.id, status: subscription.status, planId: plan.id, priceId: subscription.priceId, trialEndsAt: subscription.trialEndsAt }, invitation: { id: invitation.id, email: invitation.email, expiresAt: invitation.expiresAt } };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { ...created, invitationToken: token };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('ORGANIZATION_OR_ADMIN_ALREADY_EXISTS');
      throw error;
    }
  }

  async rotateManualAdminInvitation(actorId: string, organizationId: string) {
    const token = randomTokenBase64Url();
    const invitation = await this.prisma.$transaction(async (tx) => {
      if (await tx.provisioningRequest.findUnique({ where: { organizationId }, select: { id: true } })) throw new ConflictException('PAID_PROVISIONING_INVITATIONS_ARE_MANAGED_BY_ORDER_FLOW');
      const current = await tx.organizationInvitation.findFirst({ where: { organizationId, status: 'PENDING', role: { key: 'org_admin' } }, include: { organization: true } });
      if (!current || !current.organization) throw new NotFoundException('PENDING_MANUAL_ADMIN_INVITATION_NOT_FOUND');
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const updated = await tx.organizationInvitation.update({ where: { id: current.id }, data: { tokenHash: sha256(token), expiresAt, invitedById: actorId } });
      await tx.auditLog.create({ data: { userId: actorId, organizationId, action: 'tenant.primary_admin.invitation_resent', entityType: 'OrganizationInvitation', entityId: current.id, newValues: { email: current.email, expiresAt: expiresAt.toISOString() } as Prisma.InputJsonValue } });
      return { invitationId: updated.id, email: updated.email, expiresAt: updated.expiresAt, organizationName: current.organization.name };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { ...invitation, token };
  }

  private async initializeTenant(tx: Prisma.TransactionClient, organizationId: string, plan: { id: string; entitlements: Prisma.JsonValue | null }, subscription: { status: 'ACTIVE' | 'TRIAL' | 'SUSPENDED'; startsAt?: Date; endsAt?: Date | null; trialEndsAt?: Date | null; priceId?: string; billingCountry?: string; billingCurrency?: string }) {
    const role = await tx.role.create({ data: { name: 'Organization Owner', key: 'org_admin', scope: 'ORGANIZATION', organizationId, isSystem: true } });
    const permissions = await tx.permission.findMany({ where: { key: { not: { startsWith: 'platform.' } } } });
    await tx.rolePermission.createMany({ data: permissions.map((permission) => ({ roleId: role.id, permissionId: permission.id })), skipDuplicates: true });
    const tenantSubscription = await tx.tenantSubscription.create({ data: { organizationId, planId: plan.id, priceId: subscription.priceId, status: subscription.status, startsAt: subscription.startsAt, endsAt: subscription.endsAt ?? null, trialEndsAt: subscription.trialEndsAt ?? null, entitlements: plan.entitlements ?? Prisma.JsonNull, billingCountry: subscription.billingCountry ?? null, billingCurrency: subscription.billingCurrency ?? null } as any });
    return { role, tenantSubscription };
  }

  /** Internal CLI-only path for non-billing trials in a verified staging environment. */
  async createStagingDemoTrial(tx: Prisma.TransactionClient, organizationId: string, planKey: 'professional' | 'enterprise', expectedSeatLimit: 15 | 60) {
    if (process.env.NODE_ENV !== 'production' || process.env.DEPLOYMENT_ENV !== 'staging') {
      throw new ConflictException('STAGING_DEMO_TRIALS_REQUIRE_STAGING');
    }
    const expected = planKey === 'professional' ? 15 : 60;
    if (expectedSeatLimit !== expected) throw new ConflictException('STAGING_DEMO_PLAN_LIMIT_MISMATCH');
    const plan = await tx.subscriptionPlan.findFirst({
      where: { key: planKey, isActive: true, product: { slug: 'hrm', isActive: true } },
      include: { prices: { where: { isActive: true, billingInterval: 'MONTHLY', currency: 'INR', amountMinor: { gt: 0 } }, orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!plan) throw new NotFoundException('ACTIVE_STAGING_DEMO_PLAN_NOT_FOUND');
    const entitlements = plan.entitlements && typeof plan.entitlements === 'object' && !Array.isArray(plan.entitlements)
      ? plan.entitlements as Record<string, unknown>
      : {};
    if (entitlements.maxUsers !== expectedSeatLimit) throw new ConflictException('STAGING_DEMO_PLAN_ENTITLEMENT_MISMATCH');
    const price = plan.prices[0];
    if (!price) throw new ConflictException('ACTIVE_MONTHLY_CATALOG_PRICE_REQUIRED');

    const existing = await tx.tenantSubscription.findUnique({ where: { organizationId } });
    if (existing) {
      if (existing.planId !== plan.id || existing.priceId !== price.id || existing.status !== 'TRIAL' || !isDeepStrictEqual(existing.entitlements, plan.entitlements)) {
        throw new ConflictException('EXISTING_DEMO_SUBSCRIPTION_CONFLICT');
      }
      return existing;
    }
    const startsAt = new Date();
    return tx.tenantSubscription.create({ data: {
      organizationId,
      planId: plan.id,
      priceId: price.id,
      status: 'TRIAL',
      startsAt,
      trialEndsAt: new Date(startsAt.getTime() + 30 * 24 * 60 * 60 * 1000),
      entitlements: plan.entitlements ?? Prisma.JsonNull,
    } });
  }

  async provision(dto: { orderId: string; organizationName: string; organizationSlug?: string; ownerEmail: string; ownerName: string; planKey: string; priceId?: string; entitlements?: Record<string, unknown>; commercial?: { billingCountry: string; currency: string; billingCycle: string; termMonths: number; employeeCount: number; billableEmployees: number } }, idempotencyKey: string) {
    const paidOrder = await this.prisma.commerceOrder.findUnique({ where: { id: dto.orderId }, include: { plan: true } });
    if (!paidOrder || (paidOrder.status !== CommerceOrderStatus.PAID && paidOrder.status !== CommerceOrderStatus.PROVISIONING && paidOrder.status !== CommerceOrderStatus.COMPLETED)) {
      throw new ConflictException('PAYMENT_NOT_CONFIRMED');
    }
    if (paidOrder.organizationName !== dto.organizationName || paidOrder.ownerEmail !== dto.ownerEmail.trim().toLowerCase() || paidOrder.plan.key !== dto.planKey) {
      throw new ConflictException('PROVISIONING_ORDER_MISMATCH');
    }
    const requestHash = createHash('sha256').update(JSON.stringify({ ...dto, ownerEmail: dto.ownerEmail.toLowerCase() })).digest('hex');
    const existing = await this.prisma.provisioningRequest.findUnique({ where: { idempotencyKey }, include: { organization: true } });
    if (existing) {
      if (existing.orderId !== dto.orderId || existing.requestHash !== requestHash) throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
      return { requestId: existing.id, status: existing.status, organization: existing.organization };
    }

    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { key: dto.planKey } });
    if (!plan?.isActive) throw new NotFoundException('PLAN_NOT_FOUND');
    const ownerEmail = dto.ownerEmail.trim().toLowerCase();
    const baseSlug = (dto.organizationSlug || dto.organizationName).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'organization';

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const currentOrder = await tx.commerceOrder.findUnique({ where: { id: dto.orderId } });
        if (!currentOrder || (currentOrder.status !== CommerceOrderStatus.PAID && currentOrder.status !== CommerceOrderStatus.PROVISIONING)) {
          throw new ConflictException('PAYMENT_NOT_CONFIRMED');
        }
        const request = await tx.provisioningRequest.create({ data: { idempotencyKey, orderId: dto.orderId, requestHash } });
        let slug = baseSlug;
        let suffix = 1;
        while (await tx.organization.findUnique({ where: { slug } })) slug = `${baseSlug}-${suffix++}`;
        const commercial = dto.commercial;
        if (commercial && (!['INR', 'SAR', 'AED', 'USD'].includes(commercial.currency) || commercial.billingCountry.length !== 2 || !Number.isSafeInteger(commercial.termMonths) || ![6, 12].includes(commercial.termMonths) || commercial.billableEmployees < 10 || commercial.billableEmployees < commercial.employeeCount)) throw new ConflictException('PAID_ORDER_BILLING_SNAPSHOT_INVALID');
        const billing = commercial ? { country: commercial.billingCountry, currency: commercial.currency, cycle: commercial.billingCycle, lockedAt: new Date().toISOString(), employeeCountAtPurchase: commercial.employeeCount, billableEmployeesAtPurchase: commercial.billableEmployees } : undefined;
        const organization = await tx.organization.create({ data: { name: dto.organizationName.trim(), email: ownerEmail, slug, status: 'PENDING_PROVISIONING', settings: billing ? { billing } : Prisma.JsonNull } });
        const startsAt = new Date();
        const endsAt = commercial ? new Date(startsAt) : undefined;
        if (endsAt && commercial) endsAt.setUTCMonth(endsAt.getUTCMonth() + commercial.termMonths);
        await this.initializeTenant(tx, organization.id, plan, { status: 'ACTIVE', startsAt, endsAt, priceId: dto.priceId, billingCountry: commercial?.billingCountry, billingCurrency: commercial?.currency });
        await tx.auditLog.create({ data: { organizationId: organization.id, action: 'tenant.payment_verified.pending_account_provisioning', entityType: 'Organization', entityId: organization.id, newValues: { orderId: dto.orderId, planKey: plan.key } as Prisma.InputJsonValue } });
        await tx.provisioningRequest.update({ where: { id: request.id }, data: { status: ProvisioningStatus.AWAITING_ACCOUNT_PROVISIONING, organizationId: organization.id } });
        return { requestId: request.id, status: ProvisioningStatus.AWAITING_ACCOUNT_PROVISIONING, organization: { id: organization.id, name: organization.name, slug: organization.slug } };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return created;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const duplicate = await this.prisma.provisioningRequest.findUnique({ where: { idempotencyKey }, include: { organization: true } });
        if (duplicate?.orderId === dto.orderId && duplicate.requestHash === requestHash) return { requestId: duplicate.id, status: duplicate.status, organization: duplicate.organization };
        throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
      }
      throw error;
    }
  }

  async getStatus(requestId: string) {
    const request = await this.prisma.provisioningRequest.findUnique({ where: { id: requestId }, include: { organization: true } });
    if (!request) throw new NotFoundException('PROVISIONING_NOT_FOUND');
    return { requestId: request.id, orderId: request.orderId, status: request.status, organization: request.organization };
  }
}





