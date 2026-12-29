# Phase 9 — Final QA and Customer-Readiness Report

**Date:** 2026-12-24
**Repository:** `C:\Users\akash\HRM-staging-deploy`
**Branch:** `staging-deploy-fix-20261212`
**Baseline HEAD:** `72cb149162ae4f41a6c54dc877d209050ab5ee3a`
**Phase 9 status:** **INCOMPLETE — local implementation and checks completed where possible; live acceptance gates blocked.**

## A. Executive summary

The API's billable employee membership predicate is now centralized and reused by entitlement, subscription, platform organization and commerce paths. Regression coverage confirms tenant scoping, pending employee membership handling and excluded terminal statuses. A regression also verifies that an accepted Brevo test-send readiness record can satisfy invitation dispatch's provider/sender readiness gate.

Local API and web test suites, API typecheck, and API lint completed successfully (lint has existing warnings). API integration, migration engine validation, browser workflows, database reconciliation, provider delivery and production checks could not be completed because required database configuration, services, credentials and external connectivity are unavailable. No database cleanup, migration, live email or deployment was performed. Production P2022 remains unresolved.

**Release verdict: NOT CUSTOMER-READY.** There is no evidence to safely onboard paying customers: a critical production login issue remains unverified, and core live workflows and deployment are unverified.

## B. TESTQA cleanup

| Environment | Investigation/result |
|---|---|
| Repository source, API/web source, Prisma and example environment files | Static search for `TESTQA` found no matching fixtures or configuration in the searched paths. This does not prove absence from databases or every repository file. |
| Local database | Not inspected; `DATABASE_URL` is not configured. |
| Staging database | Not inspected; no authorized connection or Render access is available. |
| Production database | Not inspected; no authorized connection or Render access is available. |
| Removal / before-after counts | No records identified from accessible evidence; zero deletions performed. Counts are unavailable. |

Ownership and dependencies cannot be established without environment access, so cleanup is **BLOCKED**. No matching name would be sufficient evidence to delete records. No unrelated records were touched.

## C. Employee count reconciliation

**Counts by environment and module: unavailable** because no tenant database or authorized QA account was accessible. No purchased quantities or charges were changed.

The existing approved billable rule was preserved: count unique organization memberships with employee role for the target tenant; exclude deleted or platform users; count memberships without a profile as pending seats; count a profile only when it is non-deleted and its employment status is not `TERMINATED`, `RESIGNED`, `RETIRED`, or `INACTIVE`. Purchased quantity remains the tenant billing snapshot and minimum quantity is applied by existing entitlement logic. Registered users, directory profile totals, historical payroll snapshot counts and billable seats are different measures and must not be presented as identical.

The previously repeated predicate was centralized in `apps/api/src/services/plan-entitlement.service.ts`, reused by subscription, platform and commerce paths, and covered by a regression test. Static/unit verification is complete; directory/dashboard/payroll/report/subscription live reconciliation is **BLOCKED**.

## D. Role-based QA

- **Platform Admin:** Unit authorization coverage ran as part of the API suite. Authorized-account UI/API journey, private-document boundary checks and live platform operations were not run.
- **HR/Admin:** Unit authorization coverage ran. Full tenant UI/API workflow and forbidden-operation checks using an authorized QA tenant were not run.
- **Employee:** Unit authorization coverage ran. Self-service, cross-employee IDOR and deactivated-account live checks were not run.
- **Cross-tenant E2E:** API integration suite stopped in its safety preflight because `DATABASE_URL` is missing; no integration tests ran and no database was touched.

Role acceptance is **BLOCKED**, not complete.

## E. Workflow results

| Workflow | Local evidence | Live / end-to-end status |
|---|---|---|
| Payroll | Existing payroll and related unit tests passed within the full API suite. | Full create-to-finalize journey, payslip access and export comparisons not run; **BLOCKED**. |
| Leave | Existing leave, policy, balance and calculation unit tests passed within the full API suite. | Application-to-approval and attendance/payroll timezone impact journey not run; **BLOCKED**. |
| Email | Email unit suite passed. Added regression for persisted accepted test-send readiness used by invitation dispatch. | No live provider credential, DNS/inbox evidence or actual invitation delivery; **BLOCKED**. Test acceptance is not delivery. |
| Reports/exports | Report-related unit coverage passed within API suite; web test suite passed. | No known-data UI/export parse comparison, all-format reconciliation or live role/tenant check; **BLOCKED**. |
| Golden customer workflow | No isolated staging organization/account was available. | Not run; **BLOCKED**. |

## F. Mobile QA

No local web server was listening on the configured application ports and no Playwright target/base URL was configured. The web E2E browser journey and requested viewports (360×800, 375×812, 390×844, 768×1024, 1024×768, 1440×900) were not run. No Phase 9 screenshots were generated. Mobile acceptance is **BLOCKED**; responsive UI tests in the web unit suite are not viewport evidence.

## G. Security and permissions

