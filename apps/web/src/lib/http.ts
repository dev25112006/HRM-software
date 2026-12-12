export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') ?? 'http://localhost:4000';

export function resolveAvatarUrl(reference: string | null | undefined, userId?: string | null): string | undefined {
  if (!reference) return undefined;
  if (reference.startsWith('profile-photo:') && userId) return `${API_BASE_URL}/settings/profile-photos/${encodeURIComponent(userId)}`;
  return reference;
}

let refreshPromise: Promise<boolean> | null = null;
let redirectingToLogin = false;
const inFlightGets = new Map<string, Promise<Response>>();

async function fetchGetOnce(url: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  const headerKey = [...headers.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([key, value]) => `${key}:${value}`).join('\n');
  const key = `${url}\n${init.credentials ?? 'include'}\n${init.cache ?? ''}\n${headerKey}`;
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

export async function refreshSession(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
        });
        return res.ok;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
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

export async function apiFetch(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const url = `${API_BASE_URL}${path}`;
  const request: RequestInit = {
    ...init,
    credentials: 'include',
    headers: {
      ...(init.headers ?? {}),
    },
  };
  const res = request.method?.toUpperCase() === 'GET' || !request.method
    ? await fetchGetOnce(url, request)
    : await fetch(url, request);

  const isAuthEndpoint = NO_REFRESH_PATHS.some((prefix) => path.startsWith(prefix));
  if (res.status === 401 && !isAuthEndpoint && retry) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return apiFetch(path, init, false);
    }
    if (!NO_REDIRECT_PATHS.some((prefix) => path.startsWith(prefix))) {
      redirectToLogin();
    }
  }

  return res;
}
