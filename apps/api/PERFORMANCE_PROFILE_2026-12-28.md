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

## Completion measurements — 2026-12-29

### Environment and method

- Windows local workspace, Node.js 24.22.3, Next.js 15.5.29, production build, loopback only.
- `pnpm --filter @hrm/web perf:smoke` starts a local `next start` process bound to `127.0.0.1`, records process-ready time, one first route request, one warm-up, and 20 measured warm requests for each page. Percentiles use nearest-rank samples; with 20 samples the reported p95 is the 19th ordered observation.
- Page-route responses measure the Next page shell only. They do not include authenticated browser API calls or database work.
- `pnpm --filter @hrm/web perf:bundle` reads the production app manifest and reports the sum of route JavaScript chunks, raw and gzip bytes.
- No API or database timing is presented as measured. Docker was installed but no local Docker server was available; no configured database URL was inspected or used.

### Current local observations

| Measurement | Result | Requests/errors | Boundary |
|---|---:|---:|---|
| Next process ready | 3,342.25 ms | 1 process | Local `next start`; includes local process startup, excludes Render wake-up. |
| `/` first request | 1,866.77 ms | HTTP 200, 12,216 bytes | First route request after process-ready. It is a cold route observation, not a stable user-facing p95. |
| `/` warm route | median 6.76 ms; p95 10.93 ms | 20 / 0 errors | Full loopback response body read. |
| `/dashboard` warm route | median 6.98 ms; p95 7.33 ms | 20 / 0 errors | Page shell only. |
| `/employee/dashboard` warm route | median 6.88 ms; p95 8.67 ms | 20 / 0 errors | Page shell only. |
| `/employees` warm route | median 6.49 ms; p95 8.01 ms | 20 / 0 errors | Page shell only. |
| `/attendance` warm route | median 6.68 ms; p95 8.85 ms | 20 / 0 errors | Page shell only. |
| `/payroll` warm route | median 7.19 ms; p95 13.33 ms | 20 / 0 errors | Page shell only. |

After moving permission-gated dashboard sections into separate chunks, the Next build table reports `/dashboard` first-load JavaScript at 127 KB, down from 134 KB in the immediately preceding local build (about 7 KB, or 5.2%, less). The manifest reports 430,912 raw / 127,092 gzip bytes for `/dashboard`. The manifest also reports 440,098 / 130,271 for employee dashboard, 439,592 / 129,711 for employees, 479,621 / 138,832 for attendance, and 500,401 / 137,476 for payroll. The prior report’s corresponding raw/gzip counts are retained above; small differences are build output variation, not claimed improvements.

### Code changes and regression evidence

- Nest startup still verifies the database connection and identity query first. The migration ledger, payroll schema diagnostic, and commerce schema check are then launched concurrently instead of serially. Commerce diagnostic failures still fail/retry startup; migration/payroll diagnostic failures remain sanitized diagnostics. The Prisma unit test holds all three probes pending and asserts that all have started before any is released.
- The Admin/HR dashboard now lazy-loads attendance camera actions and engagement content, which are permission or access-state dependent. Both show immediate skeletons while their chunks load. Dashboard analytics and its independent widget loading remain intact.
- The existing 2026-12-28 payroll improvement remains in place: period status recalculation uses 3 reads plus 1 update instead of 42 reads plus 1 update for 20 records; payment summary uses 4 reads instead of 42, including 20 per-record transactions. The query-count regression tests passed. No new SQL index or migration was added in this completion.
- Added repeatable local-only API HTTP and API startup smoke scripts. The HTTP harness refuses non-loopback URLs. The startup harness refuses non-loopback PostgreSQL hosts and database names outside `hrm_perf` / `hrm_perf_*`, uses an already-migrated disposable local database, and never runs migrations. Both report errors instead of masking failures.

### Results not available in this environment

API startup, health/readiness latency, authenticated dashboard/report APIs, employee list, attendance, and payroll HTTP latency were not measured because no safe, isolated PostgreSQL test service or local API process was available. Database query duration/count at runtime and data-loading timing in a browser are also not measured here. Existing deterministic Prisma delegate-count tests cover the payroll N+1 regressions; other endpoint query plans require the isolated database harness. The current API endpoint benchmark defaults to health/readiness and accepts explicit authenticated paths through `PERF_API_PATHS` and `PERF_BEARER_TOKEN`; credentials and response data are never included in its output.

Reproduction commands:

```powershell
pnpm --filter @hrm/web build
pnpm --filter @hrm/web perf:smoke
pnpm --filter @hrm/web perf:bundle
pnpm --filter @hrm/api build
pnpm --filter @hrm/api perf:http
```

For a local API startup measurement, first set `DATABASE_URL` to an already-migrated disposable `localhost` database named `hrm_perf` or `hrm_perf_*`, then run `pnpm --filter @hrm/api perf:startup`. The script refuses remote/unknown databases and performs no migration. For dashboard and authenticated data API measurements, start that isolated local API and set `PERF_API_PATHS` plus a local test bearer token before `perf:http`. Render instance wake time, external network/provider latency, database hosting latency, and production query plans remain separate infrastructure/live measurements.

### Final verification rerun

The production builds and local smoke scripts were rerun after the changes in this completion. The web build used `API_INTERNAL_URL=http://127.0.0.1:4000` and `NEXT_PUBLIC_URL=https://hrm-build.invalid`; these are build-only placeholders and no external service was contacted. The API production build completed successfully. The web production build completed successfully in this run and generated 87 static pages.

| Measurement | Final rerun result | Requests/errors | Boundary |
|---|---:|---:|---|
| Next process ready | 3,347.37 ms | 1 process | Local production server, loopback only. |
| `/` cold route | 2,170.74 ms | HTTP 200 | First route request after ready. |
| `/` warm route | median 11.41 ms; p95 16.35 ms | 20 / 0 errors | Full route response body; page shell only. |
| `/dashboard` warm route | median 7.72 ms; p95 9.66 ms | 20 / 0 errors | 20 measured loopback requests. |
| `/employee/dashboard` warm route | median 7.76 ms; p95 9.48 ms | 20 / 0 errors | 20 measured loopback requests. |
| `/employees` warm route | median 9.60 ms; p95 11.64 ms | 20 / 0 errors | 20 measured loopback requests. |
| `/attendance` warm route | median 10.13 ms; p95 11.94 ms | 20 / 0 errors | 20 measured loopback requests. |
| `/payroll` warm route | median 7.40 ms; p95 9.37 ms | 20 / 0 errors | 20 measured loopback requests. |
| Route bundle bytes | dashboard 430,912 raw / 127,092 gzip; employee dashboard 440,098 / 130,271; employees 439,592 / 129,711; attendance 479,621 / 138,832; payroll 500,401 / 137,476 | Manifest data | Route chunk sum; no API or database work. |

`perf:http` was invoked with its default loopback URL while no API process was running: 44 connection failures across `/health` and `/health/readiness`, so it produced no latency measurement. `perf:startup` refused to run because no `DATABASE_URL` was set. `docker info` confirmed the local Docker daemon was unavailable, so the isolated PostgreSQL Compose setup could not be started. API startup, health/readiness timing, authenticated business API timing, and runtime SQL durations therefore remain unmeasured, with no attempt to access a configured or remote database.
