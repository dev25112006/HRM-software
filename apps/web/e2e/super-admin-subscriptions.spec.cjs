const { test, expect } = require('@playwright/test');

const orgId = '11111111-1111-4111-8111-111111111111';
const subscription = {
  id: '22222222-2222-4222-8222-222222222222',
  organizationId: orgId,
  planId: '33333333-3333-4333-8333-333333333333',
  priceId: '44444444-4444-4444-8444-444444444444',
  status: 'ACTIVE',
  startsAt: '2026-01-01T00:00:00.000Z',
  endsAt: '2027-01-01T00:00:00.000Z',
  billingCountry: 'IN',
  billingCurrency: 'INR',
  scheduledEmployeeCapacity: null,
  scheduledEmployeeCapacityAt: null,
  plan: { id: '33333333-3333-4333-8333-333333333333', key: 'professional', name: 'Professional', tierRank: 1, entitlements: { maxEmployees: 10 }, prices: [] },
  price: { id: '44444444-4444-4444-8444-444444444444', billingInterval: 'YEARLY', amountMinor: 19900, currency: 'INR' },
  usage: {
    registeredUsers: 8,
    activeEmployees: 12,
    baseEmployeeCapacity: 10,
    purchasedAdditionalEmployeeCapacity: 5,
    totalEmployeeCapacity: 15,
  },
  payments: [{ id: 'payment-1', provider: 'payu', providerPaymentId: 'txn-1', status: 'SUCCEEDED', amountMinor: 2388000, currency: 'INR', verifiedAt: '2026-01-02T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' }],
  redemptions: [{ id: 'redemption-1', status: 'CONFIRMED', discountMinor: 10000, originalTotalMinor: 2388000, finalTotalMinor: 2378000, confirmedAt: '2026-01-02T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', discount: { id: 'discount-1', name: 'Founding offer', code: 'FOUNDING10', isFoundingOffer: true, discountType: 'PERCENTAGE', value: 1000, currency: null }, order: { id: 'order-1', status: 'COMPLETED', amountMinor: 2378000, currency: 'INR', discountCode: 'FOUNDING10', discountMinor: 10000 } }],
  events: [{ id: 'event-1', action: 'subscription.renew.payment_verified', createdAt: '2026-01-02T00:00:00.000Z', actor: { firstName: 'Platform', lastName: 'Admin' } }],
};

const organization = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Acme HRM',
  email: 'hr@acme.test',
  slug: 'acme',
  status: 'ACTIVE',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  _count: { memberships: 8, employeeProfiles: 12 },
};

const assignmentPlans = [
  {
    id: '33333333-3333-4333-8333-333333333333',
    key: 'professional',
    name: 'Professional',
    description: 'Core HR',
    isActive: true,
    tierRank: 1,
    entitlements: { maxUsers: 25, maxEmployees: 20, minimumBillableEmployees: 10 },
    product: { slug: 'hrm', isActive: true },
    prices: [
      { id: 'professional-yearly', pricingKind: 'BASE', currency: 'INR', billingInterval: 'YEARLY', amountMinor: 19900, version: 1, isActive: true },
      { id: 'professional-addon-yearly', pricingKind: 'ADD_ON', currency: 'INR', billingInterval: 'YEARLY', amountMinor: 17900, version: 1, isActive: true },
    ],
  },
  {
    id: '66666666-6666-4666-8666-666666666666',
    key: 'enterprise',
    name: 'Enterprise',
    description: 'Advanced HR',
    isActive: true,
    tierRank: 2,
    entitlements: { maxUsers: 100, maxEmployees: 100, minimumBillableEmployees: 10, salesEnabled: true },
    product: { slug: 'hrm', isActive: true },
    prices: [{ id: 'enterprise-yearly', pricingKind: 'BASE', currency: 'INR', billingInterval: 'YEARLY', amountMinor: 39900, version: 1, isActive: true }],
  },
];

const tenantPlans = [
  {
    id: 'tenant-professional',
    key: 'professional',
    name: 'Professional',
    description: 'Core HR',
    tierRank: 1,
    isActive: true,
    entitlements: { maxEmployees: 20, maxUsers: 25, perUserMonthlyFeeMinor: 5000, minimumBillableEmployees: 10, modules: ['employees'] },
    prices: [{ id: 'tenant-professional-yearly', amountMinor: 19900, currency: 'INR', billingInterval: 'YEARLY' }],
  },
  {
    id: 'tenant-enterprise',
    key: 'enterprise',
    name: 'Enterprise',
    description: 'Advanced HR',
    tierRank: 2,
    isActive: true,
    entitlements: { maxEmployees: 100, maxUsers: 100, perUserMonthlyFeeMinor: 10000, minimumBillableEmployees: 10, modules: ['employees', 'payroll'] },
    prices: [{ id: 'tenant-enterprise-yearly', amountMinor: 39900, currency: 'INR', billingInterval: 'YEARLY' }],
  },
];

