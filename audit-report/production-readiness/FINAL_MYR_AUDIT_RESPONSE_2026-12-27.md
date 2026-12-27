# People Pilot HRM - MYR audit response

**Review date:** 27 December 2026
**Branch:** `staging-deploy-fix-20261212`
**Acceptance source:** user-provided MYR audit execution prompt. A separate official MYR audit file was not found in the workspace.

## Management summary

The local implementation and available automated checks are complete for the changes recorded below. The product is **not production-ready**: statutory rules are not approved or integrated, the live database and migration ledger are unidentified, isolated staging is not verified, and the required browser, data-reconciliation, integration, and performance evidence is missing.

Weighted progress is **33.3% (13/39 points)**. Calculation: P0 findings weigh 3 each, P1 findings weigh 2 each, and P2 findings weigh 1 each. `Implemented, live verification pending` receives half its weight; `Partially implemented` receives one quarter; blocked, failed, or unimplemented work receives zero. This score measures local implementation and automated evidence only. It is not a release-readiness score.

## P0 findings

### P0-1 - Dashboard setup resilience

- **Owner:** Web and API engineering; staging QA for live proof.
- **Root cause:** The concern is incomplete-setup and optional-data behavior; local code already separates dashboard widget errors and does not redirect Admin/HR to setup. Employee resources use independent settled results. No remaining local defect was demonstrated in this review.
- **Fix / files:** Verified dashboard route access, independent widget boundaries and retry, Employee dashboard fallback handling, and API request IDs with safe error output. Reviewed `apps/web/src/app/dashboard/page.tsx`, `apps/web/src/app/hr/dashboard/page.tsx`, `apps/web/src/app/employee/dashboard/page.tsx`, `apps/web/src/components/dashboard/DashboardAnalytics.tsx`, and API request/error handling. Route-access regressions are in `apps/web/src/lib/route-access.test.mjs`.
- **Automated tests:** `pnpm --filter @hrm/web test` passed (85/85); API suite passed (110 suites, 1,255 tests).
- **Live browser proof:** None. Admin, HR, and Employee incomplete-setup cases were not opened in a live browser.
- **ETA:** TBD after isolated staging URLs and authorized role accounts are verified.
- **Status:** Implemented, live verification pending.
- **Remaining dependency:** Isolated staging and authorized role accounts; capture request IDs and retry/failure behavior.

### P0-2 - Payroll attendance window and draft/final distinction

- **Owner:** Payroll engineering and MYR payroll owner.
- **Root cause:** Future dates could be treated as required attendance when the period was open. The local date window now caps required attendance at organization-local today, period end, and employee exit date while preserving future projections.
- **Fix / files:** Existing attendance-window implementation uses `max(joiningDate, periodStart)` and `min(localToday, periodEnd, exitDate)`. Finalization rejects an open period and rechecks readiness. Reviewed `apps/api/src/payroll/payroll-attendance-window.ts`, its spec, `apps/api/src/payroll/payroll.service.ts`, and payroll preview UI.
- **Automated tests:** Payroll window/service cases are included in the passing API suite (110 suites, 1,255 tests), including join/exit boundaries, February, projections, paid leave, unpaid leave, and proration.
- **Live browser proof:** None. No December 2026 preview was run against staging.
- **ETA:** TBD after isolated staging and synthetic payroll fixtures are available.
- **Status:** Implemented, live verification pending.
- **Remaining dependency:** Staging account/data and complete period attendance for finalization testing. No early-finalization override is implemented.

### P0-3 - Company Hub

