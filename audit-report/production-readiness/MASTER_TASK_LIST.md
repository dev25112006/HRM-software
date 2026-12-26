# Master production-readiness task list

Prioritized consolidated findings. File paths are repository-relative; line references appear where confirmed. Acceptance criteria are intended to be testable.

## P1 — release blockers

### P1.1 Replace emailed temporary passwords with activation links

- **Files:** `apps/api/src/platform/platform.service.ts` (credential creation/resend); `apps/api/src/commerce/commerce.service.ts` (`sendProvisioningWelcomeEmail`); related DTOs and auth activation service.
- **Recommendation:** issue a high-entropy one-use, short-lived activation token; email only the URL; store only token hash; revoke on use/expiry/resend; remove password from logs, email and API response.
- **Acceptance:** tests assert outbound email contains no password or credential field; expired/replayed tokens fail; successful activation sets password and revokes sessions; audit records action without sensitive values.

### P1.2 Remove demo/fake dashboard data from customer experience

- **Files:** `apps/web/src/components/dashboard/{AiInsights,RecentActivity,PendingApprovals,UpcomingEvents}.tsx`; `apps/web/src/lib/mockData.ts`.
- **Recommendation:** fetch tenant-scoped data or gate every widget behind explicit demo mode and visible labeling; never render fabricated approvals as actionable work.
- **Acceptance:** production configuration renders only API-backed values; API errors/empty states are distinct; cross-tenant tests prove results are scoped.

### P1.3 Prove tenant isolation and privileged authorization end to end

- **Files:** all `apps/api/src/*/*.controller.ts` and service query paths; guards in `apps/api/src/auth/` and `apps/api/src/platform/`; add integration tests.
- **Recommendation:** enumerate tenant-owned endpoints, test tenant A IDs against tenant B read/write/delete paths, test organization switching/membership revocation, and prove platform admin routes require platform scope plus permission.
- **Acceptance:** automated two-tenant API suite covers each module and returns 404/403 without data side channels for foreign IDs; no unguarded platform operation remains.

### P1.4 Establish production payment configuration and reconciliation

- **Files:** `apps/api/src/config/env.validation.ts`; `apps/api/src/commerce/commerce.controller.ts` and `commerce.service.ts`; billing UI.
- **Recommendation:** fail startup for production unless live payment mode/provider config is complete; explicitly disable sandbox route in production; verify provider callbacks and operations; add reconciliation/refund/invoice path or keep charging disabled.
- **Acceptance:** production-config tests prove sandbox cannot create/complete payments; staging test charge reconciles amount/currency/order/provider reference; duplicate/out-of-order events are idempotent and observable.

### P1.5 Green release build and lint checks

- **Files:** `apps/api/src/vendors/vendors.service.ts:431`; API lint configuration/code; build pipeline/environment.
- **Recommendation:** fix lint error, reduce warnings to a reviewed baseline, provide Prisma engine in CI, run builds in supported environment; resolve web `spawn EPERM` in CI diagnosis.
- **Acceptance:** API/web typecheck, lint, unit tests and production builds pass in clean CI from lockfile; build artifacts include migrations and generated client; no production DB URL is needed at build time.

## P2 — required before broad release

### P2.1 Centralize brute-force protection

- **Files:** `apps/api/src/auth/auth.controller.ts` (`attempts` Map and `rateLimit`).
- **Recommendation:** shared rate limit store/gateway policy, trusted-proxy configuration, account+IP signals and alerting.
- **Acceptance:** rate limit remains effective across multiple API instances/restarts and does not expose account existence.

### P2.2 Close Origin/CSRF policy gaps

- **Files:** `apps/api/src/common/origin.guard.ts`, `apps/api/src/main.ts`, auth cookie setup.
- **Recommendation:** explicit originless route policy and CSRF protection for cookie-authenticated state changes; documented webhook exceptions.
- **Acceptance:** browser cross-origin mutation tests fail; required webhook/server integrations continue only with signature/authentication.

### P2.3 Replace generic foundation route and finish module routes

- **Files:** `apps/web/src/app/[section]/page.tsx`, navigation definitions, missing module pages/services.
- **Recommendation:** map every navigation item to a real implemented route or remove/disable it with clear entitlement state.
- **Acceptance:** route inventory has no generic “not implemented” page linked from authenticated navigation; each shipped workflow has loading/error/empty/success states.

### P2.4 Complete notifications and account security features

- **Files:** `apps/web/src/app/settings/page.tsx:151`; API settings/auth; notification infrastructure.
- **Recommendation:** implement notification preferences/delivery or remove unsupported UI promises; add MFA if in launch requirements; configure email provider and delivery status/retry.
- **Acceptance:** documented event matrix has successful email/in-app flows, preference enforcement and delivery-failure visibility; MFA claims match implementation.

### P2.5 Verify document and attendance evidence operations

- **Files:** `apps/api/src/documents/document-storage.ts`, document and attendance controllers/services, env schema.
- **Recommendation:** validate file contents, scan/quarantine malware, require durable private storage, define retention/consent/access audit and restore procedure.
- **Acceptance:** unauthorized tenant cannot download files; encrypted objects restore with backed-up key; malicious/oversize/mismatched files rejected; retention test passes.

### P2.6 Validate payroll and statutory behavior

- **Files:** `apps/api/src/payroll/*`, `apps/web/src/app/payroll/*`, schema payroll models.
- **Recommendation:** obtain jurisdiction-specific payroll review, golden datasets, rounding/tax/statutory tests, immutable finalized periods and payslip delivery.
- **Acceptance:** domain owner signs calculations against approved reference cases; finalized payroll is reproducible and changes are auditable.

### P2.7 Complete SaaS lifecycle and seat enforcement

- **Files:** `apps/api/src/services/plan-entitlement.service.ts`, employee/manual provisioning, subscription guards/services and commerce pages.
- **Recommendation:** verify every employee/user creation path, race-safe limit checks, additional seats, plan change/proration, renewal/expiry/grace/suspension and invoices.
- **Acceptance:** API integration tests exercise limits under concurrent requests and all lifecycle states; UI/backend plan price/entitlement snapshots agree.

### P2.8 Reconcile schema with full migration history safely

- **Files:** `apps/api/prisma/schema.prisma`, 21 migration directories, extra schema copies at root/API.
- **Recommendation:** run schema/migration comparison only in isolated disposable DB; verify production migration state separately through an approved read-only process; document canonical schema and forward-fix strategy.
- **Acceptance:** disposable PostgreSQL reaches schema-equivalent state from empty DB; checksums reviewed; no destructive production migration without backup/restore evidence.

### P2.9 Add frontend, integration, E2E and isolation test coverage

- **Files:** `apps/web/package.json` (placeholder test script), `apps/api/test/e2e/hrms.e2e-spec.ts`, new test suites.
- **Recommendation:** implement frontend tests, API integration suite, E2E against ephemeral DB, migration smoke tests, auth/authorization/tenant boundary tests.
- **Acceptance:** CI executes named suites and reports coverage; no suite requires production credentials or mutates external resources.

### P2.10 Establish monitored release and recovery operations

- **Files:** deployment pipeline/platform settings (not present in repo); `DEPLOYMENT_GUIDE.md`; health module; backup scripts.
- **Recommendation:** codify Vercel/Render build/start/health/env settings, one migration job, alerts, rollback, RPO/RTO, DB and document restore drill.
- **Acceptance:** staging deploy and rollback rehearsed; readiness gates traffic; restore drill meets agreed RPO/RTO; operators can see queue/payment/email failures.

## P3 — polish and maintenance

### P3.1 Accessibility and responsive QA

- **Files:** all `apps/web/src/app/` and component routes.
- **Recommendation:** keyboard, focus, labels, contrast, screen-reader and small-screen QA for forms, tables, dialogs, navigation and proof-capture flow.
- **Acceptance:** automated accessibility scan plus manual keyboard checks pass for launch-critical routes.

