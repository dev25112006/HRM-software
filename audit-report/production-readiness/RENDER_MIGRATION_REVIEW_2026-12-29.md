# Render API migration review — 2026-12-29

## Decision and scope

This is a repository and deployment-configuration review. It is not approval to apply the migrations. The actual database identity and current migration ledger have not been verified with a read-only connection. Render currently reports the API service in an environment named `Production`, while the deploy branch and service name contain `staging`; the repository `render.yaml` describes a different service topology and a Singapore staging database. A database binding must be independently confirmed before setting the reviewed-commit variable or running migrations.

No database mutation, migration resolution, Render setting change, or deployment trigger was performed during this review.

## Git and Render evidence

- Branch: `staging-deploy-fix-20261212`.
- At review time, local and fetched origin HEAD were `514fc088be6f12a0337ca80f57eb864047ef3f59`.
- Failed API deployment `dep-dcpbedeq1p3s73e8eqi0` used commit `d69097e859d1f7976b05fea84d71691d57641501` and status `build_failed`.
- A later Render-triggered API deployment of `514fc08` was also observed as `build_failed`. It was not triggered by this review.
- The frontend service's deployment for `514fc08` reached `live`. The API service's current live deployment remains on `5e6c1b4`; its two latest deployments (`d69097e` and `514fc08`) are `build_failed`.
- Render service metadata lists the API on branch `staging-deploy-fix-20261212`, in an environment named `Production`, Oregon, free compute. Service metadata does not identify the database reached through the service's external connection variable.
- The active API build command reported by Render runs `node apps/deployment/predeploy-migrations.cjs` before `pnpm --filter @hrm/api build`. This is a build step, not a configured Render pre-deploy command.
- `render.yaml` instead describes `people-pilot-hrm-api-staging` and `people-pilot-staging-db` in Singapore and declares `preDeployCommand`. That file does not match the active Render service metadata and is not evidence of its current database binding.
- The supplied failed-build log reports 107 migrations and five pending migrations. It identifies the database as `postgres` and reports a Supabase pooler in another region, but these facts do not establish that the target is the intended staging database.

## Guard behavior and deployment lifecycle

`apps/deployment/predeploy-migrations.cjs` first runs `prisma migrate status`. It stops for failed or divergent history, accepts only a pending/uninitialized status for further review, and exits without migration work when the schema is up to date. If work is pending, it requires exact string equality between trimmed `RENDER_MIGRATION_REVIEWED_COMMIT` and `RENDER_GIT_COMMIT`; a missing value or mismatch exits before `migrate deploy`. It then invokes `prisma migrate deploy` once.

The failed log's final guard message means the migration deployment command was blocked. It is not evidence of SQL failure or partial application. The failed build's status output reported the five migrations as pending for the database URL available to that build, but the intended environment identity and current ledger remain unverified. No migration status/deployment command runs in the API startup path; `PrismaService` only connects and performs schema diagnostics. The active service command contains one migration-runner invocation. Adding a second invocation as a Render pre-deploy command without removing the build invocation would duplicate the runner.