- **Owner:** Web engineering and staging QA.
- **Root cause:** Route and role behavior needed confirmation for `/hub` and direct access.
- **Fix / files:** `/hub` resolves to the Company Hub; local route access permits the configured organization roles and denies users without applicable permission. Reviewed `apps/web/src/app/hub/page.tsx` and `apps/web/src/lib/route-access.ts`.
- **Automated tests:** Route existence and role tests in `apps/web/src/lib/route-access.test.mjs`; full web suite passed.
- **Live browser proof:** None.
- **ETA:** TBD after staging role accounts are verified.
- **Status:** Implemented, live verification pending.
- **Remaining dependency:** Admin, HR, and Employee direct-URL/navigation checks in isolated staging.

### P0-4 - Setup and departments

- **Owner:** API/Web engineering; MYR/Product for tenant-specific defaults.
- **Root cause:** Setup readiness previously relied on saved review flags rather than all active tenant records; department defaults cannot be inferred safely for existing tenants.
- **Fix / files:** Existing setup readiness uses active, undeleted branches/departments/employees and active memberships; department management is reachable during setup; tenant reference checks remain in place. Relevant implementation is in `apps/api/src/settings/settings.service.ts` and `apps/web/src/app/setup/page.tsx`.
- **Automated tests:** Settings service tests and full API/web typechecks passed; API and web suites passed.
- **Live browser proof:** None. No tenant inventory, empty dropdown, or helpdesk creation was tested live.
- **ETA:** TBD after isolated staging access and MYR/Product-approved defaults where needed.
- **Status:** Implemented, live verification pending.
- **Remaining dependency:** Confirm actual tenant counts, empty selector behavior, required/optional steps, and checklist values. Any backfill needs a dry-run and explicit approval.

### P0-5 - Attendance reconciliation, stale punches, and leave balances

- **Owner:** Attendance/Leave engineering and MYR policy owner.
- **Root cause:** Dashboard summaries and rosters previously used different aggregates; the leave example (available 48, entitlement 0, adjustment 48) cannot be explained without its source ledger.
- **Fix / files:** Existing shared employee-day classifier and tenant-scoped read-only reconciliation endpoint; default-off, idempotent 16-hour stale-punch closure preserves check-in and records system reason/actor. Leave balances continue to derive from policy and ledger sources. Relevant files include `apps/api/src/attendance/attendance.service.ts`, attendance reconciliation tests, `apps/api/src/leave/leave.service.ts`, and leave calculation tests.
- **Automated tests:** Attendance, reconciliation, stale-close, and leave coverage included in the passing API suite (110 suites, 1,255 tests).
- **Live browser proof:** None. No synthetic staging closure or exact source-ledger reconciliation was run.
- **ETA:** TBD after isolated staging and synthetic records are authorized.
- **Status:** Partially implemented.
- **Remaining dependency:** Reconcile all dashboard/roster/trend counts and the reported 48/0/48 ledger; test configured and overnight shifts and authorized correction. Auto-closure remains disabled by default.

### P0-6 - PF, ESI, PT, and TDS

- **Owner:** MYR statutory/payroll owner and payroll engineering.
- **Root cause:** The schema has a rule-version model, but payroll does not consume approved effective-dated versions. MYR rates, ceilings, applicability, jurisdictions, evidence, and effective dates were not supplied.
- **Fix / files:** Existing code blocks unverified and applicable-without-rule states during preview/generation and rechecks at finalization. No statutory rates or calculations were invented. Reviewed `apps/api/src/payroll/payroll.service.ts`, statutory configuration, Prisma schema, and migrations.
- **Automated tests:** Payroll statutory readiness regressions passed within the API suite.
- **Live browser proof:** None. Actual database schema and migration state are unknown.
- **ETA:** TBD after MYR provides approved rules and isolated database identity.
- **Status:** Blocked.
- **Remaining dependency:** Authoritative PF/ESI/PT/TDS rules, state/jurisdiction, source evidence, effective dates, and a verified isolated DB before integration.

## P1 findings

### P1-1 - Stale lists after mutations

