import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(apiRoot, 'dist', 'main.js');
const databaseValue = process.env.DATABASE_URL;
if (!databaseValue) throw new Error('Set DATABASE_URL to a disposable, already-migrated local benchmark database.');
const databaseUrl = new URL(databaseValue);
const localHosts = new Set(['127.0.0.1', 'localhost', '::1']);
const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\//, ''));
if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol) || !localHosts.has(databaseUrl.hostname) || !/^hrm_perf(?:_|$)/i.test(databaseName)) {
  throw new Error('Startup smoke refused: DATABASE_URL must target localhost and a database named hrm_perf or hrm_perf_*. No migrations are run.');
}

const port = Number(process.env.PERF_API_PORT || 43191);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PERF_API_PORT must be a valid TCP port.');
const env = { ...process.env, NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: String(port), PORT: String(port), DATABASE_CONNECT_MAX_ATTEMPTS: '1', JWT_SECRET: process.env.JWT_SECRET || randomBytes(48).toString('hex'), CORS_ORIGIN: `http://127.0.0.1:${port}` };
delete env.DEPLOYMENT_ENV;
const startedAt = performance.now();
const child = spawn(process.execPath, [entry], { cwd: apiRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
let settled = false;
let output = '';
const result = await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => { child.kill(); reject(new Error('NestJS did not reach its local listen event within 90 seconds.')); }, 90_000);
  const onOutput = (chunk) => {
    output += chunk.toString();
    for (const line of output.split(/\r?\n/)) {
      try {
        const event = JSON.parse(line);
        if (!settled && event.event === 'api.bootstrap.listen_completed') {
          settled = true;
          clearTimeout(timeout);
          resolve({ readyMs: Number((performance.now() - startedAt).toFixed(2)), event });
        }
      } catch { /* Ignore non-JSON startup lines. */ }
    }
    output = output.slice(-20_000);
  };
  child.stdout.on('data', onOutput);
  child.stderr.on('data', onOutput);
  child.once('error', (error) => { clearTimeout(timeout); reject(new Error(`NestJS process could not start (${error.code || 'unknown'}).`)); });
  child.once('exit', (code) => {
    clearTimeout(timeout);
    if (!settled) reject(new Error(`NestJS exited before listening (exit ${code ?? 'unknown'}); startup timing was not recorded.`));
  });
});

try {
  const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5_000) });
  process.stdout.write(`${JSON.stringify({ service: 'nest-api-local', databaseHost: databaseUrl.hostname, databaseName, listenReadyMs: result.readyMs, firstHealthRequestStatus: response.status, note: 'Local process and local database only; no migrations run. Database connect time is included. Render wake-up and remote network latency are excluded.' }, null, 2)}\n`);
  if (!response.ok) process.exitCode = 1;
} finally {
  child.kill();
}
