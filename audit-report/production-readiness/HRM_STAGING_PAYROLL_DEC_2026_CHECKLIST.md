# HRM Staging Payroll Verification Checklist — December 2026

## Scope and access

- [x] Staging application: `https://hrm-software-1.onrender.com`
- [x] Authorized browser session: `enterprise.admin@peoplepilot.local`, role `org_admin`
- [x] Active organization shown in the app: `MYR ADVANCE SOLUTION`
- [x] Test employee: Anshika Srivastava (`STG-ENTERPRISE-EMPLOYEE`, `anshika@myradvancesolution.com`)
- [x] Payroll period: December 1–31, 2026; an existing draft period is present.
- [x] Use the existing staging session and employee data. Do not change salary assignments or use production records.
- [ ] Confirm required staged workflow permissions before calculation/finalization:
  - `payroll.view` — inspect payroll, preview, records/history, and download payslips.
  - `payroll.calculate` — calculate the selected employee.
  - `payroll.review`, `payroll.approve`, and `payroll.finalize` — required only to move the draft through finalization so a finalized payslip can be downloaded.
  - `payroll.manage.periods` — needed only if a new period must be created; a December 2026 draft already exists.
  - `payroll.manage.salary` is not needed and should not be used for this check.

## Assignment and period check

- [x] Organization matches the supplied staging organization.
- [x] Employee appears as `STG-ENTERPRISE-EMPLOYEE · Anshika Srivastava`.
- [x] Existing assignment appears as `TESTQA Structure 20261220 · Dec 1, 2026 onward`.
- [x] The assignment is shown as active/open-ended and overlaps the full December 2026 period.
- [x] Monthly base shown in the payroll summary: INR 10,000.00.
- [x] Employee is eligible and selected: 1 eligible, 1 selected. No assignment mismatch was visible in the current authorized session.
- [ ] Inspect the full existing salary component and statutory configuration after preview is available. Do not edit it.

## E2E run checklist

- [x] Open Payroll and confirm organization, employee, and period.
- [x] Run the read-only payroll preview once.
- [ ] Review preview earnings, deductions, attendance inputs, PF, ESI, TDS, and PT where applicable.
- [ ] Calculate only Anshika for the existing December 2026 draft period.
- [ ] Reconcile each persisted payroll amount against the configured salary and statutory rules.
- [ ] If staged workflow permissions and the approved test flow permit, review, approve, and finalize the staging period to create the payslip.
- [ ] Download the employee payslip PDF and reconcile every displayed amount against the payroll record.
- [ ] Verify payroll history and access controls with the authorized staging roles.
- [ ] Check whether a bank transfer test-file export exists. Do not submit or record a payment.

## Current blocker

The preview request returned HTTP 503 with `DATABASE_SCHEMA_UNAVAILABLE` before calculation. Request ID:

`dbe2e4a8-2cee-4d0c-9f8c-e9f0388ebcdd`

The browser response does not identify the missing table or column. The API logs the matching structured `api.database.request_failed` event with `prismaCode`, `sqlState`, and safe `prismaMeta` fields. The staging service owner should find the event by the request ID in the authorized Render service logs and provide only these fields:

`event`, `requestId`, `code`, `prismaCode`, `sqlState`, `prismaMeta`, `method`, `route`, `operation`

Do not share credentials, cookies, tokens, database URLs, or an unsanitized log dump. Once the exact schema object is known, compare it to the deployed staging migrations before making any database change.

## Resume checkpoint — 2026-12-25

