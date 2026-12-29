const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error && error.code === 'ESRCH') return false;
    return true;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createPrismaGenerationLock({
  lockPath,
  pid = process.pid,
  token = randomUUID(),
  maxWaitMs = 60_000,
  pollIntervalMs = 250,
  isAlive = processIsAlive,
  wait = sleep,
}) {
  let ownedLock;

  function readLock() {
    try {
      const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      if (!lock || !Number.isSafeInteger(lock.pid) || lock.pid < 1 || typeof lock.token !== 'string' || !lock.token) {
        throw new Error('invalid lock shape');
      }
      return lock;
    } catch (error) {
      if (error && error.code === 'ENOENT') return null;
      throw new Error(`The Prisma generation lock at ${lockPath} cannot be validated; refusing concurrent generation.`);
    }
  }

  async function acquire() {
    const startedAt = Date.now();
    while (Date.now() - startedAt <= maxWaitMs) {
      let descriptor;
      try {
        descriptor = fs.openSync(lockPath, 'wx');
        const lock = { pid, token, startedAt: new Date().toISOString() };
        try {
          fs.writeFileSync(descriptor, JSON.stringify(lock));
          ownedLock = lock;
        } catch (error) {
          throw error;
        } finally {
          fs.closeSync(descriptor);
        }
        return;
      } catch (error) {
        if (descriptor !== undefined && !ownedLock) {
          try { fs.unlinkSync(lockPath); } catch { /* Preserve the original write error. */ }
        }
        if (!error || error.code !== 'EEXIST') throw error;
      }

      const existing = readLock();
      if (!existing) continue;
      if (isAlive(existing.pid)) {
        if (Date.now() - startedAt >= maxWaitMs) {
          throw new Error(`Prisma Client generation is still running under PID ${existing.pid} after ${maxWaitMs}ms; no second generator was started.`);
        }
        await wait(pollIntervalMs);
        continue;
      }

      const stalePath = `${lockPath}.stale-${pid}-${token}`;
      try {
        fs.renameSync(lockPath, stalePath);
      } catch (error) {
        if (error && error.code === 'ENOENT') continue;
        throw new Error(`Could not safely recover stale Prisma generation lock ${lockPath}: ${error.message}`);
      }
      try {
        const moved = JSON.parse(fs.readFileSync(stalePath, 'utf8'));
        if (moved.pid === existing.pid && moved.token === existing.token) fs.unlinkSync(stalePath);
        else if (!fs.existsSync(lockPath)) fs.renameSync(stalePath, lockPath);
        else fs.unlinkSync(stalePath);
      } catch (error) {
        if (fs.existsSync(stalePath) && !fs.existsSync(lockPath)) fs.renameSync(stalePath, lockPath);
        if (!error || error.code !== 'ENOENT') throw error;
      }
    }
    throw new Error(`Could not acquire the Prisma generation lock after waiting ${maxWaitMs}ms.`);
  }

  function release() {
    if (!ownedLock) return;
    try {
      const current = readLock();
      if (current?.pid === ownedLock.pid && current.token === ownedLock.token) fs.unlinkSync(lockPath);
    } catch { /* Leave an unverified lock untouched. */ }
    ownedLock = undefined;
  }

  return { acquire, release };
}

module.exports = { createPrismaGenerationLock };