function activeTenantSubscription(plan = tenantPlans[0], price = plan.prices[0]) {
  return {
    subscription: {
      id: 'tenant-subscription',
      status: 'ACTIVE',
      accessRestricted: false,
      renewalRequired: false,
      intentionallyPaused: false,
      startsAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2027-01-01T00:00:00.000Z',
      billingCountry: 'IN',
      billingCurrency: 'INR',
      scheduledEmployeeCapacity: null,
      scheduledEmployeeCapacityAt: null,
      plan: { id: plan.id, key: plan.key, name: plan.name, tierRank: plan.tierRank },
      price,
      entitlements: { ...plan.entitlements, additionalEmployeeCapacity: 5 },
    },
    usage: {
      billableUsers: 8,
      employeeCount: 12,
      userLimit: 25,
      employeeLimit: 15,
      availableSeats: 17,
      availableEmployees: 3,
      perUserMonthlyFeeMinor: 5000,
      employeeAddOnPriceMinor: 2500,
      flatMonthlyFeeMinor: 0,
      monthlyTotalMinor: 59900,
      billingTotalMinor: 718800,
      billingInterval: price.billingInterval,
      isWithinLimit: true,
      isWithinEmployeeLimit: true,
    },
    quantityReconciliation: {
      estimatedEmployeesAtSignup: 10,
      actualEmployees: 12,
      minimumBillableEmployees: 10,
      purchasedBillableEmployees: 15,
      currentBillableEmployees: 12,
      additionalEmployeesRequiringConfirmation: 0,
      removalEffectiveAt: '2027-01-01T00:00:00.000Z',
      changeRequiresAdministratorConfirmation: false,
      chargeOnReconciliation: false,
    },
    daysRemaining: 3,
  };
}

async function mockPlatform(page, { unauthorized = false } = {}) {
  const localOrigin = new URL(process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000').origin;
  await page.route('**/*', async (route) => {
    const requestUrl = new URL(route.request().url());
    const requestPath = requestUrl.pathname;
    if (requestPath.endsWith('/auth/me')) {
      if (unauthorized) {
        await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Forbidden' }) });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 'platform-admin', email: 'admin@example.test', firstName: 'Platform', lastName: 'Admin' },
          organization: null,
          role: 'platform_admin',
          permissions: ['platform.tenants.manage', 'platform.tenants.view', 'platform.users.manage', 'platform.users.view'],
          planModules: [],
          mustChangePassword: false,
        }),
      });
      return;
    }
    if (requestPath.endsWith('/platform/me')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'platform-admin', email: 'admin@example.test', firstName: 'Platform', lastName: 'Admin', platformPermissions: ['platform.tenants.view', 'platform.tenants.manage', 'platform.plans.manage', 'platform.users.view', 'platform.users.manage'] }),
      });
      return;
    }
    if (requestUrl.origin !== localOrigin) {
      await route.abort();
      return;
    }
    await route.continue();
  });
  await page.route('**/api/v1/admin/discounts', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
  await page.route(/\/platform\/subscriptions(?:\?.*)?$/, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{
          organization: { id: orgId, name: 'Acme HRM', email: 'hr@acme.test', slug: 'acme', status: 'ACTIVE', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', _count: { memberships: 8, employeeProfiles: 12 } },
          subscription,
        }],
        meta: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      }),
    });
  });
  await page.route(/\/platform\/plans(?:\?.*)?$/, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.continue();
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([subscription.plan]) });
  });
  await page.route(/\/platform\/organizations(?:\?.*)?$/, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.continue();
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: orgId, name: 'Acme HRM', slug: 'acme', status: 'ACTIVE', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', _count: { memberships: 8, employeeProfiles: 12 } }], meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 } }) });
  });
  await page.route(`**/platform/organizations/${orgId}/subscription`, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(subscription) });
    } else {
      await route.continue();
    }
  });
}

