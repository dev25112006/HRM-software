import { PrismaClient, RoleScope } from '@prisma/client';
import { hashPassword } from '../auth/crypto';
import {
  assertBootstrapAuthorization,
  assertSafeBootstrapEmail,
  assertStagingTarget,
  PLATFORM_BOOTSTRAP_MARKER,
  StagingSafetyError,
} from './staging-safety';

export const PLATFORM_ADMIN_PERMISSIONS = [
  { key: 'platform.tenants.view', name: 'View tenants', module: 'platform', action: 'tenants.view' },
  { key: 'platform.tenants.manage', name: 'Manage tenants', module: 'platform', action: 'tenants.manage' },
  { key: 'platform.plans.manage', name: 'Manage subscription plans and prices', module: 'platform.plans', action: 'manage' },
  { key: 'platform.users.view', name: 'View platform users', module: 'platform', action: 'users.view' },
  { key: 'platform.users.manage', name: 'Manage platform users', module: 'platform', action: 'users.manage' },
  { key: 'platform.documents.view', name: 'View document platform overview', module: 'platform.documents', action: 'view' },
] as const;

export async function bootstrapPlatformAdmin(prisma: PrismaClient, env: NodeJS.ProcessEnv): Promise<string> {
  assertStagingTarget(env);
  assertBootstrapAuthorization(env);
  const email = assertSafeBootstrapEmail(env.STAGING_ADMIN_EMAIL ?? '');
  const password = env.STAGING_ADMIN_PASSWORD ?? '';
  if (password.length < 16 || password.length > 1024) throw new StagingSafetyError('STAGING_ADMIN_PASSWORD must contain between 16 and 1024 characters.');

  await prisma.$transaction(async (tx) => {
    const consumed = await tx.platformSetting.findUnique({ where: { key: PLATFORM_BOOTSTRAP_MARKER } });
    if (consumed) throw new StagingSafetyError('Platform Super Admin bootstrap has already been consumed.');
    const existingPlatformUser = await tx.user.findFirst({ where: { platformRoleId: { not: null } }, select: { id: true } });
    if (existingPlatformUser) throw new StagingSafetyError('A platform account already exists; refusing bootstrap.');
    const existingOrganization = await tx.organization.findFirst({ select: { id: true } });
    if (existingOrganization) throw new StagingSafetyError('The staging database is not empty; refusing initial bootstrap.');
    const existingUser = await tx.user.findFirst({ select: { id: true } });
    if (existingUser) throw new StagingSafetyError('The staging database is not empty; refusing initial bootstrap.');
    const existingRole = await tx.role.findFirst({ where: { key: 'platform_admin', scope: RoleScope.PLATFORM, organizationId: null }, select: { id: true } });
    if (existingRole) throw new StagingSafetyError('A platform_admin role already exists without a consumed bootstrap marker; investigate before proceeding.');

    const permissionRows = [];
    for (const permission of PLATFORM_ADMIN_PERMISSIONS) {
      permissionRows.push(await tx.permission.upsert({ where: { key: permission.key }, update: {}, create: permission }));
    }
    const role = await tx.role.create({ data: { key: 'platform_admin', name: 'Platform Super Admin', scope: RoleScope.PLATFORM, organizationId: null, isSystem: true, description: 'Initial staging platform administrator' } });
    await tx.rolePermission.createMany({ data: permissionRows.map(({ id }) => ({ roleId: role.id, permissionId: id })) });
    const user = await tx.user.create({ data: {
      email,
      passwordHash: hashPassword(password),
      firstName: 'Platform',
      lastName: 'Administrator',
      emailVerified: true,
      isActive: true,
      platformRoleId: role.id,
    } });
    await tx.auditLog.create({ data: { userId: user.id, action: 'staging.platform_admin.bootstrap', entityType: 'User', entityId: user.id, newValues: { email, role: 'platform_admin', permissions: PLATFORM_ADMIN_PERMISSIONS.map(({ key }) => key) } } });
    await tx.platformSetting.create({ data: { key: PLATFORM_BOOTSTRAP_MARKER, value: { completed: true, userId: user.id, completedAt: new Date().toISOString() }, updatedBy: user.id } });
  }, { isolationLevel: 'Serializable', maxWait: 10000, timeout: 30000 });

  delete env.STAGING_ADMIN_PASSWORD;
  delete env.STAGING_ADMIN_BOOTSTRAP_SECRET;
  return email;
}

async function main() {
  const target = assertStagingTarget(process.env);
  const prisma = new PrismaClient();
  try {
    const email = await bootstrapPlatformAdmin(prisma, process.env);
    console.log(`Staging Platform Super Admin initialized for ${email}. Bootstrap is now consumed.`);
    console.log(`Verified target: ${target.hostname}/${target.pathname.replace(/^\/+/, '')}.`);
  } catch (error) {
    console.error(error instanceof StagingSafetyError ? `Bootstrap refused: ${error.message}` : `Bootstrap failed (${error instanceof Error ? error.name : 'UnknownError'}); no credentials were logged.`);
    process.exitCode = 1;
  } finally {
    delete process.env.STAGING_ADMIN_PASSWORD;
    delete process.env.STAGING_ADMIN_BOOTSTRAP_SECRET;
    delete process.env.STAGING_ADMIN_BOOTSTRAP_SECRET_SHA256;
    await prisma.$disconnect();
  }
}

if (require.main === module) void main();