- **Owner:** Web engineering.
- **Root cause:** Shared cached GET responses could survive a successful mutation or a GET already in flight while the mutation completed.
- **Fix / files:** Successful mutations invalidate the shared response cache; in-flight GETs notice invalidation and reread with a two-retry bound; failed mutations do not invalidate. `apps/web/src/lib/http.ts`, `http.test.mjs`.
- **Automated tests:** HTTP tests cover successful create/update/delete, failure, and in-flight GET invalidation; full web suite passed.
- **Live browser proof:** None.
- **ETA:** TBD after the remaining custom request paths are inventoried.
- **Status:** Partially implemented.
- **Remaining dependency:** Verify all important forms and any callers bypassing the shared HTTP client, including cross-resource/navigation behavior.

### P1-2 - Role and financial permissions

- **Owner:** API/Web security engineering.
- **Root cause:** Payroll permission grants could allow HR to approve/finalize or record financial ledger actions; Employee could see a Settings link despite direct route denial.
- **Fix / files:** Approval, finalization, payment-ledger, reversal, and adjustment decisions now require `org_admin` and the endpoint permission. Employee Settings links are hidden from sidebar and profile menu; direct route access is denied. `apps/api/src/payroll/payroll.controller.ts`, `payroll.module.ts`, authorization tests, `apps/web/src/components/layout/ProfileMenu.tsx`, `Sidebar.tsx`, `apps/web/src/lib/route-access.ts`.
- **Automated tests:** New negative controller tests deny HR even with a payroll permission; web route-access tests pass; full API/web suites pass.
- **Live browser proof:** None. No API status-code or cross-tenant matrix was executed live.
- **ETA:** TBD after staging role accounts are verified.
- **Status:** Partially implemented.
- **Remaining dependency:** Exercise all financial endpoints, direct URLs, and tenant boundaries; inspect other APIs for permission drift.

### P1-3 - Subscription quantity/pricing

- **Owner:** Commerce engineering and MYR/Product pricing owner.
- **Root cause:** Calculation rejected below-minimum counts instead of billing the minimum quantity; the audit's INR 9,353 versus INR 9,589 discrepancy cannot be tied to a current contract or invoice without source data.
- **Fix / files:** Calculation now uses `billableEmployees = max(10, activeEmployees)` against approved plan pricing and validates counts. Existing subscription UI shows the quantity formula and reconciliation inputs. `apps/api/src/commerce/approved-pricing.ts`, `approved-pricing.spec.ts`, and `commerce.service.ts`.
- **Automated tests:** Minimum counts 0/1/9/10/11 and invalid values covered; full API suite passed.
- **Live browser proof:** None. No contract/invoice was read and no charge was attempted.
- **ETA:** TBD after MYR supplies the audited contract/plan/discount inputs.
- **Status:** Partially implemented.
- **Remaining dependency:** Reconcile active count, plan, period, discounts, rounding, and invoice against approved contract pricing. No test renewal or charge.

### P1-4 - Employee validation and data quality

- **Owner:** API/Web engineering and HR data owner.
- **Root cause:** The repository lacked a single read-only report of existing employee and salary-assignment quality issues.
- **Fix / files:** Added a tenant-scoped dry-run report for duplicate normalized IDs/emails, contact format, date/status, department/manager links, salary structure links, and salary assignment overlaps. Raw contact values are not returned; no record changes occur. `apps/api/src/employees/employee-data-quality.ts`, its spec, `employees.service.ts`, controller and authorization test.
- **Automated tests:** Report tests cover duplicate normalization, adjacent/overlapping salary assignments, invalid tenant links, dates, status, and privacy; API suite and typecheck passed.
- **Live browser proof:** None. No tenant report was run.
- **ETA:** TBD after isolated tenant access is confirmed.
- **Status:** Implemented, live verification pending.
- **Remaining dependency:** Run the report only on identified isolated staging; verify API DTO/uniqueness behavior against staging without editing existing records.

### P1-5 - Salary assignment overlap error

