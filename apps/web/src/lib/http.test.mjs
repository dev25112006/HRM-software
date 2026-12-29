import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { apiFetch, invalidateAuthRequests, refreshSession, resolveApiRequestPath, setApiCacheScope } from './http.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/lib/http') return nextResolve(new URL('./http.ts', import.meta.url).href, context);
    if (specifier === '@/lib/login-request') return nextResolve(new URL('./login-request.ts', import.meta.url).href, context);
    if (specifier === './session-cache' && context.parentURL?.endsWith('/auth.ts')) return nextResolve(new URL('./session-cache.ts', context.parentURL).href, context);
    return nextResolve(specifier, context);
  },
});

const { fetchMe, getCachedAuthUser, login, logout } = await import('./auth.ts');

test('private image API URLs strip the configured API base path exactly once', () => {
  assert.equal(resolveApiRequestPath('https://web.example.test/api-backend/settings/profile-photos/user-1', 'https://web.example.test/api-backend'), '/settings/profile-photos/user-1');
  assert.equal(resolveApiRequestPath('https://web.example.test/api-backend/settings/organization/logo?size=small', 'https://web.example.test/api-backend'), '/settings/organization/logo?size=small');
  assert.equal(resolveApiRequestPath('/settings/organization/logo', 'https://web.example.test/api-backend'), '/settings/organization/logo');
  assert.equal(resolveApiRequestPath('https://cdn.example.test/photo.jpg', 'https://web.example.test/api-backend'), null);
});

