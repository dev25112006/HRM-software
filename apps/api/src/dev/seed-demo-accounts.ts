import { config } from 'dotenv';
import { resolve } from 'node:path';
import {
  EmploymentType,
  Prisma,
  PrismaClient,
  RoleScope,
  VendorStatus,
} from '@prisma/client';
import { hashPassword, verifyPassword } from '../auth/crypto';

const repoRoot = resolve(__dirname, '..', '..', '..', '..');
config({ path: resolve(repoRoot, '.env'), override: true });
config({ path: resolve(__dirname, '..', '..', '.env.demo-accounts.local'), override: true });

const DEMO_ORGANIZATION = {
  name: 'HRM Demo Organization',
  slug: 'hrm-demo',
} as const;

const TENANT_ROLE_PERMISSIONS = {
  hr_manager: [
    'reports.view',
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
    'lifecycle.self',
    'engagement.view',
    'engagement.manage',
    'ai.chat',
  ],
  employee: [
    'employees.view',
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
    'engagement.view',
    'ai.chat',
  ],
} as const;

const PLATFORM_PERMISSION_KEYS = [
  'platform.tenants.view',
  'platform.tenants.manage',
  'platform.plans.manage',
  'platform.users.view',
  'platform.users.manage',
  'platform.documents.view',
] as const;

const prisma = new PrismaClient();

class DemoSeedSafetyError extends Error {}

type DemoCredentials = {
  platformAdmin: { email: string; password: string };
  orgAdmin: { email: string; password: string };
  hrManager: { email: string; password: string };
  employee: { email: string; password: string };
};

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new DemoSeedSafetyError(`Missing required environment variable: ${name}`);
  }
  return value;
}

function readCredentials(): DemoCredentials {
  if (process.env.NODE_ENV !== 'development') {
    throw new DemoSeedSafetyError('Demo account provisioning is restricted to NODE_ENV=development');
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new DemoSeedSafetyError('DATABASE_URL is required');

  const parsedUrl = new URL(databaseUrl);
  const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
  const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, ''));
  if (!localHosts.has(parsedUrl.hostname) || databaseName !== 'hrm_dev') {
    throw new DemoSeedSafetyError('Demo account provisioning is restricted to the local hrm_dev database');
  }

  const credentials: DemoCredentials = {
    platformAdmin: {
      email: requiredEnvironment('DEMO_PLATFORM_ADMIN_EMAIL').toLowerCase(),
      password: requiredEnvironment('DEMO_PLATFORM_ADMIN_PASSWORD'),
    },
    orgAdmin: {
      email: requiredEnvironment('DEMO_ORG_ADMIN_EMAIL').toLowerCase(),
      password: requiredEnvironment('DEMO_ORG_ADMIN_PASSWORD'),
    },
    hrManager: {
      email: requiredEnvironment('DEMO_HR_MANAGER_EMAIL').toLowerCase(),
      password: requiredEnvironment('DEMO_HR_MANAGER_PASSWORD'),
    },
    employee: {
      email: requiredEnvironment('DEMO_EMPLOYEE_EMAIL').toLowerCase(),
      password: requiredEnvironment('DEMO_EMPLOYEE_PASSWORD'),
    },
  };
  const identities = Object.values(credentials);
  const emails = identities.map(({ email }) => email);

  if (new Set(emails).size !== emails.length) {
    throw new DemoSeedSafetyError('Each demo role must use a different email address');
  }

  for (const { email, password } of identities) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new DemoSeedSafetyError(`Invalid demo account email: ${email}`);
    }
    if (password.length < 12) {
      throw new DemoSeedSafetyError(`Demo account password for ${email} must contain at least 12 characters`);
    }
  }

  return credentials;
}