- Branch: `staging-deploy-fix-20261212`
- HEAD: `08d58cfd87782d81dc571b38e791effa5ef8ab8b`
- Worktree: unrelated existing changes are present; no payroll source or migration change was made. This checklist is new and untracked.
- The live preview response was inspected in browser DevTools. It contains only status 503, code `DATABASE_SCHEMA_UNAVAILABLE`, the generic message, and the request ID above. The retry reproduced the same 503 class.
- Local API code confirms this class maps from Prisma `P2021`, `P2022`, or raw query `P2010` with SQL state `42P01` or `42703`. The structured server log includes safe `prismaMeta` fields that can distinguish a missing table/model or column. The generic response alone cannot distinguish them.
- Local Prisma schema and migration files can be inspected, but no authorized staging database identity, live migration ledger, deployed API version, or service log entry is available in this workspace. Existing repository audit notes confirm no database URL was used and no Prisma migration status command or SQL was run.
- Browser tooling reports that its browser access host is unavailable; no Render service-log connector is configured. Therefore the authorized diagnostic route needed to retrieve the structured event is missing here. Exact root cause remains **BLOCKED / not identified**. No migration is prepared or applied, and no local schema change is justified from current evidence.
- Next safe diagnostic: in the authorized Render dashboard, open the staging API service logs, filter/search for request ID `dbe2e4a8-2cee-4d0c-9f8c-e9f0388ebcdd`, and copy only the structured fields listed above. Then verify the service/database identity and migration status read-only before deciding whether an existing migration is pending.

The current Payroll UI also says bank transfer execution is not connected. The available payment area records a payment after the fact; it does not generate a bank transfer file. A bank-file check cannot pass until a staging export feature is available.

## Root-cause update — sanitized Render log supplied

- The supplied structured staging event confirms Prisma `P2021` with `prismaMeta.modelName = OvertimeRequest` during `POST /payroll/periods/:id/preview`. The table expected by the Prisma model is absent in the database used by that request.
- `apps/api/prisma/schema.prisma` contains `OvertimeRequest` and `OvertimeRequestStatus`.
- Existing migration `apps/api/prisma/migrations/20261224150000_overtime_approvals/migration.sql` creates the enum and table, both model indexes, requested-minutes check constraint, organization foreign key, tenant-scoped employee foreign key, and nullable reviewer foreign key with the model's deletion behavior. Static comparison shows the columns/types/relations match the current model.
- The migration status against the configured endpoint was attempted read-only after checking that the endpoint matches the supplied staging Supabase project reference. Prisma could not start because its Windows schema-engine checksum download failed through the configured proxy (`ECONNREFUSED 127.0.0.1:9`). Therefore whether this migration is pending, failed, or recorded as applied despite schema drift is **not verified**. Do not infer that it was skipped.
- A network-escalated read-only retry reached Prisma but failed inside the Windows schema engine with `System.Management.Automation.RemoteException`; it did not return migration history. A subsequent normal retry again failed on the configured proxy. `pnpm --filter @hrm/api prisma:validate` is blocked by the same schema-engine download failure.
- Local focused regressions passed: `pnpm --filter @hrm/api exec jest --runInBand src/payroll/payroll.service.spec.ts src/attendance/attendance.service.spec.ts` — 2 suites, 114 tests passed. These tests did not connect to the staging database.
- API TypeScript check passed: `pnpm --filter @hrm/api typecheck`.
- No migration was applied. The existing migration is the candidate fix if read-only migration status confirms it is pending and the intended staging target remains verified. If status shows it applied, investigate drift and the staging service's deployed version before any repair.
- No new migration is warranted based on current evidence; adding a duplicate table migration could conflict with a database where the existing migration is already recorded.
- `migrate deploy` was not run because status could not establish which migrations are pending; deploy could apply more than the single overtime migration.

## Statutory configuration follow-up - 2026-12-25

### Existing implementation findings

- The existing Payroll Operations screen calls `GET/PATCH /payroll/statutory-configuration`. The PATCH route is protected by `payroll.manage.salary`; tenant scope comes from the authenticated organization context and the write is audit logged.
- `OrganizationPayrollStatutoryProfile` originally stored state, tax year, four booleans and encrypted establishment identifiers. A false boolean could not distinguish `UNVERIFIED` from legally `NOT_APPLICABLE`; this caused the original missing-profile blocker and could not store a PT non-applicability reason.
- Country, organization state and payroll currency already live in existing Organization Settings (`companyCountry`, `companyState`, `currency`). They are not duplicated in the payroll profile. Payroll Operations now displays those existing values; edit them in Settings > Business Settings.
- `PayrollStatutoryRuleVersion` exists, but this repository has no rule-version management UI or API. PayrollService blocks every applicable scheme without a verified, effective-dated rule version. The calculation path currently applies only salary-structure components; it does not implement PF, ESI, PT or TDS calculation.
- Employee payroll private details are already encrypted. They had UAN and employee tax declarations, but no explicit PF/ESI membership status, no ESI insurance number, and no annual projected taxable income field.

