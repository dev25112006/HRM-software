import { EmploymentType, Prisma, PrismaClient, RoleScope } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, fsyncSync, lstatSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { hashPassword, verifyPassword } from '../auth/crypto';
import { ProvisioningService } from '../provisioning/provisioning.service';
import { assertDemoAuthorization, assertStagingTarget, StagingSafetyError } from './staging-safety';

const DEMOS = [
  { key: 'professional', name: 'Professional Demo Organization', slug: 'people-pilot-professional-demo', planKey: 'professional' as const, seatLimit: 15 as const, employeeLimit: 15 as const, accounts: [
    { role: 'org_admin', email: 'professional.admin@peoplepilot.local', firstName: 'Demo Professional', lastName: 'Admin' },
    { role: 'hr_manager', email: 'professional.hr@peoplepilot.local', firstName: 'Demo Professional', lastName: 'HR' },
    { role: 'employee', email: 'professional.employee@peoplepilot.local', firstName: 'Demo Professional', lastName: 'Employee' },
  ] },
  { key: 'enterprise', name: 'Enterprise Demo Organization', slug: 'people-pilot-enterprise-demo', planKey: 'enterprise' as const, seatLimit: 60 as const, employeeLimit: 60 as const, accounts: [
    { role: 'org_admin', email: 'enterprise.admin@peoplepilot.local', firstName: 'Demo Enterprise', lastName: 'Admin' },
    { role: 'hr_manager', email: 'enterprise.hr@peoplepilot.local', firstName: 'Demo Enterprise', lastName: 'HR' },
    { role: 'employee', email: 'enterprise.employee@peoplepilot.local', firstName: 'Demo Enterprise', lastName: 'Employee' },
  ] },
] as const;

const HR_PERMISSIONS = [
  'reports.view',
  'employees.view', 'employees.create', 'employees.update', 'employees.deactivate', 'attendance.view', 'attendance.manage', 'attendance.report',
  'leave.view', 'leave.request', 'leave.approve', 'leave.manage.balances', 'leave.manage.types', 'recruitment.view.dashboard',
  'recruitment.view.job-openings', 'recruitment.manage.job-openings', 'recruitment.view.candidates', 'recruitment.manage.candidates',
  'recruitment.view.applications', 'recruitment.manage.applications', 'recruitment.view.interviews', 'recruitment.manage.interviews',
  'recruitment.view.offers', 'payroll.view', 'payroll.manage.salary', 'payroll.manage.periods', 'payroll.calculate', 'payroll.review',
  'vendors.view', 'vendors.manage', 'documents.self', 'documents.view', 'documents.upload', 'documents.review',
  'documents.requirements.manage', 'documents.sensitive.view',
  'training.self', 'training.manage', 'helpdesk.self', 'helpdesk.manage', 'helpdesk.internal', 'assets.self', 'assets.manage',
  'lifecycle.view', 'lifecycle.manage', 'lifecycle.tasks.manage', 'lifecycle.templates.manage', 'lifecycle.offboarding.initiate',
  'lifecycle.approve.manager', 'lifecycle.approve.hr', 'lifecycle.self',
] as const;
const EMPLOYEE_PERMISSIONS = ['employees.view', 'attendance.view', 'attendance.checkin', 'attendance.checkout', 'leave.view', 'leave.request', 'documents.self', 'training.self', 'helpdesk.self', 'assets.self', 'lifecycle.self', 'ai.chat'] as const;
const SEED_MARKER = 'staging.demo-organizations.v1';
const CREDENTIALS_PATH = resolve(process.cwd(), '..', '..', '.staging-demo-credentials.json');

type CredentialFile = { createdAt: string; accounts: Record<string, { email: string; password: string }> };

