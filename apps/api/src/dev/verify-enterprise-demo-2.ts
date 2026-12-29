import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { AuthService } from '../auth/auth.service';
import { verifyJwt } from '../auth/crypto';
import { SubscriptionAccessGuard } from '../auth/subscription-access.guard';
import { EmployeesService } from '../employees/employees.service';
import { getConfiguredEmployeeLimit, getConfiguredUserLimit } from '../platform/subscription-billing';
import { PlanEntitlementService } from '../services/plan-entitlement.service';
import { SettingsService } from '../settings/settings.service';
import { randomUUID } from 'node:crypto';
import { ENTERPRISE_MONTHLY_PRICE_MINOR, ENTERPRISE_YEARLY_PRICE_MINOR } from '../platform/plan-configuration';

config({ path: resolve(__dirname, '..', '..', '.env.demo-subscriptions.local') });
config({ path: resolve(__dirname, '..', '..', '..', '..', '.env') });

const prisma = new PrismaClient();
const ORG_SLUG = 'enterprise-demo-2';
const ACCOUNTS = [
  { heading: 'Organization Admin', email: 'enterprise2-admin@peoplepilot.local', role: 'org_admin' },
  { heading: 'HR Manager', email: 'enterprise2-hr@peoplepilot.local', role: 'hr_manager' },
  { heading: 'Employee', email: 'enterprise2-employee@peoplepilot.local', role: 'employee' },
] as const;
const EMPLOYEE_PERMISSIONS = ['employees.view', 'attendance.view', 'attendance.checkin', 'attendance.checkout', 'leave.view', 'leave.request', 'documents.self', 'training.self', 'helpdesk.self', 'assets.self', 'lifecycle.self', 'engagement.view', 'ai.chat'];
const ENTERPRISE_MODULES = ['dashboard', 'employees', 'onboarding-offboarding', 'employee-engagement', 'attendance', 'leave', 'recruitment', 'payroll', 'reports', 'settings', 'vendors', 'projects', 'documents', 'ai-reporting', 'asset-management', 'employee-helpdesk', 'training-development', 'advanced-analytics'];

