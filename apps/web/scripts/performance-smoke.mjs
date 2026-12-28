import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nextCli = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const port = Number(process.env.PERF_SMOKE_PORT || 31789);
const child = spawn(process.execPath, [nextCli, 'start', '-p', String(port)], { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
const startedAt = performance.now();

const startup = new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error(`Next.js did not report ready within 90 seconds. Output: ${output.slice(-2000)}`)), 90_000);
  const onOutput = (chunk) => {
    output += chunk.toString();
    if (/ready in/i.test(output)) {
      clearTimeout(timeout);
      resolve();
    }
  };
  child.stdout.on('data', onOutput);
  child.stderr.on('data', onOutput);
  child.once('error', (error) => { clearTimeout(timeout); reject(error); });
  child.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Next.js exited before ready (${code}). Output: ${output.slice(-2000)}`)); });
});

try {
  await startup;
  const startupMs = performance.now() - startedAt;
  const samples = [];
  let responseBytes = 0;
  for (let index = 0; index < 11; index += 1) {
    const requestStartedAt = performance.now();
    const response = await fetch(`http://127.0.0.1:${port}/`, { cache: 'no-store' });
    const body = await response.arrayBuffer();
    if (!response.ok) throw new Error(`Root route returned HTTP ${response.status}`);
    if (index > 0) samples.push(performance.now() - requestStartedAt);
    responseBytes = body.byteLength;
  }
  samples.sort((left, right) => left - right);
  const medianMs = samples[Math.floor(samples.length / 2)];
  const p95Ms = samples[Math.ceil(samples.length * 0.95) - 1];
  process.stdout.write(`${JSON.stringify({ service: 'next-production-local', readyMs: Math.round(startupMs * 100) / 100, route: '/', requests: samples.length, medianMs: Math.round(medianMs * 100) / 100, p95Ms: Math.round(p95Ms * 100) / 100, responseBytes, note: 'Local production build and loopback only; excludes API and database.' }, null, 2)}\n`);
} finally {
  child.kill();
}
