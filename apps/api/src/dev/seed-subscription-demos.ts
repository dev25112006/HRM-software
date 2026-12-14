import { config } from 'dotenv';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { AttendanceSource, AttendanceStatus, DocumentCategory, EmploymentType, Prisma, RoleScope, VendorStatus } from '@prisma/client';
import { hashPassword, verifyPassword } from '../auth/crypto';
import { AuthService } from '../auth/auth.service';
import { PlatformService } from '../platform/platform.service';
import { PlanEntitlementService } from '../services/plan-entitlement.service';
import { CommerceService } from '../commerce/commerce.service';
import { ProvisioningService } from '../provisioning/provisioning.service';
import { PrismaService } from '../prisma/prisma.service';
import { ENTERPRISE_MONTHLY_PRICE_MINOR, ENTERPRISE_YEARLY_PRICE_MINOR } from '../platform/plan-configuration';

const repoRoot = resolve(__dirname, '..', '..', '..', '..');
config({ path: resolve(repoRoot, '.env'), override: true });
const apiDatabaseUrl = process.env.DATABASE_URL;
config({ path: resolve(__dirname, '..', '..', '.env.demo-subscriptions.local'), override: true });
const apiEnterpriseOnly = process.argv.includes('--api-enterprise');
if (apiEnterpriseOnly) {
  if (!apiDatabaseUrl) throw new Error('The API .env DATABASE_URL is required for API Enterprise demo seeding.');
  process.env.DATABASE_URL = apiDatabaseUrl;
  config({ path: resolve(__dirname, '..', '..', '.env.demo-accounts.local'), override: false });
}

const prisma = new PrismaService();
const provisioning = new ProvisioningService(prisma);
const commerce = new CommerceService(prisma, provisioning);
const planEntitlements = new PlanEntitlementService(prisma);
const platform = new PlatformService(prisma, planEntitlements, commerce, provisioning, new AuthService(prisma));
const DEMOS = [
  {
    key: 'professional', name: 'Professional Demo Organization', slug: 'people-pilot-professional-demo',
    plan: 'professional', maxUsers: 15, maxEmployees: 15, maxDepartments: 3, flat: 269900, yearly: 2966600, perUser: 4900,
    modules: ['dashboard', 'employees', 'attendance', 'leave', 'recruitment', 'payroll', 'reports', 'settings', 'documents'],
    locationRequired: false,
    identities: [
      ['org_admin', 'DEMO_PROFESSIONAL_ADMIN_EMAIL', 'DEMO_PROFESSIONAL_ADMIN_PASSWORD', 'Demo Professional', 'Admin', 'PP-ADMIN'],
      ['hr_manager', 'DEMO_PROFESSIONAL_HR_EMAIL', 'DEMO_PROFESSIONAL_HR_PASSWORD', 'Demo Professional', 'HR', 'PP-HR'],
      ['employee', 'DEMO_PROFESSIONAL_EMPLOYEE_EMAIL', 'DEMO_PROFESSIONAL_EMPLOYEE_PASSWORD', 'Demo Professional', 'Employee', 'PP-EMPLOYEE'],
    ],
  },
  {
    key: 'enterprise', name: 'Enterprise Demo Organization', slug: 'people-pilot-enterprise-demo',
    plan: 'enterprise', maxUsers: 60, maxEmployees: 60, maxDepartments: undefined, flat: ENTERPRISE_MONTHLY_PRICE_MINOR, yearly: ENTERPRISE_YEARLY_PRICE_MINOR, perUser: 5900,
    modules: ['dashboard', 'employees', 'onboarding-offboarding', 'employee-engagement', 'attendance', 'leave', 'recruitment', 'payroll', 'reports', 'settings', 'vendors', 'projects', 'policy-compliance', 'documents', 'ai-reporting', 'asset-management', 'employee-helpdesk', 'training-development', 'advanced-analytics'],
    locationRequired: true,
    identities: [
      ['org_admin', 'DEMO_ENTERPRISE_ADMIN_EMAIL', 'DEMO_ENTERPRISE_ADMIN_PASSWORD', 'Demo Enterprise', 'Admin', 'PE-ADMIN'],
      ['hr_manager', 'DEMO_ENTERPRISE_HR_EMAIL', 'DEMO_ENTERPRISE_HR_PASSWORD', 'Demo Enterprise', 'HR', 'PE-HR'],
      ['employee', 'DEMO_ENTERPRISE_EMPLOYEE_EMAIL', 'DEMO_ENTERPRISE_EMPLOYEE_PASSWORD', 'Demo Enterprise', 'Employee', 'PE-EMPLOYEE'],
    ],
  },
  {
    key: 'enterprise2', name: 'Enterprise Demo Organization 2', slug: 'enterprise-demo-2',
    plan: 'enterprise', maxUsers: 60, maxEmployees: 60, maxDepartments: undefined, flat: ENTERPRISE_MONTHLY_PRICE_MINOR, yearly: ENTERPRISE_YEARLY_PRICE_MINOR, perUser: 5900,
    modules: ['dashboard', 'employees', 'onboarding-offboarding', 'employee-engagement', 'attendance', 'leave', 'recruitment', 'payroll', 'reports', 'settings', 'vendors', 'projects', 'policy-compliance', 'documents', 'ai-reporting', 'asset-management', 'employee-helpdesk', 'training-development', 'advanced-analytics'],
    locationRequired: true,
    identities: [
      ['org_admin', 'DEMO_ENTERPRISE_2_ADMIN_EMAIL', 'DEMO_ENTERPRISE_2_ADMIN_PASSWORD', 'Enterprise Demo 2', 'Admin', 'PE2-ADMIN'],
      ['hr_manager', 'DEMO_ENTERPRISE_2_HR_EMAIL', 'DEMO_ENTERPRISE_2_HR_PASSWORD', 'Enterprise Demo 2', 'HR', 'PE2-HR'],
      ['employee', 'DEMO_ENTERPRISE_2_EMPLOYEE_EMAIL', 'DEMO_ENTERPRISE_2_EMPLOYEE_PASSWORD', 'Enterprise Demo 2', 'Employee', 'PE2-EMPLOYEE'],
    ],
  },
] as const;

