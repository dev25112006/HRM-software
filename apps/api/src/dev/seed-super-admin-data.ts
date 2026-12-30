import { config } from 'dotenv';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { BillingInterval, CommerceOrderStatus, CommercePaymentStatus, OrganizationStatus, Prisma, PrismaClient, SubscriptionStatus } from '@prisma/client';

config({ path: resolve(__dirname, '..', '..', '..', '.env') });

const prisma = new PrismaClient();
const reservedDataset = 'myr-super-admin-demo-v1';

function validateTarget() {
  if (process.env.NODE_ENV !== 'development') throw new Error('Demo data seeding is restricted to NODE_ENV=development.');
  const configured = process.env.DATABASE_URL;
  if (!configured) throw new Error('DATABASE_URL is required.');
  const database = new URL(configured);
  if (!['localhost', '127.0.0.1', '::1'].includes(database.hostname) || database.pathname.replace(/^\//, '') !== 'hrm_dev') {
    throw new Error('Demo data seeding only permits the local hrm_dev database.');
  }
}

async function seed() {
  validateTarget();
  const fixture = [
    { name: 'Aurora Analytics Demo', slug: 'demo-aurora-analytics', status: OrganizationStatus.ACTIVE, planKey: 'demo-growth', subscriptionStatus: SubscriptionStatus.ACTIVE, interval: BillingInterval.MONTHLY, trial: null },
    { name: 'Cedar Logistics Demo', slug: 'demo-cedar-logistics', status: OrganizationStatus.ACTIVE, planKey: 'demo-starter', subscriptionStatus: SubscriptionStatus.TRIAL, interval: BillingInterval.YEARLY, trial: new Date(Date.now() + 21 * 24 * 60 * 60 * 1000) },
    { name: 'Juniper Retail Demo', slug: 'demo-juniper-retail', status: OrganizationStatus.SUSPENDED, planKey: 'demo-scale', subscriptionStatus: SubscriptionStatus.CANCELLED, interval: BillingInterval.MONTHLY, trial: null },
  ] as const;

  await prisma.$transaction(async (tx) => {
    const product = await tx.product.upsert({ where: { slug: 'myr-hrm-demo-catalogue' }, create: { slug: 'myr-hrm-demo-catalogue', name: 'People Pilot Demo Catalogue', description: 'Development-only fictional demo plans' }, update: {} });
    if (product.name !== 'People Pilot Demo Catalogue') throw new Error('Reserved demo catalogue slug belongs to a different product.');
    const plans = [
      { key: 'demo-starter', name: 'Demo Starter', maxEmployees: 25, amountMinor: 49900 },
      { key: 'demo-growth', name: 'Demo Growth', maxEmployees: 100, amountMinor: 149900 },
      { key: 'demo-scale', name: 'Demo Scale', maxEmployees: 500, amountMinor: 399900 },
    ];
    const planRows = new Map<string, { id: string; name: string; key: string }>();
    for (const plan of plans) {
      const row = await tx.subscriptionPlan.upsert({
        where: { key: plan.key },
        create: { key: plan.key, name: plan.name, description: 'Fictional development demo plan', isActive: true, productId: product.id, entitlements: { maxEmployees: plan.maxEmployees, maxStorageMb: plan.maxEmployees * 100, modules: ['employees', 'attendance', 'leave', 'reports'] } },
        update: {},
      });
      if (row.name !== plan.name || row.productId !== product.id) throw new Error(`Reserved demo plan key ${plan.key} belongs to a different plan.`);
      planRows.set(plan.key, { ...row, key: plan.key });
      for (const interval of [BillingInterval.MONTHLY, BillingInterval.YEARLY]) {
        const multiplier = interval === BillingInterval.YEARLY ? 10 : 1;
        const price = await tx.planPrice.upsert({
          where: { planId_billingInterval_currency_pricingKind_version: { planId: row.id, billingInterval: interval, currency: 'INR', pricingKind: 'BASE', version: 1 } },
          create: { planId: row.id, billingInterval: interval, amountMinor: plan.amountMinor * multiplier, currency: 'INR', version: 1, isActive: true },
          update: {},
        });
        if (price.planId !== row.id || price.currency !== 'INR') throw new Error(`Reserved demo price for ${plan.key} is attached to another plan.`);
      }
    }

    const organizations = new Map<string, { id: string; name: string; slug: string }>();
    for (const item of fixture) {
      const organization = await tx.organization.upsert({ where: { slug: item.slug }, create: { name: item.name, slug: item.slug, status: item.status }, update: {} });
      if (organization.name !== item.name) throw new Error(`Reserved demo slug ${item.slug} belongs to a different organization.`);
      organizations.set(item.slug, { ...organization, slug: item.slug });
      const plan = planRows.get(item.planKey)!;
      const price = await tx.planPrice.findFirstOrThrow({ where: { planId: plan.id, billingInterval: item.interval, currency: 'INR', version: 1 } });
      await tx.tenantSubscription.upsert({
        where: { organizationId: organization.id },
        create: { organizationId: organization.id, planId: plan.id, priceId: price.id, status: item.subscriptionStatus, startsAt: new Date(), trialEndsAt: item.trial, entitlements: (await tx.subscriptionPlan.findUniqueOrThrow({ where: { id: plan.id }, select: { entitlements: true } })).entitlements ?? Prisma.JsonNull },
        update: {},
      });
    }

    const pendingOrg = organizations.get('demo-aurora-analytics')!;
    const failedOrg = organizations.get('demo-cedar-logistics')!;
    const paymentFixtures = [
      { key: 'demo-pending-payment-v1', org: pendingOrg, planKey: 'demo-growth', status: CommercePaymentStatus.PENDING, orderStatus: CommerceOrderStatus.PENDING_PAYMENT },
      { key: 'demo-failed-payment-v1', org: failedOrg, planKey: 'demo-starter', status: CommercePaymentStatus.FAILED, orderStatus: CommerceOrderStatus.PAYMENT_FAILED },
    ] as const;
    for (const item of paymentFixtures) {
      const plan = planRows.get(item.planKey)!;
      const price = await tx.planPrice.findFirstOrThrow({ where: { planId: plan.id, billingInterval: BillingInterval.MONTHLY, currency: 'INR', version: 1 } });
      const ownerEmail = `billing+${item.org.slug}@example.test`;
      const customer = await tx.commerceCustomer.upsert({ where: { email: ownerEmail }, create: { email: ownerEmail, name: `Demo Billing ${item.org.name}` }, update: {} });
      const order = await tx.commerceOrder.upsert({
        where: { idempotencyKey: item.key },
        create: {
          customerId: customer.id, productId: product.id, planId: plan.id, priceId: price.id,
          organizationName: item.org.name, organizationSlug: item.org.slug,
          ownerName: `Demo Billing ${item.org.name}`, ownerEmail,
          planSnapshot: { demo: true, providerVerified: false, planKey: plan.key, planName: plan.name, amountMinor: price.amountMinor, currency: 'INR', billingInterval: price.billingInterval } as Prisma.InputJsonValue,
          amountMinor: price.amountMinor, currency: 'INR', status: item.orderStatus,
          idempotencyKey: item.key, accessTokenHash: createHash('sha256').update(`${reservedDataset}:${item.key}`).digest('hex'),
        },
        update: {},
      });
      const paymentId = `demo_${item.key}`;
      await tx.commercePayment.upsert({
        where: { providerPaymentId: paymentId },
        create: { orderId: order.id, provider: 'demo', providerPaymentId: paymentId, checkoutUrl: 'demo://not-payable', status: item.status, amountMinor: price.amountMinor, currency: 'INR' },
        update: {},
      });
      const existingItem = await tx.commerceOrderItem.findFirst({ where: { orderId: order.id } });
      if (!existingItem) await tx.commerceOrderItem.create({ data: { orderId: order.id, itemSnapshot: { demo: true, planKey: plan.key, providerVerified: false } as Prisma.InputJsonValue, quantity: 1, unitAmountMinor: price.amountMinor, totalAmountMinor: price.amountMinor, currency: 'INR' } });
    }

    const seededAudit = await tx.auditLog.findFirst({ where: { action: 'platform.demo.seed', entityType: 'DemoDataset', entityId: reservedDataset } });
    if (!seededAudit) await tx.auditLog.create({ data: { action: 'platform.demo.seed', entityType: 'DemoDataset', entityId: reservedDataset, newValues: { organizationSlugs: fixture.map((item) => item.slug), paymentsAreProviderVerified: false } } });
  });

  console.log('Development Super Admin demo data is ready: 3 fictional organizations, 3 plans, 6 prices, subscriptions, and pending/failed demo payments. No successful or provider-verified payment was seeded.');
}

seed().catch((error: unknown) => {
  console.error(error instanceof Error ? `Demo data seed stopped safely: ${error.message}` : 'Demo data seed failed; transaction rolled back.');
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
