# People Pilot HRM — internal security review package

Prepared: 2026-12-12  
Review type: internal repository handoff. No independent reviewer has performed this assessment.

## System and trust boundaries

People Pilot is a multi-tenant HRM SaaS monorepo. The browser uses a Next.js 15 / React 19 application. A NestJS 11 API uses Prisma against PostgreSQL. The API serves authentication, organization and platform administration, HR workflows, documents, finance/payroll, recruitment, integrations, and background/queued work. The current working tree also contains ongoing Cloudinary and Render deployment changes; those modifications were present before this security audit and were not treated as security remediations.

Trust boundaries include:

1. Untrusted browser and anonymous public submissions to the web/API edge.
2. Authenticated users and organization memberships, with employee, HR, organization-admin, and platform-admin scopes.
3. API services and Prisma queries using the configured database credential.
4. PostgreSQL tables that contain tenant and sensitive HR data.
5. External email, payment/webhook, AI, and file-storage providers.
6. Deployment secrets, network policies, backups, monitoring, and audit retention controlled outside this repository.

Primary assets are employee identity and employment data, attendance/leave, salary/payroll, candidate records, private documents, tenant settings, authentication sessions/reset tokens, payment/order state, audit history, and provider credentials.

## Security architecture evidence

- Global Nest guards are registered in `apps/api/src/app.module.ts`; see `JwtAuthGuard`, tenant, permission, and subscription access guards there and under `apps/api/src/auth` / `apps/api/src/common`.
- DTO validation and HTTP security/CORS setup are in `apps/api/src/main.ts`.
- Prisma schema and migrations are under `apps/api/prisma/`.
- Authentication/session logic is under `apps/api/src/auth/`.
- Document authorization/storage is under `apps/api/src/documents/` and `apps/api/src/storage/`.
- Payment/webhook logic is under `apps/api/src/commerce/`.
- Web CSP and security headers are in `apps/web/next.config.ts`.
- API endpoint inventory from this worktree: 33 controller files and 413 HTTP route decorators. An exhaustive per-route authorization matrix has not yet been completed.

## Database tenancy and roles

The schema scan found 83 Prisma models with an `organizationId` or `tenantId` field. None of the 57 migration directories contain `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, or `CREATE POLICY`. No transaction-local tenant GUC propagation layer was identified during this baseline. The repository therefore does not have database-enforced tenant isolation, and Prisma pool tenant-context isolation is not established.

The production catalog/role configuration is unavailable. The existence and privileges of migration-owner, application-runtime, reporting, and restricted platform roles are **NOT VERIFIED**. Do not test production policies with a superuser and do not use an owner credential as proof of runtime isolation.

## Audit and abuse controls

`AuditLog` exists in Prisma and selected services write events. The baseline found no append-only database role/sink or external trusted integrity checkpoint. An ordinary table/hash chain controlled by the same runtime credential is not tamper-resistant. Retention, backup, ingestion-failure alerts, and complete privileged-event coverage are not established.

Process-local throttling exists in authentication, AI, demo, platform invitations, and public recruitment code. It does not provide a shared limit across replicas/restarts. There is no verified server-side CAPTCHA integration. Trusted proxy/IP extraction and production edge controls need deployment verification.

## Browser, API, storage and integration controls

- API bootstrap configures a CORS allowlist and credentials; deployed origins and preflight behavior remain unverified.
- API and frontend code configure security headers/HSTS. The frontend CSP still permits `unsafe-inline` and broad HTTPS image/font/connect sources. Staging CSP report collection and browser verification are absent.
- Auth uses HTTP-only cookies, and code includes origin checks. Deployed cookie attributes, proxy topology, CSRF behavior and refresh/revocation behavior require browser verification on staging.
- Document/storage code has private authorization and upload checks. Current Cloudinary work is in progress; actual account/bucket policies, key scope, encryption, signed URL behavior, scanning and tenant object isolation are not verified.
- Reviewed webhook code uses provider signature/hash checks and idempotency. Live provider configuration and monitoring were not exercised here.

## Executed evidence and limitations

See [security-remediation-matrix.md](security-remediation-matrix.md) for baseline counts, statuses, local changes, and remaining work. In this task, the repository inventory and migration scans were run, and `pnpm audit --prod --audit-level=high` was attempted. Registry connectivity failed with `ECONNREFUSED`; dependency status is not known. No production database, Render project, DNS, Cloudinary/R2 account, external logging service, or backup system was accessed. After recording the baseline, the provisioning password-delivery flow was changed as described in the matrix; no migration or database mutation was made.

## Adversarial questions for independent reviewer

1. Can a tenant-scoped user access any other tenant’s HR/payroll/document data through direct IDs, nested relations, exports, websocket events, queues, reports, or search?
2. Can the API runtime database credential bypass tenant controls because it owns tables or has `BYPASSRLS`/elevated grants?
3. Is tenant context always transaction-local and correctly propagated under Prisma pooling, nested service calls, scheduled work, and concurrent tenants?
4. Can any platform operation execute with broad organization access without explicit narrow authorization and audit?
5. Can runtime code or ordinary database operators rewrite audit history or suppress failed event delivery without alert?
6. Can an attacker evade public limits through multiple replicas, spoofed forwarding headers, high-cardinality identities, retries, or public workflow endpoints?
7. Does the CSP permit script execution or data exfiltration through inline code, third-party origins, uploads, or unsafe redirects?
8. Can cookies or state-changing endpoints be abused cross-origin in the real deployed domain/proxy topology?
9. Can unauthorized users enumerate or fetch private objects across tenants, and do signed links expire and bind to authorized records?
10. Do webhook signatures cover the exact raw request and reject stale/replayed events across instances?
11. Are production secrets absent from build output, API responses, audit data, logs, and support exports?
12. Can backup restoration, key rotation, audit retention, and security alerts be independently demonstrated?

## Evidence required to close the review

The reviewer should receive the current schema/migrations and role grants; transaction propagation design; full endpoint matrix and cross-tenant test results; append-only audit sink and integrity ownership model; shared limiter/CAPTCHA configuration; CSP report sample and staging browser run; dependency audit, SBOM and image scan; storage account policy evidence; webhook test traces; production TLS/cookie/CORS probes; backup/PITR restore report; and monitoring/alert drill results. The production gate remains blocked while any P0 row in the matrix is FAIL, PARTIAL, or NOT VERIFIED.
