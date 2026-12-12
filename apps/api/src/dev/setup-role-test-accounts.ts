import { config } from 'dotenv';
import { resolve } from 'node:path';
import { EmploymentType, Prisma, PrismaClient, RoleScope } from '@prisma/client';
import { hashPassword, verifyPassword } from '../auth/crypto';

config({ path: resolve(__dirname, '..', '..', '.env.test-accounts.local') });
config({ path: resolve(__dirname, '..', '..', '..', '.env') });

const ORGANIZATION_SLUG = 'dev-org';
const ROLE_PERMISSIONS = {
  hr_manager: [
    'employees.view',
    'employees.create',
    'employees.update',
    'employees.deactivate',
    'attendance.view',
    'attendance.manage',
    'attendance.report',
    'leave.view',
    'leave.request',
    'leave.approve',
    'leave.manage.balances',
    'leave.manage.types',
    'recruitment.view.dashboard',
    'recruitment.view.job-openings',
    'recruitment.manage.job-openings',
    'recruitment.view.candidates',
    'recruitment.manage.candidates',
    'recruitment.view.applications',
    'recruitment.manage.applications',
    'recruitment.view.interviews',
    'recruitment.manage.interviews',
    'recruitment.view.offers',
    'payroll.view',
    'payroll.manage.salary',
    'payroll.manage.periods',
    'payroll.calculate',
    'payroll.review',
    'vendors.view',
    'vendors.manage',
    'documents.self',
    'documents.view',
    'documents.upload',
    'documents.review',
    'documents.requirements.manage',
    'documents.requirements.manage',
    'documents.sensitive.view',
    'training.self',
    'training.manage',
    'helpdesk.self',
    'helpdesk.manage',
    'helpdesk.internal',
    'assets.self',
    'assets.manage',
    'lifecycle.view',
    'lifecycle.manage',
    'lifecycle.tasks.manage',
    'lifecycle.templates.manage',
    'lifecycle.offboarding.initiate',
    'lifecycle.approve.manager',
    'lifecycle.approve.hr',
  ],
  employee: [
    'attendance.view',
    'attendance.checkin',
    'attendance.checkout',
    'leave.view',
    'leave.request',
    'documents.self',
    'training.self',
    'helpdesk.self',
    'assets.self',
    'lifecycle.self',
    'ai.chat',
  ],
} as const;

const prisma = new PrismaClient();

class SetupSafetyError extends Error {}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new SetupSafetyError(`Missing required environment variable: ${name}`);
  return value;
}

function validateEnvironment() {
  if (process.env.NODE_ENV !== 'development') {
    throw new SetupSafetyError('This setup is restricted to NODE_ENV=development');
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new SetupSafetyError('DATABASE_URL is required');

  const parsedUrl = new URL(databaseUrl);
  const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
  const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, ''));
  if (!localHosts.has(parsedUrl.hostname) || databaseName !== 'hrm_dev') {
    throw new SetupSafetyError('This setup is restricted to the local hrm_dev database');
  }

  const hrEmail = requiredEnvironment('HRM_TEST_HR_EMAIL').toLowerCase();
  const hrPassword = requiredEnvironment('HRM_TEST_HR_PASSWORD');
  const employeeEmail = requiredEnvironment('HRM_TEST_EMPLOYEE_EMAIL').toLowerCase();
  const employeePassword = requiredEnvironment('HRM_TEST_EMPLOYEE_PASSWORD');

  if (hrEmail === employeeEmail) throw new SetupSafetyError('HR Manager and Employee emails must be different');
  for (const [label, email, password] of [
    ['HR Manager', hrEmail, hrPassword],
    ['Employee', employeeEmail, employeePassword],
  ] as const) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new SetupSafetyError(`${label} email is invalid`);
    }
    if (password.length < 12) {
      throw new SetupSafetyError(`${label} password must contain at least 12 characters`);
    }
  }

  return { hrEmail, hrPassword, employeeEmail, employeePassword };
}