### P3.2 Reduce lint warnings and update lint command

- **Files:** API/web source and `apps/web/package.json` (`next lint` deprecation).
- **Recommendation:** remove unused imports/`any`, fix hook dependencies and image optimization warnings, migrate to ESLint CLI.
- **Acceptance:** lint exits zero without unreviewed warnings and works on declared Next version.

### P3.3 Align documentation and clean tracked project inventory

- **Files:** `README.md` status section; root and API schema backups/fix scripts/artifacts.
- **Recommendation:** update status to match implementation and label archival artifacts with ownership/purpose; do not delete recovery files without explicit review.
- **Acceptance:** onboarding docs identify canonical schema, actual module status, deployment settings and safe commands; archived artifacts are unambiguous.

## Recommended sequence

1. P1.1 credential activation flow.
2. P1.2 remove fake operational dashboard content.
3. P1.3 tenant/privilege integration tests and fixes.
4. P1.4 payment production controls and reconciliation.
5. P1.5 green CI builds/lint and reliable deployment pipeline.
6. P2 operational storage, notifications, payroll validation, migration rehearsal and recovery controls; then P3 polish.

## Phase 3 verification update (2026-12-23)

**Phase 2:** IMPLEMENTATION COMPLETE — LIVE QA PENDING. This status is retained; no live P0 workflows were run in this continuation.

| Phase 3 gate | Result | Evidence / remaining work |
|---|---|---|
| Existing P1 implementation review | Reviewed; no application permission, employee search, lifecycle, or payment-mode defect was reproduced in the reviewed source and tests. | Prior commits `a28a2f4`, `cf43ac1`, `9d6fd37`, and `bc885c5` are present in history. Platform and tenant guard, employee search/lifecycle, activation, payment, dashboard, session, and action-state tests are included in the full API/web runs. The four demo dashboard widgets are not rendered by the customer dashboard route. |
| P1.4 checklist discovery | Confirmed from this master list as production payment configuration and reconciliation. | Production validation rejects sandbox mode; sandbox completion is disabled in production; PayU verification/webhook logic and tests exist. No staging payment was performed and the deployed payment mode could not be inspected, so live reconciliation/disabled mode is NOT VERIFIED. |
| Automated validation | COMPLETE for local checks below. | API: `pnpm --filter @hrm/api test --runInBand` — 97 suites, 1,101 tests passed. Web: `pnpm --filter @hrm/web test` — passed. API/web typechecks and production builds passed in this repository session. API lint: 0 errors, 608 warnings. Web lint: 0 errors, 51 warnings. |
| Web lint command portability | FIXED. | The package script used POSIX-only `ESLINT_USE_FLAT_CONFIG=false` syntax and failed under Windows. It now invokes `apps/web/scripts/lint.mjs`, which sets the variable through Node and runs the same ESLint command. |
| Deployment verification | BLOCKED / NOT VERIFIED. | `render services list` failed while connecting to the Render API because the configured machine proxy refused the connection. API/web deployed commit SHAs and health checks were therefore unavailable. No deployment was triggered. |
| Mandatory live QA | BLOCKED / NOT VERIFIED. | Authorized staging login/test-account access and database verification were unavailable in this run. No cross-tenant API probe, employee mutation, invitation, leave approval, asset operation, or staging payment was performed. Request authorized staging account access and working Render API connectivity before claiming live QA. |

**Phase 3 status:** automated implementation checks complete, deployment and live QA pending. The implementation and automated-validation gates must not be represented as deployment or production verification. No production/customer data was changed.

## Phase 4 UI/UX verification update (2026-12-23)

| P2 item | Phase 4 result | Evidence / remaining work |
|---|---|---|
| P2.3 Generic foundation route and navigation targets | UI route inventory verified; no Phase 4 defect reproduced. | The generic single-segment route calls Next.js `notFound()`. A regression test now verifies that every literal href in the customer and platform sidebar navigation resolves to an app page and that the generic route remains a 404. This does not certify every workflow's loading/error/empty/success states; those still need route-specific review. |
| P2.4 Notifications and account security UI | Existing unsupported channels are clearly labeled unavailable; no UI promise or broken control was reproduced. | Notification settings explain that Push/SMS providers are unavailable and expose supported email preferences. No MFA launch requirement is documented here. Email delivery, preference enforcement, retry/status, and security backend requirements remain open until verified end to end. |
| P2.9 Frontend, integration, E2E and isolation coverage | Partially addressed. | Added the sidebar route inventory regression test to `apps/web/src/lib/navigation-routes.test.mjs` and included it in the web test script. Full frontend behavior, API integration, ephemeral database, migration, E2E and tenant isolation coverage remain open. |
| Other P2 items | No changes in this UI-only phase. | P2.1, P2.2, P2.5-P2.8, and P2.10 remain as previously documented; they require backend, operational, domain, or staging work outside this phase's verified UI scope. |

**Phase 4 status:** UI source review and targeted navigation regression coverage completed; no independently verified user-facing defect required an application behavior change. Automated validation, deployment, and live browser QA results are recorded with the Phase 4 delivery report. Existing Phase 1, Phase 2, and Phase 3 status is unchanged.

## Phase 4 expanded P2 acceptance mapping (2026-12-23)

The criteria below are quoted from the P2 items above. “Blocked” means the repository change alone cannot establish the acceptance evidence; it is not a pass.

| Item and exact acceptance criterion | Source evidence / root cause | Phase 4 disposition |
|---|---|---|
| **P2.1:** “rate limit remains effective across multiple API instances/restarts and does not expose account existence.” | `AuthController` keeps failed-attempt counters in a process-local `Map`; trusted proxy IP selection and normalized email+IP login keys exist, but counters do not survive restarts or synchronize instances. | **NOT COMPLETE — infrastructure dependency.** A shared store or gateway policy and its staging configuration are absent. No Redis service/configuration was invented or added. Multi-instance/restart behavior remains unverified. |
| **P2.2:** “browser cross-origin mutation tests fail; required webhook/server integrations continue only with signature/authentication.” | `OriginGuard` rejects disallowed origins and originless mutations carrying auth cookies, while allowing originless non-cookie server calls; payment/email webhook handlers have signature/bearer checks. Guard unit tests cover these branches. The guard was introduced in commit `7ad1cb3`. | **CODE IMPLEMENTED; integration verification pending.** No application change was needed. Real browser-origin and provider webhook tests require staging endpoints and authorized configurations. |
| **P2.4:** “documented event matrix has successful email/in-app flows, preference enforcement and delivery-failure visibility; MFA claims match implementation.” | Email queue, supported email preferences, in-app notifications, delivery attempt/status records and retry paths exist. UI marks Push/SMS unavailable. This checklist contains no MFA launch requirement; settings UI says two-factor authentication is unavailable. | **PARTIAL.** Added [`NOTIFICATION_EVENT_MATRIX.md`](NOTIFICATION_EVENT_MATRIX.md) from code paths and existing tests. Local code and unit coverage exist for implemented flows, but live delivery/inbox, end-to-end preference enforcement and deployment webhook readiness are not verified. MFA remains explicitly unavailable and must not be advertised. |
| **P2.5:** “unauthorized tenant cannot download files; encrypted objects restore with backed-up key; malicious/oversize/mismatched files rejected; retention test passes.” | Storage validates size, extensions and file signatures, encrypts PostgreSQL objects, supports private R2/Cloudinary providers, and document/attendance access is tenant-scoped. No malware scanner/quarantine or retention/restore test evidence is present. | **PARTIAL — infrastructure and policy dependencies.** Oversize/mismatched rejection and scoped code tests exist. Malware scanning, production object privacy, key backup, retention policy execution and isolated restore remain unverified. |
| **P2.6:** “domain owner signs calculations against approved reference cases; finalized payroll is reproducible and changes are auditable.” | Payroll code stores finalized timestamps/actor and blocks mutation of finalized periods; calculation/statutory tests exist. No approved jurisdiction-specific golden dataset or domain-owner sign-off is in the repository. | **PARTIAL — domain approval blocked.** The calculation code cannot be certified from generic fixtures. No payroll law, tax formula, or golden result was invented. |
| **P2.7:** “API integration tests exercise limits under concurrent requests and all lifecycle states; UI/backend plan price/entitlement snapshots agree.” | Employee creation serializes on the organization row before quota checks; platform invitations use the same organization lock; plan/price/entitlement snapshots and lifecycle tests exist. The earlier audit still identifies additional-seat purchase, proration, renewal/grace and invoice gaps. | **PARTIAL.** Local unit/concurrency coverage exists, but the real-PostgreSQL integration suite has not run in this environment, and SaaS commercial lifecycle gaps remain. No database or billing behavior was changed without a verified failing case. |
| **P2.8:** “disposable PostgreSQL reaches schema-equivalent state from empty DB; checksums reviewed; no destructive production migration without backup/restore evidence.” | The migration reconciliation report records a disposable PostgreSQL simulation with empty Prisma schema diff for its reviewed sequence and explains checksum line-ending differences. It also records production-specific unresolved history at its audit date and requires an approved read-only recheck. | **PARTIAL — current-state verification blocked.** No production migration command was run. Current Render migration history and fresh empty-database replay were not available in this run. The integration preflight now compares all local migration names against database history before fixture creation. |
| **P2.9:** “CI executes named suites and reports coverage; no suite requires production credentials or mutates external resources.” | A two-tenant PostgreSQL API E2E suite already exercises admin/HR/employee workflows and cross-tenant denial, but had no package script, a hard-coded old workspace root and a six-migration assumption. | **PARTIALLY IMPLEMENTED.** Added `test:integration`, removed the stale root/count assumptions, and added unit tests for full migration-history comparison. The E2E itself is explicitly restricted to local `hrm_dev` and requires a verified backup; no CI workflow, fresh ephemeral database, frontend browser E2E, or executed integration result is established. |
| **P2.10:** “staging deploy and rollback rehearsed; readiness gates traffic; restore drill meets agreed RPO/RTO; operators can see queue/payment/email failures.” | `render.yaml` and `DEPLOYMENT_GUIDE.md` describe a pre-deploy migration command and readiness health path. Application logs expose queue/payment/email failure events. Render service access failed at the configured proxy during verification. | **NOT COMPLETE — deployment/operations dependencies.** No exact deployed SHA, health/readiness result, alert destination, rollback rehearsal, agreed restore evidence or RPO/RTO drill can be verified. No live configuration was changed. |

