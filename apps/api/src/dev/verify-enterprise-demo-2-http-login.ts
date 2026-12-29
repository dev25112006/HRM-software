import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const apiRoot = resolve(__dirname, '..', '..');
config({ path: resolve(apiRoot, '..', '..', '.env') });
const demoConfig = config({ path: resolve(apiRoot, '.env.demo-subscriptions.local'), override: true });
if (demoConfig.error) throw new Error('Enterprise Demo 2 local API config is unavailable.');
const target = new URL(process.env.DATABASE_URL ?? '');
if (process.env.NODE_ENV !== 'development' || process.env.ALLOW_PEOPLE_PILOT_DEMO_SEED !== 'YES' || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || decodeURIComponent(target.pathname.replace(/^\/+/, '')).toLowerCase() !== 'hrm_demo_subscriptions') throw new Error('HTTP login verification is restricted to the authorized loopback demo database.');

const prisma = new PrismaClient();
const port = Number(process.env.DEMO_API_PORT ?? 4001);
if (!Number.isInteger(port) || ![4000, 4001].includes(port)) throw new Error('DEMO_API_PORT must be 4000 or 4001.');
const api = `http://127.0.0.1:${port}/auth/login`;
const userAgent = 'enterprise-demo-2-http-login-verification';
const accounts = [
  { heading: 'Organization Admin', email: 'enterprise2-admin@peoplepilot.local', role: 'org_admin' },
  { heading: 'HR Manager', email: 'enterprise2-hr@peoplepilot.local', role: 'hr_manager' },
  { heading: 'Employee', email: 'enterprise2-employee@peoplepilot.local', role: 'employee' },
] as const;

