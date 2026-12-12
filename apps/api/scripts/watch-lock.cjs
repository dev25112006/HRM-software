const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const START_TIME_TOLERANCE_MS = 2_500;
// This is when this Node runtime first observed itself, not an OS process
// creation timestamp. It is sufficient for the lock owner's same-process
// identity; other PIDs still require OS inspection before lock recovery.
const RUNTIME_START_OBSERVED_AT_MS = Date.now() - Math.floor(process.uptime() * 1_000);

function getProcessInfo(pid) {
  if (pid === process.pid) {
    return {
      executablePath: process.execPath,
      commandLine: [process.execPath, ...process.argv.slice(1)].map((part) => `"${part}"`).join(' '),
      startTimeMs: RUNTIME_START_OBSERVED_AT_MS,
    };
  }
  if (process.platform === 'win32') {
    // Node's signal 0 check is a fast OS-level liveness probe and does not
    // enumerate processes or launch PowerShell. Access denied means alive but
    // uninspectable; only ESRCH proves that the PID is gone.
    try { process.kill(pid, 0); } catch (error) {
      if (error && error.code === 'ESRCH') return null;
      if (!error || error.code !== 'EPERM') throw error;
    }
    const command = [
      "$ErrorActionPreference = 'Stop'",
      `$p = Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId = ${pid}'`,
      'if ($null -ne $p) {',
      '  [pscustomobject]@{',
      '    executablePath = $p.ExecutablePath',
      '    commandLine = $p.CommandLine',
      '    startTimeMs = ([DateTimeOffset]$p.CreationDate.ToUniversalTime()).ToUnixTimeMilliseconds()',
      '  } | ConvertTo-Json -Compress',
      '}',
    ].join('\n');
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      encoding: 'utf8',
      timeout: 2_000,
      windowsHide: true,
    });
    if (result.error) {
      if (result.error.code === 'ETIMEDOUT' || result.error.code === 'EACCES' || result.error.code === 'EPERM') {
        throw new Error(`Process ${pid} is alive but cannot currently be inspected (${result.error.code}); preserving its lock.`);
      }
      throw new Error(`Could not inspect process ${pid}: ${result.error.message}`);
    }
    if (result.status !== 0) {
      // A PID can exit between the liveness probe and CIM query.
      try { process.kill(pid, 0); } catch (error) { if (error && error.code === 'ESRCH') return null; }
      throw new Error(`Process ${pid} is alive but Windows denied process inspection; preserving its lock.`);
    }
    if (!result.stdout.trim()) {
      try { process.kill(pid, 0); } catch (error) { if (error && error.code === 'ESRCH') return null; }
      throw new Error(`Process ${pid} is alive but Windows returned no process details; preserving its lock.`);
    }
    const info = JSON.parse(result.stdout);
    if (
      typeof info.executablePath !== 'string' ||
      typeof info.commandLine !== 'string' ||
      !Number.isFinite(info.startTimeMs)
    ) {
      throw new Error(`Process information for PID ${pid} was incomplete.`);
    }
    return info;
  }

  const result = spawnSync('ps', ['-p', String(pid), '-o', 'lstart=', '-o', 'args='], {
    encoding: 'utf8',
    timeout: 5_000,
  });
  if (result.error) throw new Error(`Could not inspect process ${pid}: ${result.error.message}`);
  if (result.status !== 0 || !result.stdout.trim()) return null;
  const match = result.stdout.trim().match(/^(\w{3}\s+\w{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.+)$/);
  if (!match) throw new Error(`Could not parse process information for PID ${pid}.`);
  const startTimeMs = Date.parse(match[1]);
  if (!Number.isFinite(startTimeMs)) throw new Error(`Could not determine the start time for PID ${pid}.`);
  const executable = match[2].match(/^"([^"]+)"|^(\S+)/);
  return {
    executablePath: executable?.[1] ?? executable?.[2] ?? '',
    commandLine: match[2],
    startTimeMs,
  };
}

