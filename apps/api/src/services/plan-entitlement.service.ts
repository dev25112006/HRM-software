
import {
  Injectable,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { getConfiguredEmployeeLimit, getConfiguredUserLimit } from '../platform/subscription-billing';

export type PlanEntitlement = {
  key: string;
  name: string;
  description?: string;
  isActive: boolean;
  employeeLimit: number | null;
  storageLimit?: number | null;
  modules: string[];
};

type OrganizationSubscription = Prisma.TenantSubscriptionGetPayload<{ include: { plan: true } }>;

export function billableEmployeeMembershipWhere(organizationId: string): Prisma.OrganizationMembershipWhereInput {
  return {
    organizationId,
    role: { key: 'employee' },
    user: {
      deletedAt: null,
      platformRoleId: null,
      OR: [
        { employeeProfiles: { none: { organizationId } } },
        { employeeProfiles: { some: { organizationId, deletedAt: null, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE'] } } } },
      ],
    },
  };
}

@Injectable()
export class PlanEntitlementService {
  constructor(private readonly prisma: PrismaService) {}

  async countBillableUsers(client: PrismaService | Prisma.TransactionClient, organizationId: string): Promise<number> {
    // Membership has a unique (userId, organizationId) constraint. Count each
    // non-deleted tenant account once and exclude platform Super Admin users.
    return client.organizationMembership.count({
      where: { organizationId, user: { deletedAt: null, platformRoleId: null } },
    });
  }

  async countBillableEmployees(client: PrismaService | Prisma.TransactionClient, organizationId: string): Promise<number> {
    // Employee seats follow the employee organization role, not every account
    // with tenant access. Offboarded profiles remain stored for history but no
    // longer consume an active employee seat. Memberships without a profile are
    // pending employee invitations and still reserve one seat.
    return client.organizationMembership.count({ where: billableEmployeeMembershipWhere(organizationId) });
  }

  async enforceRegisteredUserLimit(client: PrismaService | Prisma.TransactionClient, organizationId: string, projectedTotal: number): Promise<void> {
    const subscription = await this.findOrganizationSubscription(client, organizationId);
    this.assertRegisteredUserLimit(subscription, projectedTotal);
  }

  async enforceEmployeeCreationEntitlements(
    client: PrismaService | Prisma.TransactionClient,
    organizationId: string,
    alreadyMember: boolean,
  ): Promise<void> {
    const currentRegisteredUsers = await this.countBillableUsers(client, organizationId);
    let subscription: OrganizationSubscription | null | undefined;
    if (!alreadyMember) {
      subscription = await this.findOrganizationSubscription(client, organizationId);
      this.assertRegisteredUserLimit(subscription, currentRegisteredUsers + 1);
    }

    const currentEmployees = await this.countBillableEmployees(client, organizationId);
    if (subscription === undefined) subscription = await this.findOrganizationSubscription(client, organizationId);
    this.assertEmployeeLimit(subscription, currentEmployees + 1);
  }

  private findOrganizationSubscription(client: PrismaService | Prisma.TransactionClient, organizationId: string) {
    return client.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true } });
  }

  private assertRegisteredUserLimit(subscription: OrganizationSubscription | null, projectedTotal: number): void {
    if (!subscription) throw new BadRequestException('An active Professional or Enterprise subscription is required before adding workspace users');
    const now = new Date();
    const expiresAt = subscription.status === 'TRIAL' ? subscription.trialEndsAt : subscription.endsAt;
    if ((subscription.status !== 'ACTIVE' && subscription.status !== 'TRIAL') || (expiresAt && expiresAt <= now)) {
      throw new BadRequestException('The organization subscription is not active');
    }
    if (!subscription.plan.isActive) throw new BadRequestException('The assigned subscription plan is unavailable');
    const limit = getConfiguredUserLimit(subscription.entitlements ?? subscription.plan.entitlements);
    if (limit !== null && projectedTotal > limit) {
      throw new BadRequestException(`Registered user limit reached (${projectedTotal - 1}/${limit}). Remove or deactivate a workspace membership, or select a plan with a higher seat limit.`);
    }
  }

  async getPlanEntitlement(
    planKey: string,
  ): Promise<PlanEntitlement | null> {
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { key: planKey },
    });

    if (!plan) return null;

    const stored = plan.entitlements && typeof plan.entitlements === 'object' && !Array.isArray(plan.entitlements)
      ? plan.entitlements as Record<string, unknown>
      : {};
    const baseLimit = getConfiguredEmployeeLimit(stored);
    const extraCapacity = typeof stored.additionalEmployeeCapacity === 'number' && Number.isSafeInteger(stored.additionalEmployeeCapacity) && stored.additionalEmployeeCapacity > 0 ? stored.additionalEmployeeCapacity : 0;
    const configuredLimit = baseLimit === null ? null : baseLimit + extraCapacity;
    const configuredModules = stored.modules;
    const entitlement: PlanEntitlement = {
      key: plan.key,
      name: plan.name,
      description: plan.description ?? undefined,
      isActive: plan.isActive,
      employeeLimit: configuredLimit,
      storageLimit: typeof stored.maxStorageMb === 'number' ? stored.maxStorageMb : undefined,
      modules: Array.isArray(configuredModules) && configuredModules.every((value) => typeof value === 'string') ? configuredModules : [],
    };

    return entitlement;
  }

  async checkPlanLimit(
    organizationId: string,
    employeeCount: number,
    planKey: string,
  ): Promise<{
    withinLimit: boolean;
    limit: number | null;
    currentCount: number;
  }> {
    if (!organizationId || employeeCount < 0) {
      throw new BadRequestException('Invalid organization or employee count');
    }

    const entitlement = await this.getPlanEntitlement(planKey);

    const currentCount = await this.countBillableEmployees(this.prisma, organizationId);

    if (!entitlement || !entitlement.isActive) {
      return {
        withinLimit: false,
        limit: null,
        currentCount,
      };
    }

    // employeeCount represents the projected total employee count.
    const limit = entitlement.employeeLimit;

    return {
      withinLimit: limit === null || employeeCount <= limit,
      limit,
      currentCount,
    };
  }

  async enforceEmployeeLimit(
    client: PrismaService | Prisma.TransactionClient,
    organizationId: string,
    projectedTotal: number,
  ): Promise<void> {
    const subscription = await this.findOrganizationSubscription(client, organizationId);
    this.assertEmployeeLimit(subscription, projectedTotal);
  }

  private assertEmployeeLimit(subscription: OrganizationSubscription | null, projectedTotal: number): void {
    // Existing organizations without subscriptions retain their legacy access.
    if (!subscription) return;
    const now = new Date();
    const expiresAt = subscription.status === 'TRIAL' ? subscription.trialEndsAt : subscription.endsAt;
    if ((subscription.status !== 'ACTIVE' && subscription.status !== 'TRIAL') || (expiresAt && expiresAt <= now)) {
      throw new BadRequestException('The organization subscription is not active');
    }
    const snapshot = subscription.entitlements ?? subscription.plan.entitlements;
    const values = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? snapshot as Record<string, unknown>
      : {};
    if (!subscription.plan.isActive) throw new BadRequestException('The assigned subscription plan is unavailable');
    const baseEmployeeLimit = getConfiguredEmployeeLimit(values);
    const purchasedCapacity = typeof values.additionalEmployeeCapacity === 'number' && Number.isSafeInteger(values.additionalEmployeeCapacity) && values.additionalEmployeeCapacity >= 0
      ? values.additionalEmployeeCapacity : 0;
    const employeeLimit = baseEmployeeLimit === null ? null : baseEmployeeLimit + purchasedCapacity;
    if (employeeLimit !== null && projectedTotal > employeeLimit) {
      throw new BadRequestException('Employee limit exceeded for the assigned plan');
    }
  }

  async checkOrganizationPlan(
    organizationId: string,
  ): Promise<{
    planKey: string | null;
    status: string;
    entitlement: PlanEntitlement | null;
  }> {
    const subscription = await this.prisma.tenantSubscription.findUnique({
      where: { organizationId },
      include: { plan: true },
    });

    if (!subscription) {
      return {
        planKey: null,
        status: 'NO_SUBSCRIPTION',
        entitlement: null,
      };
    }

    const configured = subscription.entitlements ?? subscription.plan.entitlements;
    const entitlement = await this.getPlanEntitlement(subscription.plan.key);
    if (entitlement && configured && typeof configured === 'object' && !Array.isArray(configured)) {
      const values = configured as Record<string, unknown>;
      const employeeLimit = getConfiguredEmployeeLimit(values);
      if (employeeLimit !== null) entitlement.employeeLimit = employeeLimit;
      if (typeof values.maxStorageMb === 'number') entitlement.storageLimit = values.maxStorageMb;
      if (Array.isArray(values.modules) && values.modules.every((value) => typeof value === 'string')) entitlement.modules = values.modules;
    }

    const expiresAt = subscription.status === 'TRIAL'
      ? subscription.trialEndsAt
      : subscription.endsAt;
    const expired = expiresAt !== null && expiresAt !== undefined && expiresAt <= new Date();
    const accessAllowed = !expired && (subscription.status === 'ACTIVE' || subscription.status === 'TRIAL');

    return {
      planKey: subscription.plan.key,
      status: expired ? 'EXPIRED' : subscription.status,
      entitlement: entitlement ? { ...entitlement, isActive: entitlement.isActive && accessAllowed } : null,
    };
  }
}