Render documents its pre-deploy command as running after build and before start, and makes it available only for paid web services, private services, and background workers ([Render deploy documentation](https://render.com/docs/deploys), [Blueprint reference](https://render.com/docs/blueprint-spec)). Render metadata reports this API service as free, so adding a pre-deploy command is not currently a supported safe pipeline fix. The present build-step guard fails closed. The migration review gate must not be bypassed to make the build green.

## SQL review

All five migration files are additive: none drops a table or column. None includes `BEGIN` or `COMMIT`. Prisma's PostgreSQL migration SQL is not wrapped in a transaction by default; transaction boundaries must be explicit in the migration SQL where desired ([Prisma migration transaction guidance](https://www.prisma.io/blog/prisma-migrate-dx-primitives)). Do not assume a failed SQL migration rolled back. Inspect `_prisma_migrations` and catalog state before any retry.

| Migration | SQL and schema effect | Safety, locking, compatibility, and rollback | Ledger / action |
|---|---|---|---|
| `20261228180000_attendance_office_geofences` | Adds nullable `Branch.latitude`, `longitude`, and `allowedRadiusMeters`, plus a range/all-null check. No backfill, enum, FK, or index. | Existing rows start with all three values NULL, so they satisfy the check. `ALTER TABLE ... ADD CONSTRAINT` validates existing rows and takes a strong table lock; duration depends on Branch size. **Constraint issue:** PostgreSQL CHECK accepts an expression evaluating to NULL. The SQL allows some partial-null tuples when every non-null value is in range. The intended all-or-none rule needs a forward correction only after existing rows and migration history are checked. Older code can ignore the nullable additions. Rollback is not automatic; dropping the columns would discard geofence data. | Failed-build output says pending for its unverified target. Current intended staging ledger and partial schema are unknown. No edit or corrective migration was made. |
| `20261228183000_attendance_work_locations` | Creates enum `AttendanceWorkLocation` (`OFFICE`, `WFH`, `REMOTE`) and adds non-null `AttendanceRecord.workLocation` with constant default `OFFICE`. | Additive default preserves old rows as OFFICE; no FK, explicit index, or data transformation. PostgreSQL 16 can add a constant default without rewriting the table, but ALTER TABLE still needs a strong lock; data size and lock wait are unknown. Old code can ignore the column. Rollback would lose recorded work locations and remove an enum used by new code. | Failed-build output says pending for its unverified target. No schema or ledger query against a verified staging database. |
| `20261228190000_payroll_maker_checker_calculator` | Adds nullable `PayrollPeriod.calculatedById` and FK to `User.id` with `ON DELETE SET NULL ON UPDATE CASCADE`. | Existing rows are NULL, so no existing FK violation is expected from this addition. FK validation/locking cost depends on the tables and concurrent writes; no index is created for `calculatedById`. Additive and old-code compatible. Rollback removes calculator attribution. | Failed-build output says pending for its unverified target. No action taken. |
| `20261228200000_payroll_variable_pay_and_execution` | Adds `PENDING_APPROVAL` to `PayrollPeriodStatus`; creates three payroll execution/variable-pay/bank-export enums; adds `PayrollPeriod.paymentStatus` default `NOT_INITIATED`; backfills period status from net pay, approved adjustments, and recorded payments; adds four payment metadata columns with `executionStatus` default `PAID`; creates `PayrollVariablePay` and `PayrollBankExport` with tenant-scoped period/employee FKs, actor FKs, unique constraints and indexes. | The CTE aggregates all payroll records and correlated adjustment/payment totals; it can be the longest operation and its duration cannot be estimated without table sizes and plans. The enum alteration is additive. New table FKs are created on empty tables during first application, so there are no preexisting rows to violate them; this depends on exact ledger state. The payment default assigns PAID to existing payment rows, including reversed records; this matches the current model's separate `status=REVERSED` history and `executionStatus=PAID`, but ledger/application semantics must remain aligned. Old code ignores the added columns/tables and existing payment values remain readable. No destructive rollback is supplied; dropping new tables loses new payroll data and removing enum values is not a safe rollback. | Failed-build output says pending for its unverified target. Data volume and actual schema state unavailable. No action taken. |
| `20261228203000_payroll_payment_status_lookup` | Adds non-unique composite index `(organizationId, payrollRecordId, status, executionStatus)` to `PayrollPayment`, matching tenant-scoped payment-status aggregate/groupBy filters in `PayrollService`. | Index is not `CONCURRENTLY`; standard PostgreSQL index creation can block writes and scans the table. Duration depends on size and load. It is additive and old-code compatible. Dropping the index is a possible rollback if it is not needed, but only after confirming no dependency and actual application state. | Failed-build output says pending for its unverified target. No query plan or row count available. No action taken. |

### Dependency order and application compatibility

Migration 2 adds the attendance enum before its column. Migration 3 adds the attribution field after the `User`/`PayrollPeriod` tables already exist. Migration 4 depends on the existing payroll period, record, adjustment, payment, organization, employee profile, and user schema; its backfill reads those tables. Migration 5 indexes the payment columns created or present by migration 4. Prisma deploys pending migrations in directory order, but the migration ledger must be checked for any earlier failed or divergent entry before applying any of them.

The operations are schema-expanding and generally readable by prior application code. This is not proof that deploying them against the unknown Render database is safe. The geofence constraint has the partial-NULL weakness described above, and the payroll backfill/index may be costly at unknown data volume. Neither migration checksums nor partial schema state were read from the Render database.

## Verification completed

- `corepack pnpm --version`: 10.5.2.
- `node --version`: v24.22.3.
- `pnpm --filter @hrm/api prisma:validate`: passed using Prisma 6.19.3.
- `pnpm --filter @hrm/api prisma:generate`: passed using Prisma Client 6.19.3.
- The focused API suites initially passed for geofence, attendance service, payroll service, variable pay, Prisma startup, and department limits. The ledger suite exposed a missing `groupBy` implementation in its in-memory Prisma test harness. That harness has now been updated to return grouped payment and adjustment totals; the ledger and department-limit suites pass 21/21.
- Full focused rerun after the fixture change: 7 API suites passed, 190 tests passed. No API integration test was run against Render or another shared database.
- `pnpm --filter @hrm/api typecheck` and `pnpm --filter @hrm/api build`: passed.
- `pnpm --filter @hrm/web typecheck` and `pnpm --filter @hrm/web build`: passed with safe local placeholder origins; 87 static pages generated.
- API and web lint both exited 0 with existing warnings (680 API warnings, 50 web warnings).
- Public health and frontend proxy requests did not return HTTP responses in this environment; no live endpoint is claimed healthy.

## Blockers and safe next step

1. An authorized operator must confirm the database binding belongs to the intended staging system using the specified read-only identity query, without disclosing its URL. The Render environment name currently says `Production`; service/branch names alone cannot resolve that conflict.
2. Against that verified database only, run read-only `migrate status`, inspect all `_prisma_migrations` rows and catalog state for the five migrations, and check for partial geofence columns/constraint and affected payroll objects. Do not set the review variable or retry migration deployment until these results are reviewed.
3. If the verified ledger shows a failed/partial migration, compare checksums and actual effects first. Do not use `migrate resolve` unless every effect is proven. If the geofence migration was applied anywhere shared, retain it and use a reviewed forward corrective migration if data checks show the constraint needs strengthening.
4. The active free Render service does not support a pre-deploy command. Keep the current fail-closed migration guard and do not change Render settings or database binding as part of this blocked review.

The exact deployment commit must be reviewed only after the database and ledger checks. No `RENDER_MIGRATION_REVIEWED_COMMIT` value was set, no migration was run, and no deployment was triggered by this review.

## References

- [Render deploy lifecycle and pre-deploy command availability](https://render.com/docs/deploys)
- [Render Blueprint `preDeployCommand` reference](https://render.com/docs/blueprint-spec)
- [Prisma migration transaction guidance](https://www.prisma.io/blog/prisma-migrate-dx-primitives)
- [PostgreSQL 16 CHECK constraint NULL behavior](https://www.postgresql.org/docs/16/ddl-constraints.html)
- [PostgreSQL 16 ALTER TABLE locking and validation behavior](https://www.postgresql.org/docs/16/sql-altertable.html)

## 2026-12-29 remediation addendum

The repository guard has been hardened locally in `apps/deployment/predeploy-migrations.cjs` and `migration-safety.cjs`. Before Prisma status or migration execution it now requires an explicit `DEPLOYMENT_ENV=staging`, the exact API service ID and staging branch, a non-PR deployment, and a syntactically valid reviewed database fingerprint. It reads safe PostgreSQL identity metadata and compares its SHA-256 fingerprint without logging either fingerprint. Only an explicitly recognized pending-migrations result can proceed; an uninitialized ledger, failed/divergent history, connection error, or unknown output stops. Pending migrations additionally require exact 40-hex equality between Render's deployment commit and the reviewed commit. Raw Prisma output is suppressed. The script generates Prisma Client before the identity query because the currently observed Render build command invokes this guard before the API build. The operator PowerShell helper now runs the read-only identity/ledger/catalog inspection and does not use Prisma status output as a substitute for schema review.

Five local Node tests cover fingerprint handling, target validation, commit comparison, status classification, and sanitized Prisma failures. They pass. These changes have not been pushed or deployed. The active Render service metadata still reports an environment named `Production`; the correct database identity, ledger, catalog state, environment variables, and current service build after this local change are not available for verification. Therefore this addendum is not approval to set either review variable or deploy. Since the active service is auto-deploy enabled, pushing these changes would trigger a build against an unverified database; no push was made.

The local geofence migration file was not edited: its shared-environment application history is unknown. Its partial-NULL CHECK behavior remains an open SQL safety issue requiring a forward correction if the migration has been applied in any shared environment (or a reviewed edit only if proven unapplied everywhere).

Additional local verification on 2026-12-29: the seven focused API suites passed (190 tests), API and web typechecks completed, API and web lints exited successfully with existing warnings (680 and 50 respectively), and the API production build completed. Prisma validation was blocked because the Prisma engine download endpoint was unreachable from the restricted environment. The web production build reached Next's bundling step with local placeholder URLs but was blocked by `spawn EPERM` in the environment. No live database integration test or public live workflow check was performed.
