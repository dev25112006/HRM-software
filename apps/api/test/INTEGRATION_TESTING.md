# Local API integration tests

The API E2E suite is destructive to its target in the sense that it creates and removes fixture records. It therefore only accepts PostgreSQL on loopback with database name `hrm_dev`, requires Docker to publish PostgreSQL only on `127.0.0.1:5432`, and requires a verified pre-test backup plus an external manifest path. Never use a production or shared database.

The Jest `test:integration` script loads the repository-root `.env.test` before running the database preflight. It may load the root `.env` afterward for other API settings; dotenv will not replace the test URL. A non-empty process `DATABASE_URL` also takes precedence and is rejected if it is not local `hrm_dev`.

## Create an isolated local database

Use a disposable Docker PostgreSQL container with port 5432 available:

```powershell
docker run --detach --name hrm-e2e-postgres `
  --env POSTGRES_USER=hrm_test `
  --env POSTGRES_PASSWORD=replace_with_local_only_password `
  --env POSTGRES_DB=hrm_dev `
  --publish 127.0.0.1:5432:5432 `
  postgres:18
```

Copy the sample and edit only its local test credentials:

```powershell
Copy-Item .env.test.example .env.test
```

Set the same local URL for the migration command. This targets the disposable loopback container; do not use values from Render or production:

```powershell
$env:DATABASE_URL = 'postgresql://hrm_test:replace_with_local_only_password@127.0.0.1:5432/hrm_dev?schema=public'
pnpm --filter @hrm/api prisma:migrate:deploy
Remove-Item Env:DATABASE_URL
```

Wait until PostgreSQL is accepting connections before running the migration. `migrate deploy` applies repository migrations to the database selected by the explicit loopback URL; it does not reset the database.

## Backup and run

Create a custom-format backup outside the repository, then record its SHA-256 and choose an unused absolute manifest path:

```powershell
$backup = Join-Path $env:TEMP 'hrm-e2e-before.dump'
docker exec hrm-e2e-postgres pg_dump -U hrm_test -Fc --file /tmp/hrm-e2e-before.dump hrm_dev
docker cp hrm-e2e-postgres:/tmp/hrm-e2e-before.dump $backup
$env:HRM_E2E_BACKUP_PATH = $backup
$env:HRM_E2E_BACKUP_SHA256 = (Get-FileHash -Algorithm SHA256 $backup).Hash
$env:HRM_E2E_MANIFEST_PATH = Join-Path $env:TEMP 'hrm-e2e-manifest.json'
pnpm --filter @hrm/api test:integration
```

The test preflight refuses a missing/mismatched backup, existing or in-repository manifest, non-loopback URL, wrong database name, unsafe Docker port binding, or migration history that differs from this checkout. The E2E suite was not run as part of the environment-loader fix because the required backup and manifest inputs were not configured.
