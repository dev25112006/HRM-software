import { config, parse } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const apiRoot = resolve(__dirname, '..', '..');
config({ path: resolve(apiRoot, '..', '..', '.env') });
const demoConfig = config({ path: resolve(apiRoot, '.env.demo-subscriptions.local'), override: true });
if (demoConfig.error) throw new Error('Enterprise demo API configuration is unavailable.');
const target = new URL(process.env.DATABASE_URL ?? '');
if (
  process.env.NODE_ENV !== 'development' ||
  process.env.ALLOW_PEOPLE_PILOT_DEMO_SEED !== 'YES' ||
  !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
  decodeURIComponent(target.pathname.replace(/^\/+/, '')).toLowerCase() !== 'hrm_demo_subscriptions'
) throw new Error('All-demo HTTP login verification is restricted to the authorized loopback hrm_demo_subscriptions database.');

const port = Number(process.env.DEMO_API_PORT ?? 4001);
if (port !== 4001) throw new Error('All-demo HTTP login verification must use API port 4001.');
const api = `http://127.0.0.1:${port}`;
const credentialsPath = resolve(apiRoot, 'ALL_DEMO_LOGIN_CREDENTIALS.md');
const credentialsText = readFileSync(credentialsPath, 'utf8');
const sections = [
  { name: 'Professional Demo Organization', slug: 'people-pilot-professional-demo', title: 'PROFESSIONAL DEMO ORGANIZATION', roles: ['org_admin', 'hr_manager', 'employee'] },
  { name: 'Enterprise Demo Organization', slug: 'people-pilot-enterprise-demo', title: 'ENTERPRISE DEMO ORGANIZATION', roles: ['org_admin', 'hr_manager', 'employee'] },
  { name: 'Enterprise Demo Organization 2', slug: 'enterprise-demo-2', title: 'ENTERPRISE DEMO ORGANIZATION 2', roles: ['org_admin', 'hr_manager', 'employee'] },
] as const;
const roleHeadings = { org_admin: 'Organization Admin', hr_manager: 'HR Manager', employee: 'Employee' } as const;
type DemoRole = keyof typeof roleHeadings;

function credentialSection(title: string) {
  return credentialsText.split(/^## /m).find((section) => section.split(/\r?\n/, 1)[0] === title);
}

function credentials(title: string, heading: string) {
  const section = credentialSection(title);
  const roleSection = section?.split(/^### /m).find((part) => part.split(/\r?\n/, 1)[0] === heading);
  const email = roleSection?.match(/^Email:\s*(\S+)\s*$/m)?.[1];
  const password = roleSection?.match(/^Password:\s*`([^`]+)`\s*$/m)?.[1];
  if (!email || !password || password.length < 32) throw new Error(`A protected local credential for ${heading} in ${title} is missing.`);
  return { email, password };
}

const accounts = sections.flatMap((organization) => organization.roles.map((role) => {
  const typedRole = role as DemoRole;
  return { organization, role: typedRole, ...credentials(organization.title, roleHeadings[typedRole]) };
}));
const resetEmail = 'enterprise2-admin@peoplepilot.local';
const userAgent = 'all-demo-http-login-verification';
const prisma = new PrismaClient();

function requireCondition(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function clearLoopbackLoginLockout() {
  const response = await fetch(`${api}/auth/dev/clear-login-lockout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', 'user-agent': userAgent },
    body: JSON.stringify({ email: resetEmail }),
  });
  requireCondition(response.ok, 'The guarded loopback lockout reset endpoint is unavailable.');
}

