const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { afterEach, test } = require('node:test');
const { createWatchLock, getProcessInfo } = require('./watch-lock.cjs');

const tempDirectories = [];

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hrm-api-watch-lock-'));
  tempDirectories.push(directory);
  const apiRoot = path.join(directory, 'apps', 'api');
  fs.mkdirSync(apiRoot, { recursive: true });
  return {
    apiRoot,
    lockPath: path.join(apiRoot, '.dist-dev.watch.lock'),
    scriptPath: path.join(apiRoot, 'scripts', 'dev-watch.cjs'),
  };
}

function watcherInfo(pid, startTimeMs = 1_000_000) {
  return {
    executablePath: process.execPath,
    commandLine: `"${process.execPath}" ${path.join('C:\\hrm', 'apps', 'api', 'scripts', 'dev-watch.cjs')}`,
    startTimeMs,
    pid,
  };
}

test('recovers a legacy lock when its PID was reused by an unrelated process', () => {
  const paths = fixture();
  const lockMtime = 1_000_000;
  fs.writeFileSync(paths.lockPath, JSON.stringify({ pid: 42356, token: 'legacy-token' }));
  fs.utimesSync(paths.lockPath, new Date(lockMtime), new Date(lockMtime));

  const currentInfo = watcherInfo(1001, 2_000_000);
  const lock = createWatchLock({
    ...paths,
    pid: 1001,
    getProcess(pid) {
      if (pid === 1001) return currentInfo;
      return {
        executablePath: 'C:\\Windows\\System32\\WidgetBoard.exe',
        commandLine: '"C:\\Windows\\System32\\WidgetBoard.exe"',
        startTimeMs: lockMtime + 60_000,
      };
    },
  });

  lock.acquire();
  const acquired = JSON.parse(fs.readFileSync(paths.lockPath, 'utf8'));
  assert.equal(acquired.version, 1);
  assert.equal(acquired.pid, 1001);
  lock.release();
  assert.equal(fs.existsSync(paths.lockPath), false);
});

test('rejects a matching active watcher without changing its lock', () => {
  const paths = fixture();
  const info = watcherInfo(2002, 1_000_000);
  const activeLock = {
    version: 1,
    pid: 2002,
    token: 'active-token',
    startedAtMs: info.startTimeMs,
    apiRoot: paths.apiRoot,
    scriptPath: paths.scriptPath,
    executablePath: info.executablePath,
    commandLine: info.commandLine,
  };
  fs.writeFileSync(paths.lockPath, JSON.stringify(activeLock));
  const original = fs.readFileSync(paths.lockPath, 'utf8');

  const lock = createWatchLock({
    ...paths,
    pid: 3003,
    getProcess(pid) {
      return pid === 3003 ? watcherInfo(3003, 2_000_000) : info;
    },
  });

  assert.throws(() => lock.acquire(), /already owns dist-dev \(PID 2002\)/);
  assert.equal(fs.readFileSync(paths.lockPath, 'utf8'), original);
});

test('does not release a lock after ownership changed', () => {
  const paths = fixture();
  const info = watcherInfo(4004, 1_000_000);
  const lock = createWatchLock({ ...paths, pid: 4004, getProcess: () => info });
  lock.acquire();

  fs.writeFileSync(paths.lockPath, JSON.stringify({ version: 1, pid: 5005, token: 'replacement' }));
  lock.release();

  assert.equal(JSON.parse(fs.readFileSync(paths.lockPath, 'utf8')).token, 'replacement');
});

test('refuses to recover an unreadable lock', () => {
  const paths = fixture();
  fs.writeFileSync(paths.lockPath, '{invalid');
  const lock = createWatchLock({
    ...paths,
    pid: 6006,
    getProcess: () => watcherInfo(6006, 2_000_000),
  });

  assert.throws(() => lock.acquire(), /cannot be validated/);
  assert.equal(fs.readFileSync(paths.lockPath, 'utf8'), '{invalid');
});

test('current runtime metadata is generated without external process inspection', () => {
  const info = getProcessInfo(process.pid);
  assert.equal(info.executablePath, process.execPath);
  assert.match(info.commandLine, /watch-lock\.test\.cjs/);
  assert.ok(Number.isFinite(info.startTimeMs));
});

test('missing lock is acquired atomically and released by its owner', () => {
  const paths = fixture();
  const lock = createWatchLock({ ...paths, pid: 7001, getProcess: () => watcherInfo(7001) });
  lock.acquire();
  assert.equal(JSON.parse(fs.readFileSync(paths.lockPath, 'utf8')).pid, 7001);
  lock.release();
  assert.equal(fs.existsSync(paths.lockPath), false);
});

test('inspection timeout preserves an existing lock', () => {
  const paths = fixture();
  const owner = { pid: 7002, token: 'timeout-owner' };
  fs.writeFileSync(paths.lockPath, JSON.stringify(owner));
  const lock = createWatchLock({ ...paths, pid: 7003, getProcess(pid) {
    if (pid === 7003) return watcherInfo(pid, 2_000_000);
    throw new Error('ETIMEDOUT');
  } });
  assert.throws(() => lock.acquire(), /ETIMEDOUT.*refusing to remove the lock/);
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.lockPath, 'utf8')), owner);
});

test('stale PID is recovered, while a reused PID running unrelated code is not mistaken for this watcher', () => {
  const paths = fixture();
  const stale = { version: 1, pid: 7004, token: 'stale-token', startedAtMs: 1, apiRoot: paths.apiRoot, scriptPath: paths.scriptPath, executablePath: process.execPath, commandLine: 'old dev-watch.cjs' };
  fs.writeFileSync(paths.lockPath, JSON.stringify(stale));
  const lock = createWatchLock({ ...paths, pid: 7005, getProcess(pid) {
    return pid === 7005 ? watcherInfo(pid, 2_000_000) : { executablePath: 'C:\\Windows\\System32\\other.exe', commandLine: 'other.exe', startTimeMs: 3_000_000 };
  } });
  lock.acquire();
  assert.equal(JSON.parse(fs.readFileSync(paths.lockPath, 'utf8')).pid, 7005);
  lock.release();
});

test('two concurrent acquisition attempts cannot both own the lock', () => {
  const paths = fixture();
  const info = watcherInfo(7006);
  const make = () => createWatchLock({ ...paths, pid: 7006, getProcess: () => info });
  const first = make();
  const second = make();
  first.acquire();
  const before = fs.readFileSync(paths.lockPath, 'utf8');
  assert.throws(() => second.acquire(), /already owns dist-dev/);
  assert.equal(fs.readFileSync(paths.lockPath, 'utf8'), before);
  first.release();
  assert.equal(fs.existsSync(paths.lockPath), false);
});