- **Owner:** Payroll engineering and Web engineering.
- **Root cause:** API overlap response had a stable code but lacked conflict dates; the UI flattened it to a generic message.
- **Fix / files:** API retains `SALARY_ASSIGNMENT_DATE_OVERLAP` and returns the conflicting assignment ID, dates, and structure name. UI shows an accessible alert dialog with correction guidance and restores focus; failed form values remain. Existing employee-row lock serializes assignment creation. `apps/api/src/payroll/payroll.service.ts`, service spec, `apps/web/src/lib/http-response.ts`, payroll page.
- **Automated tests:** API payload regression and full API/web suites passed.
- **Live browser proof:** None. No browser or concurrent DB integration test.
- **ETA:** TBD after isolated test DB and browser access.
- **Status:** Partially implemented.
- **Remaining dependency:** Test adjacent, overlapping, non-overlapping, and simultaneous assignments; verify keyboard/focus behavior in browser.

### P1-6 - Form reset, skeletons, and refresh

- **Owner:** Web engineering.
- **Root cause:** Form success/failure and loading behavior varies by workflow; a complete workflow inventory was not established.
- **Fix / files:** Existing loading skeletons remain; auth/profile loading no longer flashes Guest; salary overlap preserves input. Relevant files include `apps/web/src/components/layout/ProfileMenu.tsx`, `AppShell.tsx`, `Sidebar.tsx`, `Topbar.tsx`, and payroll page.
- **Automated tests:** Full web suite, typecheck, lint, and production build passed.
- **Live browser proof:** None.
- **ETA:** TBD after major form inventory and staging browser access.
- **Status:** Partially implemented.
- **Remaining dependency:** Verify all important create/edit forms, success confirmation, reset/refresh, validation errors, retry, and mobile Save actions.

### P1-7 - Staging payroll register and payslip

- **Owner:** Payroll engineering, MYR payroll owner, and staging operations.
- **Root cause:** Isolated staging DB and accounts are not verified; statutory figures remain unverified.
- **Fix / files:** No artifact generated. No bank file invented. Existing finalization block remains in effect.
- **Automated tests:** No DB-backed register or payslip integration test was run.
- **Live browser proof:** None.
- **ETA:** TBD after isolated staging, synthetic fixtures, and verified statutory inputs.
- **Status:** Blocked.
- **Remaining dependency:** Isolated DB/service identity, test account, approved statutory configuration; exact bank format if bank-file output is requested. No payment, finalization, email, or notification during testing.

## P2 findings

### P2-1 - Session initialization

- **Owner:** Web/API engineering.
- **Root cause:** Multiple callers could perform redundant session checks or allow stale identity responses.
- **Fix / files:** Existing short-lived user-scoped cache and request coalescing; authentication changes invalidate state and guard stale responses. `apps/web/src/lib/http.ts`, `auth.ts`, `session-cache.ts`, and tests.
- **Automated tests:** Session-cache and HTTP race tests pass within the 85-test web suite.
- **Live browser proof:** None; latency not measured.
- **ETA:** TBD after staging browser access.
- **Status:** Implemented, live verification pending.
- **Remaining dependency:** Test concurrent checks, login/logout, refresh, account switch, expiry, stale responses, and failed API behavior.

### P2-2 - Render cold start

- **Owner:** Staging/Render operations and API engineering.
- **Root cause:** No verified isolated service logs, startup profile, or staging database lifecycle evidence was available.
- **Fix / files:** No infrastructure change made.
- **Automated tests:** No cold-start/performance test.
- **Live browser proof:** None.
- **ETA:** TBD after isolated Render and DB identity/logs are supplied.
- **Status:** Blocked.
- **Remaining dependency:** Measure actual startup and readiness first; no keepalive traffic, paid upgrade, or extra service was introduced.

### P2-3 - Mobile chat widget

