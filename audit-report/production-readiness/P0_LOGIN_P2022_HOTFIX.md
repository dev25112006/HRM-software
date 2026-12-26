# P0 Login P2022 Hotfix Incident Report

**Date:** 2026-12-24
**Repository:** `C:\Users\akash\HRM-staging-deploy`
**Branch:** `staging-deploy-fix-20261212`
**Incident:** Production `POST /auth/login` failed with Prisma P2022 for `User.mfaSecretEncrypted`.

**Latest access update (2026-12-24):** Authenticated Render CLI confirms the existing Production service and deployed SHA. A Render Postgres resource named `hrm-production-db1` exists, but is suspended by billing; the API service metadata does not link it, so its use by the live API is unconfirmed. A read-only SSH diagnostic was blocked by host-key verification (`Host key verification failed`); no SSH trust settings were bypassed. No DB query or production write was performed.

## 1. Root cause

The incident payload identifies the immediate schema mismatch: the deployed login query expects `User.mfaSecretEncrypted`, while the PostgreSQL database/schema reached by that API request reports that column missing. This is a database/schema deployment mismatch, not evidence that the login response or MFA behavior should be bypassed.

The repository already contains the additive migration `20261224130000_user_mfa`, which defines the three `User` MFA fields and `MfaLoginChallenge`. No duplicate migration was created.

A prior read-only production audit, dated 2026-11-27 and documented in `PRODUCTION_DB_RECOVERY_REPORT.md`, recorded a failed migration `20261117180000_manual_customer_provisioning` and eight checksum mismatches among then-successful migrations. That historical state could explain later migration absence, but the current production ledger was not read, so it is not established as the present cause. The confirmed incident symptom is the production P2022 for the missing `User.mfaSecretEncrypted` column; the underlying reason the deployed database lacks it remains unconfirmed.

## 2. Database and schema inspection

- The incident log identifies model `User` and column `User.mfaSecretEncrypted` but does not identify the database name, schema/search path, deployed API SHA, or migration status.
- No database connection variables are available in the local process or root `.env`; values were not printed.
- Authenticated Render CLI inspection confirms service `HRM-api`, service ID `srv-dcgdvlg473hc73a0ag0g`, Production environment, URL `https://hrm-api-g4c7.onrender.com`, and current live deploy `dep-dcmd0j84v06c739rk42g` for commit `73a01cae00b9ce1a9de5348f7e5ab3ebf900706d`.
- The API service metadata has an empty `databasesIds` list. Render also reports a Postgres resource named `hrm-production-db1` (`hrm_production_8q3n`, Oregon, PostgreSQL 18), but it is `suspended` with `suspenders: [billing]`; its free plan expiry is `2026-12-21`. Its `projectId` is null and there is no service linkage in the API service metadata. It is a strong candidate for the intended production database, but the live API's `DATABASE_URL` target is not proven.
- Render SSH was attempted against the confirmed service with a harmless command. It stopped at `Host key verification failed`. Host verification was not disabled. The HTTP health/readiness probes and Render log query did not yield usable response records in this environment.
- Therefore the exact database used by live API requests, its physical MFA columns, and its migration ledger were **not inspected**. The suspended database cannot be queried through the supported connection path until its billing suspension is resolved. No resume/billing action was attempted.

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
| Production database MFA columns and migration history | **BLOCKED:** live DB target is unconfirmed; production-named Render Postgres is billing-suspended and not linked in service metadata. |
| Migration deployment | **BLOCKED:** no verified DB connection; historical failed-migration/checksum state also requires current inspection. |
| Production API health/readiness | **BLOCKED:** endpoint probe did not return a usable status. |
| Authorized real login, `/auth/me`, refresh, logout, protected route | **BLOCKED:** no production connectivity or authorized test account. |
| API deployment SHA | **VERIFIED:** Render reports live production deploy `dep-dcmd0j84v06c739rk42g` at commit `73a01cae00b9ce1a9de5348f7e5ab3ebf900706d`. No corrective deploy was triggered. |
| Web login and real account workflows | **BLOCKED:** no authorized test account/session workflow was available. |
| Recurrence of incident request ID `a1e8f7be-9339-438f-8ecb-2a87a1b5bb44` | **BLOCKED:** current production logs unavailable. |

No user password, session, MFA setting, or customer data was changed. No migration was applied and no deployment was triggered.

## 7. Commit and remote

Focused auth regression commit: `7e442aa3243c9c36d8e25cdedf280ba20fa3e6b4`. `git push origin staging-deploy-fix-20261212` succeeded, and `git ls-remote` confirmed remote SHA `7e442aa3243c9c36d8e25cdedf280ba20fa3e6b4`. A local commit or successful push does not by itself resolve the production incident. Production deployment SHA and live login success remain unavailable.

## Final incident status: **BLOCKED**

The supplied production error establishes a schema mismatch, and the correct additive MFA migration already exists locally. Render service/deploy access is verified. A production-named Render Postgres resource is suspended by billing and is not linked in the service metadata; its use by the live API is unconfirmed. SSH stops at host-key verification. The actual DB target/schema/history, migration result, health/readiness, and authorized login/session workflows remain unverified. Do not claim the incident resolved until the production database is securely identified, made available, reconciled, migrated if needed, and actual login/session workflows succeed.