function createCredentialsFile(): CredentialFile {
  if (existsSync(CREDENTIALS_PATH)) {
    const fileInfo = lstatSync(CREDENTIALS_PATH);
    if (!fileInfo.isFile() || fileInfo.isSymbolicLink() || fileInfo.nlink !== 1) throw new StagingSafetyError('Existing staging credentials path must be a regular, unlinked file.');
    restrictCredentialsFile();
    let credentials: CredentialFile;
    try {
      credentials = JSON.parse(readFileSync(CREDENTIALS_PATH, 'utf8')) as CredentialFile;
    } catch {
      throw new StagingSafetyError('Existing staging credentials file cannot be read; refusing to overwrite it.');
    }
    if (!credentials.accounts || Object.keys(credentials.accounts).length !== 6) throw new StagingSafetyError('Existing staging credentials file is invalid; refusing to overwrite it.');
    return credentials;
  }
  const accounts: CredentialFile['accounts'] = {};
  for (const demo of DEMOS) for (const account of demo.accounts) {
    const email = account.email;
    accounts[email] = { email, password: randomBytes(36).toString('base64url') };
  }
  const credentials = { createdAt: new Date().toISOString(), accounts };
  const descriptor = openSync(CREDENTIALS_PATH, 'wx', 0o600);
  try {
    restrictCredentialsFile();
    } catch {
      try { closeSync(descriptor); } catch { /* Keep the failure message generic. */ }
      try { unlinkSync(CREDENTIALS_PATH); } catch { /* The file contains no credentials yet. */ }
      throw new StagingSafetyError('Could not apply restrictive permissions to the local credentials file.');
    }
    try {
      writeFileSync(descriptor, `${JSON.stringify(credentials, null, 2)}\n`, { encoding: 'utf8' });
      fsyncSync(descriptor);
    } catch {
      try { closeSync(descriptor); } catch { /* Keep the failure message generic. */ }
      throw new StagingSafetyError('Could not write the protected local credentials file; retain it until its contents and database state are verified.');
    }
    closeSync(descriptor);
    return credentials;
}


function restrictCredentialsFile() {
  try {
    chmodSync(CREDENTIALS_PATH, 0o600);

    if (process.platform === 'win32') {
      const script = [
        '$ErrorActionPreference = "Stop"',
        '$acl = Get-Acl -LiteralPath $env:STAGING_CREDENTIALS_PATH',
        '$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
        '$owner = $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value',
        '$rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))',
        'if (-not $acl.AreAccessRulesProtected) { exit 1 }',
        'if ($owner -ne $identity) { exit 1 }',
        'if ($rules.Count -ne 1) { exit 1 }',
        'if ($rules[0].IdentityReference.Value -ne $identity) { exit 1 }',
        'if ($rules[0].AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) { exit 1 }',
        'if ($rules[0].IsInherited) { exit 1 }',
        'if (($rules[0].FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -ne [System.Security.AccessControl.FileSystemRights]::FullControl) { exit 1 }',
        'exit 0',
      ].join('; ');

      const acl = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        {
          windowsHide: true,
          encoding: 'utf8',
          env: { ...process.env, STAGING_CREDENTIALS_PATH: CREDENTIALS_PATH },
        },
      );

      if (acl.status !== 0 || acl.error) {
        throw new Error('Credentials file ACL verification failed');
      }
    }
  } catch {
    throw new StagingSafetyError(
      'Could not verify restrictive permissions on the local credentials file.',
    );
  }
}


function checkCredentials(credentials: CredentialFile) {
  for (const demo of DEMOS) for (const account of demo.accounts) {
    const credential = credentials.accounts[account.email];
    if (!credential || credential.email !== account.email || credential.password.length < 32) throw new StagingSafetyError('The staging credentials file is incomplete or malformed.');
  }
}

function credentialFor(credentials: CredentialFile, email: string) {
  const credential = credentials.accounts[email];
  if (!credential || credential.email !== email || credential.password.length < 32) throw new StagingSafetyError('The staging credentials file is incomplete or malformed.');
  return credential;
}

async function createRole(tx: Prisma.TransactionClient, organizationId: string, key: 'org_admin' | 'hr_manager' | 'employee', allOrganizationPermissions: { id: string; key: string }[]) {
  const permissions = key === 'org_admin'
    ? allOrganizationPermissions.filter(({ key: permission }) => !permission.startsWith('platform.'))
    : allOrganizationPermissions.filter(({ key: permission }) => (key === 'hr_manager' ? HR_PERMISSIONS : EMPLOYEE_PERMISSIONS).includes(permission as never));
  if (key !== 'org_admin') {
    const expected = key === 'hr_manager' ? HR_PERMISSIONS : EMPLOYEE_PERMISSIONS;
    if (permissions.length !== expected.length) throw new StagingSafetyError(`Required ${key} permissions are missing after migration.`);
  }
  const role = await tx.role.create({ data: {
    name: key === 'org_admin' ? 'Organization Admin' : key === 'hr_manager' ? 'HR Manager' : 'Employee',
    key, scope: RoleScope.ORGANIZATION, organizationId, isSystem: true, description: 'People Pilot staging demo role',
  } });
  await tx.rolePermission.createMany({ data: permissions.map(({ id }) => ({ roleId: role.id, permissionId: id })) });
  return role;
}

