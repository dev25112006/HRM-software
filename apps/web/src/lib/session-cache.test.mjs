import test from 'node:test';
import assert from 'node:assert/strict';
import { readFreshSessionCache, SESSION_CACHE_TTL_MS } from './session-cache.ts';

test('a fresh session cache supports warm navigation until its short expiry', () => {
  const user = { id: 'user-a', organizationId: 'org-a', permissions: ['reports.view'] };
  const entry = { user, expiresAt: 10_000 + SESSION_CACHE_TTL_MS };
  assert.equal(readFreshSessionCache(entry, 10_000), user);
  assert.equal(readFreshSessionCache(entry, 10_000 + SESSION_CACHE_TTL_MS), null);
});

test('an empty session cache never supplies an identity', () => {
  assert.equal(readFreshSessionCache(null, 1), null);
});
