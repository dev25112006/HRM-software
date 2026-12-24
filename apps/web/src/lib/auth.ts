import { API_BASE_URL, apiFetch, clearAuthSession, invalidateAuthRequests, runAuthMutation, setApiCacheScope } from '@/lib/http';
import { createLoginRequestPayload, LoginRequestValidationError, REMEMBER_ME_DEFAULT } from '@/lib/login-request';
import { readFreshSessionCache, SESSION_CACHE_TTL_MS } from './session-cache';

export type OrganizationRef = { id: string; name: string; slug: string };
export type AuthUser = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  avatarUrl?: string | null;
  locale?: string;
  role: string | null;
  organization: OrganizationRef | null;
  permissions: string[];
  planModules?: string[] | null;
  subscriptionPlanKey?: string | null;
  subscriptionStatus?: string | null;
  subscriptionAccessRestricted?: boolean;
  mustChangePassword: boolean;
};

export type DemoRoleKey =
  | 'platform_admin'
  | 'org_admin'
  | 'hr_manager'
  | 'employee';

export interface MeResponse {
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    avatarUrl?: string | null;
    locale?: string;
  };
  organization: { id: string; name: string; slug: string } | null;
  role: string | null;
  permissions: string[];
  planModules?: string[] | null;
  subscriptionPlanKey?: string | null;
  subscriptionStatus?: string | null;
  subscriptionAccessRestricted?: boolean;
  mustChangePassword?: boolean;
}

export class AuthError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
  }
}

// Keep session discovery fast while moving between protected client routes.
// The API still revalidates session, membership, and permissions on every call.
let cachedMe: { user: AuthUser; expiresAt: number } | null = null;
let meRequest: Promise<AuthUser> | null = null;
let meCacheGeneration = 0;

function cacheAuthUser(user: AuthUser, generation = meCacheGeneration): AuthUser {
  if (generation === meCacheGeneration) {
    cachedMe = { user, expiresAt: Date.now() + SESSION_CACHE_TTL_MS };
    setApiCacheScope(`${user.id}:${user.organization?.id ?? 'platform'}:${user.role ?? 'none'}:${[...user.permissions].sort().join(',')}`);
  }
  return user;
}

/** Returns the short-lived, generation-bound session result for warm route changes. */
export function getCachedAuthUser(): AuthUser | null {
  return readFreshSessionCache(cachedMe);
}

function clearMeCache() {
  meCacheGeneration += 1;
  cachedMe = null;
  meRequest = null;
  setApiCacheScope(null);
  invalidateAuthRequests();
  return meCacheGeneration;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function mapMe(body: unknown): AuthUser {
  if (!isRecord(body)) {
    throw new AuthError('Malformed /auth/me response');
  }
  const user = isRecord(body.user) ? body.user : {};
  const org = isRecord(body.organization) ? body.organization : null;
  return {
    id: String(user.id ?? ''),
    email: String(user.email ?? ''),
    firstName: String(user.firstName ?? ''),
    lastName: String(user.lastName ?? ''),
    avatarUrl: (user.avatarUrl as string | null | undefined) ?? null,
    locale: user.locale === 'hi' ? 'hi' : 'en',
    role: body.role == null ? null : String(body.role),
    organization: org
      ? {
          id: String(org.id ?? ''),
          name: String(org.name ?? 'Unknown'),
          slug: String(org.slug ?? ''),
        }
      : null,
    permissions: Array.isArray(body.permissions) ? body.permissions.map(String) : [],
    planModules: Array.isArray(body.planModules) ? body.planModules.map(String) : null,
    subscriptionPlanKey: typeof body.subscriptionPlanKey === 'string' ? body.subscriptionPlanKey : null,
    subscriptionStatus: typeof body.subscriptionStatus === 'string' ? body.subscriptionStatus : null,
    subscriptionAccessRestricted: typeof body.subscriptionAccessRestricted === 'boolean'
      ? body.subscriptionAccessRestricted
      : true,
    mustChangePassword: body.mustChangePassword === true,
  };
}

export type MfaLoginChallenge = { mfaRequired: true; challengeToken: string };

export async function login(email: string, password: string, rememberMe = REMEMBER_ME_DEFAULT): Promise<AuthUser | MfaLoginChallenge> {
  let payload: ReturnType<typeof createLoginRequestPayload>;
  try {
    payload = createLoginRequestPayload(email, password, rememberMe);
  } catch (error) {
    if (error instanceof LoginRequestValidationError) {
      throw new AuthError(error.message, 400);
    }
    throw error;
  }

  const generation = clearMeCache();
  return runAuthMutation(async () => {
    if (generation !== meCacheGeneration) throw new AuthError('Sign-in was superseded by another authentication operation.');

    // Keep the legacy pre-login cleanup, but make it part of the same ordered
    // cookie mutation as login so its response cannot clear the new session.
    try {
      await fetch(`${API_BASE_URL}/auth/logout`, { method: 'POST', credentials: 'include' });
    } catch {
      // Session cleanup is best-effort; the login request still proceeds.
    }
    if (generation !== meCacheGeneration) throw new AuthError('Sign-in was superseded by another authentication operation.');

    const res = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let responseMessage: unknown;
      try {
        const b: unknown = await res.json();
        if (isRecord(b)) responseMessage = b.message ?? b.error;
      } catch {}

      const messages = Array.isArray(responseMessage)
        ? responseMessage.filter((item): item is string => typeof item === 'string')
        : typeof responseMessage === 'string' ? [responseMessage] : [];
      const serverMessage = messages.join(', ');
      const safeAccountMessages: Record<string, string> = {
        ACCOUNT_BLOCKED: 'This account is currently blocked. Contact your organization administrator.',
        TEMPORARY_CREDENTIAL_EXPIRED: 'Your temporary password has expired. Ask an administrator to issue a new one.',
        'No active organization membership': 'This account has no active organization access. Contact your administrator.',
      };

      if (res.status === 401) {
        const message = safeAccountMessages[serverMessage] ?? 'Invalid email or password.';
        throw new AuthError(message, res.status);
      }
      if (res.status === 403) {
        throw new AuthError('This account is not authorized to sign in. Contact your administrator.', res.status);
      }
      if (res.status >= 500) {
        throw new AuthError('The HRM API encountered a server error. Please try again later.', res.status);
      }
      if (res.status === 429) {
        throw new AuthError('Too many sign-in attempts. Please wait and try again.', res.status);
      }
      if (res.status === 400 && serverMessage) {
        throw new AuthError(serverMessage, res.status);
      }
      throw new AuthError('Unable to sign in. Please check your details and try again.', res.status);
    }
    const body: unknown = await res.json();
    if (generation !== meCacheGeneration) throw new AuthError('Sign-in was superseded by another authentication operation.');
    if (isRecord(body) && body.mfaRequired === true && typeof body.challengeToken === 'string') return { mfaRequired: true, challengeToken: body.challengeToken };
    const user = mapMe(body as MeResponse);
    // The login response intentionally omits subscription entitlements. Do not
    // cache it as a complete identity; the post-login /auth/me call must load
    // permissions and plan modules before the sidebar filters navigation.
    return user;
  });
}