API and web unit authorization-related tests passed within their suites. A complete route/API permission inventory and live negative tests for direct URLs, mutations, IDOR, cross-tenant access, role revocation, downloads/exports and stale sessions were not performed. No security guard or tenant boundary was weakened. Comprehensive permission acceptance remains **BLOCKED**.

## H. Production verification

- **API URL supplied in request:** `https://hrm-api-g4c7.onrender.com/health` — request could not be verified from this environment. Browser access was unavailable and shell requests failed through the configured proxy. No healthy/unhealthy response is claimed.
- **Web URL / login:** Not verified; no accessible authenticated browser session or authorized test account.
- **Deployment SHAs:** Unknown. No Render access/tool was available.
- **Deployment:** None performed. `render.yaml` describes `people-pilot-hrm-api-staging` and `people-pilot-hrm-web-staging`, with auto-deploy off; these do not establish control of the named production services.
- **Migration status:** Unknown. No database migration was applied. Prisma validation could not download its schema engine because proxy connection to `127.0.0.1:9` was refused.
- **P2022:** Still unresolved. The exact production missing column, applied migration state and login outcome require authorized production database/log access.

Production and live verification are **BLOCKED**. A local build is not evidence of deployment.

## I. Test summary

| Command | Result |
|---|---|
| API `pnpm test -- --runInBand` | **PASS:** 101 suites, 1,138 tests passed; 0 failed; 0 snapshots. |
| API focused entitlement/subscription/platform/commerce/email Jest run | **PASS:** 5 suites, 138 tests passed at that run. |
| API focused email + entitlement Jest run after final regression additions | **PASS:** 2 suites, 34 tests passed. |
| Web `pnpm test` | **PASS:** 20 test files, 62 tests passed, 0 failed. |
| API `pnpm typecheck` | **PASS**, exit 0. |
| API `pnpm lint` | **PASS with warnings:** 0 errors, 616 warnings. |
| API `pnpm build` | PASS, exit 0. |
| API `pnpm test:integration` | **BLOCKED:** safety preflight failed because `DATABASE_URL` is required; 0 integration tests ran. |
| API `pnpm prisma:validate` | **BLOCKED:** Prisma schema engine download failed because configured proxy at `127.0.0.1:9` refused connection. |
| Web production build | **BLOCKED:** retried with local placeholder origins; Next.js failed to spawn a worker with `spawn EPERM` even after escalation. |
| Web browser E2E / responsive run | **BLOCKED:** no local app/API listener or configured Playwright base URL. |
| Production health / login / Render SHA verification | **BLOCKED:** external access and authorized credentials unavailable. |
| `git diff --check` | PASS, no whitespace errors. |

Full release verification is **INCOMPLETE** despite green local unit suites.

## J. Defect register

| Severity | Finding and root cause | Fix and regression | Verification | Status |
|---|---|---|---|---|
| P1 unresolved | Production login reports Prisma P2022; exact missing column and migration state are inaccessible. | No speculative schema change made. Existing diagnostics do not identify the production column without logs/database access. | No production login/database evidence. | **UNRESOLVED / BLOCKED** |
| P1 risk reduction | Billable membership predicate was duplicated across entitlement, subscription, platform and commerce code, allowing future count drift. | Centralized the approved predicate and updated six call sites; added tenant/status/pending membership regression coverage. | Full API suite 101/1,138 passed; focused tests passed. Live count values remain unavailable. | **IMPLEMENTED; live reconciliation BLOCKED** |
| P1 workflow regression coverage | Brevo test-send acceptance and invitation-dispatch readiness could diverge if provider/sender readiness was not persisted consistently. | Added a regression ensuring accepted test-send readiness for the same provider/sender is persisted and honored by dispatch readiness. | Email and full API tests passed. No live provider delivery evidence. | **IMPLEMENTED; live delivery BLOCKED** |

No other production defect is claimed fixed without reproduction evidence. No deployment commit SHA exists from this work until a commit is created.

## K. Final release decision

**NOT CUSTOMER-READY**

Reasons: unresolved P1 production P2022, no verified production health/login/deployment, no database-backed tenant count or TESTQA investigation, and no complete authorized payroll/leave/email/golden workflow evidence. Local passing unit tests do not close these gates.

## L. Remaining work and prior phase status

Prior-phase statuses remain unchanged in `MASTER_TASK_LIST.md`: Phase 5 **INCOMPLETE**; Phase 6 sub-phases B–F **NOT IMPLEMENTED** (A locally implemented); Phase 7 has multiple **PARTIAL / NOT IMPLEMENTED** commercial/onboarding items; Phase 8 product cleanup is locally implemented/validated/committed/pushed, while the P2022 request remains **INCOMPLETE**. Phase 9 does not close any earlier open item. Phase 0–4 statuses are preserved in their existing reports/master entries.

Phase 9 can only be closed after authorized QA/database/Render access is provided, the outstanding production issue and migrations are resolved safely, and role-based golden workflows, report/export, live email, and viewport checks are evidenced.
