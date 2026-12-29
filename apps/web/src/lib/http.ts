export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') ?? 'http://localhost:4000';

export function resolveAvatarUrl(reference: string | null | undefined, userId?: string | null): string | undefined {
  if (!reference) return undefined;
  if (reference.startsWith('profile-photo:') && userId) return `${API_BASE_URL}/settings/profile-photos/${encodeURIComponent(userId)}`;
  return reference;
}

/** Convert an absolute URL on the configured API origin to an apiFetch path. */
export function resolveApiRequestPath(reference: string, apiBaseUrl = API_BASE_URL): string | null {
  try {
    const base = new URL(apiBaseUrl);
    const parsed = new URL(reference, base.origin);
    if (parsed.origin !== base.origin) return null;
    const basePath = base.pathname.replace(/\/$/, '');
    const hasBasePath = !!basePath && (parsed.pathname === basePath || parsed.pathname.startsWith(`${basePath}/`));
    const pathname = hasBasePath ? parsed.pathname.slice(basePath.length) || '/' : parsed.pathname;
    return `${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

type RefreshOutcome = 'refreshed' | 'unauthorized' | 'unavailable' | 'superseded';
const AUTH_REFRESH_TIMEOUT_MS = 10_000;

let refreshPromise: Promise<RefreshOutcome> | null = null;
let refreshController: AbortController | null = null;
let authRequestGeneration = 0;
let authMutationQueue: Promise<void> = Promise.resolve();
let authMutationCount = 0;
let redirectingToLogin = false;
const inFlightGets = new Map<string, Promise<Response>>();
const inFlightGetSignalIds = new WeakMap<AbortSignal, number>();
let nextInFlightGetSignalId = 0;
const responseCache = new Map<string, { response: Response; expiresAt: number; path: string; scope: string }>();
let apiCacheScope = 'unresolved-session';
let apiCacheGeneration = 0;
// Keep permission-scoped browser data shorter-lived than the authoritative
// session cache; no sensitive employee/payroll responses are admitted here.
const API_REFERENCE_CACHE_TTL_MS = 15_000;

function referenceCacheTtl(path: string): number {
  const pathname = path.split('?', 1)[0] ?? path;
  return /^\/employees\/(?:departments|branches|designations|profile-options)$/.test(pathname)
    || pathname === '/attendance/shifts'
    || pathname === '/documents/types'
    ? API_REFERENCE_CACHE_TTL_MS
    : 0;
}

export function setApiCacheScope(scope: string | null) {
  const nextScope = scope ?? 'unresolved-session';
  if (nextScope === apiCacheScope) return;
  apiCacheScope = nextScope;
  invalidateApiResponseCache();
}

export function invalidateApiResponseCache() {
  apiCacheGeneration += 1;
  responseCache.clear();
}

function invalidateReferenceCacheAfterMutation(mutationPath: string) {
  const pathname = mutationPath.split('?', 1)[0] ?? mutationPath;
  const affected = pathname.startsWith('/employees/') || pathname === '/employees'
    ? new Set(['/employees/departments', '/employees/branches', '/employees/designations', '/employees/profile-options'])
    : pathname === '/settings/departments' || pathname.startsWith('/settings/departments/')
      ? new Set(['/employees/departments', '/settings/departments'])
    : pathname === '/attendance/shifts' || pathname.startsWith('/attendance/shifts/')
      ? new Set(['/attendance/shifts'])
      : pathname === '/documents/types' || pathname.startsWith('/documents/types/')
        ? new Set(['/documents/types'])
        : new Set<string>();
  if (affected.size === 0) return;
  apiCacheGeneration += 1;
  for (const [key, entry] of responseCache) if (entry.scope === apiCacheScope && affected.has(entry.path)) responseCache.delete(key);
}

/** Fence cached/in-flight requests when this browser changes authenticated identity. */
export function invalidateAuthRequests() {
  authRequestGeneration += 1;
  inFlightGets.clear();
  responseCache.clear();
  refreshController?.abort();
  refreshController = null;
  refreshPromise = null;
}

/** Run cookie-mutating authentication requests in issue order. */
export function runAuthMutation<T>(operation: () => Promise<T>): Promise<T> {
  authMutationCount += 1;
  const execute = async () => {
    try {
      return await operation();
    } finally {
      authMutationCount -= 1;
    }
  };
  const pending = authMutationQueue.then(execute, execute);
  authMutationQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

export async function clearAuthSession(expectedGeneration?: number): Promise<boolean> {
  if (expectedGeneration !== undefined && expectedGeneration !== authRequestGeneration) return false;
  invalidateAuthRequests();
  const logoutGeneration = authRequestGeneration;
  return runAuthMutation(async () => {
    // A newer login/logout may have superseded this queued cleanup.
    if (logoutGeneration !== authRequestGeneration) return false;
    await fetch(`${API_BASE_URL}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    });
    return logoutGeneration === authRequestGeneration;
  }).catch(() => false);
}