### Phase 4 implementation changes

- `apps/api/package.json`: adds the named, serial `test:integration` command for the existing guarded PostgreSQL E2E suite.
- `apps/api/test/e2e/hrms.e2e-spec.ts`: removes a hard-coded path from another workstation and replaces a stale six-migration count with full local-vs-database migration-name checks. The suite still refuses non-local/non-`hrm_dev` targets and requires an externally stored backup whose SHA-256 matches an explicit expected value.
- `apps/api/src/staging/migration-history.ts` and `.spec.ts`: implement and test the exact migration-history comparison used before E2E fixture writes.
- `audit-report/production-readiness/NOTIFICATION_EVENT_MATRIX.md`: records implemented email/in-app event paths, preference rules, failure visibility, and unverified live delivery.

### Phase 4 local validation (2026-12-23)

| Check | Result | Evidence / limit |
|---|---|---|
| API tests | PASS | `pnpm --filter @hrm/api test --runInBand` — 98 suites, 1,103 tests passed. |
| Focused migration-history tests | PASS | `pnpm --filter @hrm/api test --runInBand src/staging/migration-history.spec.ts` — 1 suite, 2 tests passed. |
| Integration-suite discovery | PASS | `pnpm --filter @hrm/api exec jest --config test/jest-e2e.json --runInBand --listTests` lists `apps/api/test/e2e/hrms.e2e-spec.ts`; no database fixture writes were run. |
| Web tests | PASS | `pnpm --filter @hrm/web test`, including the Phase 4 sidebar route checks. |
| API and web typechecks | PASS | `pnpm --filter @hrm/api typecheck`; `pnpm --filter @hrm/web typecheck`. |
| API and web builds | PASS | `pnpm --filter @hrm/api build`; web build passed with `API_INTERNAL_HOSTPORT=127.0.0.1:4000` and placeholder `NEXT_PUBLIC_URL=https://hrm-build.invalid`. The sandbox attempt hit `spawn EPERM`; the same build passed outside the sandbox. |
| API and web lint | PASS WITH EXISTING WARNINGS | API: 0 errors, 608 warnings. Web: 0 errors, 51 warnings. |
| `git diff --check` | PASS | Run after the complete Phase 4 diff review. |
| Database integration, migration replay, Render/browser QA | NOT RUN / BLOCKED | No verified disposable database + backup/hash + manifest was supplied for the guarded E2E suite. Render API access is blocked by the configured proxy; therefore live SHA, `/health`, readiness, browser console/network, role workflow, responsive and cross-tenant staging evidence are unavailable. No production configuration or database was changed. |

**Phase 4 status:** `IMPLEMENTATION COMPLETE — LIVE VERIFICATION BLOCKED` for the safely actionable local test-harness and P2.2 changes. Phase 4 is **not complete** under the definition above: P2.1, P2.4, P2.5, P2.6, P2.7, P2.8, P2.9 and P2.10 still have the specifically listed external, domain, or integration evidence gaps. Phase 1, Phase 2 and Phase 3 status remains unchanged.

## Final Phase 4 UI/UX and consistency pass (2026-12-23)

The request says “13 requirements” but numbers 14 headings. The report tracks all 14 headings so that none is silently dropped.