async function mockTenant(page, { current = activeTenantSubscription(), plans = tenantPlans, payments = [], events = [] } = {}) {
  const localOrigin = new URL(process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000').origin;
  await page.route('**/*', async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.pathname.endsWith('/auth/me')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 'org-admin', email: 'admin@acme.test', firstName: 'Acme', lastName: 'Admin' },
          organization: { id: organization.id, name: organization.name },
          role: 'org_admin',
          permissions: ['subscriptions.view', 'subscriptions.billing.manage'],
          planModules: [],
          mustChangePassword: false,
        }),
      });
      return;
    }
    if (requestUrl.origin !== localOrigin) {
      await route.abort();
      return;
    }
    await route.continue();
  });
  await page.route(/\/subscriptions\/current(?:\?.*)?$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) });
  });
  await page.route(/\/subscriptions\/plans(?:\?.*)?$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(plans) });
  });
  await page.route(/\/subscriptions\/history(?:\?.*)?$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(events) });
  });
  await page.route(/\/subscriptions\/payments(?:\?.*)?$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payments) });
  });
}

async function mockAssignmentPage(page, { deploymentEnabled = true, catalogApproved = true } = {}) {
  let saved = null;
  const assignmentRequests = [];
  const plans = assignmentPlans.map((plan) => plan.key === 'enterprise'
    ? { ...plan, entitlements: { ...plan.entitlements, salesEnabled: catalogApproved } }
    : plan);
  await mockPlatform(page);
  await page.route(/\/platform\/plans(?:\?.*)?$/, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.continue();
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(plans) });
  });
  await page.route(/\/platform\/subscriptions(?:\?.*)?$/, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{ organization, subscription: saved }],
        meta: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      }),
    });
  });
  await page.route(`**/platform/organizations/${orgId}/subscription`, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(saved ?? {}) });
      return;
    }
    const body = route.request().postDataJSON();
    assignmentRequests.push(body);
    if (body.planKey === 'enterprise' && (!deploymentEnabled || !catalogApproved)) {
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'PLAN_2_SALES_PENDING_OWNER_CLEARANCE' }),
      });
      return;
    }
    const plan = plans.find((item) => item.key === body.planKey);
    const price = plan.prices.find((item) => item.id === body.priceId);
    saved = {
      id: 'assigned-subscription',
      organizationId: orgId,
      planId: plan.id,
      priceId: price?.id ?? null,
      status: body.status,
      startsAt: '2026-12-29T00:00:00.000Z',
      endsAt: '2027-12-29T00:00:00.000Z',
      billingCountry: body.billingCountry,
      billingCurrency: body.billingCurrency,
      plan,
      price,
      usage: {
        registeredUsers: 8,
        employeeCount: body.employeeCount,
        baseEmployeeCapacity: plan.entitlements.maxEmployees,
        purchasedAdditionalEmployeeCapacity: body.additionalEmployeeCapacity,
        totalEmployeeCapacity: plan.entitlements.maxEmployees + body.additionalEmployeeCapacity,
        activeEmployees: body.employeeCount,
        billingTotalMinor: (price?.amountMinor ?? 0) * Math.max(10, body.employeeCount) * 12,
        billingInterval: price?.billingInterval,
        perUserMonthlyFeeMinor: 0,
      },
      entitlements: { additionalEmployeeCapacity: body.additionalEmployeeCapacity },
      payments: [],
      redemptions: [],
      events: [],
    };
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(saved) });
  });
  return { assignmentRequests, getSaved: () => saved };
}

async function assignFromPlatform(page, planKey, status = 'ACTIVE') {
  await page.goto('/platform/subscriptions');
  const organizationSelect = page.getByLabel('Organization', { exact: true });
  await expect(organizationSelect.locator(`option[value="${orgId}"]`)).toHaveCount(1);
  await organizationSelect.selectOption(orgId);
  await page.getByLabel('Plan').selectOption(planKey);
  await page.getByLabel('Assignment status').selectOption(status);
  await page.getByRole('button', { name: 'Review assignment' }).click();
  await page.getByRole('button', { name: 'Confirm assignment' }).click();
}

test('Super Admin opens subscription details and sees all operational information', async ({ page }) => {
  await mockPlatform(page);
  await page.goto('/platform/subscriptions');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Subscriptions', level: 1 })).toBeVisible();
  await expect(page.getByText('Acme HRM')).toBeVisible();
  await page.getByRole('button', { name: 'View details' }).click();
  await expect(page.getByRole('heading', { name: 'Acme HRM subscription' })).toBeVisible();
  await expect(page.getByText(/Subscription ID/i)).toBeVisible();
  await expect(page.getByText(/Professional \/ ACTIVE/i)).toBeVisible();
  await expect(page.getByText(/IN \/ INR/i)).toBeVisible();
  await expect(page.getByText(/YEARLY.*2027/i).last()).toBeVisible();
  await expect(page.getByText(/10 \/ 5/i).last()).toBeVisible();
  await expect(page.getByText(/15 \/ 12/i).last()).toBeVisible();
  await expect(page.getByText(/txn-1/i)).toBeVisible();
  await expect(page.getByText(/FOUNDING10/i)).toBeVisible();
  await expect(page.getByText(/subscription.renew.payment_verified/i)).toBeVisible();
});

