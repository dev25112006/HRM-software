# People Pilot HRM security baseline and remediation matrix

Audit date: 2026-12-12  
Scope: current repository/worktree inspection and commands recorded below. This is not a production assessment. Production PostgreSQL, Render settings, object-storage bucket policies, deployed browser behavior, and external monitoring were not accessible. Existing uncommitted user changes were preserved.

## Baseline inventory

- Monorepo: pnpm workspace, Next.js 15 / React 19 frontend, NestJS 11 API, Prisma/PostgreSQL.
- Prisma schema: `apps/api/prisma/schema.prisma`; 57 migration directories; 83 models have an `organizationId` or `tenantId` field.
- API surface: 33 controller files and 413 route decorators under `apps/api/src`.
- Global authentication/authorization and tenant guards are registered in `apps/api/src/app.module.ts`; DTO validation is configured in `apps/api/src/main.ts`.
- Existing audit findings are documented in `SECURITY_AUDIT_2026-12-11.md`, `audit-report/production-readiness/SECURITY_AUDIT.md`, and `audit-report/PHASE_1_SECURITY_REMEDIATION_EXECUTION_REPORT.md`. These are historical repository evidence and were rechecked against the current worktree where noted below.
- No migration SQL matched `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, or `CREATE POLICY`.
- Rate-limit implementations remain process-local in auth, AI, demo, platform invitation, and public recruitment paths. Existing fixes for password-reset and activation counters are present, but these maps do not coordinate across replicas.
- `apps/web/next.config.ts` enforces CSP, but includes `unsafe-inline` for scripts/styles and broad HTTPS image/font/connect sources. A staging report-only browser observation cycle is not present.
- API CORS uses configured origins and credentials; API bootstrap applies security headers and production HSTS. Configured code does not prove the deployed TLS/proxy/cookie configuration.
- Document/storage code contains private delivery and validation logic. The Cloudinary integration currently in the worktree is an ongoing uncommitted change; no hosted bucket/account policy or malware scanner was verified.
- Existing webhook/auth/tenant controls have focused tests and historical audit evidence, but not an executed exhaustive route-by-route or cross-tenant penetration suite in this task.
- `pnpm audit --prod --audit-level=high` was attempted; registry request failed with `ECONNREFUSED` (the command exited non-zero). No dependency vulnerability status or SBOM can be asserted.

## Security remediation matrix

| Finding | Severity | Root cause / evidence | Files or systems affected | Required fix | Test strategy | Status |
|---|---|---|---|---|---|---|
| PostgreSQL RLS | P0 | No RLS enable/force/policy statements found in 57 migration directories; 83 tenant-keyed models identified. | Prisma schema/migrations; all tenant-aware API services; DB grants | Design per-table policies, relationship ownership rules, tenant context contract, and least-privilege roles; migrate all sensitive tenant tables. | Actual PostgreSQL role tests for read/write/delete/insert, missing context, pooled reuse, concurrency, background jobs and platform paths. | **FAIL** |
| Pooled Prisma tenant isolation | P0 | No central transaction-scoped tenant context layer was identified; the app relies on service-level scopes. | PrismaService and tenant-sensitive service call graph | Propagate tenant context through transaction-scoped DB execution and fail closed; handle nested transactions/jobs. | Real PostgreSQL pooled connection reuse and concurrent cross-tenant tests. | **FAIL** |
| Database role separation | P0 | Source cannot establish runtime role ownership, SUPERUSER/BYPASSRLS, grants or `SECURITY DEFINER` state. | Hosted PostgreSQL roles and Render secrets | Separate owner/migration, runtime, reporting and explicitly privileged platform access roles; verify grants and ownership. | Execute catalog privilege checks using deployed credentials and attempt bypass operations. | **NOT VERIFIED** |
| Platform-scoped operations | P0 | Platform routes intentionally cross organization scope and require a constrained privileged data path; broad path not independently demonstrated. | Platform controllers/services, DB role model | Explicitly authorize, audit and constrain each platform operation; no general runtime RLS bypass. | Negative tests for org roles and positive scoped platform tests against actual DB roles. | **PARTIAL** |
| Tamper-resistant audit | P0 | `AuditLog` is an ordinary application table; no append-only role/sink or integrity checkpoint controlled outside the app DB was found. | Prisma `AuditLog`, audit writers, hosted log sink | Separate append ingestion and immutable/externally anchored retention; ensure ordinary runtime cannot update/delete; define alerting and recovery. | DB privilege tests; tamper detection; ingestion-failure alert; retention and restore exercises. | **FAIL** |
| Audit coverage, redaction, retention and backup | P0 | Audit writes exist, but full privileged-event coverage, secret exclusion, external retention and restore/alert behavior are not proven. | Sensitive controllers/services; hosted monitoring/backup | Event matrix, redaction rules, append sink, retention, backup/recovery and alerts. | Route-level event assertions; secret-canary tests; monitored failure and restore tests. | **PARTIAL** |
| Distributed rate limiting | P0 | In-memory maps in auth, AI, demo, platform invitation and public recruitment code are process-local; no shared atomic limiter configured. | `auth.controller.ts`, `ai/employee-ai.service.ts`, `platform.service.ts`, `public-recruitment.service.ts`, ingress | Add shared atomic limiter or verified edge/WAF plus app defense in depth; define trusted proxy handling and per-operation policies. | Concurrent/multi-instance limits, spoofed forwarding headers, restart behavior, anonymous route matrix. | **PARTIAL** |
| CAPTCHA | P1 | No server-side CAPTCHA integration/configuration was found in the audited source. | Public recruitment/demo/provisioning abuse-prone flows | Add only to selected abuse-prone flows with server verification, origin/hostname validation, expiry and replay handling. | Provider contract tests plus real staging verification and provider-failure behavior. | **FAIL** |
| CSP nonce and allowlists | P0 | Enforced CSP allows `unsafe-inline` and broad HTTPS resource origins in `apps/web/next.config.ts`; no nonce/reporting integration. | Next.js config, middleware/rendering, reporting endpoint | Inventory actual origins; introduce compatible nonce policy and staged report-only telemetry; remove broad sources after observing legitimate needs. | Browser report-only run across auth, charts, uploads, Cloudinary and all key routes before enforcement. | **PARTIAL** |
| CSP staging browser tests | P0 | No deployed staging browser run or report collector evidence available. | Staging deployment and browser test environment | Configure rate-limited report collection and execute browser flows against staging. | Playwright/browser tests and report review. | **NOT VERIFIED** |
| Dependency audit | P0 | `pnpm audit --prod --audit-level=high` failed because npm audit registry was unreachable (`ECONNREFUSED`). | Root/workspace lockfile, container base image | Repeat in network-enabled release environment; triage fixed versions without blind upgrades. | Preserve command output and resolution PRs; rescan after fixes. | **NOT VERIFIED** |
| SBOM and container scan | P0 | No generated CycloneDX/SPDX artifact or successful image scan evidence in this task. | pnpm workspace and Docker image | Generate lockfile-derived SBOM and scan built image in release CI. | Validate artifact, image digest and findings. | **NOT VERIFIED** |
| TLS and HSTS | P0 | HSTS is configured in API/web code, but deployed cert, redirect, proxy trust and upstream TLS were inaccessible. | Render/edge DNS, API/web services | Verify certificates, HTTP redirect, trusted proxy chain and upstream transport. | External TLS/header probes against staging/production. | **NOT VERIFIED** |
| Cookies and CSRF | P0 | Code has HttpOnly cookies, CORS allowlist and origin protections; deployed domain/SameSite/secure/rotation behavior is not tested here. | Auth controller, OriginGuard, deployment domains | Verify cookie attributes, CSRF behavior on every cookie-authenticated mutation and session rotation/revocation in deployed topology. | Browser tests for cross-site requests, refresh/logout/revocation, subdomain behavior. | **PARTIAL** |
| CORS | P0 | Exact configured origin allowlist and credentials are implemented in API bootstrap; actual deployed origins and preflight were not exercised. | `apps/api/src/main.ts`, Render env | Verify exact staging/production origins and reject wildcard/unknown origins. | Preflight/credentialed request tests against deployed services. | **PARTIAL** |
| Private storage and access | P0 | App implements private server-side storage/signed access checks; active Cloudinary code is uncommitted, hosted account/bucket privacy, key scope and object isolation are unavailable. | Documents/storage code, Cloudinary/R2 account | Verify private-by-default policy, scoped keys, short URLs, object tenant binding, size/type controls, malware quarantine. | Live staging upload/download cross-tenant denial, expiry and provider policy checks. | **PARTIAL** |
| Encryption and key rotation | P0 | Some application data encryption exists, but hosted at-rest encryption, KMS/key custody and rotation are infrastructure properties not verified. | PostgreSQL, storage, deployment secrets | Verify encryption at rest/in transit and key rotation/recovery procedures. | Provider configuration evidence and controlled rotation exercise. | **NOT VERIFIED** |
| PostgreSQL backup/PITR | P0 | Hosted backup, point-in-time recovery and restore testing unavailable. | Staging/production PostgreSQL | Enable approved backup/PITR policy and perform restore drill. | Restore into isolated target and validate data/integrity. | **NOT VERIFIED** |
| Secrets management | P0 | Templates/config validation exist; deployed secret values, access control, rotation and CI exposure were not inspected. | Render/CI/provider secrets | Store only in secret manager; audit access and rotate credentials; verify no build-time leakage. | Secret scanning plus deployment setting review and log probes. | **PARTIAL** |
| Log redaction and alerting | P0 | Existing code avoids known token logging in reviewed paths, but centralized retention/redaction and alert rules are not configured/verified. | API logs, email, queue, storage, monitoring | Define redaction, anomaly alerts, DB/RLS-denial, auth, queue, webhook and storage alerts. | Sensitive canary tests and synthetic alert drills. | **PARTIAL** |
| Input validation | P1 | Global strict DTO validation and selected upload limits exist; route-by-route DTO/bounds audit is incomplete across 413 route decorators. | 33 API controllers and DTOs | Build route inventory and verify DTO, bounds, pagination and response field exposure. | Endpoint matrix tests and fuzz/boundary tests. | **PARTIAL** |
| IDOR and tenant isolation | P0 | Global guards and service scopes exist; no database RLS and no exhaustive route-by-route cross-tenant tests. | All tenant modules, especially payroll/documents/settings/billing | Verify object ownership and tenant filters per endpoint; cover all sensitive ID-based operations. | Actual multi-tenant integration tests for major modules and unauthorized record IDs. | **PARTIAL** |
| Webhook verification/replay | P1 | Existing implementation includes provider signature/hash checks and event idempotency in reviewed paths; no live provider verification in this task. | Commerce/payment webhook routes | Preserve raw-body signature rules, time limits, idempotency, secret rotation and failure alerts. | Signature mutation/replay integration tests and live staging provider test. | **PARTIAL** |
| Independent adversarial review | P1 | No authorized Claude/external reviewer integration was available. | Review package | Provide threat model, route/data maps, policies, roles, test output and risks to independent reviewer. | Record reviewer identity, scope, evidence and remediation. | **NOT VERIFIED** |

## Baseline test and command evidence

Executed this task:

- `git status --short`: confirmed pre-existing worktree edits; none were reverted or overwritten.
- Prisma schema scan: 83 models have an `organizationId` or `tenantId` field.
- Migration scan: no RLS enable/force/policy statements found.
- API source inventory: 33 controller files and 413 HTTP route decorators.
- `pnpm audit --prod --audit-level=high`: **failed to complete** because the npm audit endpoint connection was refused (`ECONNREFUSED`). No vulnerability result is available.

Historical evidence is referenced above but is not represented as a test run during this audit. No production database or hosted provider was accessed. No migration, database mutation, deployment, secret rotation, or destructive command was run.

## Local remediation after baseline

The platform-admin customer provisioning path previously emailed the generated or operator-supplied temporary password. This was confirmed in `apps/api/src/commerce/commerce.service.ts` and the provisioning UI. The flow now creates an undisclosed random initial password, expires its forced-change credential state after one hour, and requests a single-use one-hour password-reset email through the existing `AuthService`/email queue. The separate welcome email contains no password. The provisioning form no longer accepts or displays a temporary password, and resend invalidates prior reset links through the existing reset-token flow. No database schema change was required. This removes plaintext password delivery from this provisioning path; it does not resolve the audit immutability finding or prove provider delivery in production.

Post-change verification executed:

- API typecheck: passed.
- Web typecheck: passed.
- Focused API security suite before the password-delivery edits: 4 suites / 46 tests passed. The provisioning-specific tests were updated after that run and were rerun after the edits; see final verification notes.

## External verification gate

Before production use, an authorized release operator must provide access to the actual deployed PostgreSQL role/catalogs, Render/service settings, storage account policies, DNS/TLS endpoints, monitoring and backup controls. Execute the role/RLS tests using the deployed runtime role, not a superuser or migration role. Run the dependency audit/SBOM/image scan in a network-enabled CI environment and run CSP/browser tests on staging. Until then, the P0 controls marked FAIL, PARTIAL or NOT VERIFIED keep the production gate blocked.

## Independent review handoff

This matrix and the existing `SECURITY_AUDIT_2026-12-11.md` are internal repository evidence only. An independent reviewer should receive the Prisma schema and migration set, tenant guard and Prisma service architecture, all 33 controllers and 413 route inventory, audit-writer/sink design, rate limiting and trusted-proxy configuration, CSP policy and report data, storage authorization/configuration, webhook code, deployment role grants, and executed database/browser test output. No independent review is claimed.