| Requirement and acceptance criterion | Root cause and implementation | Verification and result |
|---|---|---|
| **1. Text encoding:** find and fix visible broken Unicode, punctuation, Hindi/English, labels, notifications, reports and PDFs; use UTF-8. | Source scan found no confirmed mojibake in the inspected TypeScript/JavaScript application sources; PowerShell had rendered valid Unicode incorrectly. Extended known-marker checks. No PDF corruption was reproduced. | Web source-encoding test passes. PDF visual rendering was not separately browser-verified. |
| **2. Rupee display:** use consistent INR symbol, precision and negative values throughout money displays and generated documents. | `Intl.NumberFormat` inherited host locale for INR. Set INR locale to `en-IN` and exactly two decimals; other currency locales remain unchanged. | Currency tests cover Indian grouping, positive and negative values, and INR/AED labels. Browser monetary values and generated PDF rendering were not seeded/verified. |
| **3. Responsive layouts:** inspect major pages at 1440/1024/768/390/360; preserve functionality. | No horizontal overflow reproduced on the 15 sampled module routes using a synthetic signed-in account. | Headless local Chromium loaded dashboard, employees, attendance, leave, payroll, documents, assets, helpdesk, training, lifecycle, recruitment, projects, reports, settings and subscription at all five widths. Dynamic API calls returned synthetic unavailable responses, so loaded-data workflows remain unverified. |
| **4. Mobile overflow:** no unintended horizontal scrolling; tables remain usable. | No document-level horizontal overflow was measured on those 75 route/viewport combinations. | Same Chromium run; every measured document width matched the viewport. This does not prove every data-rich table/dialog state. |
| **5. Search bars:** search controls, placeholder, clear button and toolbar must remain usable. | No clipped search was reproduced in the source review; recruitment search control stays in a wrapping toolbar. | Recruitment route was included in viewport checks. Text filtering with populated synthetic jobs was not run. |
| **6. Footer:** footer must wrap and remain readable without clipping/overlap. | Shared dashboard footer uses a wrapping text paragraph in a full-width flex-column shell; no clipping defect reproduced. | Chromium confirmed footer presence on rendered app routes and no page-level overflow. Long-text screenshots were not captured. |
| **7. Dialogs:** fit viewport, scroll, and keep controls accessible. | Existing modal viewport sizing utility and tests already cover bounded width/height and overflow scrolling; no new modal regression was found. | Web dialog viewport regression tests pass. Actual open-dialog browser interactions were not exercised in this synthetic-data run. |
| **8. Developer notes:** no internal debug/TODO/implementation details visible to customers. | Inspected visible states; the local-only `EmployeeDocuments` demo component is not mounted by the customer route (the persisted documents workspace is used). | Source route inventory and browser UI review found no visible developer note in sampled routes; no strings or customer help text were removed. |
| **9. Settings placeholders:** implement supported controls or clearly disable/label unsupported ones; no fake success. | Notification settings retain supported email preferences and label unsupported Push/SMS and MFA capabilities unavailable; no unsupported control change was necessary. | Settings route rendered without page overflow at five widths. Existing settings tests pass; settings mutation workflows were not tested against a live API. |
| **10. Sidebar highlights:** one correct route item, nested matching, query/trailing slash stability. | Broad `pathname.startsWith` matching highlighted parent and child for nested prefixes. Added segment-aware deepest-match helper and used the visible permission-filtered settings list. | Four new navigation-state tests pass for nesting, prefix collisions, query/hash/trailing slash and root. |
| **11. Headings:** module labels and breadcrumbs match page content and terminology. | Recruitment Jobs breadcrumb used a decorative home glyph and wide spacing before the module trail, which reduced clarity. Replaced it with a readable “Recruitment > Jobs” breadcrumb. | Recruitment route renders at all five viewport widths; web typecheck/build pass. |
| **12. Subscription employee counts:** use authoritative active employee, limit, pending invitation and add-on data; no hard-coded count. | Platform organization usage counted every stored employee profile, including non-billable archived/inactive records. Switched it to `countBillableEmployees`. Subscription plan UI also compared user count against employee-only limits and displayed limits interchangeably; separate limit calculations and labels now use each relevant entitlement. | API platform usage regression and web plan usage boundary tests pass. Existing entitlement/add-on tests remain green. Live tenant records were not queried. |
| **13. Onboarding comment sharing:** persist comments; authorize by role/task/case/tenant; never disclose private HR comments without permission. | Lifecycle task comments are persisted and scoped by organization, case access and assignee/manager task access. Schema has no private/internal comment flag, so there is no hidden-comment state to leak. No visibility bypass reproduced. | Added tests for permitted persistence, comment trimming, wrong-assignee denial and foreign-tenant 404/no write; lifecycle service tests pass. Live role workflow not run. |
| **14. Recruitment publishing:** enforce role permission and plan entitlement in API; UI must reflect authorization. | API already requires `recruitment.manage.job-openings` and the subscription access guard rejects plans without Recruitment. Jobs UI did not check the permission and exposed Publish/Unpublish/Close and Post Job to read-only users. Gated those controls with the same org-admin/HR-manager + permission rule. | Added frontend permission matrix and API rejection test. Existing subscription guard test rejects Professional plans lacking recruitment entitlement. No plan bypass added. |

### Final-pass validation

| Check | Actual result |
|---|---|
| API tests | PASS — 98 suites, 1,107 tests. |
| Focused API tests | PASS — platform, employee-lifecycle and recruitment suites; 66 tests. |
| Web tests | PASS — all package test commands, including currency, navigation, usage and recruitment permission regressions. |
| API/web typecheck | PASS. |
| API build | PASS. |
| Web production build | PASS with temporary local build origins (`API_INTERNAL_HOSTPORT=127.0.0.1:4000`, `NEXT_PUBLIC_URL=https://hrm-local-validation.invalid`); no deployed configuration was changed. |
| API/web lint | PASS with existing warnings: API 611, web 51; zero lint errors. |
| `git diff --check` | PASS. |
| Browser | Synthetic local Chromium run covered 15 modules × five widths; no document-level overflow. Data APIs were intentionally synthetic 404s, so data-dependent interactions, populated tables, modal workflows and browser console behavior with a real backend remain unverified. |
| Render deployment and live staging | NOT VERIFIED in this pass; no deployment or live data mutation was performed. |

**Final Phase 4 UI/UX status:** **IMPLEMENTATION COMPLETE — LIVE VERIFICATION BLOCKED.** The identified local application defects in this pass are fixed and automated checks pass. Full data-backed browser interaction and deployment verification remain external dependencies, so Phase 4 is **INCOMPLETE** under the release definition until those checks are completed.

## Phase 5 security and company administration (2026-12-23)

The prompt requests “16 requirements” but headings 2 through 16 enumerate 15 capabilities. All 15 are tracked here. Phase 4 remains **INCOMPLETE** as recorded above.

| Requirement and acceptance focus | Existing implementation / root cause | Phase 5 work and status |
|---|---|---|
| **1. MFA:** TOTP enrollment, encrypted secret, hashed one-use recovery codes, MFA login challenge, disable/recovery and audit. | No MFA service or persisted MFA state existed; the security settings page marked MFA unavailable. | **IMPLEMENTED LOCALLY; LIVE QA PENDING.** Authenticated enrollment, encrypted AES-GCM TOTP storage, challenge-gated login, 5-attempt/5-minute challenge, hashed one-use recovery codes, disable with other-session revocation, and audit events are implemented. Additive migration `20261224130000_user_mfa` is authored but has not been applied to staging. Provider-independent TOTP, auth service and controller regression tests pass. |
| **2. Organization SSO:** secure OIDC authorization code, state/nonce/PKCE, issuer/audience/signature checks and safe account linking. | No organization provider model/configuration or OIDC flow exists; Google sign-in is explicitly unavailable. | **NOT IMPLEMENTED.** No provider credentials/domain approval were available and no unverified email linking was introduced. Requires an audited provider flow and approved tenant identity policy. |
| **3. Activity audit logs:** attributed immutable actions, search, filters, paging, permission and tenant isolation. | Existing `AuditLog` is append-only through application APIs; security-sensitive actions, employee/leave/payroll/setup/session paths write audit rows. Platform audit access uses `platform.tenants.view`, search filters and bounded pagination. | **PARTIAL / EXISTING.** No deletion/update path was found in the active user-facing audit API. A complete event-matrix audit and browser validation remain outstanding. |
| **4. Session management:** list/revoke current or individual/other sessions; rotate/expire refresh tokens; keep tokens server-side. | `Session` stores refresh-token hashes, rotation is atomic, JWT requests check live session state, and personal session APIs scope by user and revoke transactionally. | **EXISTING CODE; targeted tests present.** No raw refresh token is returned to the frontend. Full concurrent-refresh and live device workflow verification remains outstanding. |
| **5. Custom roles:** create/edit roles, assign catalog permissions, forbid built-in/system edits and privilege escalation. | Existing UI/API only edited non-system roles; a user with `roles.manage` could assign any non-platform permission, including permissions they did not hold. | **IMPLEMENTED LOCALLY.** Added custom-role creation and limited non-admin catalogs/assignments to permissions held by the delegating manager; platform permissions and system roles remain forbidden. Added API tests and UI form. |
| **6. Holiday calendar:** scoped CRUD, validation, no duplicate entries and no historical rewrite. | Organization holiday CRUD validates tenant-owned branch/department scopes and duplicate name/date/scope; leave calculations query active holidays. | **EXISTING CODE.** No destructive calendar recalculation was added. Timezone edge/live calendar workflows remain to verify. |
| **7. Attendance regularisation:** employee request/reason, separated review, preserved original and audit. | Implemented tenant-scoped request/review lifecycle, employee UI, HR approval/rejection, attendance integration and audit; self-review is prohibited. Original attendance values are retained in audit history before approved changes. | **IMPLEMENTED LOCALLY; MIGRATION AND LIVE VERIFICATION BLOCKED.** Additive migration `20261224140000_attendance_regularisation`; API service regression coverage added. Production/staging migration was not run. Browser form uses explicit UTC input. |
| **8. Overtime approvals:** policy-based requests, approval/audit/reporting and existing payroll integration only. | Employees can request minutes only against a completed attendance day; HR can approve/reject with separation and audit. Approved minutes are included in payroll calculation details, while monetary pay remains tied to configured salary components and verified organization rules. | **IMPLEMENTED LOCALLY; MIGRATION AND LIVE VERIFICATION BLOCKED.** Additive migration `20261224150000_overtime_approvals`; focused regression coverage added. No overtime earnings rate was invented. |
| **9. Employee test account:** controlled synthetic staging employee with least-privilege verification and provisioning instructions. | Guarded staging demo provisioning can create organization roles/memberships and synthetic employee fixtures. | **PARTIAL / LIVE BLOCKED.** Existing provisioning procedure is available, but no authorized staging account was provisioned or tested in this pass. No credentials were created or disclosed. |
| **10. Departments:** create/edit/deactivate, uniqueness, head/manager relations, prevent harmful deletion and tenant checks. | Settings service implements tenant-scoped CRUD, case-insensitive duplicate prevention, relation validation, soft deactivation and audit. | **EXISTING CODE; tested.** No schema change needed. |
| **11. Department assignment:** assign during employee create/edit and prevent cross-tenant relations. | Employee create/update validates department, designation and branch against the active organization and audits changes. | **EXISTING CODE; tested.** No cross-tenant assignment path was reproduced. |
| **12. Organization timezone:** valid IANA selector, timezone-aware business logic and stable UTC storage. | API validates IANA identifiers and stores organization timezone; web picker exposed only UTC and three regional choices. | **PARTIALLY IMPLEMENTED.** Picker now offers browser/runtime-supported IANA zones and preserves a currently stored value. A complete pass over all date display/business-rule consumers and DST integration tests remains outstanding. |
| **13. Statutory company details:** jurisdictional identifiers, validation, sensitive access and no legal-compliance claims. | Payroll has an encrypted organization statutory profile for applicability/establishment identifiers and permissioned payroll configuration. Company profile stores general identity/address. | **PARTIAL / DOMAIN REVIEW NEEDED.** No legal validation or compliance claim was added. Jurisdiction-specific identifier policy and access review remain outstanding. |
| **14. Organization setup wizard:** validated profile, statutory, timezone, departments/designations, holidays, employee, roles and notification steps. | Existing ten-step wizard reports dependency-based completion, links to real settings, allows returning to steps, and does not block unrelated modules. | **PARTIAL / EXISTING.** Wizard does not represent every requested setup substep independently (for example designations and notification details); progress and workflow tests remain. |
| **15. Setup progress:** server-side save/resume, per-tenant state, edits and dependency-based completion. | Progress is stored in organization settings JSON, scoped through active organization membership, and audited. Completion derives from current dependencies. | **EXISTING CODE; tests present.** Persistence is not localStorage-only. Cross-session/device live verification was not performed. |