test('Super Admin schedule, reject invalid input, and cancel employee capacity reduction', async ({ page }) => {
  let scheduled = { ...subscription };
  let scheduleCalls = 0;
  let cancelCalls = 0;
  await mockPlatform(page);
  await page.route(`**/subscriptions/${orgId}/employee-capacity/schedule`, async (route) => {
    scheduleCalls++;
    const body = route.request().postDataJSON();
    if (!Number.isSafeInteger(body.quantity) || body.quantity < 10) {
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'Enter a whole employee capacity of at least 10.' }) });
      return;
    }
    scheduled = { ...scheduled, scheduledEmployeeCapacity: body.quantity, scheduledEmployeeCapacityAt: '2027-01-01T00:00:00.000Z' };
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ scheduledEmployeeCapacity: body.quantity, effectiveAt: scheduled.scheduledEmployeeCapacityAt }) });
  });
  await page.route(`**/subscriptions/${orgId}/employee-capacity/cancel`, async (route) => {
    cancelCalls++;
    scheduled = { ...scheduled, scheduledEmployeeCapacity: null, scheduledEmployeeCapacityAt: null };
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ cancelled: true }) });
  });
  await page.route(`**/platform/organizations/${orgId}/subscription`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(scheduled) });
  });

  await page.goto('/platform/subscriptions');
  await page.getByRole('button', { name: 'View details' }).click();
  const quantity = page.getByRole('spinbutton', { name: 'Requested capacity' });
  await quantity.fill('5');
  await page.getByRole('button', { name: 'Schedule reduction' }).click();
  await expect(page.getByRole('main').getByRole('alert').first()).toContainText('at least 10');
  await quantity.fill('12');
  await page.getByRole('button', { name: 'Schedule reduction' }).dblclick();
  await expect.poll(() => scheduleCalls).toBe(1);
  await expect(page.getByText(/Capacity 12 effective/i)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel scheduled reduction' }).click();
  await expect.poll(() => cancelCalls).toBe(1);
  await expect(page.getByText('No pending reduction.')).toBeVisible();
});

test('Unauthorized users cannot access Super Admin subscription details', async ({ page }) => {
  await mockPlatform(page, { unauthorized: true });
  await page.goto('/platform/subscriptions');
  await expect(page.getByText('You do not have access to the platform administration area.')).toBeVisible();
});

test('Super Admin saves versioned currency prices and tax settings, then reloads persisted values', async ({ page }) => {
  const planId = '55555555-5555-4555-8555-555555555555';
  const prices = [];
  const rates = {
    BASE: { INR: { YEARLY: 19900, SIX_MONTHLY: 23900 }, USD: { YEARLY: 1000 }, AED: { YEARLY: 3700 }, SAR: { YEARLY: 3800 } },
    ADD_ON: { INR: { YEARLY: 17900, SIX_MONTHLY: 21500 }, USD: { YEARLY: 900 }, AED: { YEARLY: 3300 }, SAR: { YEARLY: 3400 } },
  };
  for (const [pricingKind, currencies] of Object.entries(rates)) {
    for (const [currency, cycles] of Object.entries(currencies)) {
      for (const [billingInterval, amountMinor] of Object.entries(cycles)) {
        prices.push({ id: `${pricingKind}-${currency}-${billingInterval}`, pricingKind, currency, billingInterval, amountMinor, version: 1, isActive: true });
      }
    }
  }
  let plan = {
    id: planId,
    key: 'professional',
    name: 'Professional',
    description: 'Core HR',
    isActive: true,
    tierRank: 1,
    entitlements: { maxUsers: 15, maxEmployees: 15, minimumBillableEmployees: 10, taxRateBasisPoints: 1800, taxMode: 'INCLUSIVE', modules: ['dashboard', 'employees'] },
    prices,
    product: { slug: 'hrm', name: 'HRM', isActive: true },
  };
  let savedPriceRequests = 0;
  await mockPlatform(page);
  await page.route(/\/platform\/plans(?:\?.*)?$/, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.continue();
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([plan]) });
  });
  await page.route('**/platform/plans/modules', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ key: 'dashboard', label: 'Dashboard' }, { key: 'employees', label: 'Employee management' }, { key: 'attendance', label: 'Attendance' }]) });
  });
  await page.route(`**/platform/plans/${planId}`, async (route) => {
    const body = route.request().postDataJSON();
    plan = { ...plan, ...body };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(plan) });
  });
  await page.route(`**/api/v1/admin/plans/${planId}/prices`, async (route) => {
    const body = route.request().postDataJSON();
    savedPriceRequests++;
    for (const price of prices) {
      if (price.pricingKind === body.pricingKind && price.currency === body.currency && price.billingInterval === body.interval) price.isActive = false;
    }
    const priorVersions = prices.filter((price) => price.pricingKind === body.pricingKind && price.currency === body.currency && price.billingInterval === body.interval);
    prices.push({ id: `price-${savedPriceRequests}`, pricingKind: body.pricingKind, currency: body.currency, billingInterval: body.interval, amountMinor: body.amountMinor, version: priorVersions.length + 1, isActive: true });
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(prices[prices.length - 1]) });
  });

  await page.goto('/platform/plans');
  await expect(page.getByRole('heading', { name: 'Subscription plans' })).toBeVisible();
  await page.getByLabel('USD yearly base rate').fill('11');
  await page.getByLabel('USD tax rate in basis points').fill('500');
  await page.getByLabel('USD tax mode').selectOption('EXCLUSIVE');
  await page.getByRole('button', { name: 'Save plan' }).click();

  await expect(page.getByText(/and its currency price versions were saved/i)).toBeVisible();
  await expect.poll(() => savedPriceRequests).toBe(1);
  await expect.poll(() => plan.entitlements.taxByCurrency?.USD?.taxMode).toBe('EXCLUSIVE');
  await expect.poll(() => prices.find((price) => price.pricingKind === 'BASE' && price.currency === 'USD' && price.billingInterval === 'YEARLY' && price.isActive)?.amountMinor).toBe(1100);
  await expect(page.getByLabel('USD yearly base rate')).toHaveValue('11');
  await expect(page.getByLabel('USD tax mode')).toHaveValue('EXCLUSIVE');
});