const HR_PERMISSIONS = [
  'reports.view',
  'employees.view', 'employees.create', 'employees.update', 'employees.deactivate',
  'attendance.view', 'attendance.manage', 'attendance.report', 'leave.view', 'leave.request',
  'leave.approve', 'leave.manage.balances', 'leave.manage.types', 'recruitment.view.dashboard',
  'recruitment.view.job-openings', 'recruitment.manage.job-openings', 'recruitment.view.candidates',
  'recruitment.manage.candidates', 'recruitment.view.applications', 'recruitment.manage.applications',
  'recruitment.view.interviews', 'recruitment.manage.interviews', 'recruitment.view.offers',
  'payroll.view', 'payroll.manage.salary', 'payroll.manage.periods', 'payroll.calculate', 'payroll.review',
  'vendors.view', 'vendors.manage', 'documents.self', 'documents.view', 'documents.upload',
  'documents.review', 'documents.requirements.manage', 'documents.sensitive.view',
  'projects.view', 'projects.manage',
  'training.self', 'training.manage', 'helpdesk.self', 'helpdesk.manage', 'helpdesk.internal', 'assets.self', 'assets.manage', 'ai.chat',
  'lifecycle.view', 'lifecycle.manage', 'lifecycle.tasks.manage', 'lifecycle.templates.manage', 'lifecycle.offboarding.initiate',
  'lifecycle.approve.manager', 'lifecycle.approve.hr', 'lifecycle.self',
  'engagement.view', 'engagement.manage',
] as const;
const EMPLOYEE_PERMISSIONS = ['employees.view', 'attendance.view', 'attendance.checkin', 'attendance.checkout', 'leave.view', 'leave.request', 'documents.self', 'training.self', 'helpdesk.self', 'assets.self', 'lifecycle.self', 'engagement.view', 'ai.chat', 'projects.view'] as const;

