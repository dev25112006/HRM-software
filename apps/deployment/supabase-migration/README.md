# Render PostgreSQL to Supabase preparation

This folder contains a read-only Render backup/inventory script, an explicitly gated Supabase restore script, and a Prisma migration-history check. **None has been run against a database.** The restore script requires `-ApproveImport`, an exact typed destination confirmation, a verified backup directory, an empty destination `public` schema, and an endpoint matching Supabase's shared Session pooler. It never uses `--clean`, `--create`, or a drop command.

## Compatibility audit

- `apps/api/prisma/schema.prisma` uses Prisma 6.19.3's PostgreSQL datasource with `url = env("DATABASE_URL")`. It has no `directUrl`, `DIRECT_URL`, or Supabase client dependency. Runtime Prisma and the repository's Prisma scripts read `DATABASE_URL`; environment values supplied by Render take precedence over `.env` because dotenv does not override existing process variables.
- No other database environment variables are required by the API/Render blueprint. Render sets `PORT` and `API_HOST`; authentication, storage, email, and other provider settings are separate application configuration.
- Prisma's PostgreSQL provider, interactive transactions, SQL transactions, standard enums/indexes/constraints, and PostgreSQL-specific migrations are compatible with Supabase Postgres in principle. Static migration inspection found `pg_trgm` as the non-core extension (`CREATE EXTENSION IF NOT EXISTS pg_trgm`) for trigram GIN indexes. The destination must report that extension as available, and the restore/migration role must be permitted to install it.
- No migration SQL in the repository defines RLS policies. Tenant protections are implemented in the HRM application. This does not prove that the live Render database has no manually added RLS, policies, grants, or custom roles; the backup inventory records those. The restore intentionally stops when it finds RLS policies or enabled RLS so role and policy mapping can be reviewed first.
- No Render-specific SQL or PostgreSQL behavior was found in the Prisma schema/migrations. The actual source server version, data shape, migration status, constraints, extensions, and role state still require the source inventory.
- A complete logical dump carries schema, data, sequences, indexes, constraints, and `_prisma_migrations` if present. PostgreSQL cluster roles/passwords are not part of a database dump. Restore skips source owners/ACLs so it does not impersonate Render roles; the destination login owns restored objects. Inventory role memberships and grants, then explicitly map required application privileges. Never copy role password hashes blindly.

## Supabase and Render environment

After migration verification and explicit cutover approval, change only the existing Render API `DATABASE_URL` value to the Session pooler string copied from **Supabase Dashboard > project > Connect > Session pooler**. Format (placeholders only):

```text
postgresql://postgres.[PROJECT-REF]:[DATABASE-PASSWORD]@[POOLER-HOST]:5432/postgres?sslmode=require&connection_limit=4
```

Use the exact username, host, port, and database from Dashboard Connect; do not construct the pooler host. Percent-encode reserved characters in the password (Prisma requires URL-encoding). `sslmode=require` requires encryption in transit. Session mode supports long-lived sessions and prepared statements, so this configuration does not need `pgbouncer=true`. Supabase's Prisma guide uses the Session pooler on port 5432 for server-based deployments and reserves port 6543 plus `pgbouncer=true` for Transaction mode. [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres) [Supabase Prisma guide](https://supabase.com/docs/guides/database/prisma) [Prisma v6 connection URLs](https://www.prisma.io/docs/orm/v6/reference/connection-urls)

