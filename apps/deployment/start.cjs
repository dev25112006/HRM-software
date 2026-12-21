'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const { childEnvironment } = require('./child-env.cjs');

const root = path.resolve(__dirname, '../..');
const node = process.execPath;
const port = Number(process.env.PORT || 10000);
const shutdownTimeoutMs = Number(process.env.SHUTDOWN_TIMEOUT_MS || 110_000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
if (!Number.isInteger(shutdownTimeoutMs) || shutdownTimeoutMs < 1) throw new Error('SHUTDOWN_TIMEOUT_MS must be a positive integer.');

const children = new Map();
let shuttingDown = false;
let exitCode = 0;
let shutdownTimer;

function start(name, args, cwd, extraEnv = {}) {
  const child = spawn(node, args, {
    cwd: path.join(root, cwd),
    env: childEnvironment(process.env, extraEnv),
    stdio: 'inherit',
  });
  children.set(name, child);
  child.once('error', (error) => {
    console.error(`[supervisor] ${name} could not start: ${error.message}`);
    fail(1);
  });
  child.once('exit', (code, signal) => {
    children.delete(name);
    if (!shuttingDown) {
      console.error(`[supervisor] ${name} exited unexpectedly (code=${code}, signal=${signal}).`);
      fail(code && code !== 0 ? code : 1);
    }
  });
  console.log(`[supervisor] started ${name} (pid=${child.pid}).`);
  return child;
}

function stopChildren(signal) {
  for (const child of children.values()) {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  }
}

function fail(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  exitCode = code;
  stopChildren('SIGTERM');
  shutdownTimer = setTimeout(() => stopChildren('SIGKILL'), shutdownTimeoutMs);
  shutdownTimer.unref();
  if (children.size === 0) finish();
}

function finish() {
  clearTimeout(shutdownTimer);
  process.exitCode = exitCode;
}

process.on('SIGTERM', () => fail(0));
process.on('SIGINT', () => fail(0));

start('api', ['dist/main.js'], 'apps/api', {
  PORT: '4000',
  API_PORT: '4000',
  // Keep the API reachable on the container network. The public web process
  // remains the only process bound to Render's externally routed PORT.
  API_HOST: '0.0.0.0',
});
start('web', [
  require.resolve('next/dist/bin/next', { paths: [path.join(root, 'apps/web')] }),
  'start', '-H', '0.0.0.0', '-p', String(port),
], 'apps/web', { PORT: String(port), HOSTNAME: '0.0.0.0' });

for (const child of children.values()) child.once('close', () => {
  if (shuttingDown && children.size === 0) finish();
});