async function verifyExisting(prisma: PrismaClient, credentials: CredentialFile) {
  const marker = await prisma.platformSetting.findUnique({ where: { key: SEED_MARKER } });
  if (!marker) return false;
  for (const demo of DEMOS) {
    const organization = await prisma.organization.findUnique({ where: { slug: demo.slug }, include: {
      tenantSubscription: { include: { plan: true, price: true } },
      memberships: { include: {
        role: { include: { permissions: { include: { permission: true } } } },
        user: { include: { memberships: true, employeeProfiles: true } },
      } },
    } });
    if (!organization || organization.name !== demo.name || organization.status !== 'ACTIVE' || organization.memberships.length !== 3) throw new StagingSafetyError('Staging demo marker exists but organization state conflicts; refusing changes.');
    const subscription = organization.tenantSubscription;
    if (!subscription || subscription.status !== 'TRIAL' || subscription.plan.key !== demo.planKey || subscription.plan.entitlements === null || subscription.price?.billingInterval !== 'MONTHLY' || subscription.price.currency !== 'INR' || subscription.price.amountMinor <= 0 || subscription.endsAt !== null || subscription.suspensionReason !== null || subscription.trialEndsAt === null || subscription.trialEndsAt <= new Date() || subscription.startsAt > new Date()) throw new StagingSafetyError('Staging demo marker exists but subscription state conflicts; refusing changes.');
    const entitlements = subscription.plan.entitlements as Record<string, unknown>;
    if (entitlements.maxUsers !== demo.seatLimit || entitlements.maxEmployees !== demo.employeeLimit || !isDeepStrictEqual(subscription.entitlements, subscription.plan.entitlements)) throw new StagingSafetyError('Staging catalog user or employee limit differs from the expected demo configuration.');
    for (const account of demo.accounts) {
      const credential = credentialFor(credentials, account.email);
      const user = organization.memberships.find(({ user: member }) => member.email === account.email)?.user;
      const membership = organization.memberships.find(({ user: member }) => member.email === account.email);
      const userMemberships = user?.memberships ?? [];
      const profiles = user?.employeeProfiles ?? [];
      const rolePermissions = membership?.role?.permissions.map(({ permission }) => permission.key) ?? [];
      const expectedPermissions = account.role === 'hr_manager' ? HR_PERMISSIONS : account.role === 'employee' ? EMPLOYEE_PERMISSIONS : null;
      const permissionsMatch = expectedPermissions
        ? rolePermissions.length === expectedPermissions.length && expectedPermissions.every((key) => rolePermissions.includes(key))
        : rolePermissions.length > 0 && rolePermissions.every((key) => !key.startsWith('platform.'));
      const expectedEmployeeId = `STG-${demo.key.toUpperCase()}-${account.role.toUpperCase()}`;
      if (!user || !membership || membership.role?.key !== account.role || user.platformRoleId || userMemberships.length !== 1 || userMemberships[0]?.organizationId !== organization.id || profiles.length !== 1 || profiles[0]?.organizationId !== organization.id || profiles[0]?.employeeId !== expectedEmployeeId || !permissionsMatch || !verifyPassword(credential.password, user.passwordHash ?? '')) throw new StagingSafetyError(`Staging demo account ${account.email} does not match the protected credentials file.`);
    }
  }
  return true;
}

