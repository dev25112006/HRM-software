const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function main() {
  const plans = await prisma.subscriptionPlan.findMany({
    where: { key: { in: ['professional', 'enterprise'] } },
    include: {
      product: true,
      prices: {
        where: { isActive: true },
        orderBy: { version: 'desc' }
      }
    }
  });

  console.log(JSON.stringify(plans.map(p => ({
    key: p.key,
    active: p.isActive,
    product: p.product?.slug,
    productActive: p.product?.isActive,
    entitlements: p.entitlements,
    prices: p.prices.map(x => ({
      interval: x.billingInterval,
      currency: x.currency,
      amountMinor: x.amountMinor
    }))
  })), null, 2));
}

main().catch(console.error).finally(() => prisma.$disconnect());
