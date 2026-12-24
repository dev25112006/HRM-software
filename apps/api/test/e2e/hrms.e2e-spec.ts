import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { EmploymentType, Prisma, PrismaClient, RoleScope } from '@prisma/client';
import { hashPassword } from '../../src/auth/crypto';
import { AppModule } from '../../src/app.module';
import { validateEnv } from '../../src/config/env.validation';
import { compareMigrationHistory } from '../../src/staging/migration-history';
import { writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import request, { Agent, Response } from 'supertest';

type RoleKey = 'org_admin' | 'hr_manager' | 'employee';
type TenantLabel = 'primary' | 'foreign';
type Account = {
  email: string;
  password: string;
  userId: string;
  profileId?: string;
  role: RoleKey;
  agent?: Agent;
};
type TrackedRows = Record<string, string[]>;
type Manifest = {
  runId: string;
  baselineCounts: Record<string, number>;
  records: TrackedRows;
  rolePermissionPairs: Array<{ roleId: string; permissionId: string }>;
  cleanupComplete: boolean;
};

const repositoryRoot = resolve(__dirname, '..', '..', '..', '..');
const backupPath = process.env.HRM_E2E_BACKUP_PATH;
const expectedBackupHash = process.env.HRM_E2E_BACKUP_SHA256?.toLowerCase();
const manifestPath = process.env.HRM_E2E_MANIFEST_PATH;
const runId = `E2E_${(process.env.HRM_E2E_RUN_ID ?? randomUUID()).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
const runTag = runId.replace(/[^a-zA-Z0-9]/g, '').slice(-24).toLowerCase();
const prisma = new PrismaClient();
const manifest: Manifest = {
  runId,
  baselineCounts: {},
  records: {},
  rolePermissionPairs: [],
  cleanupComplete: false,
};

let app: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
let primaryOrganizationId: string;
let foreignOrganizationId: string;
let accounts = {} as Record<TenantLabel, Record<RoleKey, Account>>;
let payrollEmployeeAccount: Account;
let paidLeaveTypeId: string;
let unpaidLeaveTypeId: string;
let payrollUnpaidDate: string;
let payrollHalfDayDate: string;
let salaryStructureId: string;
let payrollPeriodId: string;
let attendanceRecordId: string;
let leaveApplicationId: string;
let jobOpeningId: string;
let candidateId: string;
let jobApplicationId: string;
let interviewId: string;
let jobOfferId: string;
let foreignEmployeeId: string;
let foreignAttendanceId: string;
let foreignLeaveApplicationId: string;
let foreignCandidateId: string;
let foreignPayrollPeriodId: string;
let foreignPayrollRecordId: string;
let adminCreatedEmployeeId: string;
let hrCreatedEmployeeId: string;
let rollbackAssignmentId: string;

function persistManifest() {
  if (!manifestPath) return;
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), { encoding: 'utf8' });
}

function track(kind: string, id: string) {
  if (!id) throw new Error(`Fixture manifest refused an empty ${kind} ID`);
  const rows = manifest.records[kind] ?? (manifest.records[kind] = []);
  if (!rows.includes(id)) rows.push(id);
  persistManifest();
  return id;
}

function trackRolePermission(roleId: string, permissionId: string) {
  const exists = manifest.rolePermissionPairs.some(
    (pair) => pair.roleId === roleId && pair.permissionId === permissionId,
  );
  if (!exists) manifest.rolePermissionPairs.push({ roleId, permissionId });
  persistManifest();
}

function ids(kind: string): string[] {
  return manifest.records[kind] ?? [];
}

function allFixtureIds(): string[] {
  return [...new Set(Object.values(manifest.records).flat())];
}

function persistCreated<T extends { id: string }>(kind: string, row: T): T {
  track(kind, row.id);
  return row;
}

async function assertResponse(responsePromise: Promise<Response>, status: number): Promise<Response> {
  const response = await responsePromise;
  expect(response.status).toBe(status);
  return response;
}

async function login(account: Account): Promise<Agent> {
  if (!app) throw new Error('Nest application is not initialized');
  const agent = request.agent(app.getHttpServer());
  const response = await assertResponse(
    agent.post('/auth/login').send({ email: account.email, password: account.password }),
    201,
  );
  expect(response.body.user.id).toBe(account.userId);
  account.agent = agent;
  return agent;
}

function actor(label: TenantLabel, role: RoleKey): Account {
  const found = accounts[label]?.[role];
  if (!found?.agent) throw new Error(`Missing authenticated ${label} ${role} fixture`);
  return found;
}

async function baselineCounts(): Promise<Record<string, number>> {
  const [
    organizations, users, roles, memberships, employees, employmentRecords, shifts,
    shiftAssignments, attendance, leaveTypes, leaveBalances, leaveLedger, leaveApplications,
    leaveApprovals, leaveAttachments, jobOpenings, candidates, jobApplications,
    stageHistory, interviews, feedback, offers, salaryStructures, salaryComponents,
    salaryStructureComponents, salaryAssignments, payrollPeriods, payrollRecords,
    auditLogs, sessions, rolePermissions,
  ] = await Promise.all([
    prisma.organization.count(),
    prisma.user.count(),
    prisma.role.count(),
    prisma.organizationMembership.count(),
    prisma.employeeProfile.count(),
    prisma.employmentRecord.count(),
    prisma.shift.count(),
    prisma.employeeShiftAssignment.count(),
    prisma.attendanceRecord.count(),
    prisma.leaveType.count(),
    prisma.leaveBalance.count(),
    prisma.leaveBalanceLedger.count(),
    prisma.leaveApplication.count(),
    prisma.leaveApproval.count(),
    prisma.leaveAttachment.count(),
    prisma.jobOpening.count(),
    prisma.candidate.count(),
    prisma.jobApplication.count(),
    prisma.jobApplicationStageHistory.count(),
    prisma.interview.count(),
    prisma.interviewFeedback.count(),
    prisma.jobOffer.count(),
    prisma.salaryStructure.count(),
    prisma.salaryComponent.count(),
    prisma.salaryStructureComponent.count(),
    prisma.employeeSalaryAssignment.count(),
    prisma.payrollPeriod.count(),
    prisma.payrollRecord.count(),
    prisma.auditLog.count(),
    prisma.session.count(),
    prisma.rolePermission.count(),
  ]);
  return {
    organizations, users, roles, memberships, employees, employmentRecords, shifts,
    shiftAssignments, attendance, leaveTypes, leaveBalances, leaveLedger, leaveApplications,
    leaveApprovals, leaveAttachments, jobOpenings, candidates, jobApplications,
    stageHistory, interviews, feedback, offers, salaryStructures, salaryComponents,
    salaryStructureComponents, salaryAssignments, payrollPeriods, payrollRecords,
    auditLogs, sessions, rolePermissions,
  };
}

function verifyDockerTarget() {
  const containerIds = execFileSync('docker', ['ps', '--quiet', '--filter', 'publish=5432'], { encoding: 'utf8' })
    .split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  const hasLoopbackPostgres = containerIds.some((containerId) => {
    const details = execFileSync(
      'docker',
      ['inspect', '--format', '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}|{{json .NetworkSettings.Ports}}', containerId],
      { encoding: 'utf8' },
    ).trim();
    const [status, health, ports] = details.split('|', 3);
    return status === 'running' && (health === 'healthy' || health === 'no-healthcheck') &&
      ports?.includes('"HostIp":"127.0.0.1"') && ports.includes('"HostPort":"5432"');
  });
  if (!hasLoopbackPostgres) {
    throw new Error('E2E preflight: PostgreSQL is not published exclusively on 127.0.0.1:5432');
  }
}

async function preflight() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('E2E preflight: DATABASE_URL is required');
  const parsed = new URL(url);
  if (
    !['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname) ||
    decodeURIComponent(parsed.pathname.replace(/^\/+/, '')) !== 'hrm_dev'
  ) {
    throw new Error('E2E preflight: refusing non-local database access');
  }
  if (!backupPath || !expectedBackupHash) throw new Error('E2E preflight: backup path and expected SHA-256 are required');
  if (!manifestPath) throw new Error('E2E preflight: an exact fixture manifest path is required');
  if (!isAbsolute(manifestPath)) throw new Error('E2E preflight: fixture manifest path must be absolute');
  const resolvedManifestPath = resolve(manifestPath);
  const relativeManifestPath = relative(repositoryRoot, resolvedManifestPath);
  if (
    relativeManifestPath === '' ||
    (relativeManifestPath !== '..' && !relativeManifestPath.startsWith(`..${sep}`))
  ) {
    throw new Error('E2E preflight: fixture manifest must be outside the repository');
  }
  if (existsSync(resolvedManifestPath)) throw new Error('E2E preflight: fixture manifest path already exists');
  const { readFileSync } = await import('node:fs');
  if (!existsSync(backupPath)) throw new Error('E2E preflight: pre-migration backup is missing');
  const actualHash = (await import('node:crypto')).createHash('sha256').update(readFileSync(backupPath)).digest('hex');
  if (actualHash.toLowerCase() !== expectedBackupHash) throw new Error('E2E preflight: backup SHA-256 does not match');
  verifyDockerTarget();
  const db = await prisma.$queryRaw<Array<{ database: string }>>`
    SELECT current_database() AS database
  `;
  if (db[0]?.database !== 'hrm_dev') throw new Error('E2E preflight: connected database is not hrm_dev');
  const migrations = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>>`
    SELECT "migration_name", "finished_at", "rolled_back_at"
    FROM "_prisma_migrations"
  `;
  const localMigrations = readdirSync(resolve(repositoryRoot, 'apps/api/prisma/migrations'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const migrationDifference = compareMigrationHistory(localMigrations, migrations);
  if (migrationDifference.missing.length || migrationDifference.unknown.length || migrationDifference.unresolvedFailures) {
    throw new Error(`E2E preflight: migration history differs from this checkout (missing=${migrationDifference.missing.join(',') || 'none'}; unknown=${migrationDifference.unknown.join(',') || 'none'}; unresolvedFailures=${migrationDifference.unresolvedFailures})`);
  }
  validateEnv(process.env);
  manifest.baselineCounts = await baselineCounts();
  persistManifest();
}

async function createTenant(label: TenantLabel): Promise<{ id: string; sourceRoles: Map<RoleKey, string[]> }> {
  const devOrg = await prisma.organization.findUnique({ where: { slug: 'dev-org' }, select: { id: true } });
  if (!devOrg) throw new Error('E2E fixture setup: dev-org permission source is missing');
  const source = await prisma.role.findMany({
    where: { organizationId: devOrg.id, key: { in: ['org_admin', 'hr_manager', 'employee'] } },
    include: { permissions: { select: { permissionId: true } } },
  });
  const sourceRoles = new Map<RoleKey, string[]>();
  for (const roleKey of ['org_admin', 'hr_manager', 'employee'] as const) {
    const role = source.find((item) => item.key === roleKey && item.scope === RoleScope.ORGANIZATION);
    if (!role) throw new Error(`E2E fixture setup: existing ${roleKey} role is missing`);
    sourceRoles.set(roleKey, role.permissions.map((item) => item.permissionId));
  }

  const organization = persistCreated('organization', await prisma.organization.create({
    data: {
      name: `${runId} ${label}`,
      slug: `${runTag}-${label}`,
      status: 'ACTIVE',
    },
  }));
  const roles = new Map<RoleKey, string>();
  for (const roleKey of ['org_admin', 'hr_manager', 'employee'] as const) {
    const role = persistCreated('role', await prisma.role.create({
      data: {
        organizationId: organization.id,
        key: roleKey,
        name: `${runId} ${roleKey}`,
        scope: RoleScope.ORGANIZATION,
        description: `Temporary integration test role ${runId}`,
      },
    }));
    roles.set(roleKey, role.id);
    const permissionIds = sourceRoles.get(roleKey) ?? [];
    if (permissionIds.length) {
      await prisma.rolePermission.createMany({
        data: permissionIds.map((permissionId) => ({ roleId: role.id, permissionId })),
      });
      for (const permissionId of permissionIds) trackRolePermission(role.id, permissionId);
    }
  }
  return { id: organization.id, sourceRoles };
}

async function createAccount(
  label: TenantLabel,
  organizationId: string,
  roleKey: RoleKey,
  roleId: string,
  employeeId?: string,
  managerId?: string,
): Promise<Account> {
  const suffix = employeeId ? `.${employeeId.slice(-8).toLowerCase()}` : '';
  const email = `${runTag}.${label}.${roleKey}${suffix}@example.invalid`;
  const password = `${randomUUID()}Bb!7`;
  const user = persistCreated('user', await prisma.user.create({
    data: {
      email,
      passwordHash: hashPassword(password),
      firstName: `${label} ${roleKey}`,
      lastName: runTag,
      isActive: true,
    },
  }));
  const membership = persistCreated('membership', await prisma.organizationMembership.create({
    data: { userId: user.id, organizationId, roleId, isActive: true },
  }));
  void membership;
  let profileId: string | undefined;
  if (employeeId) {
    const profile = persistCreated('employee', await prisma.employeeProfile.create({
      data: {
        userId: user.id,
        organizationId,
        employeeId: `${runTag.slice(-12).toUpperCase()}-${employeeId}`,
        hireDate: new Date('2026-01-01T00:00:00.000Z'),
        employmentType: EmploymentType.FULL_TIME,
        ...(managerId ? { managerId } : {}),
      },
    }));
    profileId = profile.id;
  }
  return { email, password, userId: user.id, profileId, role: roleKey };
}

async function createFixtures() {
  const primary = await createTenant('primary');
  primaryOrganizationId = primary.id;
  const primaryRoles = await prisma.role.findMany({ where: { organizationId: primary.id } });
  const primaryRoleIds = new Map(primaryRoles.map((role) => [role.key as RoleKey, role.id]));

  const primaryAdmin = await createAccount(
    'primary', primary.id, 'org_admin', primaryRoleIds.get('org_admin')!,
    `${runTag.toUpperCase()}-ADMIN`,
  );
  const primaryHr = await createAccount(
    'primary', primary.id, 'hr_manager', primaryRoleIds.get('hr_manager')!,
    `${runTag.toUpperCase()}-HR`, primaryAdmin.profileId,
  );
  const primaryEmployee = await createAccount(
    'primary', primary.id, 'employee', primaryRoleIds.get('employee')!,
    `${runTag.toUpperCase()}-EMP`, primaryHr.profileId,
  );
  payrollEmployeeAccount = await createAccount(
    'primary', primary.id, 'employee', primaryRoleIds.get('employee')!,
    `${runTag.toUpperCase()}-PAYROLL`, primaryHr.profileId,
  );
  accounts = {
    primary: { org_admin: primaryAdmin, hr_manager: primaryHr, employee: primaryEmployee },
    foreign: {} as Record<RoleKey, Account>,
  };

  const foreign = await createTenant('foreign');
  foreignOrganizationId = foreign.id;
  const foreignRoles = await prisma.role.findMany({ where: { organizationId: foreign.id } });
  const foreignRoleIds = new Map(foreignRoles.map((role) => [role.key as RoleKey, role.id]));
  const foreignAdmin = await createAccount(
    'foreign', foreign.id, 'org_admin', foreignRoleIds.get('org_admin')!,
  );
  const foreignEmployee = await createAccount(
    'foreign', foreign.id, 'employee', foreignRoleIds.get('employee')!,
    `${runTag.toUpperCase()}-FEMP`,
  );
  accounts.foreign = {
    org_admin: foreignAdmin,
    hr_manager: {} as Account,
    employee: foreignEmployee,
  };
  foreignEmployeeId = foreignEmployee.profileId!;

  if (!app) {
    app = await NestFactory.create(AppModule, { logger: false });
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }));
    await app.init();
  }
}

async function createLeaveBalance(
  organizationId: string,
  employeeProfileId: string,
  leaveTypeId: string,
): Promise<string> {
  const balance = persistCreated('leaveBalance', await prisma.leaveBalance.create({
    data: {
      organizationId,
      employeeProfileId,
      leaveTypeId,
      periodStart: new Date('2026-01-01T00:00:00.000Z'),
      periodEnd: new Date('2026-12-31T00:00:00.000Z'),
      entitlementDays: new Prisma.Decimal('10.00'),
      availableDays: new Prisma.Decimal('10.00'),
    },
  }));
  return balance.id;
}

async function captureDependentFixtureIds() {
  const userIds = ids('user');
  const employeeIds = ids('employee');
  const leaveTypeIds = ids('leaveType');
  const leaveBalanceIds = ids('leaveBalance');
  const leaveApplicationIds = ids('leaveApplication');
  const applicationIds = ids('jobApplication');
  const interviewIds = ids('interview');
  const payrollPeriodIds = ids('payrollPeriod');
  const entityIds = allFixtureIds();
  const [employmentRecords, leaveApprovals, leaveAttachments, ledger, stageHistory, feedback, payrollRecords, sessions, attendance, auditLogs] =
    await Promise.all([
      employeeIds.length
        ? prisma.employmentRecord.findMany({ where: { employeeProfileId: { in: employeeIds } }, select: { id: true } })
        : [],
      leaveApplicationIds.length
        ? prisma.leaveApproval.findMany({ where: { leaveApplicationId: { in: leaveApplicationIds } }, select: { id: true } })
        : [],
      leaveApplicationIds.length
        ? prisma.leaveAttachment.findMany({ where: { leaveApplicationId: { in: leaveApplicationIds } }, select: { id: true } })
        : [],
      prisma.leaveBalanceLedger.findMany({
        where: {
          OR: [
            ...(leaveBalanceIds.length ? [{ leaveBalanceId: { in: leaveBalanceIds } }] : []),
            ...(leaveApplicationIds.length ? [{ leaveApplicationId: { in: leaveApplicationIds } }] : []),
            ...(employeeIds.length ? [{ employeeProfileId: { in: employeeIds } }] : []),
            ...(leaveTypeIds.length ? [{ leaveTypeId: { in: leaveTypeIds } }] : []),
          ],
        },
        select: { id: true },
      }),
      applicationIds.length
        ? prisma.jobApplicationStageHistory.findMany({ where: { applicationId: { in: applicationIds } }, select: { id: true } })
        : [],
      interviewIds.length
        ? prisma.interviewFeedback.findMany({ where: { interviewId: { in: interviewIds } }, select: { id: true } })
        : [],
      payrollPeriodIds.length
        ? prisma.payrollRecord.findMany({ where: { payrollPeriodId: { in: payrollPeriodIds } }, select: { id: true } })
        : [],
      userIds.length
        ? prisma.session.findMany({ where: { userId: { in: userIds } }, select: { id: true } })
        : [],
      employeeIds.length
        ? prisma.attendanceRecord.findMany({
          where: { employeeProfileId: { in: employeeIds } },
          select: { id: true },
        })
        : [],
      entityIds.length || userIds.length
        ? prisma.auditLog.findMany({
          where: {
            OR: [
              ...(entityIds.length ? [{ entityId: { in: entityIds } }] : []),
              ...(userIds.length ? [{ userId: { in: userIds } }] : []),
            ],
          },
          select: { id: true },
        })
        : [],
    ]);
  for (const row of employmentRecords) track('employmentRecord', row.id);
  for (const row of leaveApprovals) track('leaveApproval', row.id);
  for (const row of leaveAttachments) track('leaveAttachment', row.id);
  for (const row of ledger) track('leaveLedger', row.id);
  for (const row of stageHistory) track('stageHistory', row.id);
  for (const row of feedback) track('interviewFeedback', row.id);
  for (const row of payrollRecords) track('payrollRecord', row.id);
  for (const row of sessions) track('session', row.id);
  for (const row of attendance) track('attendance', row.id);
  for (const row of auditLogs) track('auditLog', row.id);
}

async function cleanupFixtures() {
  if (manifest.cleanupComplete) return;
  if (Object.keys(manifest.baselineCounts).length === 0) return;
  await captureDependentFixtureIds();
  const rolePairs = manifest.rolePermissionPairs;
  await prisma.$transaction(async (tx) => {
    const ensureAndDelete = async (
      label: string,
      count: (ids: string[]) => Promise<number>,
      remove: (ids: string[]) => Promise<{ count: number }>,
    ) => {
      const fixtureIds = ids(label);
      if (!fixtureIds.length) return;
      const candidateCount = await count(fixtureIds);
      if (candidateCount !== fixtureIds.length) {
        throw new Error(`Cleanup stopped: ${label} expected ${fixtureIds.length} exact IDs, found ${candidateCount}`);
      }
      const result = await remove(fixtureIds);
      if (result.count !== fixtureIds.length) {
        throw new Error(`Cleanup stopped: ${label} deleted ${result.count} of ${fixtureIds.length} fixture IDs`);
      }
    };
    const removeIds = async (
      label: string,
      count: (ids: string[]) => Promise<number>,
      remove: (ids: string[]) => Promise<{ count: number }>,
    ) => ensureAndDelete(label, count, remove);

    await removeIds('auditLog', (v) => tx.auditLog.count({ where: { id: { in: v } } }), (v) => tx.auditLog.deleteMany({ where: { id: { in: v } } }));
    await removeIds('session', (v) => tx.session.count({ where: { id: { in: v } } }), (v) => tx.session.deleteMany({ where: { id: { in: v } } }));
    await removeIds('leaveApproval', (v) => tx.leaveApproval.count({ where: { id: { in: v } } }), (v) => tx.leaveApproval.deleteMany({ where: { id: { in: v } } }));
    await removeIds('leaveAttachment', (v) => tx.leaveAttachment.count({ where: { id: { in: v } } }), (v) => tx.leaveAttachment.deleteMany({ where: { id: { in: v } } }));
    await removeIds('leaveLedger', (v) => tx.leaveBalanceLedger.count({ where: { id: { in: v } } }), (v) => tx.leaveBalanceLedger.deleteMany({ where: { id: { in: v } } }));
    await removeIds('interviewFeedback', (v) => tx.interviewFeedback.count({ where: { id: { in: v } } }), (v) => tx.interviewFeedback.deleteMany({ where: { id: { in: v } } }));
    await removeIds('stageHistory', (v) => tx.jobApplicationStageHistory.count({ where: { id: { in: v } } }), (v) => tx.jobApplicationStageHistory.deleteMany({ where: { id: { in: v } } }));
    await removeIds('payrollRecord', (v) => tx.payrollRecord.count({ where: { id: { in: v } } }), (v) => tx.payrollRecord.deleteMany({ where: { id: { in: v } } }));
    await removeIds('jobOffer', (v) => tx.jobOffer.count({ where: { id: { in: v } } }), (v) => tx.jobOffer.deleteMany({ where: { id: { in: v } } }));
    await removeIds('interview', (v) => tx.interview.count({ where: { id: { in: v } } }), (v) => tx.interview.deleteMany({ where: { id: { in: v } } }));
    await removeIds('jobApplication', (v) => tx.jobApplication.count({ where: { id: { in: v } } }), (v) => tx.jobApplication.deleteMany({ where: { id: { in: v } } }));
    await removeIds('leaveApplication', (v) => tx.leaveApplication.count({ where: { id: { in: v } } }), (v) => tx.leaveApplication.deleteMany({ where: { id: { in: v } } }));
    await removeIds('attendance', (v) => tx.attendanceRecord.count({ where: { id: { in: v } } }), (v) => tx.attendanceRecord.deleteMany({ where: { id: { in: v } } }));
    await removeIds('shiftAssignment', (v) => tx.employeeShiftAssignment.count({ where: { id: { in: v } } }), (v) => tx.employeeShiftAssignment.deleteMany({ where: { id: { in: v } } }));
    await removeIds('salaryAssignment', (v) => tx.employeeSalaryAssignment.count({ where: { id: { in: v } } }), (v) => tx.employeeSalaryAssignment.deleteMany({ where: { id: { in: v } } }));
    await removeIds('salaryStructureComponent', (v) => tx.salaryStructureComponent.count({ where: { id: { in: v } } }), (v) => tx.salaryStructureComponent.deleteMany({ where: { id: { in: v } } }));
    await removeIds('payrollPeriod', (v) => tx.payrollPeriod.count({ where: { id: { in: v } } }), (v) => tx.payrollPeriod.deleteMany({ where: { id: { in: v } } }));
    await removeIds('employmentRecord', (v) => tx.employmentRecord.count({ where: { id: { in: v } } }), (v) => tx.employmentRecord.deleteMany({ where: { id: { in: v } } }));
    await removeIds('leaveBalance', (v) => tx.leaveBalance.count({ where: { id: { in: v } } }), (v) => tx.leaveBalance.deleteMany({ where: { id: { in: v } } }));
    await removeIds('leaveType', (v) => tx.leaveType.count({ where: { id: { in: v } } }), (v) => tx.leaveType.deleteMany({ where: { id: { in: v } } }));
    await removeIds('shift', (v) => tx.shift.count({ where: { id: { in: v } } }), (v) => tx.shift.deleteMany({ where: { id: { in: v } } }));
    await removeIds('candidate', (v) => tx.candidate.count({ where: { id: { in: v } } }), (v) => tx.candidate.deleteMany({ where: { id: { in: v } } }));
    await removeIds('jobOpening', (v) => tx.jobOpening.count({ where: { id: { in: v } } }), (v) => tx.jobOpening.deleteMany({ where: { id: { in: v } } }));
    await removeIds('salaryComponent', (v) => tx.salaryComponent.count({ where: { id: { in: v } } }), (v) => tx.salaryComponent.deleteMany({ where: { id: { in: v } } }));
    await removeIds('salaryStructure', (v) => tx.salaryStructure.count({ where: { id: { in: v } } }), (v) => tx.salaryStructure.deleteMany({ where: { id: { in: v } } }));
    await removeIds('employee', (v) => tx.employeeProfile.count({ where: { id: { in: v } } }), (v) => tx.employeeProfile.deleteMany({ where: { id: { in: v } } }));
    await removeIds('membership', (v) => tx.organizationMembership.count({ where: { id: { in: v } } }), (v) => tx.organizationMembership.deleteMany({ where: { id: { in: v } } }));
    if (rolePairs.length) {
      const where = { OR: rolePairs.map(({ roleId, permissionId }) => ({ roleId, permissionId })) };
      const count = await tx.rolePermission.count({ where });
      if (count !== rolePairs.length) throw new Error(`Cleanup stopped: rolePermission expected ${rolePairs.length} IDs, found ${count}`);
      const deleted = await tx.rolePermission.deleteMany({ where });
      if (deleted.count !== rolePairs.length) throw new Error('Cleanup stopped: rolePermission deletion count mismatch');
    }
    await removeIds('role', (v) => tx.role.count({ where: { id: { in: v } } }), (v) => tx.role.deleteMany({ where: { id: { in: v } } }));
    await removeIds('user', (v) => tx.user.count({ where: { id: { in: v } } }), (v) => tx.user.deleteMany({ where: { id: { in: v } } }));
    await removeIds('organization', (v) => tx.organization.count({ where: { id: { in: v } } }), (v) => tx.organization.deleteMany({ where: { id: { in: v } } }));
  });

  const absentChecks = await Promise.all([
    prisma.organization.count({ where: { id: { in: ids('organization') } } }),
    prisma.role.count({ where: { id: { in: ids('role') } } }),
    prisma.user.count({ where: { id: { in: ids('user') } } }),
    prisma.organizationMembership.count({ where: { id: { in: ids('membership') } } }),
    prisma.employeeProfile.count({ where: { id: { in: ids('employee') } } }),
    prisma.employmentRecord.count({ where: { id: { in: ids('employmentRecord') } } }),
    prisma.shift.count({ where: { id: { in: ids('shift') } } }),
    prisma.employeeShiftAssignment.count({ where: { id: { in: ids('shiftAssignment') } } }),
    prisma.attendanceRecord.count({ where: { id: { in: ids('attendance') } } }),
    prisma.leaveType.count({ where: { id: { in: ids('leaveType') } } }),
    prisma.leaveBalance.count({ where: { id: { in: ids('leaveBalance') } } }),
    prisma.leaveBalanceLedger.count({ where: { id: { in: ids('leaveLedger') } } }),
    prisma.leaveApplication.count({ where: { id: { in: ids('leaveApplication') } } }),
    prisma.leaveApproval.count({ where: { id: { in: ids('leaveApproval') } } }),
    prisma.leaveAttachment.count({ where: { id: { in: ids('leaveAttachment') } } }),
    prisma.jobOpening.count({ where: { id: { in: ids('jobOpening') } } }),
    prisma.candidate.count({ where: { id: { in: ids('candidate') } } }),
    prisma.jobApplication.count({ where: { id: { in: ids('jobApplication') } } }),
    prisma.jobApplicationStageHistory.count({ where: { id: { in: ids('stageHistory') } } }),
    prisma.interview.count({ where: { id: { in: ids('interview') } } }),
    prisma.interviewFeedback.count({ where: { id: { in: ids('interviewFeedback') } } }),
    prisma.jobOffer.count({ where: { id: { in: ids('jobOffer') } } }),
    prisma.salaryStructure.count({ where: { id: { in: ids('salaryStructure') } } }),
    prisma.salaryComponent.count({ where: { id: { in: ids('salaryComponent') } } }),
    prisma.salaryStructureComponent.count({ where: { id: { in: ids('salaryStructureComponent') } } }),
    prisma.employeeSalaryAssignment.count({ where: { id: { in: ids('salaryAssignment') } } }),
    prisma.payrollPeriod.count({ where: { id: { in: ids('payrollPeriod') } } }),
    prisma.payrollRecord.count({ where: { id: { in: ids('payrollRecord') } } }),
    prisma.auditLog.count({ where: { id: { in: ids('auditLog') } } }),
    prisma.session.count({ where: { id: { in: ids('session') } } }),
    prisma.rolePermission.count({
      where: {
        OR: manifest.rolePermissionPairs.map(({ roleId, permissionId }) => ({ roleId, permissionId })),
      },
    }),
  ]);
  if (absentChecks.some((count) => count !== 0)) throw new Error('Cleanup verification failed: fixture IDs remain');
  const after = await baselineCounts();
  if (JSON.stringify(after) !== JSON.stringify(manifest.baselineCounts)) {
    throw new Error('Cleanup verification failed: baseline record counts changed');
  }
  manifest.cleanupComplete = true;
  persistManifest();
}

async function waitForLockWaiters(minimum: number) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const result = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint AS count
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND wait_event_type = 'Lock'
        AND query ILIKE '%PayrollPeriod%'
        AND query ILIKE '%FOR UPDATE%'
    `;
    if (Number(result[0]?.count ?? 0n) >= minimum) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  throw new Error(`PostgreSQL concurrency barrier did not observe ${minimum} blocked payroll request(s)`);
}

