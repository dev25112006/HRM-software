# People Pilot HRM Security Audit

Audit date: 2026-12-11  
Scope: repository code and available automated tests in this worktree. Hosted database, object storage, DNS/CDN, reverse proxy, production secrets, and deployed headers were not accessible for verification. This is not a certification that the product is secure.

## Executive result

**Production security gate: BLOCKED.** The audit confirmed application-layer tenant scoping, request authentication, permission guards, private document delivery, strict DTO validation, and signed payment webhook handling. It also confirmed that the database has no row-level security policies and that audit logs have no database-enforced append-only protection. Those are high-risk gaps against the stated security requirements. Multi-instance rate limiting and production dependency status also remain unverified.

One concrete request-throttling defect was fixed: password-reset requests, reset completions, and invitation activation checked a counter but never incremented it. These unauthenticated operations now consume the configured per-process limit. Permission-denial responses were also made generic so they no longer echo permission names.

## Findings

| ID | Severity | Finding and evidence | Status |
|---|---|---|---|
| SEC-01 | **High** | No PostgreSQL `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, or `CREATE POLICY` statements were found in `apps/api/prisma/migrations`. Tenant isolation is implemented in service queries and composite relations, but a query executed with the application database role is not independently constrained by the database. | Open; production blocker |
| SEC-02 | **High** | `AuditLog` is an ordinary table (`apps/api/prisma/schema.prisma`, model `AuditLog`; initial table in `apps/api/prisma/migrations/01_init_hrm_foundation/migration.sql`). No append-only trigger, restricted writer role, or external immutable sink was found. Application code writes audit events, but a database credential with update/delete rights can alter history. A route-by-route proof that every privileged action emits an audit event was also not established in this audit. | Open; production blocker |
| SEC-03 | **High** | Authentication and other sensitive limits use in-memory maps, including `AuthController.attempts` in `apps/api/src/auth/auth.controller.ts`; they reset on restart and are not shared across replicas. The map evicts oldest keys at capacity, which can weaken limits under high-cardinality traffic. The prior `SECURITY_PERFORMANCE_AUDIT.md` also identifies the process-local limitation. A distributed deployment can exceed intended aggregate limits. | Open; production blocker before public/multi-replica exposure |
| SEC-04 | **Medium** | The web CSP in `apps/web/next.config.ts` permits inline scripts (`script-src 'self' 'unsafe-inline'`) and broadly allows HTTPS sources for images and connections. This weakens CSP's ability to limit script injection and outbound data exfiltration. Tightening requires validating actual API, media, and provider origins and may require nonce-based Next.js rendering. | Open; validate and tighten in staging |
| SEC-05 | **Medium** | No CAPTCHA integration was found for public or abuse-prone flows. Process-local throttles do not provide sufficient protection for public recruitment, login/demo, and other public endpoints at scale. | Open; risk depends on edge/shared rate limits and abuse monitoring |
| SEC-06 | **Medium / Not verified** | The dependency audit could not reach `https://registry.npmjs.org/-/npm/v1/security/audits` (`ECONNREFUSED 127.0.0.1:9`). A production dependency vulnerability scan therefore was not completed. | Not verified; rerun with registry access |
| SEC-07 | **Medium / Not verified** | Private R2 access controls, bucket public-access blocking, lifecycle/backup policy, encryption configuration, and deployed signed-URL behavior cannot be established from this local code review. Code uses server-side R2 operations and short-lived signed URLs, but hosted configuration must be checked. | Not verified; deployment review required |
| SEC-08 | **Low** | Legacy `apps/api/src/auth/permissions.guard.ts` returned required and held permission names in a 403 response. This information is not needed by clients and is now replaced with a generic denial. | Fixed |
| SEC-09 | **Medium** | `POST /auth/password/forgot`, `POST /auth/password/reset`, and `POST /auth/activate` called the rate-limit check without recording a request, so the in-memory counter never advanced for those routes. | Fixed and regression-tested; shared-store limitation remains under SEC-03 |

## Verified controls

- **Authentication:** `JwtAuthGuard` is registered globally in `apps/api/src/app.module.ts`; protected requests validate signed tokens, sessions, account state, active organization membership, and current permission grants. Explicit public routes use `@Public()`.
- **Authorization and tenant scope:** global permission and tenant guards are registered. Controllers use permission metadata and services commonly scope reads/writes using authenticated `orgId`. Existing guard/service tests cover representative unauthorized and cross-tenant cases. This does not replace SEC-01 database RLS.
- **Input validation:** global `ValidationPipe` uses `whitelist`, `forbidNonWhitelisted`, and `transform`; DTOs use `class-validator`. Body parser limits are 100 KB with a parameter limit. Raw bodies are preserved for payment signatures.
- **SQL injection:** a source scan found no Prisma `$queryRawUnsafe` or `$executeRawUnsafe` calls. Observed raw SQL uses Prisma tagged templates/`Prisma.sql`.
- **CORS and cookie CSRF controls:** `apps/api/src/main.ts` allowlists exact configured origins, enables credentials only for those origins, and limits methods/headers. `OriginGuard` rejects untrusted origins and cookie-authenticated state changes with no origin/referer. Auth cookies are HttpOnly, host-only, and Secure in production; production startup requires explicit SameSite and HTTPS CORS origins.
- **Transport/security headers:** API and web configure HSTS in production, `nosniff`, frame denial, Referrer-Policy, Permissions-Policy, and CSP. Deployed headers and TLS termination are not verified.
- **Uploads/private storage:** document storage checks allowed MIME, extension, size, and file signatures (`apps/api/src/documents/document-storage.ts`); PostgreSQL storage encrypts content with AES-GCM; R2 uploads do not set public ACLs. Document routes authorize through tenant/employee service checks and return private, no-store responses. Antivirus/content-disarm scanning is not present in the reviewed paths.
- **Webhooks:** PayU notifications validate provider hashes and independently verify payment state/amount; generic payment webhooks require a timestamped HMAC over raw bytes and use event uniqueness for replay/idempotency (`apps/api/src/commerce/commerce.service.ts`). A separate public PayU return path is also hash-validated and server-verified. Sandbox completion is disabled in production by configuration validation and service checks.
- **Debug/error exposure:** reviewed API bootstrap sets restrictive headers and does not enable framework debug output. Full production exception behavior and infrastructure logs were not inspected.