- **Owner:** Web engineering and mobile QA.
- **Root cause:** Chat launcher placement could overlap primary controls on short mobile screens.
- **Fix / files:** Bottom placement now reserves safe-area and control space. `apps/web/src/components/employee/EnterpriseEmployeeChatbot.tsx`.
- **Automated tests:** Web suite, typecheck, and production build passed.
- **Live browser proof:** None.
- **ETA:** TBD after mobile browser/device access.
- **Status:** Implemented, live verification pending.
- **Remaining dependency:** Check small screens, safe areas, scroll, keyboard-open state, and Save buttons.

### P2-4 - Duplicate Urgent option

- **Owner:** Web engineering.
- **Root cause:** `URGENT` and `CRITICAL` were both labelled Urgent in task choices.
- **Fix / files:** Shared priority values and distinct labels in `apps/web/src/lib/project-priorities.ts`, project and task forms.
- **Automated tests:** Uniqueness/label regression in `project-priorities.test.mjs`; full web suite passed.
- **Live browser proof:** None.
- **ETA:** TBD after staging browser access.
- **Status:** Implemented, live verification pending.
- **Remaining dependency:** Confirm both forms render one Urgent option and a separate Critical option.

### P2-5 - Asset counts

- **Owner:** API engineering and HR data owner.
- **Root cause:** Multiple active assignment-history rows could duplicate an asset in a tenant list.
- **Fix / files:** Tenant-scoped asset query selects the newest active assignment once per asset using a lateral query. `apps/api/src/employee-experience/employee-experience.service.ts` and spec.
- **Automated tests:** Query regression passed within API suite.
- **Live browser proof:** None. No list/dashboard/report reconciliation.
- **ETA:** TBD after isolated staging inventory is verified.
- **Status:** Implemented, live verification pending.
- **Remaining dependency:** Reconcile counts by status across list, dashboard, and report against staging records.

### P2-6 - Generic errors

- **Owner:** API/Web engineering.
- **Root cause:** Client errors discarded stable codes/details; several forms still use inconsistent field-level handling.
- **Fix / files:** Shared API error type preserves code/details/status; salary conflict displays safe actionable details. Server exception handling includes request IDs and safe messages. `apps/web/src/lib/http-response.ts`, HTTP tests, payroll UI, API exception filter.
- **Automated tests:** HTTP/response and exception-filter tests included in passing suites.
- **Live browser proof:** None.
- **ETA:** TBD after error-flow inventory.
- **Status:** Partially implemented.
- **Remaining dependency:** Verify field-level validation and safe error taxonomy across the major user workflows.

### P2-7 - Guest label flash

- **Owner:** Web engineering.
- **Root cause:** Profile controls rendered a Guest label before authentication initialization finished.
- **Fix / files:** Profile menu shows an accessible loading skeleton until auth resolves; logout clears local identity before network completion. `ProfileMenu.tsx`, `Topbar.tsx`, `AppShell.tsx`.
- **Automated tests:** Web suite, typecheck, lint, and production build passed.
- **Live browser proof:** None.
- **ETA:** TBD after staging browser access.
- **Status:** Implemented, live verification pending.
- **Remaining dependency:** Test slow network, session expiry, refresh, logout, and stale-response behavior.

## Verification evidence

| Command or check | Result |
|---|---|
| `pnpm --filter @hrm/api test --runInBand` | Pass: 110 suites, 1,255 tests. |
| `pnpm --filter @hrm/web test` | Pass: 85 tests, 0 failed; Node reported 22 module-type warning occurrences. |
| API and web typechecks | Both passed, exit 0. Web typecheck reran after the last permissions change. |
| `pnpm --filter @hrm/api lint` | Exit 0; 642 warnings, 0 errors. |
| `pnpm --filter @hrm/web lint` | Exit 0; 49 warnings, 0 errors; ESLintRC deprecation warning. |
| `pnpm --filter @hrm/api build` | Pass, exit 0. |
| `pnpm --filter @hrm/web build` | Pass after final permissions change; all 86 static pages generated. Next.js skipped its built-in type/lint steps, which were run separately. A first sandbox attempt failed with Windows `spawn EPERM`; the supported escalated retry passed. Build-only URL was non-routable (`.invalid`). |
| `pnpm --filter @hrm/api prisma:validate` | Pass: Prisma 6.19.3 schema valid. No database connection was made. |
| API integration tests | Blocked/not run: no positively identified disposable isolated DB or recovery evidence. |
| Live browser and performance checks | Not run: no positively verified isolated staging and authorized role accounts. |
| `git diff --check` | Pass before final documentation edits. |