class VerificationError extends Error {}
function requireCondition(ok: unknown, message: string): asserts ok {
  if (!ok) throw new VerificationError(message);
}
function localPassword(heading: string) {
  const report = readFileSync(resolve(__dirname, '..', '..', 'ENTERPRISE_DEMO_2_LOCAL_CREDENTIALS.md'), 'utf8');
  const section = report.split(/^## /m).find((part) => new RegExp(`^${heading}\\r?$`, 'm').test(part.split(/\r?\n/, 1)[0] ?? ''));
  const password = section?.match(/^Password: `([^`]+)`$/m)?.[1];
  if (!password || password.length < 32) throw new VerificationError(`Protected local credentials for ${heading} are missing.`);
  return password;
}
function verifyTarget() {
  if (process.env.NODE_ENV !== 'development' || process.env.ALLOW_PEOPLE_PILOT_DEMO_SEED !== 'YES') throw new VerificationError('Development-only verification is not authorized.');
  const target = new URL(process.env.DATABASE_URL ?? '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || decodeURIComponent(target.pathname.replace(/^\/+/, '')) !== 'hrm_demo_subscriptions') throw new VerificationError('Verification is restricted to localhost hrm_demo_subscriptions.');
}

async function main() {
  verifyTarget();
  if (!process.env.JWT_SECRET) throw new VerificationError('JWT_SECRET is unavailable for authentication verification.');
  const organization = await prisma.organization.findUnique({ where: { slug: ORG_SLUG } });
  requireCondition(organization?.status === 'ACTIVE', 'The requested active demo organization was not found.');
  const subscription = await prisma.tenantSubscription.findUnique({ where: { organizationId: organization.id }, include: { plan: true, price: true } });
  requireCondition(subscription?.status === 'TRIAL' && subscription.plan.key === 'enterprise' && subscription.price?.amountMinor === ENTERPRISE_MONTHLY_PRICE_MINOR && subscription.price.billingInterval === 'MONTHLY', 'Enterprise assignment is not the expected non-paid monthly TRIAL.');
  requireCondition(subscription.trialEndsAt && subscription.trialEndsAt > new Date(), 'The Enterprise trial is missing or expired.');
  const entitlements = subscription.entitlements as Record<string, unknown>;
  const planEntitlements = subscription.plan.entitlements as Record<string, unknown>;
  requireCondition(getConfiguredEmployeeLimit(entitlements) === 60 && getConfiguredUserLimit(entitlements) === 60, 'Subscription snapshot limits are not 60 employees and 60 registered users.');
  requireCondition(planEntitlements.maxEmployees === 60 && planEntitlements.maxUsers === 60 && planEntitlements.perUserMonthlyFeeMinor === 5900 && planEntitlements.attendanceLocationRequired === true, 'Enterprise plan entitlements do not match the approved configuration.');
  requireCondition(Array.isArray(planEntitlements.modules) && ENTERPRISE_MODULES.every((module) => (planEntitlements.modules as string[]).includes(module)), 'Enterprise module configuration is incomplete.');
  const activePrices = await prisma.planPrice.findMany({ where: { planId: subscription.planId, isActive: true, currency: 'INR', billingInterval: { in: ['MONTHLY', 'YEARLY'] } } });
  requireCondition(activePrices.filter((price) => price.billingInterval === 'MONTHLY' && price.amountMinor === ENTERPRISE_MONTHLY_PRICE_MINOR).length === 1 && activePrices.filter((price) => price.billingInterval === 'YEARLY' && price.amountMinor === ENTERPRISE_YEARLY_PRICE_MINOR).length === 1, 'Monthly/yearly Enterprise prices are not both active at approved amounts.');
  const priceHistory = await prisma.planPrice.findMany({ where: { planId: subscription.planId, currency: 'INR', billingInterval: { in: ['MONTHLY', 'YEARLY'] } }, orderBy: [{ billingInterval: 'asc' }, { version: 'asc' }], select: { billingInterval: true, amountMinor: true, version: true, isActive: true } });

  const auth = new AuthService(prisma as never);
  const platformLogin = await auth.login('enterprise-demo-superadmin@peoplepilot.local', localPassword('Local Demo Super Admin'), { ipAddress: '127.0.0.1', userAgent: 'enterprise-demo-verification' });
  if ('mfaRequired' in platformLogin) throw new Error('Demo verification account requires an interactive MFA challenge');
  requireCondition(platformLogin.role === 'platform_admin' && platformLogin.organization === null && platformLogin.permissions.length === 3 && platformLogin.permissions.includes('platform.tenants.view') && platformLogin.permissions.includes('platform.tenants.manage') && platformLogin.permissions.includes('platform.plans.manage'), 'Local Super Admin login or minimal permissions are invalid.');
  const results: Array<{ email: string; role: string; permissions: string[]; accessToken: string; userId: string }> = [];
  for (const account of ACCOUNTS) {
    const login = await auth.login(account.email, localPassword(account.heading), { ipAddress: '127.0.0.1', userAgent: 'enterprise-demo-verification' });
    if ('mfaRequired' in login) throw new Error('Demo verification account requires an interactive MFA challenge');
    requireCondition(login.role === account.role && login.organization?.id === organization.id && login.organization.slug === ORG_SLUG, `Login context mismatch for ${account.email}.`);
    const jwt = verifyJwt(login.accessToken, process.env.JWT_SECRET);
    requireCondition(jwt?.role === account.role && jwt.orgId === organization.id, `Signed tenant context mismatch for ${account.email}.`);
    const row = await prisma.user.findUnique({ where: { email: account.email }, include: { memberships: true } });
    requireCondition(row?.platformRoleId === null && row.memberships.length === 1 && row.memberships[0]?.organizationId === organization.id, `Account ${account.email} has unexpected platform access or tenant membership.`);
    results.push({ email: account.email, role: login.role, permissions: login.permissions, accessToken: login.accessToken, userId: login.user.id });
  }
  const admin = results[0]!;
  const hr = results[1]!;
  const employee = results[2]!;
  requireCondition(admin.permissions.every((permission) => !permission.startsWith('platform.')), 'Organization Admin has platform-admin privileges.');
  requireCondition(hr.permissions.every((permission) => !permission.startsWith('platform.') && permission !== 'subscriptions.billing.manage'), 'HR Manager has platform or billing permissions.');
  requireCondition(['employees.create', 'attendance.manage', 'leave.approve', 'payroll.manage.salary', 'vendors.view', 'documents.review', 'reports.view', 'training.self', 'training.manage', 'helpdesk.self', 'helpdesk.manage', 'assets.self', 'assets.manage'].every((permission) => hr.permissions.includes(permission)), 'HR Manager is missing an expected HR permission.');
  requireCondition(!hr.permissions.includes('vendors.manage'), 'HR Manager unexpectedly has vendor administration access.');
  requireCondition(['training.self', 'training.manage', 'helpdesk.self', 'helpdesk.manage', 'assets.self', 'assets.manage'].every((permission) => admin.permissions.includes(permission)), 'Organization Admin is missing an expected Enterprise module permission.');
  requireCondition(EMPLOYEE_PERMISSIONS.every((permission) => employee.permissions.includes(permission)) && employee.permissions.every((permission) => EMPLOYEE_PERMISSIONS.includes(permission)), 'Employee permissions differ from the self-service allowlist.');
  requireCondition(!employee.permissions.some((permission) => permission.startsWith('platform.') || permission.startsWith('subscriptions.') || ['employees.create', 'employees.update', 'employees.deactivate', 'payroll.view'].includes(permission)), 'Employee account has administrative, billing, platform, or broad payroll permissions.');

  const counts = await Promise.all([
    prisma.organizationMembership.count({ where: { organizationId: organization.id, user: { deletedAt: null, platformRoleId: null } } }),
    prisma.organizationMembership.count({ where: { organizationId: organization.id, role: { key: 'employee' }, user: { deletedAt: null, platformRoleId: null } } }),
    prisma.department.count({ where: { organizationId: organization.id } }),
    prisma.designation.count({ where: { organizationId: organization.id } }),
    prisma.attendanceRecord.count({ where: { organizationId: organization.id } }),
    prisma.leaveApplication.count({ where: { organizationId: organization.id } }),
    prisma.jobOpening.count({ where: { organizationId: organization.id } }),
    prisma.candidate.count({ where: { organizationId: organization.id } }),
    prisma.jobApplication.count({ where: { organizationId: organization.id } }),
    prisma.payrollRecord.count({ where: { organizationId: organization.id } }),
    prisma.vendor.count({ where: { organizationId: organization.id } }),
    prisma.employeeDocument.count({ where: { organizationId: organization.id } }),
    prisma.commercePayment.count({ where: { order: { organizationId: organization.id } } }),
  ]);
  requireCondition(counts[0] === 3 && counts[1] === 1 && counts[2]! >= 1 && counts[3]! >= 1 && counts[4]! >= 1 && counts[5]! >= 1 && counts[6]! >= 1 && counts[7]! >= 1 && counts[8]! >= 1 && counts[9]! >= 1 && counts[10]! >= 1 && counts[11]! >= 1 && counts[12] === 0, 'Seeded sample counts or no-payment invariant failed.');
  requireCondition(counts[0]! <= 60 && counts[1]! <= 60, 'Enterprise registered-user or employee cap is exceeded.');
  const settings = await new SettingsService(prisma as never).getOrganizationSettings(organization.id, admin.userId, 'org_admin');
  const settingsValues = settings as Record<string, unknown>;
  requireCondition(settingsValues.companyName === organization.name && settingsValues.departmentManagement === true && settingsValues.attendancePolicies === true && settingsValues.leavePolicies === true && settingsValues.payrollConfiguration === true && settingsValues.recruitmentConfiguration === true, 'Default organization settings are incomplete.');

  const planGuard = new SubscriptionAccessGuard(prisma as never);
  const gatedPaths = ['/employees', '/attendance', '/leave', '/payroll', '/recruitment', '/vendors', '/documents', '/ai-assistant', '/reports/overview', '/settings'];
  for (const path of gatedPaths) await planGuard.canActivate({ switchToHttp: () => ({ getRequest: () => ({ user: { orgId: organization.id }, path, query: {} }) }) } as never);

  const employeeService = new EmployeesService(prisma as never, new PlanEntitlementService(prisma as never));
  const employeeJwt = verifyJwt(employee.accessToken, process.env.JWT_SECRET)!;
  const employeeList = await employeeService.findAll(employeeJwt, {} as never);
  requireCondition(employeeList.meta.total === 1 && employeeList.data.every((row) => row.userId === employee.userId), 'Employee list exposes another employee profile.');
  const otherProfile = await prisma.employeeProfile.findFirst({ where: { organizationId: organization.id, userId: { not: employee.userId }, deletedAt: null }, select: { id: true } });
  if (otherProfile) {
    let denied = false;
    try { await employeeService.findOne(employeeJwt, otherProfile.id); } catch { denied = true; }
    requireCondition(denied, 'Employee can retrieve another tenant user’s employee profile.');
  }
  const foreignProfile = await prisma.employeeProfile.findFirst({ where: { organizationId: { not: organization.id }, deletedAt: null }, select: { id: true } });
  if (foreignProfile) {
    let denied = false;
    try { await employeeService.findOne(employeeJwt, foreignProfile.id); } catch { denied = true; }
    requireCondition(denied, 'Employee can retrieve a profile from another organization.');
  }
  const otherOrganizations = await prisma.organization.count({ where: { id: { not: organization.id }, deletedAt: null } });
  const parts = employee.accessToken.split('.');
  const forgedPayload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
  forgedPayload.orgId = randomUUID();
  const forged = `${parts[0]}.${Buffer.from(JSON.stringify(forgedPayload)).toString('base64url')}.${parts[2]}`;
  const forgedTenantClaimRejected = verifyJwt(forged, process.env.JWT_SECRET) === null;
  requireCondition(forgedTenantClaimRejected, 'A changed organization claim was accepted without a valid signature.');

  console.log(JSON.stringify({
    verified: true,
    database: 'hrm_demo_subscriptions',
    organization: { name: organization.name, slug: organization.slug, status: organization.status },
    subscription: { plan: subscription.plan.key, status: subscription.status, billingInterval: subscription.price.billingInterval, priceMinor: subscription.price.amountMinor, employeeLimit: 60, userLimit: 60, modules: ENTERPRISE_MODULES },
    enterprisePriceHistory: priceHistory,
    accounts: results.map(({ email, role, permissions }) => ({ email, role, permissions: permissions.length })),
    sampleCounts: { registeredUsers: counts[0], employees: counts[1], departments: counts[2], designations: counts[3], attendance: counts[4], leave: counts[5], jobOpenings: counts[6], candidates: counts[7], applications: counts[8], payrollRecords: counts[9], vendors: counts[10], employeeDocuments: counts[11], payments: counts[12] },
    organizationSettings: { timezone: settings.timezone, companyName: settings.companyName, hrFeaturesEnabled: true },
    otherActiveOrganizationsInTarget: otherOrganizations,
    checks: { login: true, platformLogin: true, moduleEntitlements: true, employeeOwnProfileIsolation: true, foreignOrganizationProfileIsolation: otherOrganizations === 0 ? 'not exercised; no other active organization exists in the isolated target' : Boolean(foreignProfile), forgedTenantClaimRejected, noPaymentCreated: true },
  }));
}

main().catch((error: unknown) => {
  console.error(error instanceof VerificationError ? `Enterprise Demo 2 verification failed: ${error.message}` : `Enterprise Demo 2 verification failed (${error instanceof Error ? error.name : 'UnknownError'}).`);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());