test('Enterprise uses the shared currency pricing editor and validates its ten employee minimum', async ({ page }) => {
  const planId = '77777777-7777-4777-8777-777777777777';
  const prices = [
    { id: 'enterprise-inr-monthly-legacy', pricingKind: 'LEGACY_FLAT', currency: 'INR', billingInterval: 'MONTHLY', amountMinor: 899_900, version: 1, isActive: true },
    { id: 'enterprise-inr-yearly-legacy', pricingKind: 'LEGACY_FLAT', currency: 'INR', billingInterval: 'YEARLY', amountMinor: 9_898_900, version: 1, isActive: true },
  ];
  let plan = {
    id: planId,
    key: 'enterprise',
    name: 'Enterprise',
    description: 'Advanced HR',
    isActive: false,
    tierRank: 2,
    entitlements: { maxUsers: 60, maxEmployees: 60, minimumBillableEmployees: 10, salesEnabled: false },
    prices,
    product: { slug: 'hrm', name: 'HRM', isActive: true },
  };
  const savedPriceRequests = [];
  let planUpdates = 0;
  await mockPlatform(page);
  await page.route(/\/platform\/plans(?:\?.*)?$/, async (route) => {
    if (route.request().resourceType() === 'document') return route.continue();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([plan]) });
  });
  await page.route('**/platform/plans/modules', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
  await page.route(`**/platform/plans/${planId}`, async (route) => {
    planUpdates++;
    plan = { ...plan, ...route.request().postDataJSON() };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(plan) });
  });
  await page.route(`**/api/v1/admin/plans/${planId}/prices`, async (route) => {
    const body = route.request().postDataJSON();
    savedPriceRequests.push(body);
    prices.push({ id: `enterprise-added-${savedPriceRequests.length}`, pricingKind: body.pricingKind, currency: body.currency, billingInterval: body.interval, amountMinor: body.amountMinor, version: 2, isActive: true });
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(prices.at(-1)) });
  });

  await page.goto('/platform/plans');
  await expect(page.getByRole('heading', { name: 'Subscription plans' })).toBeVisible();
  const enterprise = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Enterprise' }) });
  await expect(enterprise.getByLabel('INR yearly base rate')).toHaveValue('');
  await expect(enterprise.getByLabel('INR six-monthly base rate')).toHaveValue('');
  await expect(enterprise.getByLabel('USD yearly base rate')).toHaveValue('');
  await expect(enterprise.getByLabel('USD six-monthly base rate')).toBeDisabled();
  await expect(enterprise.getByLabel('SAR tax rate in basis points')).toBeVisible();
  await expect(enterprise.getByLabel('SAR tax mode')).toBeVisible();
  await expect(enterprise.getByText('No current per-employee prices configured')).toBeVisible();

  const minimum = enterprise.getByLabel('Minimum employees (minimum 10)');
  for (const invalid of ['9', '-1', '10.5']) {
    await minimum.fill(invalid);
    await enterprise.getByRole('button', { name: 'Save plan' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('whole number of at least 10');
    expect(planUpdates).toBe(0);
  }

  await minimum.fill('10');
  await enterprise.getByLabel('USD yearly base rate').fill('91');
  await enterprise.getByLabel('USD tax rate in basis points').fill('825');
  await enterprise.getByLabel('USD tax mode').selectOption('EXCLUSIVE');
  await enterprise.getByRole('button', { name: 'Save plan' }).click();
  await expect(page.getByText(/and its currency price versions were saved/i)).toBeVisible();
  expect(planUpdates).toBe(1);
  expect(plan.entitlements).toMatchObject({ minimumBillableEmployees: 10, taxByCurrency: { USD: { taxRateBasisPoints: 825, taxMode: 'EXCLUSIVE' } } });
  expect(savedPriceRequests).toContainEqual({ amountMinor: 9_100, currency: 'USD', interval: 'YEARLY', pricingKind: 'BASE' });
  await expect(enterprise.getByLabel('Minimum employees (minimum 10)')).toHaveValue('10');
  await expect(enterprise.getByLabel('USD yearly base rate')).toHaveValue('91');
  await expect(enterprise.getByLabel('USD tax mode')).toHaveValue('EXCLUSIVE');
  await expect(enterprise.getByRole('checkbox', { name: /Sales and checkout enabled/ })).not.toBeChecked();
});