Initial Prisma validation could not obtain its schema engine in the restricted environment; the authorized retry obtained the binary and passed. This validates repository schema syntax only. The repository contains the `pfApplicabilityStatus` field and `OvertimeRequest` model and their migrations; deployed schema state, DB identity, migration ledger, and backup/recovery evidence are unknown. No migration was run.

## Data, performance, and release gates

- **Database:** API-bound database identity and environment are not verified; migration status is unknown. No migration, backfill, historical attendance/leave change, test-record cleanup, or database write was performed.
- **Audit test records:** No exact ID allowlist or isolated staging DB was established. The named TEST employee, salary assignments, punches, leave type, vendor, project, asset, training, and onboarding records remain untouched. No cleanup authorization was requested because the positive environment/ownership preconditions were absent.
- **Payroll:** No payroll was finalized, paid, emailed, or notified. No synthetic staging register/payslip exists. Statutory amounts remain blocked/unverified. No bank format was assumed.
- **Performance:** Session time, dashboard load, route latency, LCP, INP, CLS, API latency, and cold-start duration were not measured. No before/after performance claim is made.
- **Render:** Read-only service inventory found API `srv-dcgdvlg473hc73a0ag0g` and web `srv-dceql1ss728c7393ckp0` on branch `staging-deploy-fix-20261212`, both labelled `Production` with commit auto-deploy enabled. The repository `render.yaml` is only a planned Blueprint, not proof of deployed staging isolation. No push or deployment was performed.
- **Push destination:** None. `origin` is the HRM GitHub repository, but pushing this branch would trigger the discovered Production services. No isolated staging API/web/DB IDs, branch wiring, migration ledger, recovery evidence, or authorized accounts were positively verified.

## Git record

Branch remains `staging-deploy-fix-20261212`; existing commits were preserved and not rewritten:

- `22175536a19994861cb95e8407ad69cb1558c415` - setup readiness.
- `af6066d8925c102970f2c9274dfaad7cd6536139` - statutory finalization block.
- `4a48382241808f98d1a511e3e4e11887afcfefb0` - attendance reconciliation and stale punches.
- `64f733da86b0af672d31626699493b80619e06cf` - reviewed payroll, permissions, data-quality, cache, pricing, and UI audit changes.
- `d715b7603ebf5764dad29afef344fde7809db5cd` - hide Settings navigation from Employee profile menu.

The implementation tracker and this response are committed separately. No unrelated QA screenshots, environment files, integration scaffolding, prior reports, or nested email-release checkout changes were staged by these commits.

## MYR decisions and external inputs required

1. Supply approved effective-dated statutory rules and applicability for PF, ESI, PT by state, and TDS.
2. Identify isolated staging API/web services and database/project, confirm branch and auto-deploy wiring, and supply migration ledger and backup/recovery evidence.
3. Provide authorized Admin, HR, and Employee staging accounts and synthetic payroll fixture approval.
4. Approve any department defaults/backfill and the test-record cleanup process only after exact IDs and ownership are confirmed.
5. Provide current contract/invoice facts for the INR 9,353/INR 9,589 subscription discrepancy and the approved bank format if bank-file output is required.
6. Provide staging startup logs and access needed to collect browser, API, and performance measurements.