function normalizePath(value) {
  const normalized = path.resolve(value).replace(/[\\/]+/g, path.sep);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function commandLineTargetsScript(commandLine, scriptPath) {
  if (typeof commandLine !== 'string') return false;
  const command = commandLine.replace(/\//g, '\\').toLowerCase();
  const fullPath = path.resolve(scriptPath).replace(/\//g, '\\').toLowerCase();
  if (command.includes(fullPath)) return true;
  return /(?:^|[\\/\s"'])dev-watch\.cjs(?:$|[\s"'])/i.test(commandLine);
}

function isValidLock(lock) {
  return lock !== null &&
    typeof lock === 'object' &&
    Number.isSafeInteger(lock.pid) &&
    lock.pid > 0 &&
    typeof lock.token === 'string' &&
    lock.token.length > 0;
}

function isSameLock(left, right) {
  return isValidLock(left) && isValidLock(right) && left.pid === right.pid && left.token === right.token;
}

function matchesCurrentWatcher(lock, info, { apiRoot, scriptPath, lockMtimeMs }) {
  if (!info) return false;
  if (!path.basename(info.executablePath).toLowerCase().startsWith('node')) return false;
  if (!commandLineTargetsScript(info.commandLine, scriptPath)) return false;

  if (lock.version !== 1) {
    return info.startTimeMs <= lockMtimeMs + START_TIME_TOLERANCE_MS;
  }

  if (
    typeof lock.apiRoot !== 'string' ||
    typeof lock.scriptPath !== 'string' ||
    typeof lock.executablePath !== 'string' ||
    typeof lock.commandLine !== 'string' ||
    !Number.isFinite(lock.startedAtMs) ||
    normalizePath(lock.apiRoot) !== normalizePath(apiRoot) ||
    normalizePath(lock.scriptPath) !== normalizePath(scriptPath)
  ) {
    return false;
  }

  const sameExecutable = process.platform === 'win32'
    ? normalizePath(info.executablePath) === normalizePath(lock.executablePath)
    : path.basename(info.executablePath) === path.basename(lock.executablePath);
  const sameCommandLine = process.platform === 'win32'
    ? info.commandLine === lock.commandLine
    : info.commandLine.trim() === lock.commandLine.trim();

  return sameExecutable &&
    sameCommandLine &&
    Math.abs(info.startTimeMs - lock.startedAtMs) <= START_TIME_TOLERANCE_MS;
}

function createWatchLock({ lockPath, apiRoot, scriptPath, pid = process.pid, getProcess = getProcessInfo }) {
  const token = randomUUID();
  let ownedLock;

  function readLock() {
    try {
      return JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    } catch (error) {
      if (error && error.code === 'ENOENT') return null;
      throw new Error(`The API watch lock at ${lockPath} cannot be validated; refusing to clear dist-dev.`);
    }
  }

  function writeOwnedLock() {
    const info = getProcess(pid);
    if (!info) throw new Error(`Could not verify the current API watcher process (PID ${pid}).`);
    if (!path.basename(info.executablePath).toLowerCase().startsWith('node') || !commandLineTargetsScript(info.commandLine, scriptPath)) {
      throw new Error(`Current process (PID ${pid}) is not running the expected API watcher script.`);
    }
    const owner = {
      version: 1,
      pid,
      token,
      startedAtMs: info.startTimeMs,
      apiRoot: path.resolve(apiRoot),
      scriptPath: path.resolve(scriptPath),
      executablePath: info.executablePath,
      commandLine: info.commandLine,
    };
    const descriptor = fs.openSync(lockPath, 'wx');
    try {
      fs.writeFileSync(descriptor, JSON.stringify(owner));
      ownedLock = owner;
    } finally {
      fs.closeSync(descriptor);
    }
  }

  function recoverStaleLock(existing) {
    let info;
    try {
      info = getProcess(existing.pid);
    } catch (error) {
      throw new Error(`Could not validate API watch lock ${lockPath} owner PID ${existing.pid}: ${error.message}; refusing to remove the lock. Confirm that PID is accessible, then retry; do not delete the lock while the owner may be running.`);
    }

    let lockMtimeMs;
    try {
      lockMtimeMs = fs.statSync(lockPath).mtimeMs;
    } catch (error) {
      if (error && error.code === 'ENOENT') return;
      throw error;
    }

    if (matchesCurrentWatcher(existing, info, { apiRoot, scriptPath, lockMtimeMs })) {
      throw new Error(`API watch already owns dist-dev (PID ${existing.pid}); lock ${lockPath} belongs to a live watcher. Refusing to start a second watcher; stop that watcher normally before retrying.`);
    }

    const staleLockPath = `${lockPath}.stale-${pid}-${token}`;
    try {
      fs.renameSync(lockPath, staleLockPath);
    } catch (error) {
      if (error && error.code === 'ENOENT') return;
      throw error;
    }

    let stale;
    try {
      stale = JSON.parse(fs.readFileSync(staleLockPath, 'utf8'));
    } catch {
      try {
        fs.linkSync(staleLockPath, lockPath);
      } catch (restoreError) {
        throw new Error(`The API watch lock changed during recovery; preserved the unverified lock at ${staleLockPath} (${restoreError.message}).`);
      }
      fs.unlinkSync(staleLockPath);
      throw new Error(`The API watch lock at ${lockPath} changed during recovery; refusing to clear dist-dev.`);
    }

    if (!isSameLock(stale, existing)) {
      try {
        fs.linkSync(staleLockPath, lockPath);
      } catch (error) {
        throw new Error(`The API watch lock changed during recovery; preserved the unverified lock at ${staleLockPath} (${error.message}).`);
      }
      fs.unlinkSync(staleLockPath);
      return;
    }
    fs.unlinkSync(staleLockPath);
  }

  function acquire() {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        writeOwnedLock();
        return;
      } catch (error) {
        if (!error || error.code !== 'EEXIST') throw error;
      }

      const existing = readLock();
      if (!isValidLock(existing)) {
        throw new Error(`An invalid API watch lock exists at ${lockPath}; refusing to clear dist-dev.`);
      }
      recoverStaleLock(existing);
    }
    throw new Error('Could not acquire the API watch lock after retrying.');
  }

  function release() {
    if (!ownedLock) return;
    try {
      const existing = readLock();
      if (isSameLock(existing, ownedLock)) fs.unlinkSync(lockPath);
    } catch (error) {
      process.stderr.write(`Could not safely release API watch lock ${lockPath}: ${error.message}\n`);
    } finally {
      ownedLock = undefined;
    }
  }

  return { acquire, release };
}

module.exports = { createWatchLock, getProcessInfo };