### Phase 5 local changes

- `apps/api/src/settings/settings.service.ts`, `settings.controller.ts`, and `role-permissions.dto.ts`: add custom organization role creation and restrict delegated permission assignment to the manager’s own permission set unless the actor is the organization administrator.
- `apps/api/src/settings/settings.service.spec.ts`: cover custom role creation, role audit, and prevention of privilege escalation.
- `apps/web/src/app/settings/roles/page.tsx`: expose custom role creation to authorized role managers.
- `apps/web/src/app/settings/WebsiteSettingsPanel.tsx`, `apps/web/src/lib/timezones.ts`, and `timezones.test.mjs`: offer supported IANA timezone identifiers while preserving an existing value.

### Phase 5 MFA implementation update (2026-12-24)

- `apps/api/prisma/schema.prisma` and `apps/api/prisma/migrations/20261224130000_user_mfa/migration.sql`: add encrypted MFA secret state, recovery-code hashes and short-lived login challenges. Migration is additive and has not been run against any database.
- `apps/api/src/auth/mfa-crypto.ts`, `mfa.controller.ts`, `auth.service.ts`, and `auth.controller.ts`: add TOTP enrollment, encrypted secret persistence, hashed recovery codes, login challenge, attempt/expiry limits, audit events and session revocation on disable.
- `apps/web/src/app/settings/MfaSettingsPanel.tsx`, `settings/page.tsx`, `app/login/page.tsx`, and `lib/auth.ts`: expose enrollment/recovery and complete MFA login challenge flow.
- `apps/api/src/auth/mfa-crypto.spec.ts` and `auth.service.spec.ts`: cover encryption, TOTP, recovery codes and challenge-gated session creation.
- Validation: focused auth/MFA tests **68 passed**; full API tests **100 suites / 1,121 tests passed**; web tests passed; API and web typechecks passed; API and web production builds passed; API lint passed with 612 existing warnings and web lint passed with 51 existing warnings; Prisma schema validation passed. Live staging migration and browser/device verification are blocked by unavailable Render/staging access.

### Phase 5 attendance workflows update (2026-12-24)

- `apps/api/prisma/schema.prisma` and migrations `20261224140000_attendance_regularisation` / `20261224150000_overtime_approvals`: add tenant-scoped workflow tables and status enums. Neither migration has been applied to a database.
- `apps/api/src/attendance/attendance.service.ts`, `attendance.controller.ts`, and DTOs: employee requests, tenant-scoped HR decisions, one-reviewer separation, validation and immutable audit records for regularisation and overtime.
- `apps/api/src/payroll/payroll.service.ts`: include approved overtime minutes by date in payroll calculation details. No monetary rate is configured or inferred.
- `apps/web/src/components/attendance/AttendanceRegularisationPanel.tsx`, `apps/web/src/app/attendance/page.tsx`, and `apps/web/src/lib/attendance.ts`: employee request and HR review UI for both workflows.
- Validation: focused attendance suite **85 passed**; API and web typechecks passed; API production build passed; web production build passed (84 static pages); API lint completed with 614 warnings and no errors. Live workflow and migration verification remain blocked by unavailable staging access.

**Phase 5 status:** **INCOMPLETE.** MFA, attendance regularisation and overtime approvals are implemented locally with unapplied migrations. Organization OIDC SSO remains missing; staging employee verification and complete statutory/domain and all-consumer timezone checks remain outstanding. No database operation, live configuration change, or deployment was performed. Prisma validation initially could not download its engine; the local client was subsequently generated successfully from the schema.

## Phase 6 progress

- **Sub-phase A — employee and organization data: IMPLEMENTED LOCALLY.** Commit `994286ecc617ac74ac0fb63e90575305bcaf34a6` added required department assignment when active departments exist, an unassigned employee filter, organization-timezone attendance date helpers, and Asia/Kolkata/UTC/DST/overnight regression tests. Local API tests, web tests, typechecks and builds passed. Render/live tenant verification was not performed.
- **Sub-phases B–F: NOT IMPLEMENTED.** Attendance/leave integration, payroll, reports, module consolidation and optional-module/navigation cleanup remain outstanding.

## Phase 7 email onboarding, setup and commercial workflows