async function fetchGetOnce(url: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  const headerKey = [...headers.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([key, value]) => `${key}:${value}`).join('\n');
  let signalKey = 'shared';
  if (init.signal) {
    let id = inFlightGetSignalIds.get(init.signal);
    if (id === undefined) {
      id = ++nextInFlightGetSignalId;
      inFlightGetSignalIds.set(init.signal, id);
    }
    signalKey = `signal-${id}`;
  }
  const key = `${authRequestGeneration}\n${url}\n${init.credentials ?? 'include'}\n${init.cache ?? ''}\n${headerKey}\n${signalKey}`;
  let pending = inFlightGets.get(key);
  if (!pending) {
    pending = fetch(url, { ...init, credentials: 'include' });
    inFlightGets.set(key, pending);
  }
  try {
    return (await pending).clone();
  } finally {
    if (inFlightGets.get(key) === pending) inFlightGets.delete(key);
  }
}

export async function refreshSession(): Promise<RefreshOutcome> {
  if (!refreshPromise) {
    const generation = authRequestGeneration;
    const controller = new AbortController();
    refreshController = controller;
    const pending = runAuthMutation(async () => {
      if (generation !== authRequestGeneration) return 'superseded' as const;
      const timeout = setTimeout(() => controller.abort(), AUTH_REFRESH_TIMEOUT_MS);
      try {
        const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          signal: controller.signal,
        });
        if (generation !== authRequestGeneration) return 'superseded' as const;
        if (res.ok) return 'refreshed' as const;
        if (res.status === 401 || res.status === 403) return 'unauthorized' as const;
        return 'unavailable' as const;
      } catch {
        return generation === authRequestGeneration ? 'unavailable' as const : 'superseded' as const;
      } finally {
        clearTimeout(timeout);
      }
    });
    refreshPromise = pending;
    void pending.then(() => {
      if (refreshPromise === pending) {
        refreshPromise = null;
        refreshController = null;
      }
    });
  }
  return refreshPromise;
}

function redirectToLogin() {
  if (redirectingToLogin || typeof window === 'undefined') return;
  if (window.location.pathname === '/login') return;
  redirectingToLogin = true;
  window.location.assign('/login');
}

const NO_REFRESH_PATHS = [
  '/auth/login',
  '/auth/password/forgot',
  '/auth/password/reset',
  '/auth/demo-login',
  '/auth/refresh',
  '/auth/logout',
];
const NO_REDIRECT_PATHS = [...NO_REFRESH_PATHS, '/auth/me'];