`DIRECT_URL` is **not required by the current schema**. Do not add it unless the architecture changes to a transaction-mode runtime pooler and Prisma 6 migrations are deliberately configured to use a separate session/direct URL. The current Render `preDeployCommand` uses the Prisma migration-status/deploy scripts and thus the configured datasource URL. Session pooler is appropriate for this persistent Render API and is supported for IPv4-only clients. [Supabase connection guidance](https://supabase.com/docs/guides/database/connecting-to-postgres)

Supabase Dashboard Connect provides the pooler string; the database password is set/reset under Database Settings. Do not paste it into tickets or logs. Do not add Supabase Auth, anon/service-role keys, or frontend Supabase variables: the HRM continues to use its own JWT and HTTP-only cookies. Preserve `PORT`, `API_PORT`, `API_HOST=0.0.0.0`, JWT/cookie/CORS settings, `FILE_STORAGE_ENCRYPTION_KEY` (if any database-stored files use it), Cloudinary/R2 settings, email settings, and all frontend configuration. Keep the Render Postgres service and its data intact during verification and rollback window.

Supabase recommends TLS; `sslmode=require` encrypts the connection but does not verify server identity. For certificate and hostname verification, use Supabase's CA certificate with `sslmode=verify-full` and `sslrootcert`; first verify Prisma 6's certificate path/packaging in this container. Do not invent a certificate path. [Supabase SSL guidance](https://supabase.com/docs/guides/database/connecting-to-postgres)

## Preparation and execution sequence

1. Create the Supabase project in a region near the Render API and confirm its PostgreSQL major version is at least the Render source major. Keep the project private to the authorized operators.
2. Install PostgreSQL client tools at the same major version as the source or newer (`pg_dump`, `pg_restore`, `psql`) and use a local folder on an encrypted-at-rest volume for the dump. The custom-format archive is **not file-encrypted**; the backup script asks you to confirm encrypted storage, but cannot verify drive encryption itself. The dump contains production employee, payroll, and other HR records. Do not put it in the repository or a shared/unencrypted folder.
3. When ready to take a source snapshot, run the backup script. It prompts for source host/port/database/user and a hidden password; it never accepts or prints a connection URI. The source connection is read-only. It verifies the custom archive with `pg_restore --list`, then records schema, non-system roles/memberships, table/RLS flags, sequences, indexes, constraints, policies, extensions, Prisma migration history, and exact public table row counts. Exact counts scan each public table, so schedule this for a suitable maintenance window on a large database.
4. Review the source inventory before any restore. Resolve custom roles/ACLs, any RLS state/policies, extension availability, unvalidated constraints, schema differences, and migration-history differences. The script intentionally refuses to restore if it finds RLS state, because role mapping is environment-specific.
5. Plan a maintenance window and stop writes to the Render source before taking the final snapshot. A single logical dump is a point-in-time snapshot; writes after it are not included. Keep the Render database unchanged and available for rollback.
6. Create a fresh Supabase project/database. Run restore only after the migration plan is approved. The script prompts for endpoint parts and a hidden password, refuses a non-empty `public` schema, checks `pg_trgm` availability and PostgreSQL major version, confirms the destination is not the recorded source, then restores transactionally. It compares exact public row counts afterward. A successful restore does not itself authorize switching Render.
7. Compare the saved schema, indexes, constraints, extension versions, sequence state, and migration history. Use `Test-PrismaMigrationStatus.ps1` to run the read-only status check against an explicitly entered (hidden) `DATABASE_URL`. Review any pending migrations before setting `RENDER_MIGRATION_REVIEWED_COMMIT`; the Render pre-deploy command can apply pending migrations after its reviewed-commit gate is enabled. Do not run `migrate deploy`, `db push`, or reset as part of this preparation.
8. Run application and tenant-isolation verification against Supabase while Render still points at the original database if a separate staging API is available. Only after all checks pass, explicitly approve a cutover plan, update the existing Render API `DATABASE_URL`, deploy manually, and verify readiness. Keep the Render source untouched through the rollback period.

### Commands (not executed here)

From the repository root, after installing PostgreSQL 16+ client tools and choosing an encrypted output directory outside the repo:

```powershell
$backupRoot = 'E:\EncryptedBackups\PeoplePilot'
.\apps\deployment\supabase-migration\Backup-RenderPostgres.ps1 -OutputDirectory $backupRoot -ConfirmEncryptedStorage
```

Review the timestamped backup folder and all `source-inventory` reports before restoring. Only after explicit plan approval, with a newly created empty Supabase project:

```powershell
.\apps\deployment\supabase-migration\Restore-SupabasePostgres.ps1 -BackupDirectory 'E:\EncryptedBackups\PeoplePilot\people-pilot-render-<timestamp>' -ApproveImport
```

After restore, run the read-only Prisma migration-history check with the target URL entered at the hidden prompt:

```powershell
.\apps\deployment\supabase-migration\Test-PrismaMigrationStatus.ps1
```

No connection string/password should be set in a command-line argument, echoed, or saved in repository files.

## Verification checklist

- [ ] Prisma: successful `SELECT 1`, matching Postgres/schema, `pg_trgm` installed at a compatible version, and `prisma migrate status` reviewed against `_prisma_migrations` and the 59 repository migration directories.
- [ ] Readiness endpoint returns success only after database connection and required schema checks; liveness stays process-only.
- [ ] Login, refresh/session behavior, logout, HTTP-only cookies, and existing JWT signing configuration.
- [ ] Organization creation; cross-organization tenant isolation; platform/admin permissions; role and grant behavior on Supabase.
- [ ] Employee records; departments/designations; attendance; leave; payroll and payslip generation/download.
- [ ] Recruitment; vendors and purchases; documents; reports; projects and tasks; email notifications.
- [ ] File upload/download/decryption using the existing selected storage provider. If database storage contains encrypted blobs, retain the exact original `FILE_STORAGE_ENCRYPTION_KEY`; Cloudinary/R2 configuration and remote objects are not part of PostgreSQL dump.
- [ ] Compare row counts for all public tables, important parent-child relationships, validated foreign keys, unique constraints, sequence values, indexes (valid/ready), RLS flags/policies, role grants, and migration checksums.
- [ ] Render API manual deploy and `/health/readiness`; frontend route/proxy smoke test. Do not claim cutover success until these pass.

## Risks and blockers

- No Render or Supabase credentials/network access were provided, so no live snapshot, restore, role/RLS inspection, migration-status query, connection test, or deployment was performed.
- The actual Supabase project reference, region/host, password, role privileges, plan/connection limits, and database major version are unknown. Copy those values from its Dashboard; none are fabricated here.
- The inventory may identify custom policies or roles. The restore script deliberately stops before import when RLS is enabled or policies exist. Required non-default grants/roles still need explicit target mapping.
- Render's blueprint currently provisions a Render Postgres service and sets `DATABASE_URL` from it. Do not remove or resync away that database resource during migration preparation. Dashboard/blueprint switching is intentionally left unchanged pending verified data and cutover approval.
- Supabase backup/restore migrates database objects/data, not Render service settings, role passwords, Cloudinary/R2 objects, or email provider configuration. Supabase also notes database settings/extensions and external services require separate review. [Supabase backup/restore guidance](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