| Scope | Status | Verified implementation / remaining work |
|---|---|---|
| 1. Company-domain email onboarding | **PARTIAL; live verification pending** | Existing provider setup, DNS diagnostics, sender authorization, test-send and production readiness infrastructure remains. This change did not extend its onboarding UI or verify provider delivery. |
| 2. First-login setup wizard | **PARTIAL** | Existing dependency-aware wizard remains; this change did not add every required setup step or complete its workflow tests. |
| 3. Setup progress checklist | **PARTIAL** | Existing tenant-scoped setup state remains; this change did not add concurrency-safe completion recomputation tests. |
| 4. Setup save/resume | **PARTIAL; live verification pending** | Existing server persistence remains. Logout/login and multi-session persistence were not verified in this change. |
| 5. Company onboarding checklist | **PARTIAL** | Existing wizard state is reused; email and subscription readiness are not unified into one checklist. |
| 6. Plan 1 and Plan 2 pricing | **PARTIAL; API tested** | Approved schedule remains the source. A new Plan 1 India checkout consumes approved pricing; Plan 2 is blocked in order creation, payment-session creation, PayU callbacks and signed webhook processing unless the server flag is enabled. Other regions remain display-only because configured PayU accepts INR only. |
| 7. Employee add-on pricing | **NOT IMPLEMENTED in payment lifecycle** | Approved add-on prices and calculation helpers exist, but no approved-rate add-on payment/order is connected. Existing legacy capacity checkout is separate. |
| 8. Pro-rata billing | **PARTIAL** | Existing decimal-safe/time-based helper remains tested. No approved-rate employee add-on flow uses it yet. |
| 9. International geo-pricing | **PARTIAL; checkout blocked by provider support** | Region schedule is displayed. Checkout requires India confirmation and rejects non-IN orders because the configured PayU adapter only supports INR; no alternate gateway was configured. |
| 10. Currency lock after signup | **PARTIAL for new India orders** | Verified paid India orders persist country, INR, cycle and purchase quantities in tenant settings and set a six/twelve month subscription end date. Existing customers are not migrated; supported-country corrections and multi-provider currency lock are outstanding. |
| 11. Tax-inclusive checkout | **PARTIAL; India order math tested** | Server computes the approved inclusive total and stores taxable/tax minor units in the order snapshot; frontend checks session amount/currency equality. Verified orders now receive one immutable invoice record with amount, currency and pricing/tax snapshot. PDF/download and international invoice requirements remain open. |
| 12. Subscription feature restrictions | **PARTIAL / EXISTING** | Existing backend entitlement architecture remains. The Plan 2 gate is now rechecked at order, session and payment completion boundaries. The full module/status/role matrix and existing Plan 2 preservation tests remain outstanding. |
| 13. Upgrade calculations | **NOT COMPLETE** | Existing catalogue-based subscription actions remain; approved regional upgrade proration and explicit renewal price notice are not implemented. |
| 14. Discount codes | **NOT IMPLEMENTED** | No discount lifecycle or discount bypass tests exist. No rate was invented. |
| 15. Admin subscription experience | **PARTIAL** | Existing admin subscription screen remains; it does not display the new approved billing snapshot and full renewal/add-on/removal terms. |
| 16. Public pricing experience | **PARTIAL; UI updated** | Pricing still reads the approved endpoint. India Plan 1 links to the real approved-order/PayU flow; international selections explain checkout is not configured; Plan 2 remains unavailable. |
| 17. Payment state, verification and idempotency | **PARTIAL; existing provider tests plus new order test** | New orders use the existing signed PayU lifecycle and server-generated amount, transaction verification and idempotency. A unique invoice row is created within successful payment processing and exposed in tenant-filtered payment history. Full renewal/recovery state matrix and live gateway verification remain outstanding. |
| 18. Billing quantity and authoritative employee count | **PARTIAL; reconciliation displayed** | Signup estimate and purchased minimum quantity are persisted. Subscription API reuses the authoritative employee membership/profile rules, reports actual and current billable counts, and flags increases for administrator confirmation without charging or applying them automatically. An audited, confirmed add-on/payment flow and renewal-effective removal scheduling remain outstanding. |
| 19. Discount, currency and callback bypass resistance | **PARTIAL** | No discount exists. Plan 2 purchase restriction now also applies at callbacks/webhooks. Currency is restricted to confirmed India for this checkout path; complete persisted-country rules for existing subscription mutations remain open. |
| 20. Local quality and external verification | **LOCAL CHECKS PASSED; live verification pending** | Full API suite: 101 suites / 1,136 tests passed. Web test script passed. API/web typechecks passed. API/web production builds passed (web build used local placeholder origins only). API lint: 0 errors / 616 warnings; web lint: 0 errors / 51 warnings. Focused auth/schema/error-filter suite: 52 passed; focused Commerce/PayU/subscription suite: 67 passed; focused payroll suite: 29 passed. P2022's exact production column, migration status, and live login remain unverified because no affected DB/log connection is available. No live payment/email/DNS/deployment result is claimed. |

**Phase 7 status: INCOMPLETE.** India Plan 1 annual and six-month orders now calculate from the approved schedule, apply the ten employee floor, display included tax, and continue through the existing PayU signed/verified payment and provisioning lifecycle. Subscription management compares the signup estimate and purchased quantity with authoritative employee count without silently charging. Verified payments create durable invoice records. Plan 2 stays blocked by default at order, session and completion boundaries. International checkout, approved-rate add-ons, discounts, full setup/email integration, renewal automation and the full admin subscription experience remain incomplete. No live payment, email, DNS, deployment or browser success is claimed.

### Phase 7 approved India checkout implementation update (2026-12-24)

- `apps/api/src/commerce/commerce.controller.ts` and `commerce.service.ts`: add `POST /api/v1/checkout/approved-orders`, calculate India Plan 1 totals server-side for annual and six-month terms, apply the ten-employee minimum, snapshot included GST and billing inputs, and route the legacy yearly order endpoint through approved pricing. Legacy monthly catalogue checkout is rejected.
- Payment completion rechecks the Plan 2 gate for PayU callbacks and signed webhooks. Existing provider signature, amount, currency, provider reference and idempotency checks remain the activation boundary.
- `apps/api/src/provisioning/provisioning.service.ts`: paid approved orders persist billing country/currency/cycle and actual-versus-billable counts in organization settings and set the subscription term end date.
- `apps/web/src/app/checkout/page.tsx` and `pricing/page.tsx`: show the approved India total, country confirmation, employee estimate and minimum billable quantity, then open existing PayU checkout only after amount/currency match. Non-IN purchase remains unavailable due to provider support.
- `apps/api/src/platform/subscriptions.service.ts` and `apps/web/src/app/subscription/page.tsx`: report signup estimate, authoritative employee count, current billable quantity and unconfirmed increases; never auto-charge on reconciliation.
- `apps/api/prisma/schema.prisma` and migration `20261224160000_commerce_invoices`: add a unique invoice per commerce order with amount/currency and immutable pricing/tax snapshot. Verified successful payments create the invoice idempotently; tenant payment history returns its number and issue date.
- `apps/api/src/commerce/commerce.service.spec.ts`: adds approved checkout/minimum, Plan 2 gate and legacy catalogue rejection regression coverage.
- Validation: full API suite **101 suites / 1,136 tests passed**; web test script passed; API/web typechecks passed; API and web production builds passed; API lint **0 errors / 616 warnings**; web lint **0 errors / 51 warnings**; focused auth/schema/error-filter suite **52 passed**; focused payroll suite **29 passed**; focused Commerce/PayU/subscription suite **67 passed**. Web production build required sandbox escalation after `spawn EPERM`, then succeeded with local placeholder origins. The invoice migration is additive and was not applied to a database. No live provider or deployment verification was performed.

### Production login P2022 investigation (2026-12-24)

- The login credential query includes all scalar `User` fields plus platform role permissions and active memberships. The supplied production error includes `modelName: User` but omits Prisma's `column` metadata; the exception filter was dropping that field. The filter now logs a strictly validated SQL column identifier for P2022 while continuing to suppress raw error text and arbitrary metadata.
- The current User MFA fields (`mfaSecretEncrypted`, `mfaEnabledAt`, `mfaRecoveryCodeHashes`) are defined by `20261224130000_user_mfa`, an additive migration. Temporary credential fields are defined by `20261117180000_manual_customer_provisioning`. Static schema/migration consistency and auth login/session tests pass.
- The local `.env` files contain no `DATABASE_URL`, and no connected Render/database log tool is available. Therefore the exact missing production column, production migration status, live login result, and deployed SHA remain **unverified**. No database or user/session data was modified. Render staging's configured pre-deploy script performs migration status and reviewed `migrate deploy` before startup; the production deployment path was not available for inspection.
- Validation for this investigation: Prisma schema validation passed with a localhost placeholder (no database connection); focused auth/schema/error-filter tests passed **52 tests**; full API suite passed **101 suites / 1,136 tests**; API typecheck/build and lint passed. No live DB or login verification occurred.