async function ensureRole(
  tx: Prisma.TransactionClient,
  input: {
    key: string;
    name: string;
    scope: RoleScope;
    organizationId: string | null;
    permissionIds: Map<string, string>;
    permissionKeys: readonly string[];
  },
) {
  const existing = await tx.role.findFirst({
    where: {
      key: input.key,
      scope: input.scope,
      organizationId: input.organizationId,
    },
    include: {
      permissions: { include: { permission: { select: { key: true } } } },
    },
  });
  const expectedPermissions = [...input.permissionKeys].sort();

  if (existing) {
    const assignedPermissions = existing.permissions
      .map((item) => item.permission.key)
      .sort();
    const unexpected = assignedPermissions.filter((permission) => !expectedPermissions.includes(permission));
    if (unexpected.length > 0) {
      throw new DemoSeedSafetyError(
        `Existing ${input.name} role has permissions outside the demo allowlist; no changes made`,
      );
    }
    const missing = expectedPermissions.filter((permission) => !assignedPermissions.includes(permission));
    if (missing.length) await tx.rolePermission.createMany({
      data: missing.map((permission) => ({ roleId: existing.id, permissionId: input.permissionIds.get(permission)! })),
      skipDuplicates: true,
    });
    return existing;
  }

  const role = await tx.role.create({
    data: {
      key: input.key,
      name: input.name,
      scope: input.scope,
      organizationId: input.organizationId,
      isSystem: true,
      description: 'Dedicated HRM demo role',
    },
  });
  await tx.rolePermission.createMany({
    data: expectedPermissions.map((permission) => ({
      roleId: role.id,
      permissionId: input.permissionIds.get(permission)!,
    })),
  });
  return role;
}

async function ensureProfile(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    userId: string;
    employeeId: string;
    managerId: string | null;
  },
) {
  const profiles = await tx.employeeProfile.findMany({
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
      deletedAt: null,
    },
    select: {
      id: true,
      employeeId: true,
      managerId: true,
      employmentStatus: true,
    },
  });

  if (profiles.length > 1) {
    throw new DemoSeedSafetyError(`Demo identity ${input.employeeId} has multiple active employee profiles`);
  }
  if (profiles.length === 1) {
    const [profile] = profiles;
    if (
      profile?.employeeId !== input.employeeId ||
      profile.managerId !== input.managerId ||
      profile.employmentStatus !== 'ACTIVE'
    ) {
      throw new DemoSeedSafetyError(`Existing employee profile ${input.employeeId} differs; no changes made`);
    }
    return profile;
  }

  const collision = await tx.employeeProfile.findUnique({
    where: {
      organizationId_employeeId: {
        organizationId: input.organizationId,
        employeeId: input.employeeId,
      },
    },
    select: { id: true },
  });
  if (collision) {
    throw new DemoSeedSafetyError(`Employee ID ${input.employeeId} is already in use; no changes made`);
  }

  return tx.employeeProfile.create({
    data: {
      organizationId: input.organizationId,
      userId: input.userId,
      employeeId: input.employeeId,
      managerId: input.managerId,
      hireDate: new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1)),
      employmentType: EmploymentType.FULL_TIME,
    },
  });
}

async function ensureTenantAccount(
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
  const existing = await tx.user.findUnique({
    where: { email: input.email },
    include: { memberships: true },
  });

  if (existing) {
    const membership = existing.memberships[0];
    if (
      !existing.isActive ||
      existing.deletedAt ||
      existing.platformRoleId ||
      existing.memberships.length !== 1 ||
      !membership?.isActive ||
      membership.organizationId !== input.organizationId ||
      membership.roleId !== input.roleId
    ) {
      throw new DemoSeedSafetyError(
        `Configured account ${input.email} already exists with different state; no changes made`,
      );
    }
    if (!existing.passwordHash || !verifyPassword(input.password, existing.passwordHash)) {
      await tx.user.update({ where: { id: existing.id }, data: { passwordHash: hashPassword(input.password) } });
    }
    await ensureProfile(tx, {
      organizationId: input.organizationId,
      userId: existing.id,
      employeeId: input.employeeId,
      managerId: input.managerId,
    });
    return { user: existing, created: false };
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
    data: {
      userId: user.id,
      organizationId: input.organizationId,
      roleId: input.roleId,
      isActive: true,
    },
  });
  await ensureProfile(tx, {
    organizationId: input.organizationId,
    userId: user.id,
    employeeId: input.employeeId,
    managerId: input.managerId,
  });
  return { user, created: true };
}