### Local implementation

- Added `PayrollApplicabilityStatus` values `UNVERIFIED`, `APPLICABLE`, and `NOT_APPLICABLE`, plus a reason/evidence-reference field for each scheme. Both applicable and not-applicable statuses require a non-empty reason. Old false booleans migrate to `UNVERIFIED`; false is not treated as evidence of legal non-applicability. Existing true booleans are preserved, and new writes keep the compatibility booleans aligned with the selected status.
- Added forward-only migration `apps/api/prisma/migrations/20261225110000_payroll_statutory_applicability_status/migration.sql`. It adds only profile status/reason columns and database checks. It is present locally and has NOT been applied to staging or production.
- The Payroll Operations form now offers all three statuses. PF/ESI applicability also requires an establishment code and evidence reference. Empty identifier inputs preserve the existing encrypted value; identifiers are never returned by the GET API. PT can be explicitly marked not applicable with a reason and then does not add a PT deduction or PT-rule blocker.
- Added employee-specific PF/ESI status and evidence fields to the existing encrypted payroll private-details record. A verified member requires the real UAN or ESIC insurance number; verified non-coverage requires a reason/evidence reference. Preview and calculation block on missing employee status instead of assuming all employees are covered.
- Added `annualProjectedTaxableIncome` to the existing employee tax-declaration DTO, encrypted record and self-service form. TDS preview requires employee-specific regime and annual projected taxable income. TDS remains blocked without a verified TY 2026-27 rule; no flat percentage was introduced.
- The existing `/settings/organization` data supplies country/state/currency. No country/currency model or separate settings subsystem was added.

### Local verification

- Prisma client generation: VERIFIED locally with Prisma 6.19.3.
- Prisma schema validation: VERIFIED locally using a dummy URL; no database connection occurred.
- API typecheck: VERIFIED.
- Web typecheck: VERIFIED.
- Focused payroll tests: VERIFIED, 3 suites / 34 tests passed, including reasoned Uttar Pradesh PT non-applicability and zero PT deduction.
- API build: VERIFIED.
- Web build: VERIFIED with dummy build-only API/site URLs; no deploy occurred.
- API lint: no errors, 4 existing warnings in payroll.service.ts.
- Web lint: no errors, 50 repository warnings.
- `git diff --check`: VERIFIED.
- These checks did not connect to staging and are not staging database integration tests.

### Staging result and blockers

- Browser access host reports unavailable in this session. No live GET/PATCH save-and-reload or December 2026 preview could be performed. Staging values remain unverified and were not changed.
- No authorized staging database connection or migration-status result is available here. The locally added statutory migration was not deployed or applied by this task; the staging ledger status is unknown. Do not apply it until the staging identity and existing migration ledger are checked through the approved owner workflow.
- The prior preview request still has the separate sanitized P2021 `OvertimeRequest` missing-table issue and request ID `dbe2e4a8-2cee-4d0c-9f8c-e9f0388ebcdd`. Its migration status remains unknown; this work did not apply that migration.
- No verified PF, ESI or TY 2026-27 TDS rule versions or rule editor are present in the existing app. Even after the profile is saved, applicable schemes remain blocked until verified rule versions and calculation support exist.
- Staging organization country, company state and payroll currency were not readable during this run; confirm/set them in Settings > Business Settings as India, Uttar Pradesh and INR. In Payroll > Payroll Operations, set State / jurisdiction to Uttar Pradesh and Tax year to 2026-27; set PT to Not applicable with reason `Uttar Pradesh does not levy salaried employee Professional Tax.`
- Keep PF and ESI at Needs verification until the organization supplies the actual EPFO/ESIC establishment registration/coverage evidence and Anshika's verified employee membership/coverage status. If she is a member, enter her real UAN or ESIC insurance number; otherwise document the supported non-coverage reason. Do not invent identifiers.
- Confirm the organization TDS applicability and provide Anshika's selected regime, current-year declarations and annual projected taxable income. TDS calculation also needs a reviewed, effective-dated rule set for tax year 2026-27. Existing employee records must not be altered without this verified input.
- No payroll calculation, approval, finalization, payment, payslip generation or bank export was performed. The previous UI stated bank transfer execution is not connected.