## Phase 8 module structure, consolidation and product cleanup

| Scope | Status | Verified implementation / remaining work |
|---|---|---|
| Attendance and Shift navigation | **IMPLEMENTED LOCALLY; verification pending** | Shift Management is nested under Attendance with section navigation for overview, daily records, shifts/assignments, and corrections. Existing routes, APIs, assignments, timezone and overnight handling are preserved. |
| Company Hub consolidation | **IMPLEMENTED LOCALLY; verification pending** | Policies, company documents and engagement share `/company` sections. Existing `/policies`, `/documents`, and `/engagement` entry routes redirect into the hub; employee document routes and APIs remain. |
| Vendors and Projects Plan 2 | **EXISTING BACKEND GATE; full matrix pending** | Existing subscription entitlement guard restricts these modules and Plan 2 remains disabled unless its server gate is enabled. No Plan 2 purchase/enablement was performed; tenant data remains in place. |
| CRM/Sales placeholders | **IMPLEMENTED LOCALLY; verification pending** | Fake CRM module preference toggles and misleading dashboard Sales Overview placeholder removed; actual vendor purchases remain visible. |
| Fake invoice UI | **IMPLEMENTED LOCALLY; verification pending** | Placeholder dashboard invoice card, invoice settings entry and invoice prefix control removed. Commerce invoices and payment history remain available. |
| Production login P2022 | **UNRESOLVED; live evidence unavailable** | P2022 diagnostics now retain a validated missing-column identifier, but production migration status/column and login are unverified because no production database or log access is available. No migration or production data was changed. |
| Validation and delivery | **IMPLEMENTATION COMMITTED AND PUSHED** | API tests: 101 suites / 1,136 tests passed; web tests passed; API and web typechecks passed; API and web production builds passed (85 static web pages); API lint 0 errors / 616 warnings; web lint 0 errors / 51 warnings. Product cleanup commit `6e73198e8f1c77f7ec76830f2c7a443346f7448a` is pushed to `staging-deploy-fix-20261212`. |

**Phase 8 product cleanup: IMPLEMENTED LOCALLY, VALIDATED, COMMITTED AND PUSHED.** The full urgent request remains **INCOMPLETE** because production login P2022 has not been resolved or live-verified; the exact missing column and production migration state are unknown. No production database was accessed or changed.

## Phase 9 final QA and customer readiness (2026-12-24)

**Overall: INCOMPLETE / BLOCKED. CTO verdict: NOT CUSTOMER-READY.** Phase 9 adds local code consolidation and regression coverage but does not establish live customer readiness. Production P2022 remains unresolved and database-backed/live workflow verification is unavailable. See `PHASE_9_FINAL_QA_REPORT.md` for evidence and exact blockers.

| Acceptance area | Phase 9 status | Evidence / remaining work |
|---|---|---|
| TESTQA discovery and safe cleanup | **BLOCKED** | Static source/config search in specified code paths found no matches; no local/staging/production database access, ownership graph or before/after counts. No deletion performed. |
| Employee count and billing | **IMPLEMENTED; LIVE RECONCILIATION BLOCKED** | Centralized the existing approved billable-membership predicate across entitlement/subscription/platform/commerce and added regression coverage. Real tenant counts and all-module reconciliation unavailable; quantities/charges unchanged. |
| Platform Admin / HR Admin / Employee QA | **BLOCKED** | Unit authorization tests pass; authorized role accounts and full positive/negative UI/API journeys unavailable. |
| Payroll workflow | **IMPLEMENTED LOCALLY; E2E BLOCKED** | Unit suite passes; staging lifecycle, payslip and export evidence unavailable. |
| Leave workflow | **IMPLEMENTED LOCALLY; E2E BLOCKED** | Unit suite passes; full approval/timezone/attendance/payroll journey unavailable. |
| Email workflow | **IMPLEMENTED LOCALLY; LIVE DELIVERY BLOCKED** | Added accepted test-send readiness/dispatch regression and tests pass. Provider credentials, DNS and inbox delivery evidence unavailable. |
| Reports and exports | **IMPLEMENTED LOCALLY; DATA COMPARISON BLOCKED** | Existing unit tests pass; parsed known-data exports against authorized UI/API results not verified. |
| Responsive QA | **BLOCKED** | No browser target/server; six required viewport sizes and screenshots not run. |
| Permission audit | **BLOCKED** | Unit checks pass; complete endpoint inventory and live IDOR/cross-tenant/revocation checks not run. |
| Golden workflow | **BLOCKED** | No isolated staging tenant or authorized accounts. |
| Production deployment and verification | **BLOCKED** | No Render access; production API health/login and deployed SHAs unknown. No deployment/migration performed. |
| Defect closure | **PARTIAL** | Count predicate consolidation and email readiness regression implemented. P2022 remains P1 unresolved because production schema/log evidence is unavailable. |
| Quality gates | **PARTIAL** | API tests 101 suites/1,138 pass; web 20 files/62 pass; API typecheck and lint pass (616 warnings). Integration, Prisma engine validation, browser E2E and production gates blocked. API build result recorded in Phase 9 report. |

Do not mark Phase 9 complete or alter prior Phase 5–8 statuses until the report’s blocked acceptance evidence is obtained. The full report lists exact test commands, environment failures, prior statuses and closure criteria.

## P0 production login P2022 hotfix (2026-12-24)

**Incident status: BLOCKED.** The supplied production error confirms a P2022 schema mismatch for `User.mfaSecretEncrypted`; the exact underlying migration cause is not verified. Authenticated Render CLI confirms the existing Production `HRM-api` service and live commit `73a01cae00b9ce1a9de5348f7e5ab3ebf900706d` (deploy `dep-dcmd0j84v06c739rk42g`). A Render Postgres resource named `hrm-production-db1` exists but is suspended by billing and is not linked in the API service metadata; its use by the live API is unconfirmed. A harmless SSH diagnostic stopped at `Host key verification failed`; no host-key bypass or DB write was used. Actual DB identity/schema, migration ledger, health result and real login/session flow remain unverified. See `P0_LOGIN_P2022_HOTFIX.md` for the evidence and blockers. Phase 8 and Phase 9 production blockers remain open.

Hotfix regression commit `7e442aa3243c9c36d8e25cdedf280ba20fa3e6b4` was pushed to `origin/staging-deploy-fix-20261212`; `git ls-remote` verified the same SHA. This confirms repository delivery only, not production migration or incident resolution.

## Phase 1–3 production live QA (2026-12-24)

**Phase 1: PARTIALLY COMPLETE. Phase 2: PARTIALLY COMPLETE. Phase 3: PARTIALLY COMPLETE.** Native Chrome reached `https://hrm-software-1.onrender.com` in an existing organization-admin session; protected email settings and attendance dashboard loaded. API `/health` returned `status: ok`; `/health/readiness` returned `ready: true` and `databaseConnected: true` with authentication/commerce/subscription schema flags. These summary endpoints do not establish every migration or route schema. The session evidence supports the user's report that login works, but fresh login, invalid login, refresh, logout and other roles were not tested. Render CLI access still fails through the configured proxy, so current deployment IDs/SHAs and logs remain unknown. No email/invitation was sent, and no employee, payment, database or migration operation was performed.