test('reference GET responses are reused within one authenticated scope', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  setApiCacheScope('user-a:org-a:org_admin:employees.view');
  globalThis.fetch = async () => { calls += 1; return Response.json([{ id: 'dept-a', name: 'Operations' }]); };
  try {
    const first = await apiFetch('/employees/departments');
    const second = await apiFetch('/employees/departments');
    assert.deepEqual(await first.json(), [{ id: 'dept-a', name: 'Operations' }]);
    assert.deepEqual(await second.json(), [{ id: 'dept-a', name: 'Operations' }]);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('reference cache is isolated by authenticated scope and bypassed for no-store requests', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([{ call: calls }]); };
  try {
    setApiCacheScope('user-a:org-a:org_admin:employees.view');
    await apiFetch('/employees/branches');
    setApiCacheScope('user-b:org-a:employee:employees.view');
    await apiFetch('/employees/branches');
    await apiFetch('/employees/branches', { cache: 'no-store' });
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('a successful mutation invalidates cached reference responses', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (_url, init) => {
    if (init?.method === 'POST') return new Response(null, { status: 204 });
    calls += 1;
    return Response.json([{ call: calls }]);
  };
  try {
    setApiCacheScope('user-a:org-a:org_admin:employees.view');
    await apiFetch('/employees/departments');
    await apiFetch('/employees/departments');
    await apiFetch('/employees/profile-options', { method: 'POST' });
    await apiFetch('/employees/departments');
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('department create and archive mutations refresh employee department filters', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (_url, init) => {
    if (init?.method && init.method !== 'GET') return new Response(null, { status: 204 });
    calls += 1;
    return Response.json([{ call: calls }]);
  };
  try {
    setApiCacheScope('user-a:org-a:org_admin:employees.view');
    await apiFetch('/employees/departments');
    await apiFetch('/employees/departments');
    await apiFetch('/settings/departments', { method: 'POST' });
    await apiFetch('/employees/departments');
    await apiFetch('/settings/departments/dep-1/archive', { method: 'PATCH' });
    await apiFetch('/employees/departments');
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('create, update and delete mutations all invalidate only after success', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let mutationStatus = 204;
  globalThis.fetch = async (_url, init) => {
    if (init?.method && init.method !== 'GET') return new Response(null, { status: mutationStatus });
    calls += 1;
    return Response.json([{ call: calls }]);
  };
  try {
    setApiCacheScope('user-a:org-a:org_admin:employees.view');
    await apiFetch('/employees/departments');
    mutationStatus = 409;
    await apiFetch('/employees/departments', { method: 'POST' });
    await apiFetch('/employees/departments');
    assert.equal(calls, 1, 'failed create keeps the valid reference response');
    for (const method of ['POST', 'PATCH', 'DELETE']) {
      mutationStatus = 204;
      await apiFetch('/employees/departments', { method });
      await apiFetch('/employees/departments');
    }
    assert.equal(calls, 4);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('successful mutations refresh dependent references and tenant switches never reuse another scope cache', async () => {
  const originalFetch = globalThis.fetch;
  const counts = new Map();
  globalThis.fetch = async (url, init) => {
    const path = endpoint(url);
    if (init?.method && init.method !== 'GET') return new Response(null, { status: 204 });
    counts.set(path, (counts.get(path) ?? 0) + 1);
    return Response.json({ path, call: counts.get(path) });
  };
  try {
    setApiCacheScope('user-a:org-a:org_admin');
    await apiFetch('/employees/departments');
    await apiFetch('/employees/designations');
    setApiCacheScope('user-b:org-b:org_admin');
    await apiFetch('/employees/departments');
    await apiFetch('/employees/designations');
    await apiFetch('/employees/departments/dep-1', { method: 'PATCH' });
    await apiFetch('/employees/departments');
    await apiFetch('/employees/designations');
    assert.equal(counts.get('/employees/departments'), 3, 'the current tenant sees fresh employee references');
    assert.equal(counts.get('/employees/designations'), 3, 'dependent employee references refresh together');
    setApiCacheScope('user-a:org-a:org_admin');
    await apiFetch('/employees/departments');
    await apiFetch('/employees/designations');
    assert.equal(counts.get('/employees/departments'), 4, 'switching back fetches for the newly authenticated scope');
    assert.equal(counts.get('/employees/designations'), 4, 'dependent reference data does not cross tenant scopes');
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('attendance shift mutation invalidates shift references without invalidating employee references', async () => {
  const originalFetch = globalThis.fetch;
  const counts = new Map();
  globalThis.fetch = async (url, init) => {
    const path = endpoint(url);
    if (init?.method && init.method !== 'GET') return new Response(null, { status: 204 });
    counts.set(path, (counts.get(path) ?? 0) + 1);
    return Response.json({ path, call: counts.get(path) });
  };
  try {
    setApiCacheScope('user-a:org-a:hr_manager');
    await apiFetch('/attendance/shifts');
    await apiFetch('/employees/departments');
    await apiFetch('/attendance/shifts/shift-1', { method: 'PATCH' });
    await apiFetch('/attendance/shifts');
    await apiFetch('/employees/departments');
    assert.equal(counts.get('/attendance/shifts'), 2);
    assert.equal(counts.get('/employees/departments'), 1);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('successful setup mutations notify readiness listeners once; failed mutations do not', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const events = [];
  globalThis.window = { dispatchEvent: (event) => { events.push(event.type); return true; } };
  let status = 409;
  globalThis.fetch = async () => new Response(null, { status });
  try {
    await apiFetch('/payroll/salary-structures', { method: 'POST' });
    assert.deepEqual(events, []);
    status = 201;
    await apiFetch('/payroll/salary-structures', { method: 'POST' });
    assert.deepEqual(events, ['organization-setup-readiness-invalidated']);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    invalidateAuthRequests();
  }
});

test('a reference GET started before a successful mutation is re-read before returning', async () => {
  const originalFetch = globalThis.fetch;
  const staleResponse = deferred();
  let getCalls = 0;
  globalThis.fetch = async (_url, init) => {
    if (init?.method === 'PATCH') return new Response(null, { status: 204 });
    getCalls += 1;
    if (getCalls === 1) return staleResponse.promise;
    return Response.json([{ id: 'fresh' }]);
  };
  try {
    setApiCacheScope('user-a:org-a:org_admin:employees.view');
    const oldRead = apiFetch('/employees/departments');
    await waitFor(() => getCalls === 1);
    await apiFetch('/employees/departments', { method: 'PATCH' });
    staleResponse.resolve(Response.json([{ id: 'stale' }]));
    assert.deepEqual(await (await oldRead).json(), [{ id: 'fresh' }]);
    assert.deepEqual(await (await apiFetch('/employees/departments')).json(), [{ id: 'fresh' }]);
    assert.equal(getCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('concurrent session checks share one /auth/me request', async () => {
  const originalFetch = globalThis.fetch;
  const meResponse = deferred();
  let meCalls = 0;
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    if (path.endsWith('/auth/logout')) return new Response(null, { status: 204 });
    if (path.endsWith('/auth/me')) {
      meCalls += 1;
      return meResponse.promise;
    }
    throw new Error(`Unexpected request ${path}`);
  };
  try {
    await logout();
    const first = fetchMe();
    const second = fetchMe();
    await waitFor(() => meCalls === 1);
    meResponse.resolve(new Response(JSON.stringify({
      user: { id: 'user-a', email: 'a@example.test', firstName: 'A', lastName: 'User' },
      organization: { id: 'org-a', name: 'A Org', slug: 'a-org' },
      role: 'org_admin', permissions: ['reports.view'],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const [firstUser, secondUser] = await Promise.all([first, second]);
    assert.equal(firstUser, secondUser);
    assert.equal(meCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('aborted report GETs do not cancel or poison a newer request for the same URL', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (_url, init) => {
    calls += 1;
    if (calls === 1) return await new Promise((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
    return Response.json({ result: 'fresh' });
  };
  const staleController = new AbortController();
  const latestController = new AbortController();
  try {
    const staleRequest = apiFetch('/reports/workforce?from=2026-12-01&to=2026-12-31', { signal: staleController.signal });
    await waitFor(() => calls === 1);
    staleController.abort();
    const latestRequest = apiFetch('/reports/workforce?from=2026-12-01&to=2026-12-31', { signal: latestController.signal });
    await assert.rejects(staleRequest, (cause) => cause?.name === 'AbortError');
    assert.deepEqual(await (await latestRequest).json(), { result: 'fresh' });
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('login does not cache the partial login response before authoritative plan modules load', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/auth/logout')) return new Response('{}', { status: 201 });
    if (path.endsWith('/auth/login')) return signedInResponse();
    if (path.endsWith('/auth/me')) return Response.json({
      user: { id: 'new.user@example.test', email: 'new.user@example.test', firstName: 'New', lastName: 'User' },
      organization: { id: 'org-new', name: 'New Org', slug: 'new-org' },
      role: 'org_admin',
      permissions: ['employees.view', 'attendance.view'],
      planModules: ['employees', 'attendance', 'leave', 'payroll'],
      subscriptionPlanKey: 'enterprise',
      subscriptionStatus: 'ACTIVE',
      subscriptionAccessRestricted: false,
    });
    throw new Error(`Unexpected request ${path}`);
  };

  try {
    const partialLoginUser = await login('new.user@example.test', 'password');
    assert.equal(partialLoginUser.planModules, null);
    assert.equal(getCachedAuthUser(), null);
    const authenticatedUser = await fetchMe();
    assert.deepEqual(authenticatedUser.planModules, ['employees', 'attendance', 'leave', 'payroll']);
    assert.equal(authenticatedUser.subscriptionPlanKey, 'enterprise');
    assert.equal(getCachedAuthUser(), authenticatedUser);
    assert.equal(calls.filter((path) => path.endsWith('/auth/me')).length, 1);
    assert.deepEqual(calls, ['/auth/login', '/auth/me'], 'a valid first submit does not depend on a logout request');
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('a failed first login clears cached identity and exposes only a safe credential error', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/auth/me')) return Response.json({
      user: { id: 'old-user', email: 'old@example.test', firstName: 'Old', lastName: 'User' },
      organization: { id: 'old-org', name: 'Old Org', slug: 'old-org' },
      role: 'employee', permissions: [],
    });
    if (path.endsWith('/auth/login')) return Response.json({ message: 'Invalid credentials' }, { status: 401 });
    throw new Error(`Unexpected request ${path}`);
  };

  try {
    await fetchMe();
    await assert.rejects(login('new.user@example.test', 'wrong-password'), /Invalid email or password/);
    assert.equal(getCachedAuthUser(), null);
    assert.deepEqual(calls, ['/auth/login']);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function signedInResponse(email = 'new.user@example.test') {
  return Response.json({
    user: { id: email, email, firstName: 'New', lastName: 'User' },
    organization: { id: 'org-new', name: 'New Org', slug: 'new-org' },
    role: 'org_admin',
    permissions: [],
  });
}

function endpoint(url) {
  return new URL(String(url)).pathname;
}

async function waitFor(predicate) {
  for (let i = 0; i < 50; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Timed out waiting for the expected auth request');
}

test('a stale organization-admin 401 cannot clear the account that logs in before refresh finishes', async () => {
  const originalFetch = globalThis.fetch;
  const refreshResponse = deferred();
  const calls = [];
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/organization-admin/resource')) return new Response('{}', { status: 401 });
    if (path.endsWith('/auth/refresh')) return refreshResponse.promise;
    if (path.endsWith('/auth/logout')) return new Response('{}', { status: 201 });
    if (path.endsWith('/auth/login')) return signedInResponse();
    throw new Error(`Unexpected request ${path}`);
  };

  try {
    const adminRequest = apiFetch('/organization-admin/resource');
    await waitFor(() => calls.includes('/auth/refresh'));
    const newLogin = login('new.user@example.test', 'password');
    refreshResponse.resolve(new Response('{}', { status: 401 }));
    const [response, user] = await Promise.all([adminRequest, newLogin]);

    assert.equal(response.status, 401);
    assert.equal(user.email, 'new.user@example.test');
    assert.equal(calls.filter((path) => path.endsWith('/auth/logout')).length, 0);
    assert.ok(calls.indexOf('/auth/login') > calls.indexOf('/auth/refresh'));
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('an old failed refresh cannot log out a newer login', async () => {
  const originalFetch = globalThis.fetch;
  const refreshResponse = deferred();
  const calls = [];
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/auth/refresh')) return refreshResponse.promise;
    if (path.endsWith('/auth/logout')) return new Response('{}', { status: 201 });
    if (path.endsWith('/auth/login')) return signedInResponse();
    throw new Error(`Unexpected request ${path}`);
  };

  try {
    const oldRefresh = refreshSession();
    await waitFor(() => calls.includes('/auth/refresh'));
    const newLogin = login('new.user@example.test', 'password');
    refreshResponse.resolve(new Response('{}', { status: 401 }));
    assert.equal(await oldRefresh, 'superseded');
    assert.equal((await newLogin).email, 'new.user@example.test');
    assert.equal(calls.filter((path) => path.endsWith('/auth/logout')).length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('refresh HTTP 500 preserves the session and does not send logout', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/auth/refresh')) return new Response('{}', { status: 500 });
    return new Response('{}', { status: 401 });
  };

  try {
    const response = await apiFetch('/protected-resource');
    assert.equal(response.status, 401);
    assert.equal(calls.filter((path) => path.endsWith('/auth/logout')).length, 0);
    assert.equal(calls.filter((path) => path.endsWith('/auth/refresh')).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('refresh network failure preserves the session and does not send logout', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/auth/refresh')) throw new TypeError('network unavailable');
    return new Response('{}', { status: 401 });
  };

  try {
    const response = await apiFetch('/protected-resource');
    assert.equal(response.status, 401);
    assert.equal(calls.filter((path) => path.endsWith('/auth/logout')).length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('a refresh abort without an identity change is classified as unavailable', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (endpoint(url).endsWith('/auth/refresh')) throw new DOMException('Request timed out', 'AbortError');
    return new Response('{}', { status: 401 });
  };

  try {
    assert.equal(await refreshSession(), 'unavailable');
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('refresh abort caused by an identity switch is superseded and cannot clear the new session', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/auth/refresh')) {
      return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    }
    if (path.endsWith('/auth/logout')) return new Response('{}', { status: 201 });
    if (path.endsWith('/auth/login')) return signedInResponse();
    throw new Error(`Unexpected request ${path}`);
  };

  try {
    const oldRefresh = refreshSession();
    await waitFor(() => calls.includes('/auth/refresh'));
    const newLogin = login('new.user@example.test', 'password');
    assert.equal(await oldRefresh, 'superseded');
    assert.equal((await newLogin).email, 'new.user@example.test');
    assert.equal(calls.filter((path) => path.endsWith('/auth/logout')).length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('a definitive refresh 401 triggers exactly one cleanup logout', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/auth/refresh')) return new Response('{}', { status: 401 });
    if (path.endsWith('/auth/logout')) return new Response('{}', { status: 201 });
    return new Response('{}', { status: 401 });
  };

  try {
    const response = await apiFetch('/protected-resource');
    assert.equal(response.status, 401);
    assert.equal(calls.filter((path) => path.endsWith('/auth/refresh')).length, 1);
    assert.equal(calls.filter((path) => path.endsWith('/auth/logout')).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('an old logout response completes before a newer login can issue its cookie', async () => {
  const originalFetch = globalThis.fetch;
  const oldLogoutResponse = deferred();
  const calls = [];
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/auth/logout') && calls.filter((p) => p.endsWith('/auth/logout')).length === 1) return oldLogoutResponse.promise;
    if (path.endsWith('/auth/logout')) return new Response('{}', { status: 201 });
    if (path.endsWith('/auth/login')) return signedInResponse();
    throw new Error(`Unexpected request ${path}`);
  };

  try {
    const oldLogout = logout();
    await waitFor(() => calls.includes('/auth/logout'));
    const newLogin = login('new.user@example.test', 'password');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(calls.includes('/auth/login'), false);
    oldLogoutResponse.resolve(new Response('{}', { status: 201 }));

    await oldLogout;
    assert.equal((await newLogin).email, 'new.user@example.test');
    assert.ok(calls.indexOf('/auth/login') > calls.lastIndexOf('/auth/logout'));
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('concurrent 401 responses share refresh and issue only one session cleanup', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/auth/refresh')) return new Response('{}', { status: 401 });
    if (path.endsWith('/auth/logout')) return new Response('{}', { status: 201 });
    return new Response('{}', { status: 401 });
  };

  try {
    const responses = await Promise.all([apiFetch('/first'), apiFetch('/second')]);
    assert.deepEqual(responses.map((response) => response.status), [401, 401]);
    assert.equal(calls.filter((path) => path.endsWith('/auth/refresh')).length, 1);
    assert.equal(calls.filter((path) => path.endsWith('/auth/logout')).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('a normal refresh retries the original request once', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  let resourceCalls = 0;
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/auth/refresh')) return new Response('{}', { status: 200 });
    if (path.endsWith('/resource')) {
      resourceCalls += 1;
      return resourceCalls === 1 ? new Response('{}', { status: 401 }) : new Response('ok', { status: 200 });
    }
    throw new Error(`Unexpected request ${path}`);
  };

  try {
    const response = await apiFetch('/resource');
    assert.equal(response.status, 200);
    assert.deepEqual(calls, ['/resource', '/auth/refresh', '/resource']);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('normal logout followed by login leaves the login as the last cookie operation', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    calls.push(path);
    if (path.endsWith('/auth/logout')) return new Response('{}', { status: 201 });
    if (path.endsWith('/auth/login')) return signedInResponse();
    throw new Error(`Unexpected request ${path}`);
  };

  try {
    await logout();
    const user = await login('new.user@example.test', 'password');
    assert.equal(user.email, 'new.user@example.test');
    assert.ok(calls.lastIndexOf('/auth/login') > calls.lastIndexOf('/auth/logout'));
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('a GET completing after account switching retries under the new identity', async () => {
  const originalFetch = globalThis.fetch;
  const oldResponse = deferred();
  let meCalls = 0;
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    if (path.endsWith('/auth/me')) {
      meCalls += 1;
      return meCalls === 1 ? oldResponse.promise : Response.json({ identity: 'new' });
    }
    if (path.endsWith('/auth/logout')) return new Response('{}', { status: 201 });
    if (path.endsWith('/auth/login')) return signedInResponse();
    throw new Error(`Unexpected request ${path}`);
  };

  try {
    const oldRequest = apiFetch('/auth/me');
    await waitFor(() => meCalls === 1);
    await login('new.user@example.test', 'password');
    oldResponse.resolve(Response.json({ identity: 'old' }));
    assert.deepEqual(await (await oldRequest).json(), { identity: 'new' });
    assert.equal(meCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('a non-GET request completing after account switching is rejected as stale', async () => {
  const originalFetch = globalThis.fetch;
  const oldResponse = deferred();
  let resourceStarted = false;
  globalThis.fetch = async (url) => {
    const path = endpoint(url);
    if (path.endsWith('/resource')) {
      resourceStarted = true;
      return oldResponse.promise;
    }
    if (path.endsWith('/auth/logout')) return new Response('{}', { status: 201 });
    if (path.endsWith('/auth/login')) return signedInResponse();
    throw new Error(`Unexpected request ${path}`);
  };

  try {
    const oldRequest = apiFetch('/resource', { method: 'POST', body: '{}' });
    await waitFor(() => resourceStarted);
    await login('new.user@example.test', 'password');
    oldResponse.resolve(new Response('done', { status: 200 }));
    await assert.rejects(oldRequest, /account changed while this request was running/);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});

test('a GET from the prior identity is neither reused nor returned after generation changes', async () => {
  const originalFetch = globalThis.fetch;
  const oldResponse = deferred();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return calls === 1 ? oldResponse.promise : new Response('new identity');
  };

  try {
    const oldRequest = apiFetch('/auth/me');
    invalidateAuthRequests();
    const newRequest = apiFetch('/auth/me');
    await waitFor(() => calls === 2);
    oldResponse.resolve(new Response('old identity'));
    assert.equal(await (await oldRequest).text(), 'new identity');
    assert.equal(await (await newRequest).text(), 'new identity');
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAuthRequests();
  }
});