async function ensureRole(
  tx: Prisma.TransactionClient,
  organizationId: string,
  key: keyof typeof ROLE_PERMISSIONS,
  name: string,
  permissionIds: Map<string, string>,
) {
  const existing = await tx.role.findUnique({
    where: { organizationId_key: { organizationId, key } },
    include: { permissions: { include: { permission: { select: { key: true } } } } },
  });
  const expectedPermissions = [...ROLE_PERMISSIONS[key]].sort();
  const expectedPermissionSet: ReadonlySet<string> = new Set(expectedPermissions);

  if (existing) {
    const assignedPermissions = existing.permissions.map((item) => item.permission.key).sort();
    const unexpectedPermissions = assignedPermissions.filter((permission) => !expectedPermissionSet.has(permission));
    if (existing.scope !== RoleScope.ORGANIZATION || unexpectedPermissions.length > 0) {
      throw new SetupSafetyError(`Existing ${name} role has a different scope or permission set; no changes made`);
    }
    const missingPermissions = expectedPermissions.filter((permission) => !assignedPermissions.includes(permission));
    if (missingPermissions.length) await tx.rolePermission.createMany({
      data: missingPermissions.map((permission) => ({ roleId: existing.id, permissionId: permissionIds.get(permission)! })),
      skipDuplicates: true,
    });
    return existing;
  }

  const role = await tx.role.create({
    data: {
      organizationId,
      key,
      name,
      scope: RoleScope.ORGANIZATION,
      description: 'Development role-based testing account',
    },
  });
  await tx.rolePermission.createMany({
    data: expectedPermissions.map((permission) => ({
      roleId: role.id,
      permissionId: permissionIds.get(permission)!,
    })),
  });
  return role;
}

async function ensureProfile(
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  employeeId: string,
  managerId: string | null,
  createIfMissing = true,
) {
  const profiles = await tx.employeeProfile.findMany({
    where: { organizationId, userId, deletedAt: null },
    select: { id: true, employeeId: true, managerId: true, employmentStatus: true },
  });

  if (profiles.length > 1) {
    throw new SetupSafetyError(`User ${employeeId} has multiple active EmployeeProfiles; no changes made`);
  }
  if (profiles.length === 1) {
    const [profile] = profiles;
    if (
      profile?.employeeId !== employeeId ||
      profile.managerId !== managerId ||
      profile.employmentStatus !== 'ACTIVE'
    ) {
      throw new SetupSafetyError(`Existing EmployeeProfile ${employeeId} differs from the test setup; no changes made`);
    }
    return profile;
  }

  if (!createIfMissing) {
    throw new SetupSafetyError(`Existing account is missing its expected EmployeeProfile; no changes made`);
  }

  const employeeIdConflict = await tx.employeeProfile.findUnique({
    where: { organizationId_employeeId: { organizationId, employeeId } },
    select: { id: true },
  });
  if (employeeIdConflict) {
    throw new SetupSafetyError(`Employee ID ${employeeId} is already in use; no changes made`);
  }

  return tx.employeeProfile.create({
    data: {
      organizationId,
      userId,
      employeeId,
      managerId,
      hireDate: new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1)),
      employmentType: EmploymentType.FULL_TIME,
    },
  });
}