The reconstructed inventory covers tenant email configuration/readiness/test send/invitation dispatch/retry/delivery correlation and secret redaction; attendance classification/report/dashboard/cross-module consistency; and the Phase 3 P1 search/lifecycle/activation/permissions/tenant isolation/auth/session/payment/dashboard/navigation checks documented in the master scope. The named Phase 3 commit itself changes only the web lint wrapper and this task list, so the broader scope is not attributed to that commit as delivered code. Across 19 customer feature/check groups: **2 PASS, 2 FAIL, 3 BLOCKED, 12 NOT VERIFIED**; one tooling row is NOT APPLICABLE. The email page showed sender/domain readiness blocked and historical invitations failed with `EMAIL_READINESS_REQUIRED`, while prior provider acceptance lacked delivered-webhook confirmation. No new outbound email was sent. The attendance dashboard rendered but its correctness and persistence were not established. The `/reports` page showed zero available reports/categories and an advanced-analytics Plan 2 owner-clearance gate, so that workflow is blocked for this tenant. Separately, attendance regularisation/overtime panels displayed that their required database schema was unavailable; this adjacent workflow is outside the named Phase 1–3 scope and its exact migration cause remains unverified. The focused local API regression run passed 3 suites / 55 tests; it does not establish production behavior. No code fixes or deployment were made. See `PHASE_1_2_3_LIVE_QA_REPORT.md` for the complete inventory, evidence, limits and required next steps.

## HRM P0 final audit review (2026-12-25)

**Disposition: existing local implementation reviewed and regression-tested; production acceptance remains open.** This review found the reported application safeguards already present in subsequent commits, so it did not add duplicate product code or alter production/customer data.

| Finding | Current root-cause assessment and code evidence | Status |
|---|---|---|
| Payroll | The first-load HTML/non-JSON parsing path is handled by `readJsonResponse` in the payroll page, which returns a useful status/error instead of exposing a JSON parser exception. Payroll calculation uses organization-scoped employee/assignment/attendance queries and serializes changes with a period lock; it rejects missing, overlapping or incomplete salary assignments and missing workday attendance. Database exceptions propagate and transaction rollback is covered by existing tests. The audit's generic “Database error” cannot be tied to a specific production table/migration because current production logs and DB target/schema are unavailable. | **LOCAL REGRESSIONS PASS; production DB root cause unverified.** Do not claim the production calculation is fixed until the API error and schema are captured against the actual DB. |
| Email | Current code dispatches only after provider credentials, exact sender, sender domain, connection and controlled test acceptance pass; failed provider responses remain failures and provider diagnostics are sanitized. The 2026-12-24 production QA observed sender/domain readiness blocked and historical invitations marked `EMAIL_READINESS_REQUIRED`; the recorded Brevo diagnostic said the requested sender domain was not found. That is an external provider/sender authentication blocker, not evidence to bypass readiness. | **FAIL / EXTERNAL CONFIG REQUIRED.** Verify the intended sender in Brevo and configure/verify that domain's sender authorization and DNS authentication (SPF/DKIM; review DMARC), then use an authorized controlled test recipient and verify delivery. No email was sent in this review. |
| Attendance and leave | Shared `classifyDailyAttendance` and `AttendanceSummaryService` feed dashboard/report consumers (commit `94d1197`); attendance rows have a tenant/employee/date unique constraint, productive-duration calculation rejects >24-hour sessions and overlapping breaks, and leave balance calculation separates pending, used and carry-forward amounts. | **LOCAL REGRESSIONS PASS; cross-module live parity unverified.** No historical production records were rewritten. |
| Reports | Commit `08d58cf` restores the report catalog and standardizes exports. Current report pages render formatted summaries, tables and visualizations; report services select customer-facing fields, bind queries to the active organization, and enforce permission and entitlement checks. Existing unit tests cover tenant and role filtering. The prior production QA tenant was blocked by its Plan 2 analytics entitlement, so no live report parity or export comparison was possible. | **LOCAL REGRESSIONS PASS; production report workflow blocked by tenant entitlement and unverified live data.** |
| Navigation/reliability | Current `apiFetch` coalesces concurrent GETs, has a short permission-scoped cache for reference data, and fences cache/in-flight requests on identity changes. The report service uses the already authenticated actor context. | **Source safeguards present; no navigation timing benchmark was run.** No sub-2-second claim is made. |

**Verification run:** focused API suites passed 7/7 suites and 104/104 tests. Full API suite passed 102 suites and 1,159 tests. Web test script passed. API and web TypeScript checks passed. API build passed; web production build passed for 85 static pages using local placeholder origins after the sandbox's first attempt hit `spawn EPERM`. API lint exited 0 with 622 warnings; web lint exited 0 with 50 warnings. These are local checks, not live provider/database verification. No test sent a real email or changed production data.

**Release status:** the worktree had pre-existing root edits, untracked QA files, and a modified nested `.codex-release/email-resend-prod-release-20261220` checkout before this review. No files were staged and no commit or push was made, to avoid bundling or overwriting unrelated work. The P0s must remain open for customer release until sender/DNS readiness, actual production DB failure diagnostics, attendance/report parity, and controlled live workflows are verified. No deployment was triggered.

## Master P0 execution follow-up (2026-12-25)

**Scope-owned code files:** `apps/api/src/reports/reports.service.ts` and `apps/api/src/reports/reports.service.spec.ts`. The earlier appended P0 review in this file remains as historical evidence; this follow-up supersedes its report-privacy disposition with the concrete fix below. No payroll, email-provider, attendance-history, leave-balance, migration, or deployment code/data was changed because source safeguards exist and safe production repro/access was unavailable.

| Issue | Current disposition | Evidence / next required action |
|---|---|---|
| P0-1 Payroll | **BLOCKED BY EXTERNAL ACTION** | Local parser, calculator, transaction, assignment and error-propagation tests pass. The actual production Prisma/database error and request ID remain unknown. Provide authorized read-only access to current production API logs and confirmed DB target/schema/migration state before proposing a migration or claiming the calculation succeeds. |
| P0-2 Email | **BLOCKED BY EXTERNAL ACTION** | Local Brevo adapter/readiness/error tests pass. Prior production QA found the sender domain missing/unready and invitation dispatch blocked. The owner must add/verify the exact sender and configure the DNS records Brevo displays for that domain; then the application test-send, delivery webhook, invitation activation and reset flow need controlled end-to-end verification. No real email was sent. |
| P0-3 Attendance & Leave | **BLOCKED BY EXTERNAL ACTION** | Hand-calculated duration/leave tests and shared consumer code pass locally. The specific historical 75h30 and 47.5-day records were not available for reconciliation. A role-authorized test employee, date range, and read-only record-level evidence are required; do not edit history. |
| P0-4 Reports | **LOCAL TESTS PASSED** | Removed `organizationId` from both customer overview responses so customer overview exports cannot flatten the internal tenant UUID. Added a regression proving customer overview CSV omits the tenant UUID and employee email. `reports.service` and `reports.service.spec` are the only app files changed. Basic/advanced entitlement rules remain intact. Staging and production report/export checks remain unverified. |
| Navigation | **BLOCKED BY EXTERNAL ACTION** | Existing cache/request-coalescing safeguards remain. No authenticated staging/production measurement target was available, so no before/after timing claim is made. |

**Post-change local checks:** focused report API/controller tests **2 suites / 32 tests passed**; full API suite **102 suites / 1,160 tests passed**; API typecheck and build passed; changed-file ESLint exited 0 (one existing `no-explicit-any` warning in `reports.service.ts`). Full web tests, typecheck, lint and production build passed earlier in this same review before the API-only response-field change. The API integration suite was attempted and safely refused to start because `.env.test`/`DATABASE_URL` for isolated local `hrm_dev` are missing. Docker Desktop is not running; an unidentified local listener owns 5432 and was not used. Browser host and public health endpoint access were unavailable; no staging or production workflow is verified.

**Git:** branch remains `staging-deploy-fix-20261212`, HEAD remains `08d58cfd87782d81dc571b38e791effa5ef8ab8b`. Existing unrelated root modifications/untracked QA files and the modified nested release checkout remain untouched. Nothing was staged, committed, pushed, or deployed because the broader P0 acceptance is incomplete. The remote check failed through proxy `127.0.0.1`; when connectivity is restored, retry with `git push origin staging-deploy-fix-20261212` only after reviewing and safely isolating the owned files.