test('Super Admin assigns Professional and reloads the persisted employee count, cycle, and capacity', async ({ page }) => {
  const { assignmentRequests, getSaved } = await mockAssignmentPage(page);
  await page.goto('/platform/subscriptions');
  const organizationSelect = page.getByLabel('Organization', { exact: true });
  await expect(organizationSelect.locator(`option[value="${orgId}"]`)).toHaveCount(1);
  await organizationSelect.selectOption(orgId);
  await page.getByLabel('Plan').selectOption('professional');
  await page.getByLabel('Assignment status').selectOption('ACTIVE');
  await page.getByLabel('Additional employee capacity').fill('2');
  await expect(page.getByText(/Estimated cycle total:/)).toContainText('12 months');
  await page.getByRole('button', { name: 'Review assignment' }).click();
  await page.getByRole('button', { name: 'Confirm assignment' }).click();

  await expect(page.getByText('Subscription assignment saved', { exact: false })).toBeVisible();
  expect(assignmentRequests).toHaveLength(1);
  expect(assignmentRequests[0]).toMatchObject({
    planKey: 'professional',
    priceId: 'professional-yearly',
    status: 'ACTIVE',
    billingCountry: 'IN',
    billingCurrency: 'INR',
    employeeCount: 12,
    additionalEmployeeCapacity: 2,
  });
  expect(getSaved()).toMatchObject({
    status: 'ACTIVE',
    billingCountry: 'IN',
    billingCurrency: 'INR',
    price: { billingInterval: 'YEARLY' },
    usage: { purchasedAdditionalEmployeeCapacity: 2 },
  });
  await expect(page.getByRole('row').filter({ hasText: 'Acme HRM' })).toContainText('Professional');
  await expect(page.getByRole('row').filter({ hasText: 'Acme HRM' })).toContainText('YEARLY');
});

test('Super Admin can assign Enterprise only when both approval gates are enabled', async ({ page }) => {
  const { assignmentRequests, getSaved } = await mockAssignmentPage(page, { deploymentEnabled: true, catalogApproved: true });
  await assignFromPlatform(page, 'enterprise');

  await expect(page.getByText('Subscription assignment saved', { exact: false })).toBeVisible();
  expect(assignmentRequests[0]).toMatchObject({ planKey: 'enterprise', priceId: 'enterprise-yearly', status: 'ACTIVE' });
  expect(getSaved()).toMatchObject({ plan: { key: 'enterprise' }, price: { id: 'enterprise-yearly' } });
});

