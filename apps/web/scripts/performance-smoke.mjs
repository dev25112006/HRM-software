import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nextCli = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const port = Number(process.env.PERF_SMOKE_PORT || 31789);
const samplesPerRoute = Math.max(3, Math.min(100, Number(process.env.PERF_SAMPLES || 20)));
const routes = (process.env.PERF_PATHS || '/,/dashboard,/employee/dashboard,/employees,/attendance,/payroll')
  .split(',').map((route) => route.trim()).filter((route) => route.startsWith('/') && !route.startsWith('//'));
if (!Number.isInteger(port) || port < 1 || port > 65535 || routes.length === 0) throw new Error('Invalid local performance smoke configuration.');

const child = spawn(process.execPath, [nextCli, 'start', '-H', '127.0.0.1', '-p', String(port)], { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
const startedAt = performance.now();
const startup = new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error(`Next.js did not report ready within 90 seconds. Output: ${output.slice(-2000)}`)), 90_000);
  const onOutput = (chunk) => {
    output += chunk.toString();
    if (/ready in/i.test(output)) { clearTimeout(timeout); resolve(); }
  };
  child.stdout.on('data', onOutput);
  child.stderr.on('data', onOutput);
  child.once('error', (error) => { clearTimeout(timeout); reject(error); });
  child.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Next.js exited before ready (${code}). Output: ${output.slice(-2000)}`)); });
});

async function request(route) {
  const requestStartedAt = performance.now();
  const response = await fetch(`http://127.0.0.1:${port}${route}`, { cache: 'no-store' });
  const body = await response.arrayBuffer();
  return { durationMs: performance.now() - requestStartedAt, responseBytes: body.byteLength, status: response.status };
}

try {
  await startup;
  const readyMs = performance.now() - startedAt;
  const results = [];
  for (const route of routes) {
    let cold;
    try { cold = await request(route); }
    catch { results.push({ route, cold: null, warm: null, requests: 0, errors: 1 }); continue; }
    let warmupErrors = 0;
    try { const warmup = await request(route); if (warmup.status >= 400) warmupErrors = 1; } catch { warmupErrors = 1; }
    const samples = [];
    let errors = (cold.status >= 400 ? 1 : 0) + warmupErrors;
    for (let index = 0; index < samplesPerRoute; index += 1) {
      try {
        const result = await request(route);
        if (result.status >= 400) errors += 1;
        samples.push(result);
      } catch { errors += 1; }
    }
    const latencies = samples.map((sample) => sample.durationMs).sort((left, right) => left - right);
    const percentile = (value) => latencies.length ? latencies[Math.ceil(latencies.length * value) - 1] : null;
    results.push({
      route,
      cold: { status: cold.status, latencyMs: Math.round(cold.durationMs * 100) / 100, responseBytes: cold.responseBytes },
      warm: { requests: samples.length, medianMs: percentile(0.5) === null ? null : Math.round(percentile(0.5) * 100) / 100, p95Ms: percentile(0.95) === null ? null : Math.round(percentile(0.95) * 100) / 100 },
      requests: samples.length + 2,
      errors,
      errorRate: Number(((errors / (samples.length + 2)) * 100).toFixed(2)),
    });
  }
  process.stdout.write(`${JSON.stringify({ service: 'next-production-local', readyMs: Math.round(readyMs * 100) / 100, routes: results, note: 'Loopback production build only. Route responses measure Next.js page shells; authenticated client API and database loading are excluded.' }, null, 2)}\n`);
  if (results.some((result) => result.errors > 0)) process.exitCode = 1;
} finally {
  child.kill();
}