async function ensurePlatformAccount(
  tx: Prisma.TransactionClient,
  input: {
    email: string;
    password: string;
    roleId: string;
  },
) {
  const existing = await tx.user.findUnique({
    where: { email: input.email },
    include: { memberships: true },
  });
  if (existing) {
    if (
      !existing.isActive ||
      existing.deletedAt ||
      existing.platformRoleId !== input.roleId ||
      existing.memberships.length !== 0
    ) {
      throw new DemoSeedSafetyError(
        `Configured account ${input.email} already exists with different state; no changes made`,
      );
    }
    if (!existing.passwordHash || !verifyPassword(input.password, existing.passwordHash)) {
      await tx.user.update({ where: { id: existing.id }, data: { passwordHash: hashPassword(input.password) } });
    }
    return { user: existing, created: false };
  }

  const user = await tx.user.create({
    data: {
      email: input.email,
      passwordHash: hashPassword(input.password),
      firstName: 'Demo Platform',
      lastName: 'Administrator',
      isActive: true,
      platformRoleId: input.roleId,
    },
  });
  return { user, created: true };
}

async function main() {
  const credentials = readCredentials();
  const accountResults: Array<{ label: string; email: string; created: boolean }> = [];

  await prisma.$transaction(async (tx) => {
    const existingOrganization = await tx.organization.findUnique({
      where: { slug: DEMO_ORGANIZATION.slug },
    });
    if (
      existingOrganization &&
      existingOrganization.name !== DEMO_ORGANIZATION.name
    ) {
      throw new DemoSeedSafetyError(
        `The reserved ${DEMO_ORGANIZATION.slug} slug belongs to a different organization; no changes made`,
      );
    }
    if (
      existingOrganization &&
      existingOrganization.status !== 'ACTIVE'
    ) {
      throw new DemoSeedSafetyError('The dedicated demo organization is not active; no changes made');
    }
    const organization =
      existingOrganization ??
      (await tx.organization.create({
        data: {
          ...DEMO_ORGANIZATION,
          status: 'ACTIVE',
        },
      }));

    const permissions = await tx.permission.findMany();
    const permissionIds = new Map(
      permissions.map((permission) => [permission.key, permission.id]),
    );
    const orgAdminPermissionKeys = permissions
      .map((permission) => permission.key)
      .filter((key) => !key.startsWith('platform.'));
    const platformPermissionKeys = permissions
      .map((permission) => permission.key)
      .filter((key) => key.startsWith('platform.'));
    const requiredPermissionKeys = [
      ...orgAdminPermissionKeys,
      ...platformPermissionKeys,
      ...Object.values(TENANT_ROLE_PERMISSIONS).flat(),
      ...PLATFORM_PERMISSION_KEYS,
    ];
    const missingPermissions = [...new Set(requiredPermissionKeys)].filter(
      (key) => !permissionIds.has(key),
    );
    if (missingPermissions.length > 0) {
      throw new DemoSeedSafetyError(
        `Required existing permissions are missing: ${missingPermissions.join(', ')}`,
      );
    }

    const orgAdminRole = await ensureRole(tx, {
      key: 'org_admin',
      name: 'Organization Admin',
      scope: RoleScope.ORGANIZATION,
      organizationId: organization.id,
      permissionIds,
      permissionKeys: orgAdminPermissionKeys,
    });
    const hrManagerRole = await ensureRole(tx, {
      key: 'hr_manager',
      name: 'HR Manager',
      scope: RoleScope.ORGANIZATION,
      organizationId: organization.id,
      permissionIds,
      permissionKeys: TENANT_ROLE_PERMISSIONS.hr_manager,
    });
    const employeeRole = await ensureRole(tx, {
      key: 'employee',
      name: 'Employee',
      scope: RoleScope.ORGANIZATION,
      organizationId: organization.id,
      permissionIds,
      permissionKeys: TENANT_ROLE_PERMISSIONS.employee,
    });
    const platformAdminRole = await ensureRole(tx, {
      key: 'platform_admin',
      name: 'Platform Admin',
      scope: RoleScope.PLATFORM,
      organizationId: null,
      permissionIds,
      permissionKeys: platformPermissionKeys,
    });

    const platformAdmin = await ensurePlatformAccount(tx, {
      ...credentials.platformAdmin,
      roleId: platformAdminRole.id,
    });
    accountResults.push({
      label: 'Platform Admin',
      email: credentials.platformAdmin.email,
      created: platformAdmin.created,
    });

    const orgAdmin = await ensureTenantAccount(tx, {
      ...credentials.orgAdmin,
      firstName: 'Demo',
      lastName: 'Organization Admin',
      organizationId: organization.id,
      roleId: orgAdminRole.id,
      employeeId: 'DEMO-ORG-ADMIN',
      managerId: null,
    });
    accountResults.push({
      label: 'Client Admin',
      email: credentials.orgAdmin.email,
      created: orgAdmin.created,
    });
    const adminProfile = await tx.employeeProfile.findFirstOrThrow({
      where: {
        organizationId: organization.id,
        userId: orgAdmin.user.id,
        employeeId: 'DEMO-ORG-ADMIN',
      },
      select: { id: true },
    });

    const hrManager = await ensureTenantAccount(tx, {
      ...credentials.hrManager,
      firstName: 'Demo',
      lastName: 'HR Manager',
      organizationId: organization.id,
      roleId: hrManagerRole.id,
      employeeId: 'DEMO-HR-MANAGER',
      managerId: adminProfile.id,
    });
    accountResults.push({
      label: 'HR Manager',
      email: credentials.hrManager.email,
      created: hrManager.created,
    });
    const hrProfile = await tx.employeeProfile.findFirstOrThrow({
      where: {
        organizationId: organization.id,
        userId: hrManager.user.id,
        employeeId: 'DEMO-HR-MANAGER',
      },
      select: { id: true },
    });

    const employee = await ensureTenantAccount(tx, {
      ...credentials.employee,
      firstName: 'Demo',
      lastName: 'Employee',
      organizationId: organization.id,
      roleId: employeeRole.id,
      employeeId: 'DEMO-EMPLOYEE',
      managerId: hrProfile.id,
    });
    accountResults.push({
      label: 'Employee',
      email: credentials.employee.email,
      created: employee.created,
    });

    const demoVendors = [
      { vendorName: 'Northstar IT Services', category: 'IT Services', contactPerson: 'Sarah Johnson', email: 'sarah@northstar-demo.example.test', status: VendorStatus.ACTIVE, rating: 4.8 },
      { vendorName: 'Meridian Office Supply', category: 'Office Supplies', contactPerson: 'David Wilson', email: 'david@meridian-demo.example.test', status: VendorStatus.ACTIVE, rating: 4.6 },
      { vendorName: 'Atlas Manufacturing', category: 'Manufacturing', contactPerson: 'Emily Davis', email: 'emily@atlas-demo.example.test', status: VendorStatus.PENDING, rating: 4.4 },
      { vendorName: 'Cedar Retail Group', category: 'Retail', contactPerson: 'Michael Brown', email: 'michael@cedar-demo.example.test', status: VendorStatus.ACTIVE, rating: 4.7 },
      { vendorName: 'Cloudline Systems', category: 'IT Services', contactPerson: 'Lisa Chen', email: 'lisa@cloudline-demo.example.test', status: VendorStatus.ON_HOLD, rating: 4.3 },
      { vendorName: 'Greenway Facilities', category: 'Facilities', contactPerson: 'Priya Shah', email: 'priya@greenway-demo.example.test', status: VendorStatus.INACTIVE, rating: 4.1 },
      { vendorName: 'Bluepeak Logistics', category: 'Logistics', contactPerson: 'Omar Hassan', email: 'omar@bluepeak-demo.example.test', status: VendorStatus.PENDING, rating: 4.5 },
      { vendorName: 'Summit Benefits Partners', category: 'Benefits', contactPerson: 'Rachel Evans', email: 'rachel@summit-demo.example.test', status: VendorStatus.ACTIVE, rating: 4.9 },
    ] as const;
    for (const vendor of demoVendors) {
      await tx.vendor.upsert({
        where: { organizationId_email: { organizationId: organization.id, email: vendor.email } },
        create: { ...vendor, organizationId: organization.id, createdById: orgAdmin.user.id },
        update: {},
      });
    }
  });

  for (const account of accountResults) {
    console.log(
      `${account.label}: ${account.created ? 'created' : 'already existed'} (${account.email})`,
    );
  }
  console.log('Demo account provisioning completed; passwords were not printed.');
}

main()
  .catch((error: unknown) => {
    if (error instanceof DemoSeedSafetyError) {
      console.error(`Demo account provisioning stopped safely: ${error.message}`);
    } else {
      const errorType = error instanceof Error ? error.name : 'UnknownError';
      console.error(
        `Demo account provisioning failed (${errorType}); the transaction was rolled back.`,
      );
    }
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
