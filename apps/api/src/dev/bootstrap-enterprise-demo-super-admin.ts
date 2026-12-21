import { config } from 'dotenv';
import { PrismaClient, RoleScope } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, lstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { hashPassword, verifyPassword } from '../auth/crypto';

config({ path: resolve(__dirname, '..', '..', '.env.demo-subscriptions.local'), override: true });
config({ path: resolve(__dirname, '..', '..', '..', '..', '.env') });

const prisma = new PrismaClient();
const TARGET_DATABASE = 'hrm_demo_subscriptions';
const ADMIN_EMAIL = 'enterprise-demo-superadmin@peoplepilot.local';
const ROLE_KEY = 'platform_admin';
const BOOTSTRAP_MARKER = 'development.enterprise-demo-super-admin.v1';
const CREDENTIALS_PATH = resolve(process.cwd(), 'ENTERPRISE_DEMO_2_LOCAL_CREDENTIALS.md');
const REQUIRED_PERMISSIONS = ['platform.tenants.view', 'platform.tenants.manage', 'platform.plans.manage'] as const;
const LEGACY_PERMISSIONS = ['platform.tenants.manage', 'platform.plans.manage'] as const;

class BootstrapSafetyError extends Error {}

function validateTarget() {
  if (process.env.NODE_ENV !== 'development') throw new BootstrapSafetyError('Super Admin bootstrap requires NODE_ENV=development.');
  if (process.env.ALLOW_PEOPLE_PILOT_DEMO_SEED !== 'YES') throw new BootstrapSafetyError('Local demo seed authorization is not enabled.');
  let target: URL;
  try { target = new URL(process.env.DATABASE_URL ?? ''); } catch { throw new BootstrapSafetyError('DATABASE_URL is missing or invalid.'); }
  const database = decodeURIComponent(target.pathname.replace(/^\/+/, '')).toLowerCase();
  if (!['postgres:', 'postgresql:'].includes(target.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || database !== TARGET_DATABASE) {
    throw new BootstrapSafetyError(`Refusing bootstrap outside the exact local ${TARGET_DATABASE} database.`);
  }
  return target;
}

function restrictCredentialFile() {
  try {
    if (process.platform === 'win32') {
      const domain = process.env.USERDOMAIN;
      const username = process.env.USERNAME;
      if (!domain || !username) throw new Error('Windows account identity is unavailable.');
      // The managed Windows workspace can deny DACL writes even when the credential
      // file is already private. Accept only the exact current-user full-control ACL.
      const acl = spawnSync('icacls.exe', [CREDENTIALS_PATH], { windowsHide: true, encoding: 'utf8' });
      const principal = `${domain}\\${username}`;
      const entries = (acl.stdout ?? '').split(/\r?\n/).map((line) => line.trim()).filter((line) => /:\([A-Z,]+\)$/.test(line));
      // icacls prefixes the first ACL entry with the file path; compare the
      // account at the end of that line instead of treating the path as part
      // of the principal name.
      if (acl.status !== 0 || acl.error || entries.length !== 1 || !entries[0]?.toLowerCase().endsWith(`${principal}:(f)`.toLowerCase())) throw new Error('Credential ACL is not restricted to the current user.');
    } else chmodSync(CREDENTIALS_PATH, 0o600);
  } catch {
    throw new BootstrapSafetyError('Could not restrict the local credentials file to the current user.');
  }
}

function getOrCreatePassword() {
  if (existsSync(CREDENTIALS_PATH)) {
    const fileInfo = lstatSync(CREDENTIALS_PATH);
    if (!fileInfo.isFile() || fileInfo.isSymbolicLink() || fileInfo.nlink !== 1) throw new BootstrapSafetyError('Credentials path must be a regular, unlinked local file.');
    restrictCredentialFile();
  } else {
    const descriptor = openSync(CREDENTIALS_PATH, 'wx', 0o600);
    closeSync(descriptor);
    restrictCredentialFile();
  }
  const contents = readFileSync(CREDENTIALS_PATH, 'utf8');
  const section = contents.split(/^## /m).find((part) => /^Local Demo Super Admin\r?$/m.test(part.split(/\r?\n/, 1)[0] ?? ''));
  if (section) {
    const email = section.match(/^Email: `([^`]+)`$/m)?.[1];
    const password = section.match(/^Password: `([^`]+)`$/m)?.[1];
    if (email !== ADMIN_EMAIL || !password || password.length < 32) throw new BootstrapSafetyError('Existing local Super Admin credentials conflict or are malformed; refusing replacement.');
    return password;
  }
  const password = randomBytes(48).toString('base64url');
  const entry = `\n## Local Demo Super Admin\nEmail: \`${ADMIN_EMAIL}\`\nPassword: \`${password}\`\n`;
  writeFileSync(CREDENTIALS_PATH, `${contents.trimEnd()}\n${entry}`, { encoding: 'utf8' });
  restrictCredentialFile();
  return password;
}

async function inspectState() {
  const [marker, permissionRows, role, account] = await Promise.all([
    prisma.platformSetting.findUnique({ where: { key: BOOTSTRAP_MARKER } }),
    prisma.permission.findMany({ where: { key: { in: [...REQUIRED_PERMISSIONS] } }, select: { id: true, key: true } }),
    prisma.role.findFirst({ where: { key: ROLE_KEY, scope: RoleScope.PLATFORM, organizationId: null }, include: { permissions: { include: { permission: true } }, platformUsers: { select: { id: true } } } }),
    prisma.user.findUnique({ where: { email: ADMIN_EMAIL }, include: { platformRole: { include: { permissions: { include: { permission: true } } } }, memberships: true } }),
  ]);
  if (permissionRows.length !== REQUIRED_PERMISSIONS.length) throw new BootstrapSafetyError('Required platform permissions are not present; run the normal application permission migrations first.');
  if (marker) {
    const value = marker.value as { userId?: string } | null;
    if (!value?.userId || account?.id !== value.userId || !account.isActive || account.deletedAt || account.memberships.length || account.platformRole?.scope !== RoleScope.PLATFORM || account.platformRole.key !== ROLE_KEY || !account.passwordHash) {
      throw new BootstrapSafetyError('Bootstrap marker exists but the Super Admin identity conflicts; no changes made.');
    }
    const assigned = account.platformRole.permissions.map(({ permission }) => permission.key).sort();
    if (JSON.stringify(assigned) === JSON.stringify([...REQUIRED_PERMISSIONS].sort())) return { state: 'exists' as const, role, account, permissionRows };
    if (JSON.stringify(assigned) === JSON.stringify([...LEGACY_PERMISSIONS].sort())) return { state: 'repair' as const, role, account, permissionRows };
    throw new BootstrapSafetyError('Bootstrapped Super Admin permissions differ from the known safe legacy or expected set.');
  }
  if (account) throw new BootstrapSafetyError('The reserved Super Admin email already exists without this bootstrap marker; refusing to modify it.');
  if (role) {
    const assigned = role.permissions.map(({ permission }) => permission.key).sort();
    if (role.platformUsers.length || JSON.stringify(assigned) !== JSON.stringify([...REQUIRED_PERMISSIONS].sort())) {
      throw new BootstrapSafetyError('An existing platform_admin role conflicts with the minimum permission set; refusing to alter it.');
    }
  }
  return { state: 'new' as const, role, permissionRows };
}

async function bootstrap(password: string, inspected: Awaited<ReturnType<typeof inspectState>>) {
  if (inspected.state === 'exists') {
    if (!inspected.account.passwordHash || !verifyPassword(password, inspected.account.passwordHash)) throw new BootstrapSafetyError('Local credentials do not match the already bootstrapped Super Admin; refusing credential replacement.');
    return 'already-existed';
  }
  if (inspected.state === 'repair') {
    if (!inspected.account.passwordHash || !verifyPassword(password, inspected.account.passwordHash)) throw new BootstrapSafetyError('Local credentials do not match the already bootstrapped Super Admin; refusing credential replacement.');
    const viewPermission = inspected.permissionRows.find(({ key }) => key === 'platform.tenants.view');
    if (!viewPermission) throw new BootstrapSafetyError('platform.tenants.view permission is unavailable; no changes made.');
    await prisma.$transaction(async (tx) => {
      await tx.rolePermission.createMany({ data: [{ roleId: inspected.role!.id, permissionId: viewPermission.id }], skipDuplicates: true });
      const assigned = await tx.rolePermission.findMany({ where: { roleId: inspected.role!.id }, include: { permission: { select: { key: true } } } });
      const keys = assigned.map(({ permission }) => permission.key).sort();
      if (JSON.stringify(keys) !== JSON.stringify([...REQUIRED_PERMISSIONS].sort())) throw new BootstrapSafetyError('Super Admin permissions changed concurrently; refusing to record an unexpected set.');
      await tx.auditLog.create({ data: { userId: inspected.account!.id, action: 'development.enterprise_demo_super_admin.permission_repair', entityType: 'User', entityId: inspected.account!.id, newValues: { role: ROLE_KEY, addedPermission: 'platform.tenants.view', permissions: [...REQUIRED_PERMISSIONS], database: TARGET_DATABASE } } });
    }, { isolationLevel: 'Serializable' });
    return 'read-permission-added';
  }
  await prisma.$transaction(async (tx) => {
    if (await tx.platformSetting.findUnique({ where: { key: BOOTSTRAP_MARKER } })) throw new BootstrapSafetyError('Bootstrap completed concurrently; rerun to verify the existing account.');
    const existingAccount = await tx.user.findUnique({ where: { email: ADMIN_EMAIL }, select: { id: true } });
    if (existingAccount) throw new BootstrapSafetyError('The reserved Super Admin email became occupied; refusing to modify it.');
    const role = inspected.role ?? await tx.role.create({ data: { key: ROLE_KEY, name: 'Platform Super Admin', scope: RoleScope.PLATFORM, organizationId: null, isSystem: true, description: 'Local development administrator for the isolated Enterprise demo database.' } });
    if (!inspected.role) await tx.rolePermission.createMany({ data: inspected.permissionRows.map(({ id }) => ({ roleId: role.id, permissionId: id })) });
    const user = await tx.user.create({ data: { email: ADMIN_EMAIL, passwordHash: hashPassword(password), firstName: 'Local Demo', lastName: 'Super Admin', emailVerified: true, isActive: true, platformRoleId: role.id } });
    await tx.auditLog.create({ data: { userId: user.id, action: 'development.enterprise_demo_super_admin.bootstrap', entityType: 'User', entityId: user.id, newValues: { role: ROLE_KEY, permissions: [...REQUIRED_PERMISSIONS], database: TARGET_DATABASE } } });
    await tx.platformSetting.create({ data: { key: BOOTSTRAP_MARKER, value: { completed: true, userId: user.id, completedAt: new Date().toISOString() }, updatedBy: user.id } });
  }, { isolationLevel: 'Serializable' });
  return 'created';
}

async function main() {
  const target = validateTarget();
  const inspected = await inspectState();
  const password = getOrCreatePassword();
  const result = await bootstrap(password, inspected);
  console.log(`Local Super Admin ${result}; permissions are limited to viewing/managing tenants and managing plans.`);
  console.log(`Verified database target: ${target.hostname}/${target.pathname.replace(/^\/+/, '')}. Credentials are in the ignored restricted local credential report.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof BootstrapSafetyError ? `Development Super Admin bootstrap refused: ${error.message}` : `Development Super Admin bootstrap failed (${error instanceof Error ? error.name : 'UnknownError'}); no credentials were logged.`);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());

