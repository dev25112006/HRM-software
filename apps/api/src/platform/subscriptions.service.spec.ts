import { SubscriptionsService } from './subscriptions.service';

describe('SubscriptionsService scheduled downgrades', () => {
  const endsAt = new Date(Date.now() + 86_400_000);
  let service: SubscriptionsService;
  let prisma: any;
  let current: any;
  let events: any[];

  beforeEach(() => {
    current = { id: 'sub-1', organizationId: 'org-1', planId: 'professional-id', priceId: 'professional-price', status: 'ACTIVE', endsAt, startsAt: new Date(), plan: { id: 'professional-id', key: 'professional', name: 'Professional', tierRank: 1, entitlements: { maxUsers: 100 } }, price: { id: 'professional-price', amountMinor: 50000, currency: 'INR', billingInterval: 'MONTHLY' }, entitlements: { maxUsers: 100 } };
    events = [];
    const tx = {
      tenantSubscription: { findUnique: jest.fn(async () => current), update: jest.fn(async ({ data }: any) => Object.assign(current, data)) },
      organization: { findUnique: jest.fn(async () => ({ settings: { billing: { employeeCountAtPurchase: 8, billableEmployeesAtPurchase: 10 } } })) },
      organizationMembership: { count: jest.fn().mockResolvedValue(10) },
      employeeProfile: { count: jest.fn().mockResolvedValue(10) },
      commerceOrder: { create: jest.fn() },
      commercePayment: { create: jest.fn() },
      subscriptionPlan: { findFirst: jest.fn(async () => ({ id: 'starter-id', key: 'starter', name: 'Starter', tierRank: 0, entitlements: { maxUsers: 20 }, prices: [{ id: 'starter-price', amountMinor: 12000 }] })) },
      tenantSubscriptionEvent: {
        findFirst: jest.fn(async ({ where }: any) => events.filter((event) => event.organizationId === where.organizationId && event.subscriptionId === where.subscriptionId && where.action.in.includes(event.action)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null),
        create: jest.fn(async ({ data }: any) => { const event = { ...data, id: `event-${events.length + 1}`, createdAt: data.createdAt ?? new Date() }; events.push(event); return event; }),
      },
    };
    prisma = { ...tx, $transaction: jest.fn(async (fn: any) => fn(tx)), tenantSubscription: tx.tenantSubscription };
    service = new SubscriptionsService(prisma);
  });

  it('schedules and replaces an eligible downgrade without changing the active subscription or charging', async () => {
    await service.scheduleDowngrade('org-1', 'admin', 'starter');
    await service.scheduleDowngrade('org-1', 'admin', 'starter');
    expect(events).toHaveLength(2);
    expect(current.planId).toBe('professional-id');
    expect(events[1].newValues.effectiveAt).toBe(endsAt.toISOString());
    expect(prisma.$transaction.mock.calls).toHaveLength(2);
    expect(prisma.commerceOrder.create).not.toHaveBeenCalled();
    expect(prisma.commercePayment.create).not.toHaveBeenCalled();
  });

  it('cancels the scheduled downgrade and exposes only the current plan', async () => {
    await service.scheduleDowngrade('org-1', 'admin', 'starter');
    await service.cancelDowngrade('org-1', 'admin');
    expect(events[1].action).toBe('subscription.downgrade.cancelled');
    expect(current.planId).toBe('professional-id');
  });

  it('rejects scheduling when registered users already exceed the target seat cap', async () => {
    prisma.organizationMembership.count.mockResolvedValue(21);
    await expect(service.scheduleDowngrade('org-1', 'admin', 'starter')).rejects.toThrow('above the Starter limit of 20');
    expect(events).toHaveLength(0);
  });

  it('rejects direct downgrade scheduling for Enterprise subscriptions', async () => {
    current.plan.key = 'enterprise';
    await expect(service.scheduleDowngrade('org-1', 'admin', 'professional')).rejects.toThrow('Enterprise subscriptions cannot schedule a downgrade');
    expect(prisma.subscriptionPlan.findFirst).not.toHaveBeenCalled();
    expect(events).toHaveLength(0);
  });

  it('returns registered-user usage without inventing plan or billing data when unassigned', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue(null);
    prisma.organizationMembership.count.mockResolvedValue(7);
    const result = await service.findCurrent('org-1');
    expect(result.subscription).toBeNull();
    expect(result.usage).toMatchObject({ billableUsers: 7, userLimit: null, availableSeats: null, flatMonthlyFeeMinor: null, monthlyTotalMinor: null });
    expect(result.daysRemaining).toBeNull();
  });

  it('reports actual employee quantity against the signup estimate and requires confirmation for increases', async () => {
    prisma.organizationMembership.count.mockImplementation(async ({ where }: any) => where.role?.key === 'employee' ? 14 : 16);
    prisma.employeeProfile.count.mockResolvedValue(14);
    const result = await service.findCurrent('org-1');
    expect(result.quantityReconciliation).toEqual({
      estimatedEmployeesAtSignup: 8,
      actualEmployees: 14,
      minimumBillableEmployees: 10,
      purchasedBillableEmployees: 10,
      currentBillableEmployees: 14,
      additionalEmployeesRequiringConfirmation: 4,
      removalEffectiveAt: endsAt,
      changeRequiresAdministratorConfirmation: true,
      chargeOnReconciliation: false,
    });
  });

  it('uses the ten employee floor and does not invent purchase history when billing data is absent', async () => {
    prisma.tenantSubscription.findUnique.mockResolvedValue(null);
    prisma.organization.findUnique.mockResolvedValue({ settings: {} });
    prisma.organizationMembership.count.mockResolvedValue(3);
    prisma.employeeProfile.count.mockResolvedValue(3);
    const result = await service.findCurrent('org-1');
    expect(result.quantityReconciliation).toMatchObject({ estimatedEmployeesAtSignup: null, actualEmployees: 3, currentBillableEmployees: 10, purchasedBillableEmployees: null, changeRequiresAdministratorConfirmation: false });
  });

  it('calculates subscription totals from active employees with the ten employee floor, not registered users', async () => {
    prisma.organizationMembership.count.mockResolvedValue(4);
    prisma.employeeProfile.count.mockResolvedValue(3);
    current.price.amountMinor = 599900;
    current.entitlements = { maxUsers: 100, maxEmployees: 100, perUserMonthlyFeeMinor: 5900 };
    current.plan.entitlements = current.entitlements;
    const result = await service.findCurrent('org-1');
    expect(result.usage).toMatchObject({ billableUsers: 4, employeeCount: 3, monthlyTotalMinor: 658900, billingTotalMinor: 658900 });
    expect(result.quantityReconciliation).toMatchObject({ actualEmployees: 3, minimumBillableEmployees: 10, currentBillableEmployees: 10 });
  });

  it('uses saved tenant pricing rules for minimums, inclusions, discounts, credits and tax', async () => {
    prisma.employeeProfile.count.mockResolvedValue(3);
    current.price.amountMinor = 1000;
    current.entitlements = { minimumBillableEmployees: 5, includedEmployees: 2, perUserMonthlyFeeMinor: 100, discountBasisPoints: 1000, creditMinor: 20, taxRateBasisPoints: 1000, taxMode: 'EXCLUSIVE' };
    const result = await service.findCurrent('org-1');
    expect(result.usage).toMatchObject({ monthlyTotalMinor: 1760, billingTotalMinor: 1760 });
    expect(result.quantityReconciliation).toMatchObject({ minimumBillableEmployees: 10, currentBillableEmployees: 10 });
  });

  it('schedules and cancels a lower employee capacity at the renewal date', async () => {
    current.entitlements = { maxEmployees: 10, additionalEmployeeCapacity: 10 };
    current.plan.entitlements = current.entitlements;
    prisma.employeeProfile.count.mockResolvedValue(12);

    const scheduled = await service.scheduleEmployeeCapacity('org-1', 'admin', 15);
    expect(scheduled).toMatchObject({ scheduledEmployeeCapacity: 15, currentCapacity: 20, activeEmployees: 12 });
    expect(current.scheduledEmployeeCapacity).toBe(15);
    expect(current.scheduledEmployeeCapacityAt).toEqual(endsAt);

    await expect(service.scheduleEmployeeCapacity('org-1', 'admin', 11)).rejects.toThrow('active employees');
    await expect(service.scheduleEmployeeCapacity('org-1', 'admin', 10)).rejects.toThrow();

    await expect(service.cancelEmployeeCapacity('org-1', 'admin')).resolves.toEqual({ cancelled: true });
    expect(current.scheduledEmployeeCapacity).toBeNull();
  });

  it('keeps repeated identical employee-capacity schedules idempotent', async () => {
    current.entitlements = { maxEmployees: 10, additionalEmployeeCapacity: 10 };
    current.plan.entitlements = current.entitlements;
    prisma.employeeProfile.count.mockResolvedValue(12);

    const first = await service.scheduleEmployeeCapacity('org-1', 'admin', 15);
    const second = await service.scheduleEmployeeCapacity('org-1', 'admin', 15);
    expect(first.unchanged).toBeUndefined();
    expect(second.unchanged).toBe(true);
    expect(events.filter((event) => event.action === 'subscription.employee_capacity_reduction.scheduled')).toHaveLength(1);
  });
});
