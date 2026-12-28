# Performance profile — 2026-12-28

## Scope and method

Measurements were collected locally from the production Next.js build and a deterministic Prisma call-count test. No production/staging service was contacted and no database in `.env` was queried. Loopback page timings exclude API and database work. Mocked Prisma counts measure query shape, not database execution time.

Repeat the local frontend measurements after `pnpm --filter @hrm/web build` (with the required `API_INTERNAL_URL` and `NEXT_PUBLIC_URL` build origins set):

```powershell
cd apps/web
$env:API_INTERNAL_URL = 'http://127.0.0.1:3001'
$env:NEXT_PUBLIC_URL = 'https://hrm-build.invalid'
node scripts/performance-smoke.mjs
node scripts/bundle-size-report.mjs
```

Repeat the query-count regression with:

```powershell
pnpm --filter @hrm/api test -- --runInBand src/payroll/payroll.service.spec.ts
```

## Results

| Area | Before | After / observed | Method and limit |
|---|---:|---:|---|
| Payroll period status recalculation, 20 records | 42 read queries + 1 update | 3 read queries + 1 update | Counted Prisma delegate calls. The old path ran two aggregates per record plus period records and payment states; the new path uses two grouped aggregates. Regression test asserts one call per grouped query and result parity. 92.9% fewer reads for this path. |
| Payroll payment summary, 20 records | 42 reads, including 20 separate transactions | 4 reads, no per-record transaction | Counted Prisma delegate calls: period, records, payment group, adjustment group. 90.5% fewer reads. |
| Next.js production server readiness | Not measured before | 3,330 ms | Local `next start`, spawn to ready log, loopback only. Not a cold Render start. |
| Next.js root route | Not measured before | 12.53 ms median; 15.81 ms p95; 10 requests | Local loopback, full response read, after one warm-up request. Excludes API/database. |
| Employee dashboard route JS | Not measured before | 439,969 raw bytes; 130,619 gzip bytes | Sum of route manifest JavaScript chunks, gzipped per file. |
| Employee list route JS | Not measured before | 439,466 raw bytes; 129,857 gzip bytes | Same manifest method. |
| Attendance route JS | Not measured before | 479,403 raw bytes; 138,706 gzip bytes | Same manifest method. |
| Payroll route JS | Not measured before | 500,255 raw bytes; 137,115 gzip bytes | Same manifest method. |

The Next build compiled successfully in 21.2 seconds in this run. The route table reported 103 KB shared first-load JavaScript; the employee dashboard showed 130 KB First Load JS. Build time is a local build measurement, not application startup or route latency.

## Findings and changes

- Payroll payment status recalculation had two aggregate calls per payroll record and an additional status query. It now performs two tenant- and record-scoped `groupBy` queries regardless of record count.
- The payroll period summary screen opened a transaction and made two aggregate calls for each record. It now batches those aggregates and calculates each employee balance in memory from grouped results.
- Added a composite payment lookup index for the filters used by these status and payment calculations. The migration is committed for the deployment migration process; it was not applied locally.
- The employee dashboard already starts nine independent resources in a single `Promise.allSettled` batch. API and browser timings for that dashboard, employee lists, attendance, and payroll cannot be measured without a safe database-backed test environment.
- API response latency, database query execution plans/durations, and NestJS successful startup time remain unmeasured. The Nest process requires a valid database; this prompt did not inspect or use the database configured in `.env`.
- Nest compression middleware and Next compression are already enabled. Existing private/no-store response policies remain in place for sensitive routes. No global cache was added.

## Infrastructure boundary

Local Next timings and bundle bytes are code/build controlled. Cold starts, API round trips, database execution time, connection-pool pressure, network latency, and real-user browser performance depend on the service plan, region, database, and network. No Render service or production infrastructure was changed.