export async function verifyMfaLogin(challengeToken: string, code: string): Promise<AuthUser> {
  const res = await fetch(`${API_BASE_URL}/auth/mfa/challenge`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeToken, code }),
  });
  if (!res.ok) {
    let message = 'The verification code is invalid or expired.';
    try { const body: unknown = await res.json(); if (isRecord(body) && typeof body.message === 'string') message = body.message; } catch { /* Keep a generic challenge error. */ }
    throw new AuthError(message, res.status);
  }
  const user = mapMe(await res.json() as MeResponse);
  clearMeCache();
  return user;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/auth/password/forgot`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    let message = 'Unable to submit the password reset request.';
    try {
      const body: unknown = await res.json();
      if (isRecord(body)) message = String(body.message ?? body.error ?? message);
    } catch { /* Keep the safe fallback for a non-JSON error. */ }
    throw new AuthError(Array.isArray(message) ? message.join(', ') : message);
  }
}

export async function resetPassword(token: string, password: string, confirmPassword: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/auth/password/reset`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password, confirmPassword }),
  });
  if (!res.ok) {
    let message = 'This password reset link is invalid or expired.';
    try {
      const body: unknown = await res.json();
      if (isRecord(body)) message = String(body.message ?? body.error ?? message);
    } catch { /* Keep the safe fallback for a non-JSON error. */ }
    throw new AuthError(Array.isArray(message) ? message.join(', ') : message);
  }
}

export async function changeFirstLoginPassword(currentPassword: string, password: string, confirmPassword: string): Promise<void> {
  const response = await apiFetch('/auth/password/change-first-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword, password, confirmPassword }) });
  if (!response.ok) {
    let message = 'Unable to change the temporary password.';
    try { const body: unknown = await response.json(); if (isRecord(body)) message = String(body.message ?? body.error ?? message); } catch { /* Use the safe fallback. */ }
    throw new AuthError(Array.isArray(message) ? message.join(', ') : message);
  }
  clearMeCache();
}

export async function demoLogin(role: DemoRoleKey): Promise<AuthUser> {
  const generation = clearMeCache();
  return runAuthMutation(async () => {
    if (generation !== meCacheGeneration) throw new AuthError('Sign-in was superseded by another authentication operation.');
    const res = await fetch(`${API_BASE_URL}/auth/demo-login`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    });
    if (!res.ok) {
      let message = 'Demo login failed';
      try {
        const body: unknown = await res.json();
        if (isRecord(body)) message = String(body.message ?? body.error ?? message);
      } catch {
        // Keep the endpoint-specific fallback when an error body is not JSON.
      }
      throw new AuthError(Array.isArray(message) ? message.join(', ') : message);
    }
    const body: MeResponse = (await res.json()) as MeResponse;
    if (generation !== meCacheGeneration) throw new AuthError('Sign-in was superseded by another authentication operation.');
    const user = mapMe(body);
    return user;
  });
}

export async function logout(): Promise<void> {
  clearMeCache();
  await clearAuthSession();
}

export async function fetchMe(): Promise<AuthUser> {
  const freshUser = getCachedAuthUser();
  if (freshUser) return freshUser;
  if (!meRequest) {
    const generation = meCacheGeneration;
    const pending = (async () => {
      const res = await apiFetch('/auth/me');
      if (!res.ok) {
        const message = res.status === 403 ? 'The signed-in account is not authorized for this route.' : res.status === 401 ? 'Unauthenticated' : `Unable to verify the session (HTTP ${res.status}).`;
        throw new AuthError(message, res.status);
      }
      const body: MeResponse = (await res.json()) as MeResponse;
      if (generation !== meCacheGeneration) return fetchMe();
      return cacheAuthUser(mapMe(body), generation);
    })();
    meRequest = pending;
  }
  const pending = meRequest;
  try {
    return await pending;
  } finally {
    if (meRequest === pending) meRequest = null;
  }
}
