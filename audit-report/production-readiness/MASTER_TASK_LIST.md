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