export async function apiFetch(path: string, init: RequestInit = {}, retry = true, invalidationRetry = 0): Promise<Response> {
  const requestGeneration = authRequestGeneration;
  // Requests started during a login/logout must not observe the cookies between
  // the old and new identity operations.
  if (authMutationCount > 0) await authMutationQueue;
  if (requestGeneration !== authRequestGeneration) {
    if (init.method?.toUpperCase() === 'GET' || !init.method) return apiFetch(path, init, retry);
    throw new Error('The signed-in account changed while this request was waiting. Retry the action.');
  }
  const normalizedPath = path.replace(/^(?:\/api-backend)+(\/|$)/, '$1');
  const url = `${API_BASE_URL}${normalizedPath}`;
  const isGet = (init.method?.toUpperCase() ?? 'GET') === 'GET';
  const cacheTtl = isGet && init.cache !== 'no-store' ? referenceCacheTtl(normalizedPath) : 0;
  const headers = new Headers(init.headers);
  const request: RequestInit = {
    ...init,
    credentials: 'include',
    headers,
  };
  const cacheKey = `${requestGeneration}\n${apiCacheScope}\n${url}\n${request.credentials ?? 'include'}\n${[...headers.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}:${value}`).join('\n')}`;
  const cacheGeneration = apiCacheGeneration;
  const cached = cacheTtl ? responseCache.get(cacheKey) : undefined;
  if (cached && cached.expiresAt > Date.now()) return cached.response.clone();
  if (cached) responseCache.delete(cacheKey);

  const res = isGet ? await fetchGetOnce(url, request) : await fetch(url, request);

  if (requestGeneration !== authRequestGeneration) {
    if (request.method?.toUpperCase() === 'GET' || !request.method) return apiFetch(path, init, retry);
    throw new Error('The signed-in account changed while this request was running. Retry the action.');
  }

  const isAuthEndpoint = NO_REFRESH_PATHS.some((prefix) => path.startsWith(prefix));
  if (res.status === 401 && !isAuthEndpoint) {
    const refreshOutcome = retry ? await refreshSession() : 'unavailable';
    if (refreshOutcome === 'refreshed') return apiFetch(path, init, false, invalidationRetry);
    // The refresh can finish after a login or account switch. In that case its
    // 401 belongs to the previous identity and must not clear the new cookies.
    if (refreshOutcome !== 'unauthorized' || requestGeneration !== authRequestGeneration) return res;
    const cleared = await clearAuthSession(requestGeneration);
    if (cleared && !NO_REDIRECT_PATHS.some((prefix) => path.startsWith(prefix))) redirectToLogin();
  }

  if (isGet && requestGeneration === authRequestGeneration && cacheGeneration !== apiCacheGeneration && invalidationRetry < 2 && !request.signal?.aborted) {
    // A GET that raced a successful mutation must not publish stale list state.
    // Re-read after the invalidation, with a small retry bound under continuous writes.
    return apiFetch(path, init, retry, invalidationRetry + 1);
  }

  if (cacheTtl && res.ok && requestGeneration === authRequestGeneration && cacheGeneration === apiCacheGeneration) {
    responseCache.set(cacheKey, { response: res.clone(), expiresAt: Date.now() + cacheTtl, path: normalizedPath.split('?', 1)[0] ?? normalizedPath, scope: apiCacheScope });
    while (responseCache.size > 100) responseCache.delete(responseCache.keys().next().value!);
  } else if (!isGet && res.ok) {
    invalidateReferenceCacheAfterMutation(normalizedPath);
    const mutationPath = normalizedPath.split('?', 1)[0] ?? normalizedPath;
    const setupRelevant = mutationPath.startsWith('/settings/organization')
      || mutationPath.startsWith('/settings/departments')
      || mutationPath.startsWith('/settings/roles')
      || mutationPath === '/employees' || mutationPath.startsWith('/employees/')
      || mutationPath.startsWith('/attendance/shifts')
      || mutationPath.startsWith('/payroll/')
      || mutationPath.startsWith('/leave/');
    if (setupRelevant && typeof window !== 'undefined') window.dispatchEvent(new Event('organization-setup-readiness-invalidated'));
  }

  return res;
}