async function main() {
  const startedAt = new Date(Date.now() - 1000);
  const results: Array<{ email: string; role: string; organization: string; permissions: number; accessCookie: boolean; refreshCookie: boolean; incorrectPasswordRejected: boolean; sessionCreated: boolean }> = [];
  try {
    for (const account of accounts) {
      const dbUser = await prisma.user.findUnique({ where: { email: account.email }, select: { id: true, memberships: { where: { isActive: true }, select: { organizationId: true, organization: { select: { slug: true } }, role: { select: { key: true } } } } } });
      const membership = dbUser?.memberships.find((item) => item.organization.slug === account.organization.slug);
      requireCondition(dbUser && membership?.organizationId, `No active ${account.role} account exists in ${account.organization.slug}.`);

      await clearLoopbackLoginLockout();
      const response = await fetch(`${api}/auth/login`, {
        method: 'POST',
        headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', 'user-agent': userAgent },
        body: JSON.stringify({ email: account.email, password: account.password, rememberMe: true }),
      });
      requireCondition(response.ok, `Login failed for ${account.email} with HTTP ${response.status}.`);
      const login = await response.json() as { role?: string; organization?: { id: string; slug: string } | null; permissions?: string[] };
      requireCondition(login.role === account.role && login.organization?.id === membership.organizationId && login.organization.slug === account.organization.slug && membership.role?.key === account.role, `Role or tenant mismatch for ${account.email}.`);
      requireCondition(Array.isArray(login.permissions) && login.permissions.length > 0, `Permissions are missing for ${account.email}.`);
      requireCondition(login.permissions.every((permission) => !permission.startsWith('platform.')), `Tenant account ${account.email} received platform permissions.`);
      if (account.role === 'employee') {
        const allowed = ['employees.view', 'attendance.view', 'attendance.checkin', 'attendance.checkout', 'leave.view', 'leave.request', 'documents.self', 'training.self', 'helpdesk.self', 'assets.self', 'lifecycle.self', 'engagement.view', 'ai.chat'];
        requireCondition(login.permissions.length === allowed.length && login.permissions.every((permission) => allowed.includes(permission)), `Employee permission scope differs from the self-service allowlist for ${account.email}.`);
      }
      const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(';', 1)[0] ?? '');
      const accessCookie = cookies.some((cookie) => cookie.startsWith('access_token='));
      const refreshCookie = cookies.some((cookie) => cookie.startsWith('refresh_token='));
      requireCondition(accessCookie && refreshCookie, `Authentication cookies were not issued for ${account.email}.`);
      const accessTokenCookie = [...cookies].reverse().find((cookie) => cookie.startsWith('access_token=') && cookie.length > 'access_token='.length);
      const accessToken = accessTokenCookie?.slice('access_token='.length);
      requireCondition(accessToken, `An access token was not issued for ${account.email}.`);
      const engagementResponse = await fetch(`${api}/engagement?limit=100`, {
        headers: { origin: 'http://localhost:3000', authorization: `Bearer ${decodeURIComponent(accessToken)}`, 'user-agent': userAgent },
      });
      const enterpriseOrganization = account.organization.slug !== 'people-pilot-professional-demo';
      requireCondition(engagementResponse.status === (enterpriseOrganization ? 200 : 403), `Engagement entitlement returned HTTP ${engagementResponse.status} for ${account.organization.slug}/${account.role}.`);
      if (enterpriseOrganization) {
        const feed = await engagementResponse.json() as { data?: unknown; birthdays?: unknown; meta?: { page?: number; pageSize?: number; total?: number; totalPages?: number } };
        requireCondition(Array.isArray(feed.data) && Array.isArray(feed.birthdays) && feed.meta?.page === 1 && feed.meta.pageSize === 100 && Number.isInteger(feed.meta.total) && Number.isInteger(feed.meta.totalPages), `Engagement feed response shape or pagination is invalid for ${account.email}.`);
      }

      await clearLoopbackLoginLockout();
      const invalid = await fetch(`${api}/auth/login`, {
        method: 'POST',
        headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', 'user-agent': userAgent },
        body: JSON.stringify({ email: account.email, password: `${account.password}__invalid__`, rememberMe: true }),
      });
      requireCondition(invalid.status === 401, `An incorrect password was not rejected with HTTP 401 for ${account.email}.`);

      const session = await prisma.session.findFirst({
        where: { userId: dbUser.id, organizationId: membership.organizationId, userAgent, createdAt: { gte: startedAt }, revokedAt: null },
        select: { id: true },
      });
      requireCondition(session, `A tenant-scoped session was not persisted for ${account.email}.`);
      results.push({ email: account.email, role: login.role, organization: login.organization.slug, permissions: login.permissions.length, accessCookie, refreshCookie, incorrectPasswordRejected: true, sessionCreated: true });
    }
    console.log(JSON.stringify({ verified: true, database: 'hrm_demo_subscriptions', api: `loopback:${port}/auth/login`, accountCount: results.length, accounts: results }));
  } finally {
    await prisma.session.updateMany({ where: { userAgent, createdAt: { gte: startedAt }, revokedAt: null }, data: { revokedAt: new Date() } });
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? `All-demo HTTP login verification failed: ${error.message}` : 'All-demo HTTP login verification failed.');
  process.exitCode = 1;
});