for (const scenario of [
  { title: 'catalog approval is disabled', deploymentEnabled: true, catalogApproved: false },
  { title: 'deployment safety gate is disabled', deploymentEnabled: false, catalogApproved: true },
]) {
  test(`Super Admin assignment displays API denial when ${scenario.title}`, async ({ page }) => {
    const { assignmentRequests, getSaved } = await mockAssignmentPage(page, scenario);
    await assignFromPlatform(page, 'enterprise');

    await expect(page.getByRole('main').getByRole('alert')).toContainText('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    expect(assignmentRequests).toHaveLength(1);
    expect(getSaved()).toBeNull();
  });
}

test('Super Admin assignment surfaces a billing-currency mismatch response', async ({ page }) => {
  const { assignmentRequests } = await mockAssignmentPage(page);
  await page.route(`**/platform/organizations/${orgId}/subscription`, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
      return;
    }
    assignmentRequests.push(route.request().postDataJSON());
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'BILLING_CURRENCY_MUST_MATCH_CONFIRMED_COUNTRY' }),
    });
  });
  await page.goto('/platform/subscriptions');
  const organizationSelect = page.getByLabel('Organization', { exact: true });
  await expect(organizationSelect.locator(`option[value="${orgId}"]`)).toHaveCount(1);
  await organizationSelect.selectOption(orgId);
  await page.getByLabel('Plan').selectOption('professional');
  await page.getByLabel('Billing country').selectOption('SA');
  await page.getByRole('button', { name: 'Review assignment' }).click();
  await page.getByRole('button', { name: 'Confirm assignment' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('BILLING_CURRENCY_MUST_MATCH_CONFIRMED_COUNTRY');
  expect(assignmentRequests[0]).toMatchObject({ billingCountry: 'SA', billingCurrency: 'SAR' });
});

test('Super Admin subscriptions expose loading, empty, and API error states', async ({ page }) => {
  let releaseList;
  let listRequestStarted;
  const listStarted = new Promise((resolve) => { listRequestStarted = resolve; });
  await mockPlatform(page);
  await page.route(/\/platform\/subscriptions(?:\?.*)?$/, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.continue();
      return;
    }
    listRequestStarted();
    await new Promise((resolve) => { releaseList = resolve; });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [], meta: { page: 1, pageSize: 25, total: 0, totalPages: 0 } }),
    });
  });
  const requestStarted = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith('/platform/subscriptions'));
  await page.goto('/platform/subscriptions');
  await requestStarted;
  await listStarted;
  await expect(page.getByText('Loading subscriptions…')).toBeVisible();
  releaseList();
  await expect(page.getByText('No organizations match these filters.')).toBeVisible();

  await page.route(/\/platform\/subscriptions(?:\?.*)?$/, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.continue();
      return;
    }
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'Subscription service unavailable' }) });
  });
  await page.reload();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Subscription service unavailable');
  await expect(page.getByText('Subscriptions could not be loaded.')).toBeVisible();
});

test('Organization admin adds employee capacity and forwards the mocked prorated amount to PayU', async ({ page }) => {
  await mockTenant(page);
  const payuRequests = [];
  await page.route(/\/subscriptions\/add-on-employees\/checkout$/, async (route) => {
    expect(route.request().postDataJSON()).toEqual({ quantity: 2 });
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        paymentSession: {
          provider: 'payu',
          checkoutUrl: 'https://test.payu.in/_payment',
          fields: { key: 'test-key', txnid: 'mock-addon', amount: '123.45' },
        },
      }),
    });
  });
  await page.route('https://test.payu.in/**', async (route) => {
    payuRequests.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Mock PayU form received</p>' });
  });
  await page.goto('/subscription');
  await page.getByRole('button', { name: 'Add Employee Capacity' }).click();
  await page.getByLabel('Additional employees to purchase').fill('2');
  await expect(page.getByText(/server calculates remaining-term proration/i)).toBeVisible();
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await expect.poll(() => payuRequests.length).toBe(1);
  expect(payuRequests[0]).toContain('amount=123.45');
});

test('Professional upgrade uses the selected Enterprise price and forwards its prorated checkout amount', async ({ page }) => {
  await mockTenant(page);
  const checkoutRequests = [];
  const payuRequests = [];
  await page.route(/\/subscriptions\/checkout$/, async (route) => {
    checkoutRequests.push(route.request().postDataJSON());
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        paymentSession: {
          provider: 'payu',
          checkoutUrl: 'https://test.payu.in/_payment',
          fields: { key: 'test-key', txnid: 'mock-upgrade', amount: '850.00' },
        },
      }),
    });
  });
  await page.route('https://test.payu.in/**', async (route) => {
    payuRequests.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Mock PayU form received</p>' });
  });
  await page.goto('/subscription');
  await page.getByRole('button', { name: 'Upgrade Plan' }).click();
  await expect.poll(() => checkoutRequests.length).toBe(1);
  expect(checkoutRequests[0]).toMatchObject({
    planKey: 'enterprise',
    priceId: 'tenant-enterprise-yearly',
    interval: 'YEARLY',
    action: 'UPGRADE',
  });
  await expect.poll(() => payuRequests.length).toBe(1);
  expect(payuRequests[0]).toContain('amount=850.00');
});