async function withPeriodLock(
  periodId: string,
  startRequests: () => Promise<Response>[],
  expectedWaiters: number,
): Promise<Response[]> {
  let unlock!: () => void;
  let locked!: () => void;
  const release = new Promise<void>((resolvePromise) => { unlock = resolvePromise; });
  const acquired = new Promise<void>((resolvePromise) => { locked = resolvePromise; });
  const transaction = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT "id" FROM "PayrollPeriod"
      WHERE "id" = ${periodId} AND "organizationId" = ${primaryOrganizationId}
      FOR UPDATE
    `;
    locked();
    await release;
  }, { timeout: 30000 });
  await acquired;
  let requests: Promise<Response>[] = [];
  let exerciseError: unknown;
  try {
    requests = startRequests();
    await waitForLockWaiters(expectedWaiters);
  } catch (error) {
    exerciseError = error;
  } finally {
    unlock();
    await transaction;
  }
  await Promise.allSettled(requests);
  if (exerciseError) throw exerciseError;
  return Promise.all(requests);
}

beforeAll(async () => {
  await preflight();
  await createFixtures();
}, 120000);

afterAll(async () => {
  let cleanupError: unknown;
  try {
    await cleanupFixtures();
  } catch (error) {
    cleanupError = error;
    persistManifest();
  }
  if (app) await app.close();
  await prisma.$disconnect();
  if (cleanupError) throw cleanupError;
}, 120000);

describe('HRMS real PostgreSQL API integration', () => {
  it('permanently deletes an eligible isolated employee fixture and invalidates its login session', async () => {
    const admin = actor('primary', 'org_admin').agent!;
    const created = await assertResponse(admin.post('/employees').send({
      firstName: runId,
      lastName: 'DeleteFixture',
      workEmail: `${runTag}.permanent-delete@example.invalid`,
      employeeId: `${runTag.toUpperCase()}-PERMANENT-DELETE`,
      hireDate: '2026-01-01',
      employmentType: 'FULL_TIME',
    }), 201);
    const employeeId = track('employee', created.body.id);
    const accountId = track('user', created.body.user.id);
    const auditCount = await prisma.auditLog.count({ where: { organizationId: primaryOrganizationId, action: 'employee.permanently_delete', entityId: employeeId } });

    const deleted = await assertResponse(admin.delete(`/employees/${employeeId}`), 200);
    expect(deleted.body).toMatchObject({ deleted: true });
    expect(await prisma.employeeProfile.count({ where: { id: employeeId, organizationId: primaryOrganizationId } })).toBe(0);
    expect(await prisma.user.count({ where: { id: accountId } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: accountId } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { organizationId: primaryOrganizationId, action: 'employee.permanently_delete', entityId: employeeId } })).toBe(auditCount + 1);
    await assertResponse(admin.delete(`/employees/${employeeId}`), 404);
  });

  it('authenticates Organization Admin, HR Manager, and Employee using their database role grants', async () => {
    for (const role of ['org_admin', 'hr_manager', 'employee'] as const) {
      const account = accounts.primary[role];
      const agent = await login(account);
      const me = await assertResponse(agent.get('/auth/me'), 200);
      expect(me.body.role).toBe(role);
      expect(me.body.organization.id).toBe(primaryOrganizationId);
      expect(Array.isArray(me.body.permissions)).toBe(true);
      const expected = await prisma.role.findUnique({
        where: { organizationId_key: { organizationId: primaryOrganizationId, key: role } },
        include: { permissions: { include: { permission: { select: { key: true } } } } },
      });
      expect([...me.body.permissions].sort()).toEqual(
        (expected?.permissions.map((item) => item.permission.key) ?? []).sort(),
      );
    }
    const anonymous = await assertResponse(request(app!.getHttpServer()).get('/employees'), 401);
    expect(anonymous.status).toBe(401);
  });

  it('allows Organization Admin employee and attendance management while Employee uses self-service', async () => {
    const admin = actor('primary', 'org_admin').agent!;
    const employee = actor('primary', 'employee');
    const created = await assertResponse(admin.post('/employees').send({
      firstName: runId,
      lastName: 'AdminCreated',
      workEmail: `${runTag}.admin-created@example.invalid`,
      employeeId: `${runTag.toUpperCase()}-ADMIN-CREATED`,
      hireDate: '2026-01-01',
      employmentType: 'FULL_TIME',
    }), 201);
    adminCreatedEmployeeId = track('employee', created.body.id);
    track('user', created.body.user.id);

    const updated = await assertResponse(admin.patch(`/employees/${adminCreatedEmployeeId}`).send({
      phone: '5550101',
    }), 200);
    expect(updated.body.id).toBe(adminCreatedEmployeeId);

    const shift = await assertResponse(admin.post('/attendance/shifts').send({
      name: `${runId} shift`,
      startTime: '09:00',
      endTime: '17:00',
      workdays: [1, 2, 3, 4, 5],
    }), 201);
    const shiftId = track('shift', shift.body.id);
    const assignment = await assertResponse(admin.post('/attendance/shift-assignments').send({
      employeeId: employee.profileId,
      shiftId,
      effectiveFrom: '2026-01-01',
    }), 201);
    track('shiftAssignment', assignment.body.id);
    const hr = actor('primary', 'hr_manager').agent!;
    const hrShift = await assertResponse(hr.post('/attendance/shifts').send({
      name: `${runId} HR shift`,
      startTime: '08:00',
      endTime: '16:00',
    }), 201);
    track('shift', hrShift.body.id);
    const checkIn = await assertResponse(employee.agent!.post('/attendance/check-in').send({}), 201);
    attendanceRecordId = track('attendance', checkIn.body.id);
    const checkOut = await assertResponse(employee.agent!.post('/attendance/check-out').send({}), 201);
    expect(checkOut.body.id).toBe(attendanceRecordId);
    const ownAttendance = await assertResponse(employee.agent!.get(`/attendance/${attendanceRecordId}`), 200);
    expect(ownAttendance.body.employeeProfileId).toBe(employee.profileId);
    const summary = await assertResponse(admin.get('/attendance/summary'), 200);
    expect(summary.body).toBeDefined();
    await assertResponse(hr.get('/attendance/summary'), 200);
    const deniedShiftManagement = await assertResponse(employee.agent!.post('/attendance/shifts').send({
      name: `${runId} denied`,
      startTime: '10:00',
      endTime: '18:00',
    }), 403);
    expect(deniedShiftManagement.status).toBe(403);
    await assertResponse(employee.agent!.get('/employees'), 403);
    await assertResponse(employee.agent!.get('/recruitment/candidates'), 403);
  });

  it('completes paid Leave request, approval, balance/ledger and unpaid Leave setup', async () => {
    const admin = actor('primary', 'org_admin').agent!;
    const hr = actor('primary', 'hr_manager').agent!;
    const employee = actor('primary', 'employee');
    const paid = await assertResponse(admin.post('/leave/types').send({
      code: `${runTag.slice(-8).toUpperCase()}P`,
      name: `${runId} paid leave`,
      paid: true,
      annualEntitlementDays: 10,
    }), 201);
    paidLeaveTypeId = track('leaveType', paid.body.id);
    const unpaid = await assertResponse(admin.post('/leave/types').send({
      code: `${runTag.slice(-8).toUpperCase()}U`,
      name: `${runId} unpaid leave`,
      paid: false,
      annualEntitlementDays: 10,
    }), 201);
    unpaidLeaveTypeId = track('leaveType', unpaid.body.id);

    const paidBalanceId = await createLeaveBalance(primaryOrganizationId, employee.profileId!, paidLeaveTypeId);
    const payrollEmployee = await login(payrollEmployeeAccount);
    const unpaidBalanceId = await createLeaveBalance(
      primaryOrganizationId,
      payrollEmployeeAccount.profileId!,
      unpaidLeaveTypeId,
    );
    await assertResponse(hr.get('/leave/balances'), 200);
    const adjusted = await assertResponse(admin.post('/leave/balances/adjust').send({
      employeeId: employee.profileId,
      leaveTypeId: paidLeaveTypeId,
      amount: 1,
      reason: `${runId} admin balance adjustment`,
    }), 201);
    expect(adjusted.body.id).toBe(paidBalanceId);
    const availableDays = Array.from({ length: 22 }, (_, index) =>
      new Date(Date.UTC(2026, 9, 10 + index)).toISOString().slice(0, 10),
    );
    let payrollDayIndex = -1;
    for (let index = 0; index < availableDays.length - 1; index += 1) {
      const date = availableDays[index];
      const nextDate = availableDays[index + 1];
      if (!date || !nextDate) continue;
      const [first, second] = await Promise.all([
        prisma.attendanceRecord.findFirst({
          where: {
            organizationId: primaryOrganizationId,
            employeeProfileId: payrollEmployeeAccount.profileId,
            date: new Date(`${date}T00:00:00.000Z`),
          },
          select: { id: true },
        }),
        prisma.attendanceRecord.findFirst({
          where: {
            organizationId: primaryOrganizationId,
            employeeProfileId: payrollEmployeeAccount.profileId,
            date: new Date(`${nextDate}T00:00:00.000Z`),
          },
          select: { id: true },
        }),
      ]);
      if (!first && !second) {
        payrollDayIndex = index;
        break;
      }
    }
    if (payrollDayIndex < 0) throw new Error('E2E fixture setup: no adjacent unoccupied October attendance dates');
    const firstPayrollDate = availableDays[payrollDayIndex];
    const secondPayrollDate = availableDays[payrollDayIndex + 1];
    if (!firstPayrollDate || !secondPayrollDate) {
      throw new Error('E2E fixture setup: selected attendance dates are incomplete');
    }
    payrollUnpaidDate = firstPayrollDate;
    payrollHalfDayDate = secondPayrollDate;
    expect(new Set([payrollUnpaidDate, payrollHalfDayDate]).size).toBe(2);

    await assertResponse(employee.agent!.post('/leave/applications').send({
      leaveTypeId: paidLeaveTypeId,
      startDate: '2026-10-09',
      endDate: '2026-10-08',
      reason: `${runId} invalid date range`,
    }), 400);
    const paidRequest = await assertResponse(employee.agent!.post('/leave/applications').send({
      leaveTypeId: paidLeaveTypeId,
      startDate: '2026-10-08',
      endDate: '2026-10-08',
      reason: `${runId} paid leave request`,
    }), 201);
    const paidApplicationId = track('leaveApplication', paidRequest.body.id);
    const pending = await assertResponse(hr.get('/leave/approvals/pending'), 200);
    expect(pending.body.some((item: { leaveApplicationId?: string; leaveApplication?: { id: string } }) =>
      item.leaveApplicationId === paidApplicationId || item.leaveApplication?.id === paidApplicationId,
    )).toBe(true);
    await assertResponse(hr.post(`/leave/applications/${paidApplicationId}/approve`).send({ comment: runId }), 201);
    const employeeBalances = await assertResponse(employee.agent!.get('/leave/balances'), 200);
    expect(employeeBalances.body.data.some((item: { leaveTypeId?: string }) => item.leaveTypeId === paidLeaveTypeId)).toBe(true);
    const paidAfterApproval = await prisma.leaveBalance.findUnique({ where: { id: paidBalanceId } });
    expect(paidAfterApproval?.availableDays.toString()).toBe('10');
    expect(paidAfterApproval?.usedDays.toString()).toBe('1');

    const unpaidRequest = await assertResponse(payrollEmployee.post('/leave/applications').send({
      leaveTypeId: unpaidLeaveTypeId,
      startDate: payrollUnpaidDate,
      endDate: payrollUnpaidDate,
      reason: `${runId} unpaid leave for payroll`,
    }), 201);
    leaveApplicationId = track('leaveApplication', unpaidRequest.body.id);
    await assertResponse(hr.post(`/leave/applications/${leaveApplicationId}/approve`).send({ comment: runId }), 201);
    const leaveAttendance = await prisma.attendanceRecord.findUnique({
      where: {
        organizationId_employeeProfileId_date: {
          organizationId: primaryOrganizationId,
          employeeProfileId: payrollEmployeeAccount.profileId!,
          date: new Date(`${payrollUnpaidDate}T00:00:00.000Z`),
        },
      },
    });
    expect(leaveAttendance?.status).toBe('ON_LEAVE');
    if (leaveAttendance) track('attendance', leaveAttendance.id);
    const balanceIds = await prisma.leaveBalance.findMany({
      where: { id: { in: [paidBalanceId, unpaidBalanceId] } },
      select: { id: true, availableDays: true, usedDays: true },
    });
    expect(balanceIds.find((item) => item.id === unpaidBalanceId)?.usedDays.toString()).toBe('1');
    const ledgerCount = await prisma.leaveBalanceLedger.count({
      where: {
        employeeProfileId: payrollEmployeeAccount.profileId,
        leaveTypeId: unpaidLeaveTypeId,
        leaveApplicationId,
      },
    });
    expect(ledgerCount).toBeGreaterThanOrEqual(2);
    await assertResponse(employee.agent!.post('/leave/balances/adjust').send({
      employeeId: employee.profileId,
      leaveTypeId: paidLeaveTypeId,
      amount: 1,
      reason: `${runId} employee must not adjust balance`,
    }), 403);
  });

  it('completes HR employee onboarding and candidate-to-offer linking without a duplicate employee', async () => {
    const hr = actor('primary', 'hr_manager').agent!;
    const admin = actor('primary', 'org_admin').agent!;
    const employee = actor('primary', 'employee');
    const directory = await assertResponse(hr.get('/employees'), 200);
    expect(directory.body.data.some((item: { id: string }) => item.id === employee.profileId)).toBe(true);

    const onboarded = await assertResponse(hr.post('/employees').send({
      firstName: runId,
      lastName: 'HrOnboarded',
      workEmail: `${runTag}.hr-onboarded@example.invalid`,
      employeeId: `${runTag.toUpperCase()}-HR-ONBOARDED`,
      hireDate: '2026-01-01',
      employmentType: 'FULL_TIME',
    }), 201);
    hrCreatedEmployeeId = track('employee', onboarded.body.id);
    track('user', onboarded.body.user.id);

    const beforeOffer = await prisma.employeeProfile.count({ where: { organizationId: primaryOrganizationId } });
    const opening = await assertResponse(hr.post('/recruitment/job-openings').send({
      title: `${runId} software role`,
      status: 'ACTIVE',
      isPublished: true,
      vacancyCount: 1,
    }), 201);
    jobOpeningId = track('jobOpening', opening.body.id);
    const candidate = await assertResponse(hr.post('/recruitment/candidates').send({
      firstName: 'Integration',
      lastName: runTag,
      email: employee.email,
      skills: ['integration-test'],
    }), 201);
    candidateId = track('candidate', candidate.body.id);
    const application = await assertResponse(hr.post('/recruitment/applications').send({
      candidateId,
      jobOpeningId,
      notes: runId,
    }), 201);
    jobApplicationId = track('jobApplication', application.body.id);
    for (const stage of ['SCREENING', 'SHORTLISTED', 'INTERVIEW'] as const) {
      await assertResponse(hr.patch(`/recruitment/applications/${jobApplicationId}/stage`).send({ stage }), 200);
    }
    const scheduled = await assertResponse(hr.post('/recruitment/interviews').send({
      applicationId: jobApplicationId,
      title: `${runId} interview`,
      scheduledAt: new Date(Date.now() + 86400000).toISOString(),
      mode: 'video',
      locationOrLink: 'https://example.invalid/e2e',
      interviewerIds: [actor('primary', 'hr_manager').userId],
    }), 201);
    interviewId = track('interview', scheduled.body.id);
    await assertResponse(hr.post(`/recruitment/interviews/${interviewId}/feedback`).send({
      rating: 5,
      feedback: runId,
      results: 'STRONG_YES',
    }), 201);
    await assertResponse(hr.patch(`/recruitment/applications/${jobApplicationId}/stage`).send({ stage: 'SELECTED' }), 200);
    const offer = await assertResponse(hr.post('/recruitment/offers').send({
      candidateId,
      jobOpeningId,
      designation: 'Integration Engineer',
      salary: '90000.00',
      joiningDate: '2026-12-01',
      expiryDate: '2026-11-30',
    }), 201);
    jobOfferId = track('jobOffer', offer.body.id);
    const accepted = await assertResponse(hr.patch(`/recruitment/offers/${jobOfferId}/status`).send({
      status: 'ACCEPTED',
    }), 200);
    expect(accepted.body.linkedEmployeeProfileId).toBe(employee.profileId);
    expect((await prisma.jobApplication.findUnique({ where: { id: jobApplicationId } }))?.stage).toBe('HIRED');
    expect(await prisma.employeeProfile.count({ where: { organizationId: primaryOrganizationId } })).toBe(beforeOffer);
    await assertResponse(admin.get('/recruitment/dashboard'), 200);
  });

  it('creates salary records, calculates exact Decimal deductions, and enforces payroll workflow and payslip access', async () => {
    const admin = actor('primary', 'org_admin').agent!;
    const hr = actor('primary', 'hr_manager').agent!;
    const employee = actor('primary', 'employee');
    const salaryStructure = await assertResponse(admin.post('/payroll/salary-structures').send({
      name: `${runId} monthly salary`,
      currency: 'USD',
      monthlyBaseSalary: '3100.00',
    }), 201);
    salaryStructureId = track('salaryStructure', salaryStructure.body.id);
    const earning = await assertResponse(admin.post('/payroll/salary-components').send({
      code: `${runTag.slice(-8).toUpperCase()}E`,
      name: `${runId} fixed earning`,
      type: 'EARNING',
      calculation: 'FIXED',
      defaultAmount: '100.0000',
    }), 201);
    track('salaryComponent', earning.body.id);
    const deduction = await assertResponse(admin.post('/payroll/salary-components').send({
      code: `${runTag.slice(-8).toUpperCase()}D`,
      name: `${runId} fixed deduction`,
      type: 'DEDUCTION',
      calculation: 'FIXED',
      defaultAmount: '20.0000',
    }), 201);
    track('salaryComponent', deduction.body.id);
    for (const [componentId, amount] of [[earning.body.id, '100.0000'], [deduction.body.id, '20.0000']]) {
      const attached = await assertResponse(admin.post(`/payroll/salary-structures/${salaryStructureId}/components`).send({
        salaryComponentId: componentId,
        amount,
      }), 201);
      track('salaryStructureComponent', attached.body.id);
    }
    const profileIds = [
      actor('primary', 'org_admin').profileId!,
      actor('primary', 'hr_manager').profileId!,
      employee.profileId!,
      adminCreatedEmployeeId,
      hrCreatedEmployeeId,
      payrollEmployeeAccount.profileId!,
    ];
    for (const employeeProfileId of profileIds) {
      const assignment = await assertResponse(admin.post('/payroll/salary-assignments').send({
        employeeProfileId,
        salaryStructureId,
        effectiveFrom: '2026-01-01',
      }), 201);
      track('salaryAssignment', assignment.body.id);
      if (employeeProfileId === payrollEmployeeAccount.profileId) rollbackAssignmentId = assignment.body.id;
    }

    const period = await assertResponse(hr.post('/payroll/periods').send({
      startDate: '2026-10-01',
      endDate: '2026-10-31',
    }), 201);
    payrollPeriodId = track('payrollPeriod', period.body.id);

    for (const [date, status] of [[payrollHalfDayDate, 'HALF_DAY']] as const) {
      const existingAttendance = await prisma.attendanceRecord.findFirst({
        where: {
          organizationId: primaryOrganizationId,
          employeeProfileId: payrollEmployeeAccount.profileId,
          date: new Date(`${date}T00:00:00.000Z`),
        },
        select: { id: true },
      });
      if (existingAttendance) {
        throw new Error(`E2E fixture setup: payroll attendance date ${date} is already occupied`);
      }
      persistCreated('attendance', await prisma.attendanceRecord.create({
        data: {
          organizationId: primaryOrganizationId,
          employeeProfileId: payrollEmployeeAccount.profileId!,
          date: new Date(`${date}T00:00:00.000Z`),
          status,
          source: 'MANUAL',
          notes: `${runId} payroll fixture`,
        },
      }));
    }

    const calculated = await assertResponse(hr.post(`/payroll/periods/${payrollPeriodId}/calculate`).send({}), 201);
    expect(calculated.body.recordCount).toBe(profileIds.length);
    const payrollEmployeeRecord = await prisma.payrollRecord.findFirst({
      where: { payrollPeriodId, employeeProfileId: payrollEmployeeAccount.profileId },
    });
    expect(payrollEmployeeRecord).toBeTruthy();
    for (const item of await prisma.payrollRecord.findMany({ where: { payrollPeriodId }, select: { id: true } })) {
      track('payrollRecord', item.id);
    }
    expect(payrollEmployeeRecord?.basePay.toString()).toBe('2950');
    expect(payrollEmployeeRecord?.grossEarnings.toString()).toBe('3045.16');
    expect(payrollEmployeeRecord?.totalDeductions.toString()).toBe('19.03');
    expect(payrollEmployeeRecord?.netPay.toString()).toBe('3026.13');
    expect(payrollEmployeeRecord?.unpaidDays.toString()).toBe('1.5');
    expect(payrollEmployeeRecord?.calculationDetails).toMatchObject({ calendarDays: 31, unpaidDays: 1.5 });

    await assertResponse(hr.post(`/payroll/periods/${payrollPeriodId}/review`).send({}), 201);
    await assertResponse(hr.get('/payroll/dashboard'), 200);
    await assertResponse(hr.post(`/payroll/periods/${payrollPeriodId}/approve`).send({}), 403);
    await assertResponse(hr.post(`/payroll/periods/${payrollPeriodId}/finalize`).send({}), 403);
    await assertResponse(admin.post(`/payroll/periods/${payrollPeriodId}/approve`).send({}), 201);
    await assertResponse(admin.post(`/payroll/periods/${payrollPeriodId}/finalize`).send({}), 201);

    const employeeRecord = await prisma.payrollRecord.findFirst({
      where: { payrollPeriodId, employeeProfileId: employee.profileId },
    });
    const ownPayslips = await assertResponse(employee.agent!.get('/payroll/my/records'), 200);
    expect(ownPayslips.body).toHaveLength(1);
    expect(ownPayslips.body[0].id).toBe(employeeRecord?.id);
    await assertResponse(employee.agent!.get(`/payroll/records/${employeeRecord!.id}`), 200);
    const anotherEmployeeRecord = (await prisma.payrollRecord.findFirst({
      where: { payrollPeriodId, employeeProfileId: actor('primary', 'hr_manager').profileId },
      select: { id: true },
    }))!;
    await assertResponse(employee.agent!.get(`/payroll/records/${anotherEmployeeRecord.id}`), 403);
    await assertResponse(employee.agent!.get('/payroll/dashboard'), 403);
    await assertResponse(employee.agent!.post('/payroll/periods').send({
      startDate: '2026-11-01',
      endDate: '2026-11-30',
    }), 403);
  });

  it('creates isolated foreign-tenant records for employee, attendance, Leave, recruitment, and payroll', async () => {
    const foreignAdmin = await login(accounts.foreign.org_admin);
    const foreignEmployee = await login(accounts.foreign.employee);
    const shift = await assertResponse(foreignAdmin.post('/attendance/shifts').send({
      name: `${runId} foreign shift`,
      startTime: '09:00',
      endTime: '17:00',
    }), 201);
    const shiftId = track('shift', shift.body.id);
    const assignment = await assertResponse(foreignAdmin.post('/attendance/shift-assignments').send({
      employeeId: foreignEmployeeId,
      shiftId,
      effectiveFrom: '2026-01-01',
    }), 201);
    track('shiftAssignment', assignment.body.id);
    const checkIn = await assertResponse(foreignEmployee.post('/attendance/check-in').send({}), 201);
    foreignAttendanceId = track('attendance', checkIn.body.id);

    const leaveType = await assertResponse(foreignAdmin.post('/leave/types').send({
      code: `${runTag.slice(-8).toUpperCase()}F`,
      name: `${runId} foreign leave`,
      paid: false,
    }), 201);
    const foreignTypeId = track('leaveType', leaveType.body.id);
    await createLeaveBalance(foreignOrganizationId, foreignEmployeeId, foreignTypeId);
    const foreignLeave = await assertResponse(foreignEmployee.post('/leave/applications').send({
      leaveTypeId: foreignTypeId,
      startDate: '2026-10-12',
      endDate: '2026-10-12',
      reason: `${runId} foreign leave`,
    }), 201);
    foreignLeaveApplicationId = track('leaveApplication', foreignLeave.body.id);

    const opening = await assertResponse(foreignAdmin.post('/recruitment/job-openings').send({
      title: `${runId} foreign opening`,
      status: 'ACTIVE',
    }), 201);
    track('jobOpening', opening.body.id);
    const candidate = await assertResponse(foreignAdmin.post('/recruitment/candidates').send({
      firstName: 'Foreign',
      lastName: runTag,
      email: `${runTag}.foreign-candidate@example.invalid`,
    }), 201);
    foreignCandidateId = track('candidate', candidate.body.id);
    const application = await assertResponse(foreignAdmin.post('/recruitment/applications').send({
      candidateId: foreignCandidateId,
      jobOpeningId: track('jobOpening', opening.body.id),
    }), 201);
    track('jobApplication', application.body.id);

    const salaryStructure = await assertResponse(foreignAdmin.post('/payroll/salary-structures').send({
      name: `${runId} foreign salary`,
      currency: 'USD',
      monthlyBaseSalary: '1000.00',
    }), 201);
    const foreignSalaryStructureId = track('salaryStructure', salaryStructure.body.id);
    const assignmentResult = await assertResponse(foreignAdmin.post('/payroll/salary-assignments').send({
      employeeProfileId: foreignEmployeeId,
      salaryStructureId: foreignSalaryStructureId,
      effectiveFrom: '2026-01-01',
    }), 201);
    track('salaryAssignment', assignmentResult.body.id);
    const period = await assertResponse(foreignAdmin.post('/payroll/periods').send({
      startDate: '2026-10-01',
      endDate: '2026-10-31',
    }), 201);
    foreignPayrollPeriodId = track('payrollPeriod', period.body.id);
    await assertResponse(foreignAdmin.post(`/payroll/periods/${foreignPayrollPeriodId}/calculate`).send({}), 201);
    await assertResponse(foreignAdmin.post(`/payroll/periods/${foreignPayrollPeriodId}/review`).send({}), 201);
    await assertResponse(foreignAdmin.post(`/payroll/periods/${foreignPayrollPeriodId}/approve`).send({}), 201);
    await assertResponse(foreignAdmin.post(`/payroll/periods/${foreignPayrollPeriodId}/finalize`).send({}), 201);
    const foreignRecord = await prisma.payrollRecord.findFirst({
      where: { payrollPeriodId: foreignPayrollPeriodId, employeeProfileId: foreignEmployeeId },
      select: { id: true },
    });
    expect(foreignRecord).toBeTruthy();
    foreignPayrollRecordId = track('payrollRecord', foreignRecord!.id);
  });

  it('denies cross-organization reads and writes for employee, attendance, Leave, recruitment, and payroll IDs', async () => {
    const admin = actor('primary', 'org_admin').agent!;
    const hr = actor('primary', 'hr_manager').agent!;
    const candidate = await assertResponse(hr.get(`/recruitment/candidates/${foreignCandidateId}`), 404);
    expect(candidate.status).toBe(404);
    await assertResponse(admin.get(`/employees/${foreignEmployeeId}`), 404);
    await assertResponse(admin.patch(`/employees/${foreignEmployeeId}`).send({ phone: '5550199' }), 404);
    await assertResponse(hr.get(`/attendance/${foreignAttendanceId}`), 404);
    await assertResponse(hr.get(`/leave/applications/${foreignLeaveApplicationId}`), 404);
    await assertResponse(hr.post(`/leave/applications/${foreignLeaveApplicationId}/approve`).send({}), 404);
    await assertResponse(hr.get(`/payroll/periods/${foreignPayrollPeriodId}/records`), 404);
    await assertResponse(actor('primary', 'employee').agent!.get(`/payroll/records/${foreignPayrollRecordId}`), 404);

    const foreignApplication = await prisma.jobApplication.findFirst({
      where: { organizationId: foreignOrganizationId },
      select: { id: true },
    });
    expect(foreignApplication).toBeTruthy();
    await assertResponse(hr.patch(`/recruitment/applications/${foreignApplication!.id}/stage`).send({
      stage: 'SCREENING',
    }), 404);
    await assertResponse(hr.patch(`/attendance/${foreignAttendanceId}`).send({
      reason: runId,
      notes: `${runId} unauthorized cross-tenant edit`,
    }), 404);
    await assertResponse(hr.post(`/payroll/periods/${foreignPayrollPeriodId}/review`).send({}), 404);
  });

  it('serializes simultaneous payroll calculations using PostgreSQL row locks', async () => {
    const hr = actor('primary', 'hr_manager').agent!;
    const period = await assertResponse(hr.post('/payroll/periods').send({
      startDate: '2026-01-01',
      endDate: '2026-01-31',
    }), 201);
    const id = track('payrollPeriod', period.body.id);
    const results = await withPeriodLock(id, () => [
      hr.post(`/payroll/periods/${id}/calculate`).send({}).then((response) => response),
      hr.post(`/payroll/periods/${id}/calculate`).send({}).then((response) => response),
    ], 2);
    expect(results).toHaveLength(2);
    expect(results.map((item) => item.status).sort()).toEqual([201, 201]);
    expect(await prisma.payrollRecord.count({ where: { payrollPeriodId: id } })).toBe(6);
    expect((await prisma.payrollPeriod.findUnique({ where: { id } }))?.status).toBe('CALCULATED');
  });

  it('serializes calculation against approval and finalization, and rejects calculation after finalization', async () => {
    const hr = actor('primary', 'hr_manager').agent!;
    const admin = actor('primary', 'org_admin').agent!;
    const approvalPeriod = await assertResponse(hr.post('/payroll/periods').send({
      startDate: '2026-02-01',
      endDate: '2026-02-28',
    }), 201);
    const approvalId = track('payrollPeriod', approvalPeriod.body.id);
    await assertResponse(hr.post(`/payroll/periods/${approvalId}/calculate`).send({}), 201);
    await assertResponse(hr.post(`/payroll/periods/${approvalId}/review`).send({}), 201);
    const approvalResults = await withPeriodLock(approvalId, () => [
      hr.post(`/payroll/periods/${approvalId}/calculate`).send({}).then((response) => response),
      admin.post(`/payroll/periods/${approvalId}/approve`).send({}).then((response) => response),
    ], 2);
    expect(approvalResults.map((item) => item.status).sort()).toEqual([201, 409]);
    expect((await prisma.payrollPeriod.findUnique({ where: { id: approvalId } }))?.status).toBe('APPROVED');

    const finalPeriod = await assertResponse(hr.post('/payroll/periods').send({
      startDate: '2026-03-01',
      endDate: '2026-03-31',
    }), 201);
    const finalId = track('payrollPeriod', finalPeriod.body.id);
    await assertResponse(hr.post(`/payroll/periods/${finalId}/calculate`).send({}), 201);
    await assertResponse(hr.post(`/payroll/periods/${finalId}/review`).send({}), 201);
    await assertResponse(admin.post(`/payroll/periods/${finalId}/approve`).send({}), 201);
    const finalResults = await withPeriodLock(finalId, () => [
      hr.post(`/payroll/periods/${finalId}/calculate`).send({}).then((response) => response),
      admin.post(`/payroll/periods/${finalId}/finalize`).send({}).then((response) => response),
    ], 2);
    expect(finalResults.map((item) => item.status).sort()).toEqual([201, 409]);
    expect((await prisma.payrollPeriod.findUnique({ where: { id: finalId } }))?.status).toBe('FINALIZED');
    await assertResponse(hr.post(`/payroll/periods/${finalId}/calculate`).send({}), 409);
  });

  it('rolls back payroll record replacement and period status after a PostgreSQL numeric failure', async () => {
    const admin = actor('primary', 'org_admin').agent!;
    const hr = actor('primary', 'hr_manager').agent!;
    const period = await assertResponse(hr.post('/payroll/periods').send({
      startDate: '2026-04-01',
      endDate: '2026-04-30',
    }), 201);
    const id = track('payrollPeriod', period.body.id);
    await assertResponse(hr.post(`/payroll/periods/${id}/calculate`).send({}), 201);
    const before = await prisma.payrollRecord.findMany({
      where: { payrollPeriodId: id },
      orderBy: { employeeProfileId: 'asc' },
      select: { id: true, employeeProfileId: true, basePay: true, grossEarnings: true, totalDeductions: true, netPay: true },
    });
    for (const row of before) track('payrollRecord', row.id);

    const overflowStructure = await assertResponse(admin.post('/payroll/salary-structures').send({
      name: `${runId} rollback overflow structure`,
      currency: 'USD',
      monthlyBaseSalary: '999999999999.99',
    }), 201);
    const overflowStructureId = track('salaryStructure', overflowStructure.body.id);
    const overflowComponent = await assertResponse(admin.post('/payroll/salary-components').send({
      code: `${runTag.slice(-7).toUpperCase()}O`,
      name: `${runId} overflow earning`,
      type: 'EARNING',
      calculation: 'FIXED',
      defaultAmount: '9999999999.99',
    }), 201);
    const overflowComponentId = track('salaryComponent', overflowComponent.body.id);
    const linked = await assertResponse(admin.post(`/payroll/salary-structures/${overflowStructureId}/components`).send({
      salaryComponentId: overflowComponentId,
      amount: '9999999999.99',
    }), 201);
    track('salaryStructureComponent', linked.body.id);
    await prisma.employeeSalaryAssignment.update({
      where: { id: rollbackAssignmentId },
      data: { salaryStructureId: overflowStructureId },
    });
    const failed = await hr.post(`/payroll/periods/${id}/calculate`).send({});
    expect(failed.status).toBe(500);
    await prisma.employeeSalaryAssignment.update({
      where: { id: rollbackAssignmentId },
      data: { salaryStructureId },
    });
    const after = await prisma.payrollRecord.findMany({
      where: { payrollPeriodId: id },
      orderBy: { employeeProfileId: 'asc' },
      select: { id: true, employeeProfileId: true, basePay: true, grossEarnings: true, totalDeductions: true, netPay: true },
    });
    expect(after).toEqual(before);
    expect((await prisma.payrollPeriod.findUnique({ where: { id } }))?.status).toBe('CALCULATED');
  });
});
