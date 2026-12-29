# P0 Engine Validation

## Prisma schema and migration

The lifecycle migration is additive. It creates the rule lifecycle enum, adds nullable actor/timestamp columns, adds a `DRAFT` default, and backfills only already verified rule rows to `ACTIVE`.

For local validation, use the repository-pinned Prisma CLI and generator:

```powershell
pnpm --filter @hrm/api prisma:validate
pnpm --filter @hrm/api prisma:generate
```

Do not run `prisma db push`, reset a database, edit an applied migration, or run `migrate deploy` until the target has been independently proven to be disposable isolated staging and its backup/recovery evidence has been recorded. Migration status checks must use the same verified isolated target as the API.

## Synthetic payroll tests

Rule-engine and payroll-service tests use fictional rates and explicit synthetic organizations. Run them with:

```powershell
pnpm --filter @hrm/api exec jest src/payroll/statutory-rule-engine.spec.ts src/payroll/statutory-rule-management.spec.ts src/payroll/payroll.service.spec.ts --runInBand
```

Synthetic rules are accepted only during test execution for organizations with the trusted synthetic marker. Production execution rejects them even when the marker is present. Do not copy the fixtures into a real organization or describe them as statutory rates.

## API integration tests

Integration tests require a disposable local database. Follow `apps/api/test/INTEGRATION_TESTING.md` for the required loopback database, manifest and backup evidence. Never point integration tests at an unidentified, shared, staging-unverified, or Production database.

The lifecycle migration has not been applied in this task. No database was connected or mutated.