async function ensureTestAccount(
  tx: Prisma.TransactionClient,
  input: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    organizationId: string;
    roleId: string;
    employeeId: string;
    managerId: string | null;
  },
) {
  const existingUser = await tx.user.findUnique({
    where: { email: input.email },
    include: {
      memberships: { where: { organizationId: input.organizationId } },
    },
  });

  if (existingUser) {
    const membership = existingUser.memberships[0];
    if (
      !existingUser.isActive ||
      !existingUser.passwordHash ||
      !verifyPassword(input.password, existingUser.passwordHash) ||
      existingUser.memberships.length !== 1 ||
      !membership?.isActive ||
      membership.roleId !== input.roleId
    ) {
      throw new SetupSafetyError('A configured account email already exists with different state; no changes made');
    }
    await ensureProfile(tx, input.organizationId, existingUser.id, input.employeeId, input.managerId, false);
    return existingUser;
  }

  const user = await tx.user.create({
    data: {
      email: input.email,
      passwordHash: hashPassword(input.password),
      firstName: input.firstName,
      lastName: input.lastName,
      isActive: true,
    },
  });
  await tx.organizationMembership.create({
    data: { userId: user.id, organizationId: input.organizationId, roleId: input.roleId, isActive: true },
  });
  await ensureProfile(tx, input.organizationId, user.id, input.employeeId, input.managerId);
  return user;
}

async function main() {
  const credentials = validateEnvironment();

  await prisma.$transaction(async (tx) => {
    const organization = await tx.organization.findUnique({
      where: { slug: ORGANIZATION_SLUG },
      select: { id: true, status: true },
    });
    if (!organization || organization.status !== 'ACTIVE') {
      throw new SetupSafetyError('The active dev-org organization was not found; no changes made');
    }

    const adminMemberships = await tx.organizationMembership.findMany({
      where: {
        organizationId: organization.id,
        isActive: true,
        role: { key: 'org_admin', scope: RoleScope.ORGANIZATION },
      },
      select: {
        roleId: true,
        user: { select: { id: true, isActive: true } },
      },
    });
    if (adminMemberships.length !== 1 || !adminMemberships[0]?.user.isActive) {
      throw new SetupSafetyError('Expected exactly one active Organization Admin in dev-org; no changes made');
    }

    const permissionKeys = [...new Set(Object.values(ROLE_PERMISSIONS).flat())];
    const permissions = await tx.permission.findMany({
      where: { key: { in: permissionKeys } },
      select: { id: true, key: true },
    });
    const permissionIds = new Map(permissions.map((permission) => [permission.key, permission.id]));
    const missingPermissions = permissionKeys.filter((key) => !permissionIds.has(key));
    if (missingPermissions.length > 0) {
      throw new SetupSafetyError(`Required existing permissions are missing: ${missingPermissions.join(', ')}`);
    }

    const hrRole = await ensureRole(tx, organization.id, 'hr_manager', 'HR Manager', permissionIds);
    const employeeRole = await ensureRole(tx, organization.id, 'employee', 'Employee', permissionIds);

    const adminProfile = await ensureProfile(
      tx,
      organization.id,
      adminMemberships[0].user.id,
      'DEV-ROLE-ADMIN',
      null,
    );
    const hrAccount = await ensureTestAccount(tx, {
      email: credentials.hrEmail,
      password: credentials.hrPassword,
      firstName: 'HR',
      lastName: 'Manager',
      organizationId: organization.id,
      roleId: hrRole.id,
      employeeId: 'DEV-ROLE-HR',
      managerId: adminProfile.id,
    });
    const hrProfile = await tx.employeeProfile.findFirstOrThrow({
      where: { organizationId: organization.id, userId: hrAccount.id, employeeId: 'DEV-ROLE-HR' },
      select: { id: true },
    });

    await ensureTestAccount(tx, {
      email: credentials.employeeEmail,
      password: credentials.employeePassword,
      firstName: 'Test',
      lastName: 'Employee',
      organizationId: organization.id,
      roleId: employeeRole.id,
      employeeId: 'DEV-ROLE-EMPLOYEE',
      managerId: hrProfile.id,
    });
  });

  console.log('Development role test accounts are ready in dev-org; credentials were not printed.');
}

main()
  .catch((error: unknown) => {
    if (error instanceof SetupSafetyError) {
      console.error(`Development account setup stopped safely: ${error.message}`);
    } else {
      console.error('Development account setup failed; the transaction was rolled back.');
    }
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
