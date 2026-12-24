# P0 Login P2022 Hotfix Incident Report

**Date:** 2026-12-24
**Repository:** `C:\Users\akash\HRM-staging-deploy`
**Branch:** `staging-deploy-fix-20261212`
**Incident:** Production `POST /auth/login` failed with Prisma P2022 for `User.mfaSecretEncrypted`.

## 1. Root cause

The incident payload identifies the immediate schema mismatch: the deployed login query expects `User.mfaSecretEncrypted`, while the PostgreSQL database/schema reached by that API request reports that column missing. This is a database/schema deployment mismatch, not evidence that the login response or MFA behavior should be bypassed.

The repository already contains the additive migration `20261224130000_user_mfa`, which defines the three `User` MFA fields and `MfaLoginChallenge`. No duplicate migration was created.

A prior read-only production audit, dated 2026-11-27 and documented in `PRODUCTION_DB_RECOVERY_REPORT.md`, recorded a failed migration `20261117180000_manual_customer_provisioning`: PostgreSQL rejected its first SQL token because the deployed artifact contained a UTF-8 BOM. That audit also recorded eight checksum mismatches among successful migrations and additional pending migrations. The current local corrected migration has no BOM, but this does not clear its failed production migration-history row. Since Prisma will not proceed past an unresolved failed migration, this historical state is a strong explanation for later MFA migration absence. It is **not** proof of the current database state: production migration history and columns were not re-read during this incident because Render/database access was unavailable.

## 2. Database and schema inspection

- The incident log identifies model `User` and column `User.mfaSecretEncrypted` but does not identify the database name, schema/search path, deployed API SHA, or migration status.
- Current environment has no `DATABASE_URL`, `DIRECT_URL`, `RENDER_API_KEY`, or `RENDER_TOKEN`. Values were not printed.
- Render CLI is installed, but `render whoami` and `render services` could not reach `api.render.com` because the configured proxy at `127.0.0.1:9` refused the connection.
- A request to the supplied production health URL failed through the network proxy. No health result is claimed.
- Therefore the exact current database/schema and its physical MFA columns were **not inspected** in this pass.

The historical read-only audit reported 18 unique successful migration rows, one rolled-back attendance-photo attempt, and one unresolved failed provisioning migration at that time. It also reported that all records in several named core tables were zero then. Those point-in-time findings must not be treated as current counts or as permission to modify today's production migration history.

## 3. MFA field and migration review

The current Prisma `User` model defines:

| Field | Prisma definition | Existing migration SQL |
|---|---|---|
| `mfaSecretEncrypted` | nullable `String` | nullable `TEXT` |
| `mfaEnabledAt` | nullable `DateTime` | nullable `TIMESTAMP(3)` |
| `mfaRecoveryCodeHashes` | `String[]`, default empty | `TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]` |

`MfaLoginChallenge` and its user foreign key/indexes are also created by the same migration. Both the current MFA migration and the locally corrected older provisioning migration were checked for a UTF-8 BOM; neither contains one. The migration is additive: it adds nullable fields, adds a non-null array with an empty default, and creates a challenge table. No existing values are overwritten and no table/column is dropped. Physical production column types, migration checksums, and challenge table presence remain unknown until read-only catalog and `_prisma_migrations` queries can be run against the exact API database.

## 4. Migration execution and deployment order

No migration was executed. The earlier audit says the failed provisioning migration needs investigation, checksum reconciliation, and supported `migrate resolve --rolled-back` only after evidence-backed review; it specifically warns against proceeding while drift remains. Those production-write prerequisites are not satisfied here. `prisma db push`, reset, manual SQL, and fabricated migration-history entries were not used.

The repository's `render.yaml` configures a **staging** `preDeployCommand` that checks migration status and requires `RENDER_MIGRATION_REVIEWED_COMMIT` to match the deployment SHA before `migrate deploy`. The Docker startup supervisor starts API and web processes; it does not run migrations itself. The active production `HRM-api` service configuration and its database binding/pre-deploy command could not be inspected, so no assertion is made that the production service uses the staging hook or points to the same DB audited in November.

The safe next database sequence is blocked until authorized read-only access establishes the current database identity/schema/search path, migration rows/checksums, and actual MFA catalog columns; the historical checksum and failed-migration issues must then be reconciled using a reviewed, supported procedure before applying pending migrations. Do not mark the failed migration rolled back merely from the old report.

## 5. Authentication regression checks

Added a regression where Prisma rejects the credential lookup with P2022 for `User.mfaSecretEncrypted`. Login propagates the database error and creates neither a session nor an MFA challenge. This verifies fail-closed behavior; it does not make production login succeed until the database schema is corrected.

Strengthened the MFA migration contract test to compare Prisma field types/nullability/defaults to SQL, verify the challenge table/user FK, and reject a migration BOM.

Existing AuthService tests also cover ordinary credential validation, MFA challenge gating, one-time TOTP challenge completion, recovery-code enrollment, session persistence, and tenant role behavior. The focused local run passed **2 suites / 45 tests**. Targeted ESLint passed with 0 errors and 9 existing `no-explicit-any` warnings in the auth test file. API typecheck passed. API production build passed (exit 0). These are unit/schema-file tests, not a real PostgreSQL migration replay or production login.

## 6. Quality and production verification

| Check | Result |
|---|---|
| `pnpm exec jest src/auth/auth.service.spec.ts src/auth/auth-schema-migration.spec.ts --runInBand` | **PASS:** 2 suites, 45 tests. |
| API typecheck | **PASS**, exit 0. |
| Production database MFA columns and migration history | **BLOCKED:** no authorized database connection. |
| Migration deployment | **BLOCKED:** failed migration/checksum history requires current inspection and reviewed resolution; no production write access. |
| Production API health/readiness | **BLOCKED:** proxy connection failure. |
| Authorized real login, `/auth/me`, refresh, logout, protected route | **BLOCKED:** no production connectivity or authorized test account. |
| API/web deployment SHA and web login | **BLOCKED:** Render API unavailable through proxy. |
| Recurrence of incident request ID `a1e8f7be-9339-438f-8ecb-2a87a1b5bb44` | **BLOCKED:** current production logs unavailable. |

No user password, session, MFA setting, or customer data was changed. No migration was applied and no deployment was triggered.

## 7. Commit and remote

Focused auth regression commit: `7e442aa3243c9c36d8e25cdedf280ba20fa3e6b4`. `git push origin staging-deploy-fix-20261212` succeeded, and `git ls-remote` confirmed remote SHA `7e442aa3243c9c36d8e25cdedf280ba20fa3e6b4`. A local commit or successful push does not by itself resolve the production incident. Production deployment SHA and live login success remain unavailable.

## Final incident status: **BLOCKED**

The immediate P2022 schema mismatch is established by the supplied production error, and the correct additive migration already exists in the repository. The exact current production schema/history could not be inspected and the migration could not be safely applied because database/Render access is unavailable and the historical failed migration/checksum drift requires reconciliation first. Do not claim the incident resolved until the correct production database migration is confirmed and an authorized login plus session workflows succeed.