class SeedSafetyError extends Error {}
const DEMO2_PASSWORD_SECTIONS: Record<string, string> = {
  DEMO_ENTERPRISE_2_ADMIN_PASSWORD: 'Organization Admin',
  DEMO_ENTERPRISE_2_HR_PASSWORD: 'HR Manager',
  DEMO_ENTERPRISE_2_EMPLOYEE_PASSWORD: 'Employee',
};
function required(key: string) {
  if (DEMO2_PASSWORD_SECTIONS[key]) {
    const path = resolve(__dirname, '..', '..', 'ENTERPRISE_DEMO_2_LOCAL_CREDENTIALS.md');
    const heading = DEMO2_PASSWORD_SECTIONS[key];
    const section = readFileSync(path, 'utf8').split(/^## /m).find((part) => new RegExp(`^${heading}\r?$`, 'm').test(part.split(/\r?\n/, 1)[0] ?? ''));
    const password = section?.match(/^Password: `([^`]+)`$/m)?.[1];
    if (!password) throw new SeedSafetyError(`Missing ${DEMO2_PASSWORD_SECTIONS[key]} credentials in the restricted local credentials report.`);
    return password;
  }
  const value = process.env[key]?.trim();
  if (!value) throw new SeedSafetyError(`Missing ${key} in apps/api/.env.demo-subscriptions.local`);
  return value;
}
function validateTarget() {
  if (process.env.NODE_ENV !== 'development') throw new SeedSafetyError('Demo seeding requires NODE_ENV=development.');
  if (!process.env.DATABASE_URL) throw new SeedSafetyError('DATABASE_URL is required.');
  const url = new URL(process.env.DATABASE_URL);
  const database = decodeURIComponent(url.pathname.replace(/^\/+/, '')).toLowerCase();
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!isLoopback || /prod|production/.test(database) || (apiEnterpriseOnly ? database !== 'hrm_dev' : database === 'hrm_dev')) {
    throw new SeedSafetyError(apiEnterpriseOnly
      ? 'API Enterprise demo seeding is restricted to the configured local hrm_dev database.'
      : 'Refusing to seed a remote, production-like, or hrm_dev database. Use a separate local demo database.');
  }
  if (process.env.ALLOW_PEOPLE_PILOT_DEMO_SEED !== 'YES') throw new SeedSafetyError('Set ALLOW_PEOPLE_PILOT_DEMO_SEED=YES only after reviewing DATABASE_URL and confirming it is a disposable local development database.');
  if (apiEnterpriseOnly && process.argv.includes('--enterprise-demo-2')) throw new SeedSafetyError('Choose only one demo seed target.');
}

async function verifyConfiguredPlatformAdmin() {
  const email = process.env.DEMO_PLATFORM_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) throw new SeedSafetyError('DEMO_PLATFORM_ADMIN_EMAIL must be configured in .env.demo-accounts.local.');
  const user = await prisma.user.findUnique({
    where: { email },
    include: { memberships: true, platformRole: true },
  });
  if (!user || !user.isActive || user.deletedAt || user.memberships.length !== 0 || user.platformRole?.scope !== RoleScope.PLATFORM || user.platformRole.key !== 'platform_admin') {
    throw new SeedSafetyError(`Configured Platform Admin ${email} is not an active platform-only account; no changes made.`);
  }
  return email;
}

async function ensureRole(tx: Prisma.TransactionClient, organizationId: string, key: string, permissions: readonly string[]) {
  const found = await tx.role.findFirst({ where: { organizationId, key }, include: { permissions: { include: { permission: true } } } });
  const expected = [...permissions].sort();
  if (found) {
    const assigned = found.permissions.map((row) => row.permission.key).sort();
    if (assigned.some((p) => !expected.includes(p))) throw new SeedSafetyError(`The ${key} role has permissions outside the demo allowlist; refusing to alter it.`);
    const missing = expected.filter((p) => !assigned.includes(p));
    if (missing.length) {
      const records = await tx.permission.findMany({ where: { key: { in: missing } }, select: { key: true, id: true } });
      if (records.length !== missing.length) throw new SeedSafetyError(`Required permissions are missing: ${missing.filter((p) => !records.some((r) => r.key === p)).join(', ')}`);
      await tx.rolePermission.createMany({ data: records.map((p) => ({ roleId: found.id, permissionId: p.id })), skipDuplicates: true });
    }
    return found;
  }
  const records = await tx.permission.findMany({ where: { key: { in: expected } }, select: { key: true, id: true } });
  if (records.length !== expected.length) throw new SeedSafetyError(`Required permissions are missing for ${key}. Run the project's normal permission bootstrap first.`);
  const role = await tx.role.create({ data: { organizationId, key, scope: RoleScope.ORGANIZATION, name: key === 'org_admin' ? 'Organization Admin' : key === 'hr_manager' ? 'HR Manager' : 'Employee', isSystem: true, description: 'People Pilot demo role' } });
  await tx.rolePermission.createMany({ data: records.map((p) => ({ roleId: role.id, permissionId: p.id })) });
  return role;
}

async function ensureAccount(tx: Prisma.TransactionClient, orgId: string, roleId: string, identity: readonly [string, string, string, string, string, string], departmentId: string, designationId: string, managerId: string | null) {
  const [roleKey, emailKey, passwordKey, firstName, lastName, employeeId] = identity;
  const email = required(emailKey).toLowerCase();
  const password = required(passwordKey);
  if (!/^[^\s@]+@peoplepilot\.local$/.test(email) || password.length < 32) throw new SeedSafetyError(`${emailKey} must be a peoplepilot.local address and passwords must be at least 32 characters.`);
  let user = await tx.user.findUnique({ where: { email }, include: { memberships: true } });
  let created = false;
  if (user) {
    const membership = user.memberships[0];
    if (!user.isActive || user.deletedAt || user.platformRoleId || user.memberships.length !== 1 || !membership?.isActive || membership.organizationId !== orgId || membership.roleId !== roleId) {
      throw new SeedSafetyError(`Existing ${roleKey} account ${email} differs from the configured demo identity; no changes made.`);
    }
    if (!user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      user = await tx.user.update({ where: { id: user.id }, data: { passwordHash: hashPassword(password) }, include: { memberships: true } });
    }
  } else {
    user = await tx.user.create({ data: { email, passwordHash: hashPassword(password), firstName, lastName, emailVerified: true, isActive: true }, include: { memberships: true } });
    await tx.organizationMembership.create({ data: { userId: user.id, organizationId: orgId, roleId, isActive: true } });
    created = true;
  }
  if (!user) throw new SeedSafetyError(`Unable to resolve configured demo account ${email}.`);
  const profile = await tx.employeeProfile.findFirst({ where: { organizationId: orgId, userId: user.id, deletedAt: null } });
  if (profile) {
    if (profile.employeeId !== employeeId) throw new SeedSafetyError(`Existing ${email} employee profile does not match ${employeeId}.`);
    return { user, profile, created };
  }
  const newProfile = await tx.employeeProfile.create({ data: { organizationId: orgId, userId: user.id, employeeId, departmentId, designationId, hireDate: new Date(Date.UTC(new Date().getUTCFullYear() - 1, 0, 15)), employmentType: EmploymentType.FULL_TIME, managerId } });
  return { user, profile: newProfile, created };
}

async function ensurePlan(tx: Prisma.TransactionClient, demo: typeof DEMOS[number]) {
  const plan = await tx.subscriptionPlan.findFirst({ where: { key: demo.plan, isActive: true, product: { slug: 'hrm', isActive: true } }, include: { prices: { where: { isActive: true, billingInterval: { in: ['MONTHLY', 'YEARLY'] }, currency: 'INR' }, orderBy: { version: 'desc' } } } });
  const monthlyPrice = plan?.prices.find((price) => price.billingInterval === 'MONTHLY' && price.amountMinor === demo.flat);
  if (!plan || !monthlyPrice || !plan.prices.some((price) => price.billingInterval === 'YEARLY' && price.amountMinor === demo.yearly)) throw new SeedSafetyError(`The active ${demo.plan} monthly and yearly INR prices are not configured; use Super Admin plan setup first.`);
  const entitlements = plan.entitlements as Record<string, unknown> | null;
  const actualModules = Array.isArray(entitlements?.modules) ? [...entitlements.modules].sort() : [];
  const expectedModules = [...demo.modules].sort();
  if (entitlements?.maxUsers !== demo.maxUsers || entitlements?.maxEmployees !== demo.maxEmployees || entitlements?.maxDepartments !== demo.maxDepartments || entitlements?.perUserMonthlyFeeMinor !== demo.perUser || entitlements?.attendanceLocationRequired !== demo.locationRequired || JSON.stringify(actualModules) !== JSON.stringify(expectedModules)) {
    throw new SeedSafetyError(`The existing ${demo.plan} plan configuration does not match the requested demo entitlements. No plan values will be overwritten.`);
  }
  return { plan, price: monthlyPrice };
}

async function seedDemo(tx: Prisma.TransactionClient, demo: typeof DEMOS[number]) {
    const found = await tx.organization.findUnique({ where: { slug: demo.slug } });
    if (found && (found.name !== demo.name || found.status !== 'ACTIVE')) throw new SeedSafetyError(`Reserved organization ${demo.slug} already exists with different state.`);
    const organization = found ?? await tx.organization.create({ data: { name: demo.name, slug: demo.slug, status: 'ACTIVE' } });
    const permissions = await tx.permission.findMany({ select: { key: true, id: true } });
    const adminPermissions = permissions.filter((p) => !p.key.startsWith('platform.')).map((p) => p.key);
    const adminRole = await ensureRole(tx, organization.id, 'org_admin', adminPermissions);
    const hrRole = await ensureRole(tx, organization.id, 'hr_manager', HR_PERMISSIONS);
    const employeeRole = await ensureRole(tx, organization.id, 'employee', EMPLOYEE_PERMISSIONS);

    const department = await tx.department.upsert({ where: { organizationId_code: { organizationId: organization.id, code: 'DEMO-OPS' } }, create: { organizationId: organization.id, code: 'DEMO-OPS', name: 'Demo Operations', description: 'Fictional sample department' }, update: {} });
    const designation = await tx.designation.upsert({ where: { organizationId_code: { organizationId: organization.id, code: 'DEMO-TEAM' } }, create: { organizationId: organization.id, code: 'DEMO-TEAM', name: 'Demo Team Member', departmentId: department.id, level: 1 }, update: {} });
    const roles = new Map([['org_admin', adminRole.id], ['hr_manager', hrRole.id], ['employee', employeeRole.id]]);
    const results: Array<{ email: string; created: boolean }> = [];
    let adminProfileId: string | null = null;
    let hrProfileId: string | null = null;
    let admin: Awaited<ReturnType<typeof ensureAccount>> | null = null;
    let employee: Awaited<ReturnType<typeof ensureAccount>> | null = null;
    for (const identity of demo.identities) {
      const managerId = identity[0] === 'org_admin' ? null : identity[0] === 'hr_manager' ? adminProfileId : hrProfileId;
      const result = await ensureAccount(tx, organization.id, roles.get(identity[0])!, identity, department.id, designation.id, managerId);
      if (identity[0] === 'org_admin') { adminProfileId = result.profile.id; admin = result; }
      if (identity[0] === 'hr_manager') hrProfileId = result.profile.id;
      if (identity[0] === 'employee') employee = result;
      results.push({ email: required(identity[1]).toLowerCase(), created: result.created });
    }
    if (!apiEnterpriseOnly && admin && employee) {
      const attendanceDay = new Date(); attendanceDay.setDate(attendanceDay.getDate() - 1); attendanceDay.setHours(0, 0, 0, 0);
      await tx.attendanceRecord.upsert({ where: { organizationId_employeeProfileId_date: { organizationId: organization.id, employeeProfileId: employee.profile.id, date: attendanceDay } }, create: { organizationId: organization.id, employeeProfileId: employee.profile.id, date: attendanceDay, checkInAt: new Date(attendanceDay.getTime() + 9 * 60 * 60_000), checkInLatitude: demo.locationRequired ? 19.076 : null, checkInLongitude: demo.locationRequired ? 72.8777 : null, status: AttendanceStatus.PRESENT, source: AttendanceSource.IMPORT, notes: 'Fictional imported sample attendance; not a self-service check-in.' }, update: {} });
      const leaveType = await tx.leaveType.upsert({ where: { organizationId_code: { organizationId: organization.id, code: 'DEMO-VAC' } }, create: { organizationId: organization.id, code: 'DEMO-VAC', name: 'Demo Annual Leave', annualEntitlementDays: 18, advanceNoticeDays: 1 }, update: {} });
      const leaveStart = new Date('2026-12-14T00:00:00.000Z');
      const leaveExists = await tx.leaveApplication.findFirst({ where: { organizationId: organization.id, employeeProfileId: employee.profile.id, leaveTypeId: leaveType.id, startDate: leaveStart } });
      if (!leaveExists) await tx.leaveApplication.create({ data: { organizationId: organization.id, employeeProfileId: employee.profile.id, leaveTypeId: leaveType.id, startDate: leaveStart, endDate: new Date('2026-12-15T00:00:00.000Z'), daysRequested: 2, reason: 'Fictional sample leave request' } });

      const job = await tx.jobOpening.upsert({ where: { organizationId_slug: { organizationId: organization.id, slug: `${demo.key}-demo-operations-coordinator` } }, create: { organizationId: organization.id, slug: `${demo.key}-demo-operations-coordinator`, title: 'Demo Operations Coordinator', description: 'Fictional sample recruitment role.', location: 'Remote', departmentId: department.id, designationId: designation.id, vacancyCount: 1, status: 'OPEN', isPublished: true }, update: {} });
      const candidate = await tx.candidate.upsert({ where: { organizationId_email: { organizationId: organization.id, email: `candidate.${demo.key}@example.test` } }, create: { organizationId: organization.id, firstName: 'Taylor', lastName: demo.key.startsWith('enterprise') ? 'Enterprise' : 'Professional', email: `candidate.${demo.key}@example.test`, source: 'DEMO_SEED', currentTitle: 'Operations Associate', experienceYears: 3, skills: ['Operations', 'Reporting'] }, update: {} });
      await tx.jobApplication.upsert({ where: { candidateId_jobOpeningId: { candidateId: candidate.id, jobOpeningId: job.id } }, create: { organizationId: organization.id, candidateId: candidate.id, jobOpeningId: job.id, stage: 'SCREENING', appliedAt: new Date('2026-01-15T00:00:00.000Z'), movedAt: new Date('2026-01-17T00:00:00.000Z'), recruiterId: admin.user.id, notes: 'Fictional demo application.' }, update: {} });

      const periodStart = new Date('2026-05-01T00:00:00.000Z');
      const periodEnd = new Date('2026-05-31T00:00:00.000Z');
      const salary = await tx.salaryStructure.upsert({ where: { organizationId_name: { organizationId: organization.id, name: 'Demo Monthly Salary' } }, create: { organizationId: organization.id, name: 'Demo Monthly Salary', currency: 'INR', monthlyBaseSalary: 50000 }, update: {} });
      const period = await tx.payrollPeriod.upsert({ where: { organizationId_startDate_endDate: { organizationId: organization.id, startDate: periodStart, endDate: periodEnd } }, create: { organizationId: organization.id, startDate: periodStart, endDate: periodEnd, status: 'DRAFT', createdById: admin.user.id }, update: {} });
      await tx.payrollRecord.upsert({ where: { payrollPeriodId_employeeProfileId: { payrollPeriodId: period.id, employeeProfileId: employee.profile.id } }, create: { organizationId: organization.id, payrollPeriodId: period.id, employeeProfileId: employee.profile.id, salaryStructureId: salary.id, currency: 'INR', monthlyBaseSalary: 50000, basePay: 50000, grossEarnings: 50000, totalDeductions: 0, netPay: 50000, unpaidDays: 0, calculationDetails: { sample: true, notice: 'Fictional non-finalized payroll data' } }, update: {} });
    }
    if (!apiEnterpriseOnly && admin && employee && demo.key.startsWith('enterprise')) {
      const vendorEmail = `vendor@${demo.key}-demo.example.test`;
      await tx.vendor.upsert({ where: { organizationId_email: { organizationId: organization.id, email: vendorEmail } }, create: { organizationId: organization.id, vendorName: 'Demo Northstar Services', category: 'IT Services', contactPerson: 'Jordan Sample', email: vendorEmail, status: VendorStatus.ACTIVE, rating: 4.5, description: 'Fictional vendor record for local demos.', createdById: admin.user.id }, update: {} });
      const documentType = await tx.documentType.upsert({ where: { organizationId_key: { organizationId: organization.id, key: 'demo-identity-proof' } }, create: { organizationId: organization.id, key: 'demo-identity-proof', name: 'Demo Identity Proof', category: DocumentCategory.PERSONAL, description: 'Fictional document checklist entry; no file is attached.', isActive: true, employeeCanUpload: true }, update: {} });
      await tx.employeeDocument.upsert({ where: { organizationId_employeeProfileId_documentTypeId: { organizationId: organization.id, employeeProfileId: employee.profile.id, documentTypeId: documentType.id } }, create: { organizationId: organization.id, employeeProfileId: employee.profile.id, documentTypeId: documentType.id }, update: {} });
    }
    const { plan, price } = await ensurePlan(tx, demo);
    const existingSubscription = await tx.tenantSubscription.findUnique({ where: { organizationId: organization.id } });
    if (demo.key === 'enterprise2') {
      if (existingSubscription && (existingSubscription.planId !== plan.id || existingSubscription.priceId !== price.id || existingSubscription.status !== 'TRIAL')) throw new SeedSafetyError(`${demo.name} already has a non-demo or differently configured subscription; refusing to replace it.`);
    } else {
      const snapshot = { modules: [...demo.modules], maxUsers: demo.maxUsers, maxEmployees: demo.maxEmployees, ...(demo.maxDepartments === undefined ? {} : { maxDepartments: demo.maxDepartments }), perUserMonthlyFeeMinor: demo.perUser, attendanceLocationRequired: demo.locationRequired };
      if (existingSubscription) {
        if (existingSubscription.planId !== plan.id || existingSubscription.priceId !== price.id || existingSubscription.status !== 'TRIAL') throw new SeedSafetyError(`${demo.name} already has a non-demo or differently configured subscription; refusing to replace it.`);
      } else {
        await tx.tenantSubscription.create({ data: { organizationId: organization.id, planId: plan.id, priceId: price.id, status: 'TRIAL', startsAt: new Date(), trialEndsAt: new Date(Date.UTC(new Date().getUTCFullYear() + 1, 0, 1)), entitlements: snapshot } });
      }
    }
  return { id: organization.id, name: organization.name, created: !found, accounts: results };
}

async function findDemoSuperAdmin() {
  const platformAccounts = await prisma.user.findMany({
    where: { isActive: true, deletedAt: null, platformRoleId: { not: null } },
    select: { id: true, email: true, platformRole: { select: { scope: true, permissions: { select: { permission: { select: { key: true } } } } } } },
  });
  const actor = platformAccounts.find((account) => account.platformRole?.scope === RoleScope.PLATFORM && account.platformRole.permissions.some(({ permission }) => permission.key === 'platform.tenants.manage'));
  if (!actor) throw new SeedSafetyError('No active Super Admin with platform.tenants.manage exists in this local demo database.');
  if (!actor.platformRole?.permissions.some(({ permission }) => permission.key === 'platform.plans.manage')) throw new SeedSafetyError('The local Super Admin lacks platform.plans.manage; refusing to change Enterprise catalog configuration.');
  return actor;
}

function platformActor(actor: Awaited<ReturnType<typeof findDemoSuperAdmin>>) {
  const now = Math.floor(Date.now() / 1000);
  return { sub: actor.id, email: actor.email, orgId: null, role: null, permissions: [], iat: now, exp: now + 60 };
}

async function configureEnterpriseCatalogForDemo2(actor: Awaited<ReturnType<typeof findDemoSuperAdmin>>) {
  const plan = await prisma.subscriptionPlan.findFirst({ where: { key: 'enterprise' }, include: { product: true, prices: { where: { isActive: true, currency: 'INR', billingInterval: { in: ['MONTHLY', 'YEARLY'] } }, orderBy: { version: 'desc' } } } });
  if (!plan || plan.product?.slug !== 'hrm') throw new SeedSafetyError('The existing Enterprise plan is not attached to the HRM product; refusing to create or reparent plans.');
  if (!plan.product.isActive) throw new SeedSafetyError('The HRM product is inactive; refusing to activate or reparent the product.');
  const currentEntitlements = plan.entitlements && typeof plan.entitlements === 'object' && !Array.isArray(plan.entitlements) ? plan.entitlements as Record<string, unknown> : {};
  const entitlements = { ...currentEntitlements, modules: [...DEMOS[2].modules], maxUsers: 60, maxEmployees: 60, perUserMonthlyFeeMinor: 5900, attendanceLocationRequired: true };
  const configured = new Map<string, (typeof plan.prices)[number]>();
  for (const price of plan.prices) if (!configured.has(price.billingInterval) || configured.get(price.billingInterval)!.version < price.version) configured.set(price.billingInterval, price);
  for (const [interval, amountMinor] of [['MONTHLY', ENTERPRISE_MONTHLY_PRICE_MINOR], ['YEARLY', ENTERPRISE_YEARLY_PRICE_MINOR]] as const) {
    if (configured.get(interval)?.amountMinor !== amountMinor) await commerce.createPrice(plan.id, { amountMinor, currency: 'INR', interval }, actor.id);
  }
  if (!plan.isActive || JSON.stringify(currentEntitlements) !== JSON.stringify(entitlements)) await platform.updatePlan(platformActor(actor), plan.id, { entitlements, isActive: true });
}

async function assignEnterpriseDemo2Trial(organizationId: string, actor: Awaited<ReturnType<typeof findDemoSuperAdmin>>) {
  const plan = await prisma.subscriptionPlan.findFirst({ where: { key: 'enterprise', isActive: true, product: { slug: 'hrm', isActive: true } }, include: { prices: { where: { isActive: true, currency: 'INR', billingInterval: 'MONTHLY' }, orderBy: { version: 'desc' }, take: 1 } } });
  const price = plan?.prices[0];
  if (!plan || price?.amountMinor !== ENTERPRISE_MONTHLY_PRICE_MINOR) throw new SeedSafetyError('Active Enterprise monthly INR price is unavailable after catalog configuration.');
  const existing = await prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true, price: true } });
  if (existing) {
    if (existing.plan.key !== 'enterprise' || existing.priceId !== price.id || existing.status !== 'TRIAL') throw new SeedSafetyError('Existing Enterprise Demo Organization 2 subscription differs; refusing to overwrite it.');
    return 'already-assigned';
  }
  await platform.assignSubscription(platformActor(actor), organizationId, {
    planKey: 'enterprise', priceId: price.id, status: 'TRIAL', trialEndsAt: new Date(Date.now() + 365 * 24 * 60 * 60_000).toISOString(),
  });
  return 'assigned';
}

