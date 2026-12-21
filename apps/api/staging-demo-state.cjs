const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const slugs = [
    'people-pilot-professional-demo',
    'people-pilot-enterprise-demo'
  ];

  const emails = [
    'professional.admin@peoplepilot.local',
    'professional.hr@peoplepilot.local',
    'professional.employee@peoplepilot.local',
    'enterprise.admin@peoplepilot.local',
    'enterprise.hr@peoplepilot.local',
    'enterprise.employee@peoplepilot.local'
  ];

  const [marker, organizations, users] = await Promise.all([
    prisma.platformSetting.findUnique({
      where: { key: 'staging.demo-organizations.v1' },
      select: { key: true }
    }),
    prisma.organization.findMany({
      where: { slug: { in: slugs } },
      select: { slug: true, status: true }
    }),
    prisma.user.findMany({
      where: { email: { in: emails } },
      select: { email: true, isActive: true }
    })
  ]);

  console.log(JSON.stringify({
    demoMarkerExists: !!marker,
    organizations,
    users
  }, null, 2));
}

main()
  .catch(e => {
    console.error('Verification failed:', e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
