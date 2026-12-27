import { UnauthorizedException, BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { CommerceOrderStatus, OutboxStatus, Prisma } from '@prisma/client';
import { createHash, createHmac } from 'node:crypto';
import { CommerceService } from './commerce.service';
import { payuResponseHash } from './payu-hash';

describe('CommerceService payment webhook', () => {
  const secret = 'test-webhook-secret-value-at-least-thirty-two';
  let prisma: any;
  let service: CommerceService;
  const originalSecret = process.env.PAYMENT_WEBHOOK_SECRET;
  const originalOrderSecret = process.env.ORDER_ACCESS_SECRET;
  const originalProviderMode = process.env.PAYMENT_PROVIDER_MODE;
  const originalPlan2Sales = process.env.PLAN_2_SALES_ENABLED;

  it('rejects Plan 2 orders and stale payment sessions while owner clearance gate is closed', async () => {
    delete process.env.PLAN_2_SALES_ENABLED;
    await expect(service.createOrder({ productSlug: 'hrm', planKey: 'enterprise', interval: 'YEARLY', currency: 'INR', organizationName: 'Test org', organizationSlug: 'test-org', ownerName: 'Test owner', ownerEmail: 'owner@example.test' }, 'idempotency-key-1')).rejects.toThrow('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    const accessToken = 'a'.repeat(40);
    prisma.commerceOrder.findUnique.mockResolvedValue({ id: 'order-1', accessTokenHash: createHash('sha256').update(accessToken).digest('hex'), status: CommerceOrderStatus.PENDING_PAYMENT, planSnapshot: { planKey: 'enterprise' } });
    await expect(service.createPaymentSession('order-1', accessToken)).rejects.toThrow('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
  });

  it('serves approved tax-inclusive regional pricing and marks Plan 2 unavailable by default', () => {
    delete process.env.PLAN_2_SALES_ENABLED;
    const catalog = service.approvedPricing();
    expect(catalog.minimumEmployees).toBe(10);
    expect(catalog.taxInclusive).toBe(true);
    const essential = catalog.plans.find((plan) => plan.key === 'essential')!;
    expect(essential.pricing.find((price) => price.region === 'IN' && price.cycle === 'YEARLY')).toMatchObject({ currency: 'INR', monthlyMinor: 19_900, amountForMinimumEmployeesMinor: 2_388_000, tax: { taxableMinor: 16_864, taxMinor: 3_036 } });
    expect(essential.pricing.find((price) => price.region === 'SA' && price.cycle === 'YEARLY')).toMatchObject({ currency: 'SAR', monthlyMinor: 3_800 });
    expect(essential.pricing.find((price) => price.region === 'AE' && price.cycle === 'YEARLY')).toMatchObject({ currency: 'AED', monthlyMinor: 3_700 });
    expect(essential.pricing.find((price) => price.region === 'ROW' && price.cycle === 'YEARLY')).toMatchObject({ currency: 'USD', monthlyMinor: 1_000 });
    expect(catalog.plans.find((plan) => plan.key === 'complete-ai')).toMatchObject({ purchaseAvailable: false });
  });

  it('creates an India approved checkout using server prices and a ten employee minimum', async () => {
    prisma.commerceOrder.findUnique.mockResolvedValue(null);
    prisma.subscriptionPlan.findFirst.mockResolvedValue({ id: 'plan-1', key: 'professional', name: 'Professional', entitlements: {}, product: { id: 'product-1', slug: 'hrm' }, prices: [{ id: 'price-year', billingInterval: 'YEARLY' }] });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.commerceCustomer.upsert.mockResolvedValue({ id: 'customer-1' });
    const tx = { commerceOrder: { create: jest.fn(async ({ data }: any) => ({ ...data, status: 'PENDING_PAYMENT' })) }, commerceOrderItem: { create: jest.fn() } };
    prisma.$transaction.mockImplementation((fn: (value: unknown) => unknown) => fn(tx));
    const result = await service.createApprovedOrder({ plan: 'essential', billingCountry: 'IN', billingCycle: 'YEARLY', employeeCount: 3, organizationName: 'Acme', organizationSlug: 'acme', ownerName: 'Owner', ownerEmail: 'owner@example.test' }, 'approved-order-01');
    expect(result).toMatchObject({ amountMinor: 2_388_000, currency: 'INR', employeeCount: 3, billableEmployees: 10 });
    expect(tx.commerceOrder.create.mock.calls[0][0].data).toMatchObject({ amountMinor: 2_388_000, currency: 'INR', planSnapshot: { approvedPricing: true, billingCountry: 'IN', employeeCount: 3, billableEmployees: 10, termMonths: 12, monthlyPerEmployeeMinor: 19_900, taxSnapshot: { taxableMinor: 2_023_729, taxMinor: 364_271 } } });
    expect(tx.commerceOrderItem.create.mock.calls[0][0].data).toMatchObject({ quantity: 10, totalAmountMinor: 2_388_000, currency: 'INR' });
  });

  it('rejects unsupported country checkout and keeps the Plan 2 gate closed server-side', async () => {
    delete process.env.PLAN_2_SALES_ENABLED;
    const base = { billingCountry: 'IN', billingCycle: 'YEARLY' as const, employeeCount: 10, organizationName: 'Acme', organizationSlug: 'acme', ownerName: 'Owner', ownerEmail: 'owner@example.test' };
    await expect(service.createApprovedOrder({ ...base, plan: 'complete-ai' }, 'approved-order-02')).rejects.toThrow('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    await expect(service.createApprovedOrder({ ...base, plan: 'essential', billingCountry: 'SA' }, 'approved-order-03')).rejects.toThrow('PAYU_CHECKOUT_SUPPORTS_CONFIRMED_INDIA_BILLING_ONLY');
  });

  beforeEach(() => {
    process.env.PLAN_2_SALES_ENABLED = 'true';
    process.env.PAYMENT_WEBHOOK_SECRET = secret;
    process.env.ORDER_ACCESS_SECRET = secret;
    prisma = { commercePayment: { findUnique: jest.fn() }, commerceOrder: { findUnique: jest.fn() }, commerceOutbox: { findUnique: jest.fn(), update: jest.fn() }, subscriptionPlan: { findFirst: jest.fn() }, user: { findUnique: jest.fn() }, commerceCustomer: { upsert: jest.fn() }, $transaction: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([]) };
    service = new CommerceService(prisma, {} as never);
  });

  afterAll(() => {
    if (originalSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET; else process.env.PAYMENT_WEBHOOK_SECRET = originalSecret;
    if (originalOrderSecret === undefined) delete process.env.ORDER_ACCESS_SECRET; else process.env.ORDER_ACCESS_SECRET = originalOrderSecret;
    if (originalProviderMode === undefined) delete process.env.PAYMENT_PROVIDER_MODE; else process.env.PAYMENT_PROVIDER_MODE = originalProviderMode;
    if (originalPlan2Sales === undefined) delete process.env.PLAN_2_SALES_ENABLED; else process.env.PLAN_2_SALES_ENABLED = originalPlan2Sales;
  });

  function signed(event: Record<string, unknown>, at = Math.floor(Date.now() / 1000)) {
    const body = Buffer.from(JSON.stringify(event));
    const timestamp = String(at);
    const signature = createHmac('sha256', secret).update(timestamp).update('.').update(body).digest('hex');
    return { body, timestamp, signature };
  }

  const event = { eventId: 'evt-1', paymentId: 'sandbox-pay-1', orderId: 'order-1', status: 'SUCCEEDED', amountMinor: 12500, currency: 'INR' };

  it.each([
    ['failure', 'FAILED', CommerceOrderStatus.PAYMENT_FAILED],
    ['cancelled', 'CANCELLED', CommerceOrderStatus.CANCELLED],
  ] as const)('does not increase user capacity after a PayU %s result', async (callbackStatus, verifiedStatus, orderStatus) => {
    const envKeys = ['PAYU_ENV', 'PAYU_MERCHANT_KEY', 'PAYU_MERCHANT_SALT', 'PAYU_SUCCESS_URL', 'PAYU_FAILURE_URL'];
    const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    Object.assign(process.env, {
      PAYU_ENV: 'test',
      PAYU_MERCHANT_KEY: 'merchant-test',
      PAYU_MERCHANT_SALT: 'merchant-salt',
      PAYU_SUCCESS_URL: 'https://app.example.test/return',
      PAYU_FAILURE_URL: 'https://app.example.test/failure',
    });
    const payment = {
      id: 'payment-1', orderId: 'order-1', provider: 'payu', providerPaymentId: 'transaction-1',
      amountMinor: 4_900, currency: 'INR',
      order: { id: 'order-1', organizationId: 'org-1', organizationName: 'Acme', amountMinor: 4_900, currency: 'INR', planSnapshot: { purpose: 'ADDITIONAL_USER_CAPACITY' } },
    };
    const tx = {
      paymentWebhookEvent: {
        create: jest.fn().mockResolvedValue({ id: 'webhook-event-1' }),
        update: jest.fn().mockResolvedValue({}),
      },
      commercePayment: {
        findUnique: jest.fn().mockResolvedValue({ status: 'PENDING' }),
        update: jest.fn().mockResolvedValue({}),
      },
      commerceOrder: { update: jest.fn().mockResolvedValue({}) },
    };
    prisma.commercePayment.findUnique.mockResolvedValue(payment);
    prisma.$transaction.mockImplementation((callback: (value: unknown) => unknown) => callback(tx));
    jest.spyOn(service as any, 'verifyPayuTransaction').mockResolvedValue({ status: verifiedStatus, providerReference: 'provider-ref' });
    const applyCapacity = jest.spyOn(service as any, 'applyVerifiedAdditionalUserOrder');
    const fields: Record<string, unknown> = {
      key: 'merchant-test',
      txnid: 'transaction-1',
      amount: '49.00',
      productinfo: 'People Pilot Acme',
      firstname: 'HR',
      email: 'hr@example.test',
      udf1: 'order-1',
      udf2: '', udf3: '', udf4: '', udf5: '',
      status: callbackStatus,
      mihpayid: 'provider-ref',
    };
    fields.hash = payuResponseHash(fields, 'merchant-salt');
    try {
      await expect(service.processPayuNotification(fields)).resolves.toMatchObject({ status: verifiedStatus });
      expect(applyCapacity).not.toHaveBeenCalled();
      expect(tx.commerceOrder.update).toHaveBeenCalledWith({
        where: { id: 'order-1' },
        data: { status: orderStatus },
      });
    } finally {
      envKeys.forEach((key) => previous[key] === undefined ? delete process.env[key] : process.env[key] = previous[key]);
    }
  });

  describe('subscription checkout authorization', () => {
    const input = { planKey: 'professional', priceId: 'price-1', interval: 'MONTHLY' as const, action: 'SUBSCRIBE' as const };

    it.each(['employee'])(
      'rejects %s even if the token contains the billing permission',
      async (role) => {
        await expect(service.createSubscriptionCheckoutSession(
          { sub: 'user-1', email: 'user@example.test', orgId: 'org-1', role, permissions: ['subscriptions.billing.manage'] },
          input,
          'idempotency-key-1',
        )).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.organization).toBeUndefined();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('allows an HR manager with persisted billing permission to reach billing configuration checks', async () => {
      process.env.PAYMENT_PROVIDER_MODE = 'sandbox';
      await expect(service.createSubscriptionCheckoutSession(
        { sub: 'hr-user', email: 'hr@example.test', orgId: 'org-1', role: 'hr_manager', permissions: ['subscriptions.billing.manage'] },
        input,
        'hr-billing-key-1',
      )).rejects.toThrow('PAYU_SUBSCRIPTION_BILLING_NOT_CONFIGURED');
      expect(prisma.organization).toBeUndefined();
    });

    it('rejects an organization admin without the billing permission', async () => {
      await expect(service.createSubscriptionCheckoutSession(
        { sub: 'user-1', email: 'admin@example.test', orgId: 'org-1', role: 'org_admin', permissions: [] },
        input,
        'idempotency-key-1',
      )).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects a request without an organization, preserving tenant ownership enforcement', async () => {
      await expect(service.createSubscriptionCheckoutSession(
        { sub: 'user-1', email: 'admin@example.test', orgId: null, role: 'org_admin', permissions: ['subscriptions.billing.manage'] },
        input,
        'idempotency-key-1',
      )).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects a price ID whose billing interval differs from the selected interval', async () => {
      const keys = ['PAYMENT_PROVIDER_MODE', 'PAYU_ENV', 'PAYU_MERCHANT_KEY', 'PAYU_MERCHANT_SALT', 'PAYU_SUCCESS_URL', 'PAYU_FAILURE_URL'];
      const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
      Object.assign(process.env, { PAYMENT_PROVIDER_MODE: 'payu', PAYU_ENV: 'test', PAYU_MERCHANT_KEY: 'merchant-test', PAYU_MERCHANT_SALT: 'merchant-salt', PAYU_SUCCESS_URL: 'https://app.example.test/return', PAYU_FAILURE_URL: 'https://app.example.test/failure' });
      prisma.organization = { findFirst: jest.fn().mockResolvedValue({ id: 'org-1', status: 'ACTIVE' }) };
      prisma.tenantSubscription = { findUnique: jest.fn().mockResolvedValue(null) };
      prisma.user.findUnique.mockResolvedValue({ firstName: 'Admin', lastName: 'User', email: 'admin@example.test' });
      prisma.subscriptionPlan.findFirst.mockResolvedValue({ id: 'plan-1', key: 'professional', name: 'Professional', tierRank: 1, entitlements: {}, product: { id: 'product-1', slug: 'hrm' } });
      prisma.planPrice = { findFirst: jest.fn().mockResolvedValue({ id: 'price-1', amountMinor: 2966600, currency: 'INR', billingInterval: 'YEARLY' }) };
      try {
        await expect(service.createSubscriptionCheckoutSession(
          { sub: 'user-1', email: 'admin@example.test', orgId: 'org-1', role: 'org_admin', permissions: ['subscriptions.billing.manage'] },
          input,
          'interval-validation-01',
        )).rejects.toThrow('SELECTED_PRICE_INTERVAL_MISMATCH');
      } finally {
        keys.forEach((key) => previous[key] === undefined ? delete process.env[key] : process.env[key] = previous[key]);
      }
    });
  });

  describe('monthly and yearly plan price versions', () => {
    const validInput = { amountMinor: 149900, currency: 'INR', interval: 'MONTHLY' as const };
    const transaction = () => ({
      subscriptionPlan: { findUnique: jest.fn().mockResolvedValue({ id: 'plan-1', key: 'professional', product: { slug: 'hrm' } }) },
      planPrice: { findMany: jest.fn().mockResolvedValue([{ version: 3 }]), updateMany: jest.fn().mockResolvedValue({ count: 1 }), create: jest.fn().mockResolvedValue({ id: 'price-4', planId: 'plan-1', amountMinor: 149900, currency: 'INR', billingInterval: 'MONTHLY', version: 4 }), },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    });

    it('creates the next immutable monthly INR version and deactivates the prior active version atomically', async () => {
      const tx = transaction();
      prisma.$transaction.mockImplementation((callback: (arg: typeof tx) => unknown) => callback(tx));
      await expect(service.createPrice('plan-1', validInput, 'platform-admin')).resolves.toMatchObject({ id: 'price-4', version: 4 });
      expect(tx.planPrice.updateMany).toHaveBeenCalledWith({ where: { planId: 'plan-1', currency: 'INR', billingInterval: 'MONTHLY', isActive: true }, data: { isActive: false } });
      expect(tx.planPrice.create).toHaveBeenCalledWith({ data: { planId: 'plan-1', amountMinor: 149900, currency: 'INR', billingInterval: 'MONTHLY', version: 4 } });
    });

    it('activates a plan only after confirming an active monthly INR price and valid entitlements', async () => {
      const entitlements = { maxUsers: 100, perUserMonthlyFeeMinor: 0, modules: ['dashboard', 'employees'] };
      prisma.subscriptionPlan = {
        findUnique: jest.fn().mockResolvedValue({
          id: 'plan-1', key: 'professional', name: 'Professional', description: null,
          tierRank: 1, isActive: false, entitlements, product: { slug: 'hrm' },
        }),
        update: jest.fn().mockResolvedValue({
          id: 'plan-1', key: 'professional', name: 'Professional', description: null,
          tierRank: 1, isActive: true, entitlements,
        }),
      };
      prisma.planPrice = { count: jest.fn().mockResolvedValue(1) };
      prisma.auditLog = { create: jest.fn().mockResolvedValue({}) };

      await expect(service.updatePlan('plan-1', { isActive: true }, 'platform-admin')).resolves.toMatchObject({ isActive: true });
      expect(prisma.planPrice.count).toHaveBeenCalledWith({ where: { planId: 'plan-1', isActive: true, amountMinor: { gt: 0 }, currency: 'INR', billingInterval: 'MONTHLY' } });
      expect(prisma.subscriptionPlan.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'plan-1' }, data: expect.objectContaining({ isActive: true }) }));
    });

    it.each([
      [{ ...validInput, amountMinor: 0 }],
      [{ ...validInput, amountMinor: 1.5 }],
      [{ ...validInput, currency: 'USD' }],
    ])('rejects an invalid plan price before starting a database transaction', async (input) => {
      await expect(service.createPrice('plan-1', input, 'platform-admin')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('creates an immutable yearly INR price version', async () => {
      const tx = transaction();
      tx.planPrice.create.mockResolvedValue({ id: 'yearly-price', planId: 'plan-1', amountMinor: 2966600, currency: 'INR', billingInterval: 'YEARLY', version: 4 });
      prisma.$transaction.mockImplementation((callback: (arg: typeof tx) => unknown) => callback(tx));
      await expect(service.createPrice('plan-1', { amountMinor: 2966600, currency: 'INR', interval: 'YEARLY' }, 'platform-admin')).resolves.toMatchObject({ billingInterval: 'YEARLY', amountMinor: 2966600 });
      expect(tx.planPrice.updateMany).toHaveBeenCalledWith({ where: { planId: 'plan-1', currency: 'INR', billingInterval: 'YEARLY', isActive: true }, data: { isActive: false } });
    });

    it('returns a conflict if a concurrent request collides with the next unique price version', async () => {
      const tx = transaction();
      tx.planPrice.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('unique conflict', { code: 'P2002', clientVersion: 'test' }));
      prisma.$transaction.mockImplementation(async (callback: (arg: typeof tx) => unknown) => callback(tx));
      await expect(service.createPrice('plan-1', validInput, 'platform-admin')).rejects.toBeInstanceOf(ConflictException);
    });
  });

  it('rejects a forged signature before querying payment records', async () => {
    const request = signed(event);
    await expect(service.processWebhook('sandbox', request.body, request.timestamp, '0'.repeat(64))).rejects.toThrow(UnauthorizedException);
    expect(prisma.commercePayment.findUnique).not.toHaveBeenCalled();
  });

  it('tracks a welcome email accepted by the configured provider without returning credentials', async () => {
    const oldUrl = process.env.EMAIL_PROVIDER_URL;
    const oldKey = process.env.EMAIL_PROVIDER_API_KEY;
    const oldAppUrl = process.env.PUBLIC_APP_URL;
    process.env.EMAIL_PROVIDER_URL = 'https://mail.test/send';
    process.env.EMAIL_PROVIDER_API_KEY = 'test-key';
    process.env.PUBLIC_APP_URL = 'https://app.example.test';
    prisma.commerceOrder.findUnique.mockResolvedValue({ id: 'order-1', status: CommerceOrderStatus.COMPLETED, payments: [{ status: 'SUCCEEDED', verifiedAt: new Date() }] });
    prisma.commerceEmailAttempt = { create: jest.fn() };
    prisma.auditLog = { create: jest.fn() };
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true } as Response);
    try {
      const result = await service.sendProvisioningWelcomeEmail({ orderId: 'order-1', organizationId: 'org-1', adminUserId: 'admin-1', actorId: 'platform-1', organizationName: 'Acme', loginEmail: 'admin@acme.test' });
      expect(result).toEqual({ status: 'SENT', sent: true });
      expect(fetch).toHaveBeenCalledWith('https://mail.test/send', expect.objectContaining({ method: 'POST' }));
      const emailPayload = String(fetch.mock.calls[0][1]?.body);
      expect(emailPayload).toContain('separate secure password setup email');
      expect(emailPayload).not.toMatch(/temporary password|password\s*[:<]/i);
      expect(JSON.stringify(result)).not.toMatch(/password|credential/i);
      expect(JSON.stringify(prisma.auditLog.create.mock.calls)).not.toMatch(/password|credential/i);
      expect(JSON.stringify(prisma.commerceEmailAttempt.create.mock.calls)).not.toMatch(/password|credential/i);
    } finally {
      fetch.mockRestore();
      if (oldUrl === undefined) delete process.env.EMAIL_PROVIDER_URL; else process.env.EMAIL_PROVIDER_URL = oldUrl;
      if (oldKey === undefined) delete process.env.EMAIL_PROVIDER_API_KEY; else process.env.EMAIL_PROVIDER_API_KEY = oldKey;
      if (oldAppUrl === undefined) delete process.env.PUBLIC_APP_URL; else process.env.PUBLIC_APP_URL = oldAppUrl;
    }
  });

  it('records a failed welcome email while retaining account provisioning', async () => {
    const oldUrl = process.env.EMAIL_PROVIDER_URL;
    const oldKey = process.env.EMAIL_PROVIDER_API_KEY;
    const oldAppUrl = process.env.PUBLIC_APP_URL;
    process.env.EMAIL_PROVIDER_URL = 'https://mail.test/send';
    process.env.EMAIL_PROVIDER_API_KEY = 'test-key';
    process.env.PUBLIC_APP_URL = 'https://app.example.test';
    prisma.commerceOrder.findUnique.mockResolvedValue({ id: 'order-1', status: CommerceOrderStatus.COMPLETED, payments: [{ status: 'SUCCEEDED', verifiedAt: new Date() }] });
    prisma.commerceEmailAttempt = { create: jest.fn() };
    prisma.auditLog = { create: jest.fn() };
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false } as Response);
    try {
      const result = await service.sendProvisioningWelcomeEmail({ orderId: 'order-1', organizationId: 'org-1', adminUserId: 'admin-1', actorId: 'platform-1', organizationName: 'Acme', loginEmail: 'admin@acme.test' });
      expect(result).toEqual({ status: 'FAILED', sent: false });
      expect(prisma.commerceEmailAttempt.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ kind: 'MANUAL_WELCOME', status: 'FAILED', lastError: 'EMAIL_DELIVERY_FAILED' }) }));
      expect(JSON.stringify(prisma.auditLog.create.mock.calls)).not.toMatch(/password|credential/i);
    } finally {
      fetch.mockRestore();
      if (oldUrl === undefined) delete process.env.EMAIL_PROVIDER_URL; else process.env.EMAIL_PROVIDER_URL = oldUrl;
      if (oldKey === undefined) delete process.env.EMAIL_PROVIDER_API_KEY; else process.env.EMAIL_PROVIDER_API_KEY = oldKey;
      if (oldAppUrl === undefined) delete process.env.PUBLIC_APP_URL; else process.env.PUBLIC_APP_URL = oldAppUrl;
    }
  });

  it('does not send a production welcome email with a localhost fallback URL', async () => {
    const oldUrl = process.env.EMAIL_PROVIDER_URL;
    const oldKey = process.env.EMAIL_PROVIDER_API_KEY;
    const oldAppUrl = process.env.PUBLIC_APP_URL;
    const oldNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    process.env.EMAIL_PROVIDER_URL = 'https://mail.test/send';
    process.env.EMAIL_PROVIDER_API_KEY = 'test-key';
    delete process.env.PUBLIC_APP_URL;
    prisma.commerceOrder.findUnique.mockResolvedValue({ id: 'order-1', status: CommerceOrderStatus.COMPLETED, payments: [{ status: 'SUCCEEDED', verifiedAt: new Date() }] });
    prisma.commerceEmailAttempt = { create: jest.fn() };
    prisma.auditLog = { create: jest.fn() };
    const fetch = jest.spyOn(globalThis, 'fetch');
    try {
      const result = await service.sendProvisioningWelcomeEmail({ orderId: 'order-1', organizationId: 'org-1', adminUserId: 'admin-1', actorId: 'platform-1', organizationName: 'Acme', loginEmail: 'admin@acme.test' });
      expect(result).toEqual({ status: 'FAILED', sent: false });
      expect(fetch).not.toHaveBeenCalled();
      expect(prisma.commerceEmailAttempt.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED', lastError: 'PUBLIC_APP_URL_NOT_CONFIGURED' }) }));
    } finally {
      fetch.mockRestore();
      if (oldUrl === undefined) delete process.env.EMAIL_PROVIDER_URL; else process.env.EMAIL_PROVIDER_URL = oldUrl;
      if (oldKey === undefined) delete process.env.EMAIL_PROVIDER_API_KEY; else process.env.EMAIL_PROVIDER_API_KEY = oldKey;
      if (oldAppUrl === undefined) delete process.env.PUBLIC_APP_URL; else process.env.PUBLIC_APP_URL = oldAppUrl;
      if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
    }
  });

  it('rejects stale signed events', async () => {
    const request = signed(event, Math.floor(Date.now() / 1000) - 301);
    await expect(service.processWebhook('sandbox', request.body, request.timestamp, request.signature)).rejects.toThrow('INVALID_WEBHOOK');
  });

  it('rejects a correctly signed event with the wrong amount', async () => {
    prisma.commercePayment.findUnique.mockResolvedValue({
      id: 'payment-1', provider: 'sandbox', providerPaymentId: event.paymentId,
      orderId: event.orderId, amountMinor: 12500, currency: 'INR',
      order: { id: event.orderId, amountMinor: 12500, currency: 'INR', status: 'PENDING_PAYMENT' },
    });
    const request = signed({ ...event, amountMinor: 1 });
    await expect(service.processWebhook('sandbox', request.body, request.timestamp, request.signature)).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rechecks the Plan 2 purchase gate before accepting a signed success webhook', async () => {
    delete process.env.PLAN_2_SALES_ENABLED;
    prisma.commercePayment.findUnique.mockResolvedValue({
      id: 'payment-1', provider: 'sandbox', providerPaymentId: event.paymentId,
      orderId: event.orderId, amountMinor: event.amountMinor, currency: event.currency,
      order: { id: event.orderId, amountMinor: event.amountMinor, currency: event.currency, planSnapshot: { planKey: 'enterprise' } },
    });
    const request = signed(event);
    await expect(service.processWebhook('sandbox', request.body, request.timestamp, request.signature)).rejects.toThrow('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('persists a verified success and outbox event transactionally', async () => {
    prisma.commercePayment.findUnique.mockResolvedValue({
      id: 'payment-1', provider: 'sandbox', providerPaymentId: event.paymentId,
      orderId: event.orderId, amountMinor: 12500, currency: 'INR',
      order: { id: event.orderId, amountMinor: 12500, currency: 'INR', status: 'PENDING_PAYMENT' },
    });
    const tx = {
      paymentWebhookEvent: { create: jest.fn(), update: jest.fn() },
      commercePayment: { update: jest.fn() },
      commerceOrder: { update: jest.fn() },
      commerceOutbox: { createMany: jest.fn() },
      commerceInvoice: { upsert: jest.fn() },
    };
    prisma.$transaction.mockImplementation((fn: (value: unknown) => unknown) => fn(tx));
    const request = signed(event);
    await expect(service.processWebhook('sandbox', request.body, request.timestamp, request.signature)).resolves.toEqual({ accepted: true, duplicate: false });
    expect(tx.commerceOrder.update).toHaveBeenCalledWith({ where: { id: event.orderId }, data: { status: 'PAID' } });
    expect(tx.commerceOutbox.createMany).toHaveBeenCalledWith({ data: [{ orderId: event.orderId, eventType: 'PAID_ORDER_PROVISIONING' }], skipDuplicates: true });
    expect(tx.commerceInvoice.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { orderId: event.orderId }, create: expect.objectContaining({ amountMinor: 12500, currency: 'INR', invoiceNumber: expect.stringMatching(/^PP-\d{4}-/) }) }));
  });

  it('records a failed payment without enqueueing tenant provisioning', async () => {
    prisma.commercePayment.findUnique.mockResolvedValue({
      id: 'payment-1', provider: 'sandbox', providerPaymentId: event.paymentId,
      orderId: event.orderId, amountMinor: 12500, currency: 'INR',
      order: { id: event.orderId, amountMinor: 12500, currency: 'INR', status: 'PENDING_PAYMENT' },
    });
    const tx = {
      paymentWebhookEvent: { create: jest.fn(), update: jest.fn() },
      commercePayment: { update: jest.fn() }, commerceOrder: { update: jest.fn() },
      commerceOutbox: { createMany: jest.fn() },
    };
    prisma.$transaction.mockImplementation((fn: (value: unknown) => unknown) => fn(tx));
    const request = signed({ ...event, status: 'FAILED' });
    await service.processWebhook('sandbox', request.body, request.timestamp, request.signature);
    expect(tx.commerceOrder.update).toHaveBeenCalledWith({ where: { id: event.orderId }, data: { status: 'PAYMENT_FAILED' } });
    expect(tx.commerceOutbox.createMany).not.toHaveBeenCalled();
  });

  it('deduplicates a repeated provider event id', async () => {
    prisma.commercePayment.findUnique.mockResolvedValue({
      id: 'payment-1', provider: 'sandbox', providerPaymentId: event.paymentId,
      orderId: event.orderId, amountMinor: 12500, currency: 'INR',
      order: { id: event.orderId, amountMinor: 12500, currency: 'INR', status: 'PENDING_PAYMENT' },
    });
    prisma.$transaction.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('unique constraint', { code: 'P2002', clientVersion: '6.19.3' }));
    const request = signed(event);
    await expect(service.processWebhook('sandbox', request.body, request.timestamp, request.signature)).resolves.toEqual({ accepted: true, duplicate: true });
  });

  it('backs off and logs a missing outbox table once until recovery', async () => {
    const errorLog = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    const recoveryLog = jest.spyOn((service as any).logger, 'log').mockImplementation(() => undefined);
    prisma.$queryRaw
      .mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('missing table', { code: 'P2021', clientVersion: '6.19.3' }))
      .mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('missing table', { code: 'P2021', clientVersion: '6.19.3' }))
      .mockResolvedValueOnce([]);

    await service.processOutbox();
    expect((service as any).consecutivePollFailures).toBe(1);
    await service.processOutbox();
    expect((service as any).consecutivePollFailures).toBe(2);
    expect(errorLog).toHaveBeenCalledTimes(1);
    await service.processOutbox();
    expect(recoveryLog).toHaveBeenCalledWith(JSON.stringify({ event: 'commerce.outbox.poll.recovered' }));
    expect((service as any).consecutivePollFailures).toBe(0);
    await service.onModuleDestroy();
  });

  it('continues polling after a temporary database failure and logs recovery', async () => {
    const errorLog = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    const recoveryLog = jest.spyOn((service as any).logger, 'log').mockImplementation(() => undefined);
    const unsafeDiagnostic = 'postgresql://demo-user:demo-password@db.example.test:5432/demo?token=fake-token account owner@example.test';
    prisma.$queryRaw
      .mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError(unsafeDiagnostic, { code: 'P1001', clientVersion: '6.19.3' }))
      .mockResolvedValueOnce([]);

    await service.processOutbox();
    expect((service as any).consecutivePollFailures).toBe(1);
    const diagnostic = JSON.parse(errorLog.mock.calls[0][0] as string);
    expect(diagnostic).toMatchObject({
      event: 'commerce.outbox.poll.failed',
      reason: 'database_poll_failed',
      stage: 'query_claim',
      errorName: 'PrismaClientKnownRequestError',
      errorCode: 'P1001',
      message: 'Database server was unreachable.',
    });
    expect(JSON.stringify(diagnostic)).not.toContain('demo-password');
    expect(JSON.stringify(diagnostic)).not.toContain('fake-token');
    expect(JSON.stringify(diagnostic)).not.toContain('owner@example.test');
    expect(JSON.stringify(diagnostic)).not.toContain('postgresql://');

    await service.processOutbox();
    expect(recoveryLog).toHaveBeenCalledWith(JSON.stringify({ event: 'commerce.outbox.poll.recovered' }));
    expect((service as any).consecutivePollFailures).toBe(0);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    await service.onModuleDestroy();
  });

  it('classifies P2028 when an interactive transaction cannot start before maxWait', async () => {
    const errorLog = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    prisma.$queryRaw.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError(
      'Transaction API error: Unable to start a transaction in the given time.',
      { code: 'P2028', clientVersion: '6.19.3' },
    ));

    await service.processOutbox();

    const diagnostic = JSON.parse(errorLog.mock.calls[0][0] as string);
    expect(diagnostic).toMatchObject({
      errorCode: 'P2028',
      message: 'Interactive transaction could not start before maxWait.',
      stage: 'query_claim',
    });
    expect(JSON.stringify(diagnostic)).not.toContain('given time');
    await service.onModuleDestroy();
  });

  it('classifies P2028 when Prisma metadata identifies an already closed or expired transaction', async () => {
    const errorLog = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    const privateDetail = 'expired transaction for user owner@example.test at postgresql://db-user:db-password@db.example.test';
    prisma.$queryRaw.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError(
      'Transaction API error',
      { code: 'P2028', clientVersion: '6.19.3', meta: { cause: `Transaction already closed: ${privateDetail}` } },
    ));

    await service.processOutbox();

    const diagnostic = JSON.parse(errorLog.mock.calls[0][0] as string);
    expect(diagnostic).toMatchObject({
      errorCode: 'P2028',
      message: 'Interactive transaction was already closed or expired.',
    });
    for (const value of ['owner@example.test', 'db-password', 'postgresql://', privateDetail]) {
      expect(JSON.stringify(diagnostic)).not.toContain(value);
    }
    await service.onModuleDestroy();
  });

  it('uses a safe fallback for unknown P2028 transaction lifecycle failures', async () => {
    const errorLog = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    const privateDetail = 'unexpected transaction error at postgresql://db-user:db-password@db.example.test owner@example.test';
    prisma.$queryRaw.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError(
      privateDetail,
      { code: 'P2028', clientVersion: '6.19.3', meta: { rawQuery: privateDetail, secret: 'fake-token' } },
    ));

    await service.processOutbox();

    const diagnostic = JSON.parse(errorLog.mock.calls[0][0] as string);
    expect(diagnostic).toMatchObject({
      errorCode: 'P2028',
      message: 'Other or unrecognized transaction lifecycle failure.',
    });
    for (const value of ['owner@example.test', 'db-password', 'postgresql://', 'fake-token', privateDetail]) {
      expect(JSON.stringify(diagnostic)).not.toContain(value);
    }
    await service.onModuleDestroy();
  });

  it('identifies the query/claim stage for a failure in the atomic polling statement', async () => {
    const errorLog = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    prisma.$queryRaw.mockRejectedValueOnce(new Error('unsafe user supplied diagnostic'));

    await service.processOutbox();

    const diagnostic = JSON.parse(errorLog.mock.calls[0][0] as string);
    expect(diagnostic).toMatchObject({ stage: 'query_claim', errorName: 'Error', message: 'Database operation failed.' });
    expect(JSON.stringify(diagnostic)).not.toContain('unsafe user supplied diagnostic');
    await service.onModuleDestroy();
  });

  it('does not start an overlapping poll while the atomic database claim is pending', async () => {
    let resolveClaim!: (result: Array<{ id: string }>) => void;
    prisma.$queryRaw.mockImplementationOnce(() => new Promise<Array<{ id: string }>>((resolve) => { resolveClaim = resolve; }));

    const firstPoll = service.processOutbox();
    await Promise.resolve();
    await service.processOutbox();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);

    resolveClaim([]);
    await firstPoll;
    await service.onModuleDestroy();
  });

  it('claims one job with a single atomic row-locking statement and no interactive transaction', async () => {
    await service.processOutbox();

    const statement = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(statement.sql).toContain('WITH candidate AS MATERIALIZED');
    expect(statement.sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(statement.sql).toContain('UPDATE "CommerceOutbox"');
    expect(statement.sql).toContain('"attempts" = outbox."attempts" + 1');
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await service.onModuleDestroy();
  });

  it('keeps a failed provisioning event pending for retry', async () => {
    const now = Date.now();
    const job = {
      id: 'outbox-1', orderId: 'order-1', attempts: 1,
      order: {
        id: 'order-1', status: CommerceOrderStatus.PAID, organizationName: 'Acme',
        organizationSlug: 'acme', ownerEmail: 'owner@example.com', ownerName: 'Owner',
        planSnapshot: { entitlements: {} }, plan: { key: 'starter' },
      },
    };
    prisma.$queryRaw.mockResolvedValueOnce([{ id: job.id }]);
    prisma.commerceOutbox.findUnique.mockResolvedValue(job);
    prisma.commerceOrder.updateMany = jest.fn().mockResolvedValue({ count: 1 });
    prisma.$transaction.mockImplementation((operations: any[]) => Promise.all(operations));
    (service as any).provisioning = { provision: jest.fn().mockRejectedValue(new Error('TRANSIENT_PROVISIONING_ERROR')) };

    await service.processOutbox();

    const retryUpdate = prisma.commerceOutbox.update.mock.calls[0][0];
    expect(retryUpdate.data.status).toBe(OutboxStatus.RETRY_WAIT);
    expect(retryUpdate.data.nextAttemptAt.getTime()).toBeGreaterThan(now);
    expect(retryUpdate.data.lockedAt).toBeNull();
    expect(retryUpdate.data.lastError).toBe('TRANSIENT_PROVISIONING_ERROR');
    expect(prisma.commerceOrder.updateMany.mock.calls[1][0].data.status).toBe(CommerceOrderStatus.PAID);
    expect(retryUpdate.data.status).not.toBe(OutboxStatus.COMPLETED);
    await service.onModuleDestroy();
  });

  it('marks a successfully provisioned outbox event complete', async () => {
    const job = {
      id: 'outbox-2', orderId: 'order-2', attempts: 1,
      order: {
        id: 'order-2', status: CommerceOrderStatus.PAID, organizationName: 'Acme',
        organizationSlug: 'acme', ownerEmail: 'owner@example.com', ownerName: 'Owner',
        planSnapshot: { entitlements: {} }, plan: { key: 'starter' },
      },
    };
    prisma.$queryRaw.mockResolvedValueOnce([{ id: job.id }]);
    prisma.commerceOutbox.findUnique.mockResolvedValue(job);
    prisma.commerceOrder.updateMany = jest.fn().mockResolvedValue({ count: 1 });
    prisma.commerceOrder.update = jest.fn().mockResolvedValue({});
    prisma.$transaction.mockImplementation((operations: any[]) => Promise.all(operations));
    const provision = jest.fn().mockResolvedValue({ activationToken: null });
    (service as any).provisioning = { provision };
    jest.spyOn(service as any, 'sendOnboardingEmails').mockResolvedValue(undefined);

    await service.processOutbox();

    expect(provision).toHaveBeenCalledWith(expect.objectContaining({ orderId: job.orderId }), `paid-order-${job.orderId}`);
    expect(prisma.commerceOrder.update).toHaveBeenCalledWith({ where: { id: job.orderId }, data: { status: CommerceOrderStatus.COMPLETED } });
    expect(prisma.commerceOutbox.update).toHaveBeenCalledWith({
      where: { id: job.id },
      data: expect.objectContaining({ status: OutboxStatus.COMPLETED, lockedAt: null, lastError: null }),
    });
    await service.onModuleDestroy();
  });

  it('rejects legacy monthly catalogue checkout so purchases use the approved schedule', async () => {
    await expect(service.createOrder({ productSlug: 'hrm', planKey: 'professional', interval: 'MONTHLY', currency: 'INR', organizationName: 'Acme', organizationSlug: 'acme', ownerName: 'Owner', ownerEmail: 'owner@example.com' }, 'checkout-key-0001')).rejects.toThrow('APPROVED_BILLING_CYCLE_REQUIRED');
    expect(prisma.subscriptionPlan.findFirst).not.toHaveBeenCalled();
  });

  it.each([
    ['professional', 'MONTHLY', 269900, 4900, 15, 15, 3, 318900],
    ['enterprise', 'MONTHLY', 899900, 5900, 60, 60, 60, 1253900],
    ['professional', 'YEARLY', 2966600, 4900, 15, 15, 3, 3554600],
    ['enterprise', 'YEARLY', 9898900, 5900, 60, 60, 60, 14146900],
  ])('uses active employee quantity with the minimum floor for %s %s checkout', async (planKey, interval, flat, perUser, limit, users, activeEmployees, expected) => {
    const envKeys = ['PAYMENT_PROVIDER_MODE', 'PAYU_ENV', 'PAYU_MERCHANT_KEY', 'PAYU_MERCHANT_SALT', 'PAYU_SUCCESS_URL', 'PAYU_FAILURE_URL'];
    const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    Object.assign(process.env, { PAYMENT_PROVIDER_MODE: 'payu', PAYU_ENV: 'test', PAYU_MERCHANT_KEY: 'merchant-test', PAYU_MERCHANT_SALT: 'merchant-salt', PAYU_SUCCESS_URL: 'https://app.example.test/return', PAYU_FAILURE_URL: 'https://app.example.test/failure' });
    try {
      prisma.organization = { findFirst: jest.fn().mockResolvedValue({ id: 'org-1', name: 'Acme', slug: 'acme', status: 'ACTIVE' }) };
      prisma.tenantSubscription = { findUnique: jest.fn().mockResolvedValue(null) };
      prisma.organizationMembership = { count: jest.fn().mockResolvedValue(users) };
      prisma.employeeProfile = { count: jest.fn().mockResolvedValue(activeEmployees) };
      prisma.planPrice = { findFirst: jest.fn().mockResolvedValue({ id: 'price-1', planId: 'plan-1', amountMinor: flat, currency: 'INR', billingInterval: interval }) };
      prisma.subscriptionPlan.findFirst.mockResolvedValue({ id: 'plan-1', key: planKey, name: planKey, tierRank: planKey === 'professional' ? 1 : 2, entitlements: { maxUsers: limit, maxEmployees: planKey === 'professional' ? 15 : 60, perUserMonthlyFeeMinor: perUser }, product: { id: 'product-1', slug: 'hrm' } });
      prisma.user.findUnique.mockResolvedValue({ firstName: 'A', lastName: 'Admin', email: 'admin@example.test' });
      prisma.commerceCustomer = { upsert: jest.fn().mockResolvedValue({ id: 'customer-1' }) };
      prisma.commerceOrder.findUnique.mockResolvedValue(null);
      const tx = { commerceOrder: { create: jest.fn(async ({ data }: any) => ({ ...data, status: 'PENDING_PAYMENT' })) }, commerceOrderItem: { create: jest.fn() } };
      prisma.$transaction.mockImplementation((fn: (value: unknown) => unknown) => fn(tx));
      jest.spyOn(service, 'createPaymentSession').mockResolvedValue({ provider: 'payu', paymentId: 'pay-1' } as any);
      const result = await service.createSubscriptionCheckoutSession(
        { sub: 'admin-1', email: 'admin@example.test', orgId: 'org-1', role: 'org_admin', permissions: ['subscriptions.billing.manage'] },
        { planKey, priceId: 'price-1', interval, action: 'SUBSCRIBE' }, 'seat-count-checkout-01',
      );
      expect(prisma.organizationMembership.count).toHaveBeenCalledWith({ where: { organizationId: 'org-1', user: { deletedAt: null, platformRoleId: null } } });
      expect(tx.commerceOrder.create.mock.calls[0][0].data.amountMinor).toBe(expected);
      expect(tx.commerceOrder.create.mock.calls[0][0].data.planSnapshot).toMatchObject({ amountMinor: expected, billableUsers: users, activeEmployeeCount: activeEmployees, billableEmployees: Math.max(10, activeEmployees), pricingFormulaVersion: 2, perUserMonthlyFeeMinor: perUser, billingInterval: interval, catalogAmountMinor: flat });
      expect(result.action).toBe('SUBSCRIBE');
    } finally {
      envKeys.forEach((key) => previous[key] === undefined ? delete process.env[key] : process.env[key] = previous[key]);
    }
  });

  it('rejects employee subscription checkout before reading organization data', async () => {
    await expect(service.createSubscriptionCheckoutSession({ sub: 'user-1', email: 'e@example.com', orgId: 'org-1', role: 'employee', permissions: ['subscriptions.billing.manage'] }, { planKey: 'starter', priceId: 'price-1', interval: 'MONTHLY', action: 'SUBSCRIBE' }, 'request-key-123')).rejects.toThrow(ForbiddenException);
    expect(prisma.organization).toBeUndefined();
  });

  it('refuses subscription checkout when only sandbox payments are configured', async () => {
    process.env.PAYMENT_PROVIDER_MODE = 'sandbox';
    await expect(service.createSubscriptionCheckoutSession({ sub: 'user-1', email: 'admin@example.com', orgId: 'org-1', role: 'org_admin', permissions: ['subscriptions.billing.manage'] }, { planKey: 'starter', priceId: 'price-1', interval: 'MONTHLY', action: 'SUBSCRIBE' }, 'request-key-123')).rejects.toThrow('PAYU_SUBSCRIPTION_BILLING_NOT_CONFIGURED');
    expect(prisma.organization).toBeUndefined();
  });

  it('does not create sandbox sessions for organization subscription orders', async () => {
    process.env.PAYMENT_PROVIDER_MODE = 'sandbox';
    const accessToken = 'order-token-that-is-long-enough';
    prisma.commerceOrder.findUnique.mockResolvedValue({ id: 'order-sub-1', organizationId: 'org-1', status: CommerceOrderStatus.PENDING_PAYMENT, accessTokenHash: createHash('sha256').update(accessToken).digest('hex') });
    await expect(service.createPaymentSession('order-sub-1', accessToken)).rejects.toThrow('PAYU_REQUIRED_FOR_SUBSCRIPTION_PAYMENT');
  });

  it.each([
    ['MONTHLY', 9_800, 4_900],
    ['YEARLY', 117_600, 58_800],
  ] as const)('creates a PayU add-on order using current-plan %s pricing for multiple users', async (interval, expectedTotal, expectedUnit) => {
    const envKeys = ['PAYMENT_PROVIDER_MODE', 'PAYU_ENV', 'PAYU_MERCHANT_KEY', 'PAYU_MERCHANT_SALT', 'PAYU_SUCCESS_URL', 'PAYU_FAILURE_URL', 'ORDER_ACCESS_SECRET'];
    const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    Object.assign(process.env, {
      PAYMENT_PROVIDER_MODE: 'payu',
      PAYU_ENV: 'test',
      PAYU_MERCHANT_KEY: 'merchant-test',
      PAYU_MERCHANT_SALT: 'merchant-salt',
      PAYU_SUCCESS_URL: 'https://app.example.test/return',
      PAYU_FAILURE_URL: 'https://app.example.test/failure',
      ORDER_ACCESS_SECRET: secret,
    });
    try {
      const current = {
        id: 'sub-1',
        organizationId: 'org-1',
        planId: 'plan-1',
        priceId: 'price-1',
        status: 'ACTIVE',
        startsAt: new Date(Date.now() - 10_000),
        endsAt: new Date(Date.now() + 86_400_000),
        updatedAt: new Date(),
        entitlements: { maxUsers: 15, perUserMonthlyFeeMinor: 4_900 },
        plan: {
          id: 'plan-1', key: 'professional', name: 'Professional', productId: 'product-1',
          isActive: true, product: { isActive: true }, entitlements: { maxUsers: 15, perUserMonthlyFeeMinor: 4_900 },
        },
        price: { id: 'price-1', currency: 'INR', billingInterval: interval },
      };
      prisma.organization = { findFirst: jest.fn().mockResolvedValue({ id: 'org-1', name: 'Acme', slug: 'acme', status: 'ACTIVE' }) };
      prisma.user.findUnique.mockResolvedValue({ firstName: 'HR', lastName: 'Admin', email: 'hr@example.test' });
      prisma.tenantSubscription = { findUnique: jest.fn().mockResolvedValue(current) };
      prisma.commerceOrder.findUnique.mockResolvedValue(null);
      prisma.commerceCustomer = { upsert: jest.fn().mockResolvedValue({ id: 'customer-1' }) };
      const tx = {
        commerceOrder: { create: jest.fn(async ({ data }: any) => ({ ...data, status: CommerceOrderStatus.PENDING_PAYMENT })) },
        commerceOrderItem: { create: jest.fn() },
      };
      prisma.$transaction.mockImplementation((fn: (value: unknown) => unknown) => fn(tx));
      jest.spyOn(service, 'createPaymentSession').mockResolvedValue({ provider: 'payu', paymentId: 'pay-1' } as any);

      const result = await service.createAdditionalUserCheckoutSession(
        { sub: 'hr-admin', email: 'hr@example.test', orgId: 'org-1', role: 'hr_manager', permissions: ['subscriptions.billing.manage'] },
        2,
        'addon-seat-request-01',
      );
      expect(result.quantity).toBe(2);
      expect(tx.commerceOrder.create.mock.calls[0][0].data.amountMinor).toBe(expectedTotal);
      expect(tx.commerceOrder.create.mock.calls[0][0].data.planSnapshot).toMatchObject({
        purpose: 'ADDITIONAL_USER_CAPACITY', quantity: 2, perUserMonthlyFeeMinor: 4_900,
        unitAmountMinor: expectedUnit, amountMinor: expectedTotal, billingInterval: interval,
      });
      expect(tx.commerceOrderItem.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ quantity: 2, unitAmountMinor: expectedUnit, totalAmountMinor: expectedTotal }),
      }));
    } finally {
      envKeys.forEach((key) => previous[key] === undefined ? delete process.env[key] : process.env[key] = previous[key]);
    }
  });

  it.each([
    [{ sub: 'employee-1', email: 'employee@example.test', orgId: 'org-1', role: 'employee', permissions: ['subscriptions.billing.manage'] }],
    [{ sub: 'hr-1', email: 'hr@example.test', orgId: 'org-1', role: 'hr_manager', permissions: [] }],
    [{ sub: 'admin-1', email: 'admin@example.test', orgId: null, role: 'org_admin', permissions: ['subscriptions.billing.manage'] }],
  ])('rejects add-on checkout without a tenant billing role, permission, and organization scope', async (user) => {
    await expect(service.createAdditionalUserCheckoutSession(user, 1, 'addon-seat-request-01')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.organization).toBeUndefined();
  });

  it('updates purchased capacity and emits audit history only through verified add-on application', async () => {
    const current = {
      id: 'sub-1', organizationId: 'org-1', planId: 'plan-1', priceId: 'price-1', status: 'ACTIVE',
      startsAt: new Date(Date.now() - 10_000), endsAt: new Date(Date.now() + 86_400_000), updatedAt: new Date(),
      entitlements: { maxUsers: 15, perUserMonthlyFeeMinor: 4_900 },
      plan: { id: 'plan-1', key: 'professional', isActive: true, product: { isActive: true }, entitlements: { maxUsers: 15, perUserMonthlyFeeMinor: 4_900 } },
      price: { id: 'price-1', currency: 'INR', billingInterval: 'MONTHLY' },
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'sub-1' }]),
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue(current), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      tenantSubscriptionEvent: { create: jest.fn().mockResolvedValue({}) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const snapshot = {
      purpose: 'ADDITIONAL_USER_CAPACITY', organizationId: 'org-1', subscriptionId: 'sub-1',
      planId: 'plan-1', priceId: 'price-1', quantity: 2, perUserMonthlyFeeMinor: 4_900,
      unitAmountMinor: 4_900, amountMinor: 9_800, currency: 'INR', billingInterval: 'MONTHLY',
      initiatedByUserId: 'admin-1',
    };
    const order: any = {
      id: 'order-1', organizationId: 'org-1', planId: 'plan-1', priceId: 'price-1',
      amountMinor: 9_800, currency: 'INR', planSnapshot: snapshot,
    };

    await expect((service as any).applyVerifiedAdditionalUserOrder(tx, order)).resolves.toEqual({ maxUsers: 17 });
    expect(tx.tenantSubscription.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'sub-1', planId: 'plan-1', priceId: 'price-1' }),
      data: { entitlements: { maxUsers: 17, additionalUserCapacity: 2, perUserMonthlyFeeMinor: 4_900 } },
    }));
    expect(tx.tenantSubscriptionEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'subscription.addon_users.payment_verified' }),
    }));
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'subscription.addon_users.payment_verified' }),
    }));
  });

  it('does not apply additional capacity if the subscription changed before payment confirmation', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      tenantSubscription: {
        findUnique: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn(),
      },
      tenantSubscriptionEvent: { create: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const order: any = {
      id: 'order-1', organizationId: 'org-1', planId: 'plan-1', priceId: 'price-1',
      amountMinor: 4_900, currency: 'INR',
      planSnapshot: {
        purpose: 'ADDITIONAL_USER_CAPACITY', organizationId: 'org-1', subscriptionId: 'sub-1',
        planId: 'plan-1', priceId: 'price-1', quantity: 1, perUserMonthlyFeeMinor: 4_900,
        unitAmountMinor: 4_900, amountMinor: 4_900, currency: 'INR', billingInterval: 'MONTHLY',
        initiatedByUserId: 'admin-1',
      },
    };
    await expect((service as any).applyVerifiedAdditionalUserOrder(tx, order)).rejects.toThrow('ADDITIONAL_USER_SUBSCRIPTION_CHANGED');
    expect(tx.tenantSubscription.updateMany).not.toHaveBeenCalled();
    expect(tx.tenantSubscriptionEvent.create).not.toHaveBeenCalled();
  });

  function renewalFixture(users: number) {
    const endsAt = new Date(Date.now() + 86_400_000);
    const current = { id: 'sub-1', organizationId: 'org-1', planId: 'enterprise-id', priceId: 'enterprise-price', status: 'ACTIVE', startsAt: new Date(Date.now() - 30 * 86_400_000), endsAt, plan: { id: 'enterprise-id', tierRank: 2 }, price: { currency: 'INR', billingInterval: 'MONTHLY' } };
    const event = { id: 'scheduled-event', action: 'subscription.downgrade.scheduled', newValues: { targetPlanId: 'professional-id', targetPlanKey: 'professional', targetPlanName: 'Professional', targetPriceId: 'professional-price', flatMonthlyFeeMinor: 12000, seatLimit: 20, effectiveAt: endsAt.toISOString() }, createdAt: new Date() };
    const tx: any = {
      planPrice: { findUnique: jest.fn().mockResolvedValue({ id: 'professional-price', planId: 'professional-id', amountMinor: 12000, currency: 'INR', billingInterval: 'MONTHLY' }) },
      subscriptionPlan: { findUnique: jest.fn().mockResolvedValue({ id: 'professional-id', tierRank: 1, entitlements: { maxUsers: 20, perUserMonthlyFeeMinor: 100 } }) },
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue(current), update: jest.fn(async ({ data }: any) => ({ ...current, ...data })) },
      tenantSubscriptionEvent: { findFirst: jest.fn().mockResolvedValue(event), create: jest.fn() },
      organizationMembership: { count: jest.fn().mockImplementation((args: any) => Promise.resolve(args.where.role ? 0 : users)) },
      auditLog: { create: jest.fn() },
    };
    const snapshot = { purpose: 'ORGANIZATION_SUBSCRIPTION', action: 'RENEW', organizationId: 'org-1', subscriptionId: 'sub-1', currentPlanId: 'enterprise-id', currentPriceId: 'enterprise-price', planId: 'professional-id', planKey: 'professional', planName: 'Professional', priceId: 'professional-price', amountMinor: 13000, catalogAmountMinor: 12000, billableUsers: 10, perUserMonthlyFeeMinor: 100, currency: 'INR', billingInterval: 'MONTHLY', entitlements: { maxUsers: 20 }, scheduledChangeEventId: 'scheduled-event', initiatedByUserId: 'admin-1' };
    const order: any = { id: 'order-1', organizationId: 'org-1', planId: 'professional-id', priceId: 'professional-price', amountMinor: 13000, currency: 'INR', planSnapshot: snapshot };
    return { tx, order, endsAt };
  }

  it('applies the scheduled downgrade only after verified manual renewal', async () => {
    const { tx, order } = renewalFixture(10);
    const result = await (service as any).applyVerifiedSubscriptionOrder(tx, order);
    expect(result.planId).toBe('professional-id');
    expect(tx.tenantSubscription.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ planId: 'professional-id', priceId: 'professional-price' }) }));
    expect(tx.tenantSubscriptionEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'subscription.downgrade.applied' }) }));
  });

  it('blocks renewal downgrade if registered seats exceed the scheduled plan cap', async () => {
    const { tx, order } = renewalFixture(21);
    await expect((service as any).applyVerifiedSubscriptionOrder(tx, order)).rejects.toThrow('registered users exceed the Professional limit of 20');
    expect(tx.tenantSubscription.update).not.toHaveBeenCalled();
  });
});