async function main() {
  validateTarget();
  const enterprise2Only = process.argv.includes('--enterprise-demo-2');
  if (apiEnterpriseOnly) await verifyConfiguredPlatformAdmin();
  const demoAdmin = enterprise2Only ? await findDemoSuperAdmin() : null;
  if (demoAdmin) await configureEnterpriseCatalogForDemo2(demoAdmin);
  const targetDemos = enterprise2Only ? [DEMOS[2]] : apiEnterpriseOnly ? [DEMOS[1]] : DEMOS.slice(0, 2);
  const results = await prisma.$transaction(async (tx) => {
    const seeded = [];
    for (const demo of targetDemos) seeded.push(await seedDemo(tx, demo));
    return seeded;
  }, { timeout: 30_000 });
  if (enterprise2Only) {
    const enterprise2 = results[0];
    if (!enterprise2) throw new SeedSafetyError('Enterprise Demo Organization 2 was not provisioned.');
    if (!demoAdmin) throw new SeedSafetyError('Super Admin was not resolved before Enterprise trial assignment.');
    const subscriptionResult = await assignEnterpriseDemo2Trial(enterprise2.id, demoAdmin);
    console.log(`Enterprise subscription assignment: ${subscriptionResult === 'assigned' ? 'TRIAL assigned through Super Admin subscription service' : 'existing matching TRIAL retained'}. No payment was created or verified.`);
  }
  for (const demo of results) {
    console.log(`${demo.name}: ${demo.created ? 'created' : 'already existed'}`);
    for (const account of demo.accounts) console.log(`  ${account.created ? 'created' : 'already existed'}: ${account.email}`);
  }
  if (apiEnterpriseOnly) console.log(`Platform Admin: already exists (${process.env.DEMO_PLATFORM_ADMIN_EMAIL?.trim().toLowerCase()}).`);
  if (!enterprise2Only) console.log('Subscriptions are non-billing TRIAL records; no payment was created or verified.');
}
main().catch((error: unknown) => {
  if (error instanceof SeedSafetyError) console.error(`Demo seeding stopped safely: ${error.message}`);
  else if (error instanceof Prisma.PrismaClientKnownRequestError) console.error(`Demo seeding failed (${error.code}${error.meta?.modelName ? `, model ${String(error.meta.modelName)}` : ''}); transaction rolled back.`);
  else console.error(`Demo seeding failed (${error instanceof Error ? error.name : 'UnknownError'}); transaction rolled back.`);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
