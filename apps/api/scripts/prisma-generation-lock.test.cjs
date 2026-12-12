const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { afterEach, test } = require('node:test');
const { createPrismaGenerationLock } = require('./prisma-generation-lock.cjs');

const tempDirectories = [];

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hrm-prisma-generation-lock-'));
  tempDirectories.push(directory);
  return path.join(directory, '.prisma-generate.lock');
}

test('a second generator waits for the owner and acquires only after it releases', async () => {
  const lockPath = fixture();
  const first = createPrismaGenerationLock({ lockPath, pid: 1001, token: 'first', isAlive: () => true });
  const second = createPrismaGenerationLock({
    lockPath,
    pid: 1002,
    token: 'second',
    maxWaitMs: 100,
    pollIntervalMs: 1,
    isAlive: (pid) => pid === 1001 && fs.existsSync(lockPath),
    wait: async () => first.release(),
  });

  await first.acquire();
  await second.acquire();
  assert.equal(JSON.parse(fs.readFileSync(lockPath, 'utf8')).pid, 1002);
  second.release();
  assert.equal(fs.existsSync(lockPath), false);
});

test('a live owner timing out leaves its lock intact and does not start a second writer', async () => {
  const lockPath = fixture();
  const first = createPrismaGenerationLock({ lockPath, pid: 2001, token: 'active' });
  await first.acquire();

  const second = createPrismaGenerationLock({
    lockPath,
    pid: 2002,
    token: 'second',
    maxWaitMs: 3,
    pollIntervalMs: 1,
    isAlive: () => true,
    wait: async () => undefined,
  });
  await assert.rejects(second.acquire(), /still running under PID 2001/);
  assert.equal(JSON.parse(fs.readFileSync(lockPath, 'utf8')).token, 'active');
  first.release();
});

test('a dead owner lock is recovered without touching another lock', async () => {
  const lockPath = fixture();
  fs.writeFileSync(lockPath, JSON.stringify({ pid: 3001, token: 'stale' }));
  const lock = createPrismaGenerationLock({ lockPath, pid: 3002, token: 'current', isAlive: () => false });

  await lock.acquire();
  assert.equal(JSON.parse(fs.readFileSync(lockPath, 'utf8')).token, 'current');
  lock.release();
  assert.equal(fs.existsSync(lockPath), false);
});

test('a malformed lock fails closed', async () => {
  const lockPath = fixture();
  fs.writeFileSync(lockPath, '{invalid');
  const lock = createPrismaGenerationLock({ lockPath, pid: 4001 });
  await assert.rejects(lock.acquire(), /cannot be validated/);
  assert.equal(fs.readFileSync(lockPath, 'utf8'), '{invalid');
});