test('Enterprise renewal uses its persisted price cycle and displayed billable employee count', async ({ page }) => {
  const enterprise = tenantPlans[1];
  const current = activeTenantSubscription(enterprise, enterprise.prices[0]);
  await mockTenant(page, { current });
  const checkoutRequests = [];
  const payuRequests = [];
  await page.route(/\/subscriptions\/checkout$/, async (route) => {
    checkoutRequests.push(route.request().postDataJSON());
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        paymentSession: {
          provider: 'payu',
          checkoutUrl: 'https://test.payu.in/_payment',
          fields: { key: 'test-key', txnid: 'mock-renewal', amount: '718.80' },
        },
      }),
    });
  });
  await page.route('https://test.payu.in/**', async (route) => {
    payuRequests.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Mock PayU form received</p>' });
  });
  await page.goto('/subscription');
  await expect(page.getByText(/Active employees: 12 · billable employees: 12/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Renew Plan' }).click();
  await expect.poll(() => checkoutRequests.length).toBe(1);
  expect(checkoutRequests[0]).toMatchObject({
    planKey: 'enterprise',
    priceId: 'tenant-enterprise-yearly',
    interval: 'YEARLY',
    action: 'RENEW',
  });
  await expect.poll(() => payuRequests.length).toBe(1);
  expect(payuRequests[0]).toContain('amount=718.80');
});

test('Super Admin creates and edits discount expiry and usage limits, then reloads saved configuration', async ({ page }) => {
  const rows = [];
  let discountId = 0;
  const saveRequests = [];
  await mockPlatform(page);
  await page.route('**/api/v1/admin/discounts**', async (route) => {
    const method = route.request().method();
    const path = new URL(route.request().url()).pathname;
    if (method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
      return;
    }
    const body = route.request().postDataJSON();
    saveRequests.push({ path, body });
    if (path.endsWith('/update')) {
      Object.assign(rows[0], body);
    } else {
      rows.push({ ...body, id: `discount-${++discountId}`, _count: { redemptions: 0 } });
    }
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(rows[0]) });
  });
  await page.goto('/platform/plans');
  const discountForm = page.locator('form').filter({ has: page.getByLabel('Discount name') });
  await page.getByLabel('Discount name').fill('Year-end offer');
  await page.getByLabel('Discount code').fill('YEAR_END');
  await discountForm.locator('input[required][type="number"]').nth(0).fill('1000');
  await discountForm.locator('input[required][type="number"]').nth(1).fill('1');
  await page.getByLabel('Starts at').fill('2026-12-01T10:00');
  await page.getByLabel('Expires at').fill('2027-01-15T10:00');
  await page.getByPlaceholder('Maximum uses (optional)').fill('2');
  await page.getByLabel('Active', { exact: true }).check();
  await page.getByRole('button', { name: 'Create discount' }).click();
  await expect(page.getByRole('status')).toContainText('Discount saved');
  expect(saveRequests[0].body).toMatchObject({
    code: 'YEAR_END',
    value: 1000,
    maxUses: 2,
    maxUsesPerCustomer: 1,
    allowStacking: false,
  });
  await expect(page.getByText(/YEAR_END.*Year-end offer/)).toBeVisible();

  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Expires at').fill('2027-02-01T10:00');
  await page.getByPlaceholder('Maximum uses (optional)').fill('3');
  await page.getByRole('button', { name: 'Update discount' }).click();
  await expect(page.getByRole('status')).toContainText('Discount saved');
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByLabel('Expires at')).toHaveValue('2027-02-01T10:00');
  await expect(page.getByPlaceholder('Maximum uses (optional)')).toHaveValue('3');
  expect(saveRequests[1].path).toContain('/discount-1/update');
});

test('Super Admin can delete an organization only after slug confirmation', async ({ page }) => {
  await mockPlatform(page);
  let deleteRequests = 0;
  await page.route(`**/platform/organizations/${orgId}`, async (route) => {
    if (route.request().method() !== 'DELETE') {
      await route.continue();
      return;
    }
    deleteRequests++;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ deleted: true, organizationId: orgId, name: 'Acme HRM', slug: 'acme' }),
    });
  });

  await page.goto('/platform/organizations');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Organizations' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete workspace' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete workspace?' });
  await expect(confirm.getByRole('button', { name: 'Delete workspace' })).toBeDisabled();
  await confirm.getByRole('textbox').fill('acme');
  await confirm.getByRole('button', { name: 'Delete workspace' }).click();
  await expect.poll(() => deleteRequests).toBe(1);
  await expect(page.getByRole('status')).toContainText('Workspace Acme HRM (acme) was deleted.');
});
