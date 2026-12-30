import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { getSubscriptionLifecycle } from '../auth/subscription-lifecycle';
import { calculateBillingTotalMinor, calculateMonthlyTotalMinor, getConfiguredEmployeeLimit, getConfiguredUserLimit, getPerUserMonthlyFeeMinor, getPricingRules } from './subscription-billing';
import { findLatestPlanChange, parseScheduledDowngrade } from './scheduled-plan-change';

@Injectable()
export class SubscriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async findOne(orgId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      include: { tenantSubscription: true },
    });

    if (!org) throw new NotFoundException('Organization not found');

    return org.tenantSubscription;
  }

  async findCurrent(orgId: string) {
    const subscription = await this.prisma.tenantSubscription.findUnique({
      where: { organizationId: orgId },
      include: { plan: true, price: true },
    });
    const [billableUsers, employeeCount, organization] = await Promise.all([
      this.prisma.organizationMembership.count({ where: { organizationId: orgId, user: { deletedAt: null, platformRoleId: null } } }),
      this.prisma.employeeProfile.count({ where: { organizationId: orgId, deletedAt: null, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE'] } } }),
      this.prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    ]);
    const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings)
      ? organization.settings as Record<string, unknown> : {};
    const billing = settings.billing && typeof settings.billing === 'object' && !Array.isArray(settings.billing)
      ? settings.billing as Record<string, unknown> : {};
    const subscriptionEntitlements = subscription?.entitlements ?? subscription?.plan.entitlements;
    const employeeAddOnPrice = subscription?.price && (this.prisma as any).planPrice
      ? await (this.prisma as any).planPrice.findFirst({ where: { planId: subscription.planId, isActive: true, pricingKind: 'ADD_ON', currency: subscription.price.currency, billingInterval: subscription.price.billingInterval }, orderBy: { version: 'desc' }, select: { amountMinor: true, currency: true, billingInterval: true } })
      : null;
    const pricingRules = getPricingRules(subscriptionEntitlements, subscription?.billingCurrency ?? subscription?.price?.currency);
    const purchasedQuantity = Number.isSafeInteger(billing.billableEmployeesAtPurchase) && (billing.billableEmployeesAtPurchase as number) >= 0
      ? billing.billableEmployeesAtPurchase as number : null;
    const estimatedQuantity = Number.isSafeInteger(billing.employeeCountAtPurchase) && (billing.employeeCountAtPurchase as number) >= 0
      ? billing.employeeCountAtPurchase as number : null;
    const quantityReconciliation = {
      estimatedEmployeesAtSignup: estimatedQuantity,
      actualEmployees: employeeCount,
      minimumBillableEmployees: pricingRules.minimumBillableEmployees,
      purchasedBillableEmployees: purchasedQuantity,
      currentBillableEmployees: Math.max(pricingRules.minimumBillableEmployees, employeeCount),
      additionalEmployeesRequiringConfirmation: purchasedQuantity === null ? 0 : Math.max(0, employeeCount - purchasedQuantity),
      removalEffectiveAt: subscription?.endsAt ?? null,
      changeRequiresAdministratorConfirmation: purchasedQuantity !== null && employeeCount > purchasedQuantity,
      chargeOnReconciliation: false,
    };
    if (!subscription) return {
      subscription: null,
      usage: { billableUsers, employeeCount, userLimit: null, employeeLimit: null, availableSeats: null, availableEmployees: null, perUserMonthlyFeeMinor: null, employeeAddOnPriceMinor: null, flatMonthlyFeeMinor: null, monthlyTotalMinor: null, billingTotalMinor: null, billingInterval: null, isWithinLimit: null, isWithinEmployeeLimit: null },
      daysRemaining: null,
      quantityReconciliation,
    };
    const lifecycle = getSubscriptionLifecycle(subscription);
    const snapshot = subscriptionEntitlements;
    const entitlements = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? snapshot as Record<string, unknown>
      : {};
    const userLimit = getConfiguredUserLimit(entitlements);
    const employeeLimit = getConfiguredEmployeeLimit(entitlements);
    const employeePriced = subscription.price?.pricingKind === 'BASE';
    const configuredPerUserFee = entitlements.perUserMonthlyFeeMinor;
    const legacyPerUserMonthlyFeeMinor = typeof configuredPerUserFee === 'number' && Number.isSafeInteger(configuredPerUserFee) && configuredPerUserFee >= 0 ? configuredPerUserFee : null;
    const perUserMonthlyFeeMinor = employeePriced ? employeeAddOnPrice?.amountMinor ?? null : legacyPerUserMonthlyFeeMinor;
    const flatMonthlyFeeMinor = employeePriced ? 0 : subscription.price?.billingInterval === 'MONTHLY' ? subscription.price.amountMinor : null;
    const monthlyTotalMinor = employeePriced && subscription.price
      ? calculateMonthlyTotalMinor(0, subscription.price.amountMinor, employeeCount, pricingRules)
      : flatMonthlyFeeMinor === null || perUserMonthlyFeeMinor === null ? null : calculateMonthlyTotalMinor(flatMonthlyFeeMinor, perUserMonthlyFeeMinor, employeeCount, pricingRules);
    const billingInterval = subscription.price?.billingInterval === 'YEARLY' ? 'YEARLY' : subscription.price?.billingInterval === 'SIX_MONTHLY' ? 'SIX_MONTHLY' : subscription.price?.billingInterval === 'MONTHLY' ? 'MONTHLY' : null;
    const billingTotalMinor = subscription.price && billingInterval && (employeePriced || perUserMonthlyFeeMinor !== null)
      ? employeePriced
        ? calculateBillingTotalMinor(0, subscription.price.amountMinor, employeeCount, billingInterval, pricingRules)
        : calculateBillingTotalMinor(subscription.price.amountMinor, perUserMonthlyFeeMinor ?? 0, employeeCount, billingInterval, pricingRules)
      : null;
    const latestChange = await findLatestPlanChange(this.prisma, orgId, subscription.id);
    const scheduledChange = parseScheduledDowngrade(latestChange);
    return {
      subscription: {
        id: subscription.id,
        organizationId: subscription.organizationId,
        status: lifecycle.effectiveStatus,
        billingCountry: subscription.billingCountry,
        billingCurrency: subscription.billingCurrency,
        accessRestricted: lifecycle.accessRestricted,
        renewalRequired: lifecycle.renewalRequired,
        intentionallyPaused: lifecycle.intentionallyPaused,
        suspensionReason: subscription.suspensionReason,
        startsAt: subscription.startsAt,
        expiresAt: lifecycle.expiresAt,
        graceEndsAt: lifecycle.graceEndsAt,
        plan: { id: subscription.plan.id, key: subscription.plan.key, name: subscription.plan.name, description: subscription.plan.description, tierRank: subscription.plan.tierRank },
        price: subscription.price ? { id: subscription.price.id, amountMinor: subscription.price.amountMinor, currency: subscription.price.currency, billingInterval: subscription.price.billingInterval } : null,
        entitlements,
        scheduledEmployeeCapacity: subscription.scheduledEmployeeCapacity,
        scheduledEmployeeCapacityAt: subscription.scheduledEmployeeCapacityAt,
        scheduledEmployeeCapacityCancelledAt: subscription.scheduledEmployeeCapacityCancelledAt,
        scheduledChange: subscription.plan.key === 'enterprise' ? null : scheduledChange,
      },
      usage: { billableUsers, employeeCount, userLimit, employeeLimit, availableSeats: userLimit === null ? null : Math.max(0, userLimit - billableUsers), availableEmployees: employeeLimit === null ? null : Math.max(0, employeeLimit - employeeCount), perUserMonthlyFeeMinor, employeeAddOnPriceMinor: employeeAddOnPrice?.amountMinor ?? null, flatMonthlyFeeMinor, monthlyTotalMinor, billingTotalMinor, billingInterval, isWithinLimit: userLimit === null || billableUsers <= userLimit, isWithinEmployeeLimit: employeeLimit === null || employeeCount <= employeeLimit },
      daysRemaining: lifecycle.expiresAt ? Math.max(0, Math.ceil((lifecycle.expiresAt.getTime() - Date.now()) / 86_400_000)) : null,
      quantityReconciliation,
    };
  }

  async scheduleDowngrade(orgId: string, actorId: string, planKey: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.tenantSubscription.findUnique({ where: { organizationId: orgId }, include: { plan: true, price: true } });
      if (!current || current.status !== 'ACTIVE' || !current.endsAt || current.endsAt <= new Date()) throw new ConflictException('A downgrade can be scheduled only for an active subscription with a future renewal date.');
      if (current.plan.key === 'enterprise') throw new BadRequestException('Enterprise subscriptions cannot schedule a downgrade.');
      const interval = current.price?.billingInterval === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
      const target = await tx.subscriptionPlan.findFirst({ where: { key: planKey, isActive: true, product: { slug: 'hrm', isActive: true } }, include: { prices: { where: { isActive: true, currency: 'INR', billingInterval: interval }, orderBy: { version: 'desc' }, take: 1 } } });
      if (!target || target.tierRank >= current.plan.tierRank) throw new BadRequestException('Choose an available lower plan to schedule a downgrade.');
      const price = target.prices[0];
      if (!price || price.amountMinor <= 0) throw new BadRequestException('The target plan needs an active INR monthly price before it can be scheduled.');
      const registeredUsers = await tx.organizationMembership.count({ where: { organizationId: orgId, user: { deletedAt: null, platformRoleId: null } } });
      const seatLimit = getConfiguredUserLimit(target.entitlements);
      if (seatLimit !== null && registeredUsers > seatLimit) throw new BadRequestException(`This workspace has ${registeredUsers} registered users, above the ${target.name} limit of ${seatLimit}. Remove memberships before scheduling or renewing on this plan. No users or data will be deleted automatically.`);
      const employeeCount = await tx.employeeProfile.count({ where: { organizationId: orgId, deletedAt: null, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE'] } } });
      const employeeLimit = getConfiguredEmployeeLimit(target.entitlements);
      if (employeeLimit !== null && employeeCount > employeeLimit) throw new BadRequestException(`This workspace has ${employeeCount} employees, above the ${target.name} limit of ${employeeLimit}. Remove or deactivate employee records before scheduling or renewing on this plan.`);
      const previous = await findLatestPlanChange(tx, orgId, current.id);
      const scheduled = parseScheduledDowngrade(previous);
      if (scheduled && scheduled.effectiveAt.getTime() !== current.endsAt.getTime()) throw new ConflictException('The scheduled change is no longer aligned with the renewal date. Refresh and try again.');
      const payload = { targetPlanId: target.id, targetPlanKey: target.key, targetPlanName: target.name, targetPriceId: price.id, flatMonthlyFeeMinor: price.amountMinor, billingInterval: interval, seatLimit, employeeLimit, effectiveAt: current.endsAt.toISOString() };
      const createdAt = previous && previous.createdAt >= new Date() ? new Date(previous.createdAt.getTime() + 1) : undefined;
      await tx.tenantSubscriptionEvent.create({ data: { organizationId: orgId, subscriptionId: current.id, actorId, action: 'subscription.downgrade.scheduled', createdAt, oldValues: { planId: current.planId, priceId: current.priceId } as any, newValues: payload as any } });
      return { scheduledChange: { ...payload, effectiveAt: current.endsAt } };
    });
  }

  async cancelDowngrade(orgId: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.tenantSubscription.findUnique({ where: { organizationId: orgId } });
      if (!current) throw new NotFoundException('Subscription not found.');
      const latest = await findLatestPlanChange(tx, orgId, current.id);
      const scheduled = parseScheduledDowngrade(latest);
      if (!scheduled) throw new ConflictException('There is no pending scheduled downgrade to cancel.');
      await tx.tenantSubscriptionEvent.create({ data: { organizationId: orgId, subscriptionId: current.id, actorId, action: 'subscription.downgrade.cancelled', createdAt: new Date(Math.max(Date.now(), latest!.createdAt.getTime() + 1)), oldValues: latest!.newValues as any, newValues: { cancelledEventId: scheduled.eventId } as any } });
      return { cancelled: true };
    });
  }

  async scheduleEmployeeCapacity(orgId: string, actorId: string, quantity: number) {
    if (!Number.isSafeInteger(quantity) || quantity < 10) throw new BadRequestException('EMPLOYEE_CAPACITY_MUST_BE_AT_LEAST_10');
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.tenantSubscription.findUnique({ where: { organizationId: orgId }, include: { plan: true, price: true } });
      if (!current || current.status !== 'ACTIVE' || !current.endsAt || current.endsAt <= new Date()) {
        throw new ConflictException('A capacity reduction can be scheduled only for an active subscription with a future renewal date.');
      }
      const entitlements = current.entitlements && typeof current.entitlements === 'object' && !Array.isArray(current.entitlements)
        ? current.entitlements as Record<string, unknown>
        : current.plan.entitlements as Record<string, unknown>;
      const baseLimit = getConfiguredEmployeeLimit(entitlements);
      if (baseLimit === null) throw new BadRequestException('EMPLOYEE_CAPACITY_LIMIT_NOT_CONFIGURED');
      if (quantity < baseLimit) throw new BadRequestException(`SCHEDULED_EMPLOYEE_CAPACITY_CANNOT_BE_BELOW_THE_PLAN_BASE_OF_${baseLimit}`);
      const purchased = typeof entitlements.additionalEmployeeCapacity === 'number' && Number.isSafeInteger(entitlements.additionalEmployeeCapacity)
        ? entitlements.additionalEmployeeCapacity : 0;
      const currentCapacity = baseLimit + purchased;
      if (quantity >= currentCapacity) throw new BadRequestException('SCHEDULED_EMPLOYEE_CAPACITY_MUST_BE_LOWER_THAN_CURRENT_CAPACITY');
      const activeEmployees = await tx.employeeProfile.count({ where: { organizationId: orgId, deletedAt: null, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE'] } } });
      if (activeEmployees > quantity) throw new BadRequestException(`Cannot schedule ${quantity} employee capacity because ${activeEmployees} active employees are currently in use.`);
      if (current.scheduledEmployeeCapacity === quantity && current.scheduledEmployeeCapacityAt?.getTime() === current.endsAt.getTime()) {
        return { scheduledEmployeeCapacity: quantity, effectiveAt: current.endsAt, currentCapacity, activeEmployees, unchanged: true };
      }
      await tx.tenantSubscription.update({ where: { id: current.id }, data: { scheduledEmployeeCapacity: quantity, scheduledEmployeeCapacityAt: current.endsAt, scheduledEmployeeCapacityCancelledAt: null } });
      await tx.tenantSubscriptionEvent.create({ data: {
        organizationId: orgId,
        subscriptionId: current.id,
        actorId,
        action: 'subscription.employee_capacity_reduction.scheduled',
        oldValues: { employeeCapacity: currentCapacity, activeEmployees } as any,
        newValues: { employeeCapacity: quantity, effectiveAt: current.endsAt.toISOString(), activeEmployees } as any,
      } });
      return { scheduledEmployeeCapacity: quantity, effectiveAt: current.endsAt, currentCapacity, activeEmployees };
    });
  }

  async cancelEmployeeCapacity(orgId: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.tenantSubscription.findUnique({ where: { organizationId: orgId } });
      if (!current) throw new NotFoundException('Subscription not found.');
      if (current.scheduledEmployeeCapacity === null || current.scheduledEmployeeCapacityAt === null) {
        return { cancelled: false, alreadyCancelled: true };
      }
      await tx.tenantSubscription.update({ where: { id: current.id }, data: { scheduledEmployeeCapacityCancelledAt: new Date(), scheduledEmployeeCapacity: null, scheduledEmployeeCapacityAt: null } });
      await tx.tenantSubscriptionEvent.create({ data: {
        organizationId: orgId,
        subscriptionId: current.id,
        actorId,
        action: 'subscription.employee_capacity_reduction.cancelled',
        oldValues: { employeeCapacity: current.scheduledEmployeeCapacity, effectiveAt: current.scheduledEmployeeCapacityAt?.toISOString() ?? null } as any,
        newValues: { cancelled: true } as any,
      } });
      return { cancelled: true };
    });
  }

  async availablePlans(orgId?: string) {
    let currency = 'INR';
    if (orgId) {
      const [subscription, organization] = await Promise.all([
        this.prisma.tenantSubscription.findUnique({ where: { organizationId: orgId }, select: { billingCurrency: true } }),
        this.prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
      ]);
      const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings)
        ? organization.settings as Record<string, unknown> : {};
      const billing = settings.billing && typeof settings.billing === 'object' && !Array.isArray(settings.billing)
        ? settings.billing as Record<string, unknown> : {};
      currency = subscription?.billingCurrency ?? (typeof billing.currency === 'string' ? billing.currency : 'INR');
    }
    const product = await this.prisma.product.findFirst({
      where: { slug: 'hrm', isActive: true },
        include: { plans: { where: { key: { in: ['starter', 'professional', 'enterprise'] }, isActive: true }, orderBy: [{ tierRank: 'asc' }, { name: 'asc' }], include: { prices: { where: { isActive: true, pricingKind: 'BASE', currency, billingInterval: { in: ['YEARLY', 'SIX_MONTHLY'] } }, orderBy: [{ billingInterval: 'asc' }, { version: 'desc' }] } } } },
    });
      return (product?.plans ?? []).map((plan) => {
        const latest = new Map<string, (typeof plan.prices)[number]>();
        for (const price of plan.prices) if (price.pricingKind === 'BASE' && price.amountMinor > 0 && price.currency === currency && ['YEARLY', 'SIX_MONTHLY'].includes(price.billingInterval) && (!latest.has(price.billingInterval) || latest.get(price.billingInterval)!.version < price.version)) latest.set(price.billingInterval, price);
        return { ...plan, prices: [...latest.values()] };
      });
  }

  async history(orgId: string) {
    return this.prisma.tenantSubscriptionEvent.findMany({
      where: { organizationId: orgId }, orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, action: true, oldValues: true, newValues: true, createdAt: true, actor: { select: { firstName: true, lastName: true } } },
    });
  }

  async payments(orgId: string) {
    return this.prisma.commercePayment.findMany({
      where: { order: { organizationId: orgId } }, orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, provider: true, providerPaymentId: true, status: true, amountMinor: true, currency: true, verifiedAt: true, createdAt: true, order: { select: { planSnapshot: true, status: true, invoice: { select: { invoiceNumber: true, issuedAt: true } } } } },
    });
  }

  async list(params: { status?: string; page?: number; limit?: number }) {
    const where: any = {};

    if (params.status) where.status = params.status;
    const subscriptions = await this.prisma.tenantSubscription.findMany({
      where,
      include: { organization: { select: { id: true, name: true, slug: true, status: true } }, plan: true, price: true },
      orderBy: { startsAt: 'desc' },
    });
    return Promise.all(subscriptions.map(async (subscription) => {
      const [registeredUsers, employees] = await Promise.all([
        this.prisma.organizationMembership.count({ where: { organizationId: subscription.organizationId, user: { deletedAt: null, platformRoleId: null } } }),
        this.prisma.employeeProfile.count({ where: { organizationId: subscription.organizationId, deletedAt: null, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE'] } } }),
      ]);
      const entitlements = subscription.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements)
        ? subscription.entitlements as Record<string, unknown>
        : subscription.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements)
          ? subscription.plan.entitlements as Record<string, unknown>
          : {};
      const limit = getConfiguredUserLimit(entitlements);
      const employeeLimit = getConfiguredEmployeeLimit(entitlements);
      const employeePriced = subscription.price?.pricingKind === 'BASE';
      const addOnPrice = employeePriced && subscription.price
        ? await (this.prisma as any).planPrice.findFirst({ where: { planId: subscription.planId, isActive: true, pricingKind: 'ADD_ON', currency: subscription.price.currency, billingInterval: subscription.price.billingInterval }, orderBy: { version: 'desc' }, select: { amountMinor: true } })
        : null;
      const perUserMonthlyFeeMinor = employeePriced ? addOnPrice?.amountMinor ?? null : getPerUserMonthlyFeeMinor(entitlements);
      const flatMonthlyFeeMinor = employeePriced ? 0 : subscription.price?.billingInterval === 'MONTHLY' ? subscription.price.amountMinor : null;
      const billingInterval = subscription.price?.billingInterval === 'YEARLY' ? 'YEARLY' : subscription.price?.billingInterval === 'SIX_MONTHLY' ? 'SIX_MONTHLY' : subscription.price?.billingInterval === 'MONTHLY' ? 'MONTHLY' : null;
      const pricingRules = getPricingRules(entitlements, subscription.billingCurrency ?? subscription.price?.currency);
      const billingTotalMinor = subscription.price && billingInterval && (employeePriced || perUserMonthlyFeeMinor !== null)
        ? employeePriced
          ? calculateBillingTotalMinor(0, subscription.price.amountMinor, employees, billingInterval, pricingRules)
          : calculateBillingTotalMinor(subscription.price.amountMinor, perUserMonthlyFeeMinor ?? 0, employees, billingInterval, pricingRules)
        : null;
      const monthlyTotalMinor = employeePriced && subscription.price
        ? calculateMonthlyTotalMinor(0, subscription.price.amountMinor, employees, pricingRules)
        : subscription.price?.billingInterval === 'MONTHLY' && flatMonthlyFeeMinor !== null && perUserMonthlyFeeMinor !== null
          ? calculateMonthlyTotalMinor(flatMonthlyFeeMinor, perUserMonthlyFeeMinor, employees, pricingRules) : null;
      const latest = await findLatestPlanChange(this.prisma, subscription.organizationId, subscription.id);
      return { ...subscription, scheduledChange: parseScheduledDowngrade(latest), usage: { registeredUsers, seatLimit: limit, availableSeats: limit === null ? null : Math.max(0, limit - registeredUsers), employees, employeeLimit, availableEmployees: employeeLimit === null ? null : Math.max(0, employeeLimit - employees), flatMonthlyFeeMinor, perUserMonthlyFeeMinor, monthlyTotalMinor, billingTotalMinor, billingInterval } };
    }));
  }

  async updateStatus(orgId: string, status: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
    });

    if (!org) throw new NotFoundException('Organization not found');

    return this.prisma.tenantSubscription.update({
      where: { organizationId: orgId },
      data: { status: status as any },
    });
  }
}