### Regulatory reference check (not active calculation rules)

- EPFO reports the general employee and employer PF contribution rate as 12% each, with documented 10% exceptions; the Ministry's labour-code FAQ confirms the revised ₹25,000 wage ceiling effective 17 September 2026. See [EPFO Annual Report 2023-24, contribution rates](https://pmvbry-cdn.epfindia.gov.in/wp-content/uploads/2025/08/Annual_Report_2023-24.pdf#page=83) and [Ministry of Labour FAQ, wage ceiling and coverage](https://www.labour.gov.in/static/uploads/2026/12/c04cb2d8b2c5c0cf867ffa37f23f7f43.pdf#page=6). These are references only; no rate rules were stored or applied.
- ESIC publishes employee 0.75% and employer 3.25%; the Ministry FAQ states a ₹21,000 monthly coverage ceiling and that the notified definition of wages is used. See [ESIC contribution rates](https://www.esic.gov.in/attachments/publicationfile/7d5c1e6435befca342a31d9e36d40e27.pdf#page=8) and the Ministry FAQ above. Establishment and employee coverage remain to be verified.
- The Income Tax Department says salary TDS for Tax Year 2026-27 follows the Income Tax Act, 2025 and employer computation from 1 April 2026 considers projected income, deductions and the employee tax regime. See [TDS compliance guidance](https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/tds-compliance). No flat-rate rule was added.
- Uttar Pradesh PT is set to Not applicable per the requested organization setup. No PT deduction is generated by the tested preview path when that reasoned status is selected.

## Live staging recheck — 2026-12-25

- The authorized browser reached `https://hrm-software-1.onrender.com/payroll`; the header showed `MYR ADVANCE SOLUTION` and the existing `org_admin` session. The page displayed `The database schema required by this operation is unavailable.` The retry performed reads only and showed the same error. No settings, employee, salary or payroll records were written.
- The existing Render API service dashboard showed commit `0d80785` (`Fix payroll statutory configuration contract`) as Live at `https://hrm-api-g4c7.onrender.com`.
- Sanitized live API logs show `GET /payroll/statutory-configuration` returned 503 twice. Both structured events have `prismaCode=P2022`, `prismaMeta.modelName=OrganizationPayrollStatutoryProfile`, and `prismaMeta.column=OrganizationPayrollStatutoryProfile.pfApplicabilityStatus`. Request IDs: `7918a6ca-4cc1-4b5a-b622-1c53dd467575` and `a94df973-56db-4d93-ab31-f68e4c249a88`.
- This proves the live API expects the new applicability-status column while the connected database schema does not expose it. It does not establish whether the statutory migration is pending, failed, or whether the service points at an unintended database. The migration ledger and database identity remain unverified.
- Render’s service Shell reports that Shell is unsupported on the current free compute plan. No DB URL or credential was displayed or used. A sanitized `prisma migrate status` result and the staging database identity must be supplied through the authorized owner workflow before any migration is applied.
- The repository’s `render.yaml` declares `autoDeployTrigger: off` for both services, while the live Render Events page showed `New commit via Auto-Deploy` followed by `Deploy live for 0d80785`. Dashboard configuration and repository configuration therefore differ. Do not assume future pushes are deployment-free; use the owner-controlled staging deployment process.
- The original preview request `dbe2e4a8-2cee-4d0c-9f8c-e9f0388ebcdd` remains the confirmed `P2021` / `OvertimeRequest` failure. The current browser could not reach payroll period controls because page loading failed first. The overtime migration status and a new preview result are still unverified.
- No payroll calculation, review, approval, finalization, payslip generation or payment was performed. The administrator has directed PF/ESI to remain unverified, TDS blocked, bank export blocked pending an approved format, and December staging checks draft/preview-only.

### Resumed-work verification

- `pnpm --filter @hrm/api exec jest --runInBand src/payroll/payroll.service.spec.ts src/payroll/payroll-statutory-configuration.dto.spec.ts src/payroll/payroll-statutory-configuration.spec.ts src/attendance/attendance.service.spec.ts` — 4 suites, 120 tests passed.
- `pnpm --filter @hrm/web test` — passed, including the statutory PATCH allowlist regression.
- API and web TypeScript checks passed.
- `pnpm --filter @hrm/api prisma:validate` could not run because Prisma could not download its Windows schema-engine checksum through the configured proxy (`ECONNREFUSED 127.0.0.1:9`). This is not a staging migration-status result.
- No source code changed in this resumed diagnostic pass. The staging findings above were appended to this checklist; it remains untracked alongside previously preserved work.


## Payroll page resilience follow-up — 2026-12-25

### Initial request map from the page and staging observations

| Initial API call | Staging observation | Actual error | Blocking before UI fix? |
|---|---|---|---|
| `GET /auth/me` | Authorized `org_admin` session was restored; exact HTTP status was not retained | None observed | Yes, authentication is required for every page path |
| `GET /settings/organization` | HTTP 304 cached success in the prior Render log snapshot | None observed | Previously sequential; a failure prevented all later Payroll reads |
| `GET /payroll/dashboard` | HTTP 304 cached success in the prior Render log snapshot | None observed | Previously sequential; a failure prevented all later Payroll reads |
| `GET /payroll/periods` | HTTP 304 cached success in the prior Render log snapshot | None observed | Previously part of `Promise.all`; a failure discarded independent results |
| `GET /payroll/salary-structures` | HTTP 304 cached success in the prior Render log snapshot | None observed | Previously part of `Promise.all`; a failure discarded independent results |
| `GET /payroll/salary-components` | HTTP 304 cached success in the prior Render log snapshot | None observed | Previously part of `Promise.all`; a failure discarded independent results |
| `GET /payroll/salary-assignments` | HTTP 304 cached success in the prior Render log snapshot | None observed | Previously part of `Promise.all`; a failure discarded independent results |
| `GET /employees?page=1&pageSize=100` (when `employees.view` is granted) | HTTP 304 cached success in the prior Render log snapshot | None observed | Previously part of `Promise.all`; a failure discarded independent results |
| `GET /payroll/statutory-configuration` | HTTP 503, Prisma P2022, missing `OrganizationPayrollStatutoryProfile.pfApplicabilityStatus`; request IDs `7918a6ca-4cc1-4b5a-b622-1c53dd467575`, `a94df973-56db-4d93-ab31-f68e4c249a88` | Required column unavailable in the connected database schema | Yes. The old `Promise.all` rejected and the catch path prevented successful peer data from being committed to page state |
| `GET /payroll/periods/:id/summary` (up to six historical periods, plus selected period) | Not reached by the old load path after the `Promise.all` rejection | No request was made in that failing load | No; requests follow the failed batch |
| `GET /payroll/periods/:id/records` (only for a non-draft latest period) | Not reached by the old load path after the `Promise.all` rejection | No request was made in that failing load | No; requests follow the failed batch |

`POST /payroll/periods/:id/preview` is an on-demand operation, not an initial page-load request. The confirmed live response was HTTP 503 / Prisma P2021 for model `OvertimeRequest`, request ID `dbe2e4a8-2cee-4d0c-9f8c-e9f0388ebcdd`. The employee payroll private-profile request is also on-demand from Salary details, not an initial request; an earlier browser attempt returned HTTP 500, but its request ID and server cause were not retained.

### Local UI changes

- Initial organization, dashboard, period, structure, component, assignment, employee and statutory requests now settle independently. Successful resources are committed even when another request fails.
- Resource-specific errors are shown in a Payroll availability panel with a retry action. Empty tables and dashboard numbers distinguish unavailable data from a real empty/zero result.
- Statutory editing is disabled while its saved configuration cannot be read, preventing blank defaults from being mistaken for the stored profile or submitted as an overwrite.
- Preview requires complete period, salary-assignment and employee-list data. Calculation requires all organization, statutory, period, salary and employee inputs to have loaded plus a matching preview with every selected employee ready and no blockers. The period-level calculate action additionally requires an all-eligible-employee preview for that period.
- Added unit coverage for independent resource failures and calculation readiness. No API, database, migration, employee salary or staging record was changed.

### Verification and remaining live work

- Web test suite passed, including the new Payroll resource-isolation and calculation-readiness regression.
- Web TypeScript check passed.
- Web lint passed with zero errors and 50 repository warnings.
- `git diff --check` passed.
- The first production build attempt was blocked because required build-time API/site URLs were unset. With build-only dummy origins, the sandboxed attempt failed at process start (`spawn EPERM`). The escalated local web production build passed: Next.js compiled successfully, generated all 85 static pages, and emitted the Payroll route. Build-only dummy origins were used; no staging requests or deployment occurred.
- These are local checks only. The actual staging Payroll page and API still use the deployed `0d80785` build, so the staging database errors above remain.
- The owner-provided sanitized staging database identity and migration ledger output is still required. Do not infer either migration's status from local SQL. No migration was applied and no database was changed.
- A Render configuration discrepancy remains: repository `render.yaml` says automatic deploy is off, while previous Render Events showed a commit-triggered deployment. Do not push this work until the owner confirms the target service and safe deployment workflow.

## Full continuation verification and access status

- Workspace was confirmed on branch `staging-deploy-fix-20261212`, HEAD `4a49ea8ae61bdae42242a76a0b40061469c3ef5a`, matching `origin/staging-deploy-fix-20261212` at the time of this check. Existing unrelated reports, QA artifacts, and nested checkout changes remained untouched.
- `pnpm install --frozen-lockfile` exited successfully; no lockfile change was observed.
- API TypeScript check passed.
- Full API Jest suite passed: 104 suites, 1,166 tests.
- Web TypeScript check passed.
- Full web test suite passed, including Payroll resource isolation and calculation-readiness tests.
- API build passed; its Prisma wrapper reported the generated client current and skipped generation.
- Web production build passed with one-time build-only dummy origins; it generated the Payroll route and all 85 static pages. No staging requests or deploy occurred during the build.
- API lint completed with 0 errors and 622 existing warnings. Web lint completed with 0 errors and 50 existing warnings. No warning-suppression or unrelated lint fixes were made.
- `git diff --check` passed.
- Prisma schema validation remains blocked: Prisma 6.19.3 attempted to download the Windows schema-engine checksum, and the configured proxy returned `ECONNREFUSED 127.0.0.1:9`. A dummy validation URL was used only for local schema validation; no database connection was attempted.
- The current process has no `DATABASE_URL`, and the repository wrapper's prior local status attempt also found none after loading the repository-root `.env`. This is not a staging migration result.
- The browser access host is unavailable for Render dashboard inspection. The live API service ID, current deployed commit, database binding, database/schema identity, and both migration-ledger states remain unverified. No SQL was run and no migration was applied.
- The local migration files statically define the `OvertimeRequest` table and `OrganizationPayrollStatutoryProfile` applicability enum/columns/reason constraints described above. This does not prove their presence or ledger state in staging.
- No payroll settings, employee or salary records, payroll periods, approvals, finalizations, payments, bank exports, emails, or notifications were changed or performed.
