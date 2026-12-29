import { PrismaClient, RoleScope } from '@prisma/client';
import { config as loadEnv } from 'dotenv';
import { resolve } from 'node:path';
import { hashPassword } from '../auth/crypto';
import { PLATFORM_ADMIN_PERMISSIONS } from '../staging/bootstrap-platform-admin';

export class CreatePlatformAdminError extends Error {}

/** Creates the first platform administrator of a self-hosted installation. */
export async function createPlatformAdmin(prisma: PrismaClient, input: { email: string; password: string }): Promise<string> {
  const email = input.email.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CreatePlatformAdminError('Enter a valid email address.');
  if (input.password.length < 16 || input.password.length > 1024) throw new CreatePlatformAdminError('The password must contain between 16 and 1024 characters.');

  await prisma.$transaction(async (tx) => {
    // Only the first account is created here; later ones are managed in the app.
    if (await tx.user.findFirst({ where: { platformRoleId: { not: null } }, select: { id: true } })) {
      throw new CreatePlatformAdminError('A platform administrator already exists.');
    }
    if (await tx.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new CreatePlatformAdminError('An account with this email already exists.');
    }
    const permissions = [];
    for (const permission of PLATFORM_ADMIN_PERMISSIONS) {
      permissions.push(await tx.permission.upsert({ where: { key: permission.key }, update: {}, create: permission }));
    }
    const role = await tx.role.findFirst({ where: { key: 'platform_admin', scope: RoleScope.PLATFORM, organizationId: null }, select: { id: true } })
      ?? await tx.role.create({ data: { key: 'platform_admin', name: 'Platform Super Admin', scope: RoleScope.PLATFORM, organizationId: null, isSystem: true } });
    await tx.rolePermission.createMany({ data: permissions.map(({ id }) => ({ roleId: role.id, permissionId: id })), skipDuplicates: true });
    const user = await tx.user.create({ data: {
      email,
      passwordHash: hashPassword(input.password),
      firstName: 'Platform',
      lastName: 'Administrator',
      emailVerified: true,
      isActive: true,
      platformRoleId: role.id,
    } });
    await tx.auditLog.create({ data: { userId: user.id, action: 'platform.admin.bootstrap', entityType: 'User', entityId: user.id, newValues: { email, role: 'platform_admin' } } });
  }, { isolationLevel: 'Serializable', maxWait: 10000, timeout: 30000 });
  return email;
}

async function main() {
  loadEnv({ path: resolve(process.cwd(), '..', '..', '.env') });
  const prisma = new PrismaClient();
  try {
    const email = await createPlatformAdmin(prisma, { email: process.env.HRM_ADMIN_EMAIL ?? '', password: process.env.HRM_ADMIN_PASSWORD ?? '' });
    console.log(`Platform administrator ${email} created.`);
  } catch (error) {
    console.error(error instanceof CreatePlatformAdminError ? error.message : `Could not create the administrator (${error instanceof Error ? error.name : 'UnknownError'}).`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) void main();