function localPassword(heading: string) {
  const report = readFileSync(resolve(apiRoot, 'ENTERPRISE_DEMO_2_LOCAL_CREDENTIALS.md'), 'utf8');
  const section = report.split(/^## /m).find((part) => new RegExp(`^${heading}\\r?$`, 'm').test(part.split(/\r?\n/, 1)[0] ?? ''));
  const password = section?.match(/^Password: `([^`]+)`$/m)?.[1];
  if (!password || password.length < 32) throw new Error(`Protected local ${heading} credential is missing.`);
  return password;
}

function requireCondition(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function main() {
  const startedAt = new Date(Date.now() - 1000);
  const results: Array<{ email: string; role: string; organization: string; profileLoaded: boolean; attendanceStatusLoaded: boolean; shiftManagementAccessible: boolean; engagementAccessible: boolean; engagementPosts: number; birthdays: number; audienceOptionsManaged: boolean; lifecycleAccessible: boolean; accessCookie: boolean; refreshCookie: boolean; invalidPasswordRejected: boolean; sessionCreated: boolean }> = [];
  try {
    for (const account of accounts) {
      const password = localPassword(account.heading);
      const response = await fetch(api, { method: 'POST', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', 'user-agent': userAgent }, body: JSON.stringify({ email: account.email, password, rememberMe: true }) });
      requireCondition(response.ok, `HTTP login failed for ${account.email} with status ${response.status}.`);
      const login = await response.json() as { role?: string; organization?: { id: string; slug: string } | null; permissions?: string[] };
      requireCondition(login.role === account.role && login.organization?.slug === 'enterprise-demo-2' && Array.isArray(login.permissions), `Role or tenant mismatch for ${account.email}.`);
      const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(';', 1)[0] ?? '');
      // Login clears stale cookie paths before setting the new tokens, so the
      // response contains empty access_token/refresh_token cookies as well as
      // the fresh values. Keep the last nonempty value for each cookie.
      const accessTokenCookie = [...cookies].reverse().find((cookie) => cookie.startsWith('access_token=') && cookie.length > 'access_token='.length);
      const refreshTokenCookie = [...cookies].reverse().find((cookie) => cookie.startsWith('refresh_token=') && cookie.length > 'refresh_token='.length);
      const accessCookie = Boolean(accessTokenCookie);
      const refreshCookie = Boolean(refreshTokenCookie);
      requireCondition(accessCookie && refreshCookie, `HTTP session cookies were not issued for ${account.email}.`);
      requireCondition(login.permissions.every((permission) => !permission.startsWith('platform.')), `Tenant account ${account.email} received platform permissions.`);
      requireCondition(login.permissions.includes('engagement.view') && (account.role === 'employee' || login.permissions.includes('engagement.manage')), `Engagement role permissions are incomplete for ${account.email}.`);
      if (account.role === 'employee') requireCondition(login.permissions.length === 14 && login.permissions.every((permission) => ['employees.view', 'attendance.view', 'attendance.checkin', 'attendance.checkout', 'leave.view', 'leave.request', 'documents.self', 'training.self', 'helpdesk.self', 'assets.self', 'lifecycle.self', 'engagement.view', 'ai.chat', 'projects.view'].includes(permission)), 'Employee permission scope differs from the self-service allowlist.');
      const accessToken = accessTokenCookie?.slice('access_token='.length);
      requireCondition(accessToken, `The authenticated access cookie is missing for ${account.email}.`);
      // The login response also clears several old cookie paths. Sending those
      // duplicate empty cookie values can shadow the fresh access token in the
      // API cookie parser, so exercise the supported bearer fallback here.
      const sessionHeaders = { origin: 'http://localhost:3000', authorization: `Bearer ${decodeURIComponent(accessToken)}`, 'user-agent': userAgent };
      const profileResponse = await fetch(`http://127.0.0.1:${port}/auth/me`, { headers: sessionHeaders });
      if (!profileResponse.ok) {
        const errorBody = await profileResponse.json().catch(() => null) as { message?: unknown } | null;
        throw new Error(`Authenticated profile could not be loaded for ${account.email} (HTTP ${profileResponse.status}${errorBody?.message ? `: ${String(errorBody.message)}` : ''}).`);
      }
      const profile = await profileResponse.json() as { role?: string; organization?: { slug?: string }; planModules?: string[] };
      requireCondition(profile.role === account.role && profile.organization?.slug === 'enterprise-demo-2' && profile.planModules?.includes('onboarding-offboarding') && profile.planModules.includes('employee-engagement') && profile.planModules.includes('projects'), `Profile or Enterprise entitlements differ for ${account.email}.`);
      const [projectsResponse, tasksResponse] = await Promise.all([
        fetch(`http://127.0.0.1:${port}/projects`, { headers: sessionHeaders }),
        fetch(`http://127.0.0.1:${port}/projects/tasks`, { headers: sessionHeaders }),
      ]);
      const projectsData = await projectsResponse.json().catch(() => null) as { items?: unknown } | null;
      const tasksData = await tasksResponse.json().catch(() => null) as unknown;
      requireCondition(projectsResponse.ok && Array.isArray(projectsData?.items) && tasksResponse.ok && Array.isArray(tasksData), `Projects or Tasks API is unavailable to ${account.role}.`);
      let attendanceStatusLoaded = false;
      let shiftManagementAccessible = false;
      if (account.role === 'employee') {
        const attendanceResponse = await fetch(`http://127.0.0.1:${port}/attendance/me`, { headers: sessionHeaders });
        const attendance = await attendanceResponse.json().catch(() => null) as { date?: unknown; status?: unknown } | null;
        requireCondition(attendanceResponse.ok && typeof attendance?.date === 'string' && typeof attendance.status === 'string', `Employee attendance status could not be loaded (HTTP ${attendanceResponse.status}).`);
        attendanceStatusLoaded = true;
      } else {
        const [shiftResponse, assignmentResponse] = await Promise.all([
          fetch(`http://127.0.0.1:${port}/attendance/shifts`, { headers: sessionHeaders }),
          fetch(`http://127.0.0.1:${port}/attendance/shift-assignments`, { headers: sessionHeaders }),
        ]);
        requireCondition(shiftResponse.ok && assignmentResponse.ok && Array.isArray(await shiftResponse.json()) && Array.isArray(await assignmentResponse.json()), `Shift management APIs are unavailable for ${account.role}.`);
        shiftManagementAccessible = true;
      }
      const engagementResponse = await fetch(`http://127.0.0.1:${port}/engagement?limit=100`, { headers: sessionHeaders });
      if (!engagementResponse.ok) {
        const errorBody = await engagementResponse.json().catch(() => null) as { message?: unknown } | null;
        throw new Error(`Engagement API access failed for ${account.email} (HTTP ${engagementResponse.status}${errorBody?.message ? `: ${String(errorBody.message)}` : ''}).`);
      }
      const engagement = await engagementResponse.json() as { data?: unknown; birthdays?: unknown; meta?: { page?: number; pageSize?: number; total?: number; totalPages?: number } };
      requireCondition(Array.isArray(engagement.data) && Array.isArray(engagement.birthdays) && engagement.meta?.page === 1 && engagement.meta.pageSize === 100 && Number.isInteger(engagement.meta.total) && Number.isInteger(engagement.meta.totalPages), `Engagement feed response shape or pagination is invalid for ${account.email}.`);
      const audienceOptionsResponse = await fetch(`http://127.0.0.1:${port}/engagement/audience-options`, { headers: sessionHeaders });
      if (account.role === 'employee') requireCondition(audienceOptionsResponse.status === 403, 'An employee unexpectedly received announcement audience management options.');
      else {
        requireCondition(audienceOptionsResponse.ok, `Audience options are unavailable for ${account.role} (HTTP ${audienceOptionsResponse.status}).`);
        const options = await audienceOptionsResponse.json() as { employees?: unknown[]; departments?: unknown[]; designations?: unknown[]; roles?: { id?: string; key?: string; name?: string }[] };
        requireCondition(Array.isArray(options.employees) && Array.isArray(options.departments) && Array.isArray(options.designations) && Array.isArray(options.roles) && options.roles.every((role) => typeof role.key === 'string' && !/platform|super_admin/i.test(role.key)), 'Audience options are missing or expose an invalid role scope.');
      }
      const lifecyclePath = account.role === 'employee' ? '/lifecycle/me' : '/lifecycle/dashboard';
      const lifecycleResponse = await fetch(`http://127.0.0.1:${port}${lifecyclePath}`, { headers: sessionHeaders });
      requireCondition(lifecycleResponse.ok, `Lifecycle API access failed for ${account.email} (HTTP ${lifecycleResponse.status}).`);
      const invalid = await fetch(api, { method: 'POST', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', 'user-agent': userAgent }, body: JSON.stringify({ email: account.email, password: `${password}wrong`, rememberMe: true }) });
      requireCondition(invalid.status === 401, `An incorrect password was not rejected with 401 for ${account.email}.`);

      const user = await prisma.user.findUnique({ where: { email: account.email }, select: { id: true } });
      requireCondition(user, `Database account ${account.email} is missing.`);
      const session = await prisma.session.findFirst({ where: { userId: user.id, organizationId: login.organization.id, userAgent, createdAt: { gte: startedAt }, revokedAt: null }, select: { id: true } });
      requireCondition(session, `A live tenant session was not persisted for ${account.email}.`);
      results.push({ email: account.email, role: login.role, organization: login.organization.slug, profileLoaded: true, attendanceStatusLoaded, shiftManagementAccessible, engagementAccessible: true, engagementPosts: engagement.data.length, birthdays: engagement.birthdays.length, audienceOptionsManaged: account.role !== 'employee', lifecycleAccessible: true, accessCookie, refreshCookie, invalidPasswordRejected: true, sessionCreated: true });
    }
    console.log(JSON.stringify({ verified: true, database: 'hrm_demo_subscriptions', api: `loopback:${port}/auth/login`, accounts: results }));
  } finally {
    await prisma.session.updateMany({ where: { userAgent, createdAt: { gte: startedAt }, revokedAt: null }, data: { revokedAt: new Date() } });
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? `Enterprise Demo 2 HTTP login verification failed: ${error.message}` : 'Enterprise Demo 2 HTTP login verification failed.');
  process.exitCode = 1;
});
