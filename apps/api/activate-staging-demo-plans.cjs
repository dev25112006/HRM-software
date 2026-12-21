const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function main() {
  if (
    process.env.NODE_ENV !== 'production' ||
    process.env.DEPLOYMENT_ENV !== 'staging'
  ) {
    throw new Error('STAGING_ONLY_OPERATION_REFUSED');
  }

  await prisma.$transaction(async (tx) => {
    const plans = await tx.subscriptionPlan.findMany({
      where: {
        key: { in: ['professional', 'enterprise'] }
      },
      include: {
        product: true,
        prices: {
          where: {
            isActive: true,
            billingInterval: 'MONTHLY',
            currency: 'INR',
            amountMinor: { gt: 0 }
          }
        }
      }
    });

    if (plans.length !== 2) {
      throw new Error('EXPECTED_EXACTLY_TWO_DEMO_PLANS');
    }

    for (const key of ['professional', 'enterprise']) {
      const plan = plans.find(p => p.key === key);
      const expectedUsers = key === 'professional' ? 15 : 60;

      if (
        !plan ||
        !plan.product?.isActive ||
        plan.product.slug !== 'hrm' ||
        plan.entitlements?.maxUsers !== expectedUsers ||
        plan.prices.length === 0
      ) {
        throw new Error(`PLAN_VALIDATION_FAILED: ${key}`);
      }
    }

    await tx.subscriptionPlan.updateMany({
      where: {
        key: { in: ['professional', 'enterprise'] },
        isActive: false
      },
      data: { isActive: true }
    });
  });

  const verified = await prisma.subscriptionPlan.findMany({
    where: {
      key: { in: ['professional', 'enterprise'] }
    },
    select: {
      key: true,
      isActive: true,
      entitlements: true
    }
  });

  console.log(JSON.stringify(verified, null, 2));

  if (verified.length !== 2 || verified.some(p => !p.isActive)) {
    throw new Error('PLAN_ACTIVATION_VERIFICATION_FAILED');
  }

  console.log('Both staging demo plans are active.');
}

main()
  .catch(error => {
    console.error('Activation failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