## Changes made

- `apps/api/src/auth/auth.controller.ts`: added `consumeRateLimit` and used it for password reset request/completion and invitation activation, so each allowed request consumes quota even when the business operation succeeds or returns a generic response.
- `apps/api/src/auth/auth.controller.spec.ts`: added HTTP regression coverage proving the eleventh request is throttled for each of those three routes.
- `apps/api/src/auth/permissions.guard.ts`: replaced detailed permission-grant disclosure in a 403 response with `Insufficient permissions`.
- `SECURITY_AUDIT_2026-12-11.md`: recorded findings, evidence, control review, and remaining gate items.

## Verification results

- Full API Jest suite: **76 suites, 751 tests passed** (including the new rate-limit regressions).
- API TypeScript check: passed after the changes.
- API ESLint: completed with **0 errors and 413 warnings** across the API source tree; warnings include existing explicit `any` and unused-variable findings.
- `pnpm audit --prod --audit-level=high`: **not completed**; npm registry connection was refused.
- Production deployment/header test: not run; this environment has no verified production deployment access.
- Independent Claude review: not run; Claude was not available in the provided tools. This must be performed independently before claiming that review requirement complete.

## Required before production

1. Design and deploy PostgreSQL RLS for every tenant-owned sensitive table, including safe handling of pooled Prisma connections and platform-scoped operations; test with the actual production DB roles.
2. Make privileged audit history tamper-resistant using a separately controlled append-only sink/role and validate retention, backup, and alerting. An application-level convention alone is insufficient.
3. Replace or front the per-process maps with a trusted shared limiter/edge policy. Cover login, password reset, activation, demo/public recruitment, checkout/order/session creation, webhooks, and other expensive public routes. Add CAPTCHA selectively where abuse risk warrants it.
4. Tighten CSP using verified origin allowlists and nonce-based inline script handling where compatible; run browser CSP reports in staging.
5. Run dependency audit/SBOM and patch review in a network-enabled release environment.
6. Verify production TLS/HSTS, cookies, CORS, R2 bucket privacy, encryption keys/rotation, database grants, backups/PITR, secrets management, log redaction, and alerting against deployed infrastructure.
7. Obtain the requested independent Claude adversarial review and resolve its findings.

## Final checklist

| Requirement | Status | Notes |
|---|---|---|
| Database RLS | **FAIL** | No policies found; application-only tenant filters remain. |
| Tamper-resistant privileged audit | **FAIL** | Audit events exist, but no append-only database/external enforcement. |
| Authentication and server authorization | **PASS (code-reviewed)** | Global guards and representative tests; not every endpoint independently pen-tested. |
| Private storage and expiring access | **PARTIAL** | Code paths are private; hosted bucket configuration not verified. |
| Server-side validation / frontend trust | **PARTIAL** | Global DTO validation and business checks exist; full route-by-route validation audit remains. |
| Rate limiting | **PARTIAL** | The three non-incrementing counters are fixed; limits remain process-local and public-route coverage is incomplete. |
| Injection protection | **PASS (source scan)** | No unsafe Prisma raw-query methods found; not a formal taint analysis. |
| CORS / CSRF / cookie security | **PASS (code-reviewed)** | Deployment behavior remains unverified. |
| HTTPS / security headers | **PARTIAL** | Configured in code; deployed TLS and headers not checked. |
| IDOR / tenant isolation | **PARTIAL** | Representative object/tenant checks and tests; no exhaustive adversarial endpoint matrix. |
| Production error/debug protection | **PARTIAL** | Configuration reviewed; deployed responses/logging not verified. |
| CAPTCHA | **FAIL** | No integration found; decide and implement for abuse-prone public flows. |
| Admin route protection | **PASS (code-reviewed)** | Platform guards/permissions and global organization guards exist; full route matrix unverified. |
| Dependency security | **NOT VERIFIED** | Registry refused audit request. |
| Upload validation | **PARTIAL** | Type/signature/size/private delivery controls exist; malware scanning absent. |
| Independent Claude review | **NOT VERIFIED** | Tool not available. |
| Security headers/CSP | **PARTIAL** | Headers exist; broad CSP sources and unsafe-inline remain. |
| Webhook verification/replay | **PASS (code-reviewed and tests)** | HMAC/hash, timestamp/event idempotency and provider verification are present. |

**Do not declare the product 100% secure or deploy under the requested zero-compromise gate until all high-risk findings are resolved and independently verified.**