export async function provisionDemoOrganizations(prisma: PrismaClient, service: ProvisioningService, env: NodeJS.ProcessEnv, credentials: CredentialFile) {
  assertStagingTarget(env);
  assertDemoAuthorization(env);
  checkCredentials(credentials);
  if (!(await prisma.platformSetting.findUnique({ where: { key: 'staging.platform-admin-bootstrap.v1' } }))) throw new StagingSafetyError('Bootstrap the staging Platform Super Admin before provisioning demo organizations.');
  if (await verifyExisting(prisma, credentials)) return 'already-existed';

  await prisma.$transaction(async (tx) => {
    if (await tx.platformSetting.findUnique({ where: { key: SEED_MARKER } })) throw new StagingSafetyError('Demo provisioning marker appeared concurrently; rerun to verify state.');
    const permissionRows = await tx.permission.findMany({ select: { id: true, key: true } });
    const organizationSlugs = DEMOS.map(({ slug }) => slug);
    const existingOrganizations = await tx.organization.findMany({ where: { slug: { in: organizationSlugs } }, select: { id: true } });
    if (existingOrganizations.length) throw new StagingSafetyError('A reserved demo organization already exists without a completed staging provisioning marker; refusing to alter it.');
    const emails = DEMOS.flatMap(({ accounts }) => accounts.map(({ email }) => email));
    if (await tx.user.findFirst({ where: { email: { in: emails } }, select: { id: true } })) throw new StagingSafetyError('A reserved staging demo email is already in use; refusing to alter it.');

    for (const demo of DEMOS) {
      const organization = await tx.organization.create({ data: { name: demo.name, slug: demo.slug, status: 'ACTIVE' } });
      const roles = new Map<string, string>();
      for (const key of ['org_admin', 'hr_manager', 'employee'] as const) roles.set(key, (await createRole(tx, organization.id, key, permissionRows)).id);
      let adminProfileId: string | null = null;
      for (const account of demo.accounts) {
        const credential = credentialFor(credentials, account.email);
        const user = await tx.user.create({ data: { email: account.email, passwordHash: hashPassword(credential.password), firstName: account.firstName, lastName: account.lastName, emailVerified: true, isActive: true } });
        await tx.organizationMembership.create({ data: { userId: user.id, organizationId: organization.id, roleId: roles.get(account.role)! , isActive: true } });
        const profileId: string = (await tx.employeeProfile.create({ data: {
          userId: user.id,
          organizationId: organization.id,
          employeeId: `STG-${demo.key.toUpperCase()}-${account.role.toUpperCase()}`,
          hireDate: new Date(),
          employmentType: EmploymentType.FULL_TIME,
          managerId: account.role === 'employee' ? adminProfileId : null,
        } })).id;
        if (account.role === 'org_admin') adminProfileId = profileId;
      }
      await service.createStagingDemoTrial(tx, organization.id, demo.planKey, demo.seatLimit);
    }
    await tx.platformSetting.create({ data: { key: SEED_MARKER, value: { completed: true, completedAt: new Date().toISOString(), organizationSlugs }, updatedBy: null } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
  return 'created';
}

async function main() {
  assertStagingTarget(process.env);
  assertDemoAuthorization(process.env);
  const prisma = new PrismaClient();
  try {
    const bootstrapMarker = await prisma.platformSetting.findUnique({ where: { key: 'staging.platform-admin-bootstrap.v1' }, select: { key: true } });
    if (!bootstrapMarker) throw new StagingSafetyError('Bootstrap the staging Platform Super Admin before provisioning demo organizations.');
    const seedMarker = await prisma.platformSetting.findUnique({ where: { key: SEED_MARKER }, select: { key: true } });
    if (seedMarker && !existsSync(CREDENTIALS_PATH)) throw new StagingSafetyError('Demo accounts already exist but the protected credentials file is missing; refusing to generate replacements.');
    const credentials = createCredentialsFile();
    const result = await provisionDemoOrganizations(prisma, new ProvisioningService(prisma as never), process.env, credentials);
    console.log(`Staging demo organizations ${result}. Credentials stored in the local protected file ${CREDENTIALS_PATH}.`);
    console.log('No payment or payment verification was created; subscriptions are non-billing trials.');
  } catch (error) {
    console.error(error instanceof StagingSafetyError ? `Demo provisioning refused: ${error.message}` : `Demo provisioning failed (${error instanceof Error ? error.name : 'UnknownError'}); no credentials were logged. Retain the protected credentials file until database state is verified.`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) void main();
