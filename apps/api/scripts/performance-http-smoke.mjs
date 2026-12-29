import { performance } from 'node:perf_hooks';

const baseUrl = new URL(process.env.PERF_API_URL || 'http://127.0.0.1:4000');
const allowedHosts = new Set(['127.0.0.1', 'localhost', '::1']);
if (baseUrl.protocol !== 'http:' || !allowedHosts.has(baseUrl.hostname) || baseUrl.username || baseUrl.password) {
  throw new Error('Performance API smoke only permits an unauthenticated-credential-free loopback HTTP base URL.');
}
const routes = (process.env.PERF_API_PATHS || '/health,/health/readiness').split(',').map((route) => route.trim()).filter((route) => route.startsWith('/') && !route.startsWith('//'));
const sampleCount = Math.max(3, Math.min(100, Number(process.env.PERF_SAMPLES || 20)));
const bearerToken = process.env.PERF_BEARER_TOKEN;
if (!Number.isInteger(sampleCount) || routes.length === 0) throw new Error('Invalid API performance smoke configuration.');

async function request(route) {
  const startedAt = performance.now();
  const response = await fetch(new URL(route, baseUrl), {
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
    headers: bearerToken ? { Authorization: `Bearer ${bearerToken}` } : undefined,
  });
  const body = await response.arrayBuffer();
  return { latencyMs: performance.now() - startedAt, status: response.status, responseBytes: body.byteLength };
}

const results = [];
for (const route of routes) {
  const statuses = {};
  let errors = 0;
  let attemptedRequests = 0;
  let cold = null;
  attemptedRequests += 1;
  try {
    cold = await request(route);
    statuses[cold.status] = (statuses[cold.status] ?? 0) + 1;
    if (cold.status >= 400) errors += 1;
  } catch { errors += 1; }
  attemptedRequests += 1;
  try {
    const warmup = await request(route);
    statuses[warmup.status] = (statuses[warmup.status] ?? 0) + 1;
    if (warmup.status >= 400) errors += 1;
  } catch { errors += 1; }
  const samples = [];
  for (let index = 0; index < sampleCount; index += 1) {
    attemptedRequests += 1;
    try {
      const sample = await request(route);
      statuses[sample.status] = (statuses[sample.status] ?? 0) + 1;
      if (sample.status >= 400) errors += 1;
      samples.push(sample.latencyMs);
    } catch { errors += 1; }
  }
  samples.sort((left, right) => left - right);
  const percentile = (value) => samples.length ? samples[Math.ceil(samples.length * value) - 1] : null;
  results.push({
    route,
    cold: cold ? { status: cold.status, latencyMs: Number(cold.latencyMs.toFixed(2)), responseBytes: cold.responseBytes } : null,
    warm: { requests: samples.length, medianMs: percentile(0.5) === null ? null : Number(percentile(0.5).toFixed(2)), p95Ms: percentile(0.95) === null ? null : Number(percentile(0.95).toFixed(2)) },
    statusCounts: statuses,
    errors,
    measuredRequests: attemptedRequests,
    measuredErrorRate: Number(((errors / attemptedRequests) * 100).toFixed(2)),
  });
}
process.stdout.write(`${JSON.stringify({ service: 'nest-api-loopback', baseUrl: baseUrl.origin, results, note: 'Uses an already-running local API. Request times include local network and server work. Query counts and SQL durations are not inferred from HTTP timings.' }, null, 2)}\n`);
if (results.some((result) => result.errors > 0 || Object.keys(result.statusCounts).some((status) => Number(status) >= 400))) process.exitCode = 1;
