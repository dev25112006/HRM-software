# P1-7 TEST payroll artifact readiness — 28 December 2026

## Decision

**Blocked before data creation.** No staging payroll fixture, register, persisted payslip, PDF, payment, email, or employee notification was created or triggered. No database was queried. This is the required safety outcome because the API-bound database has not been positively identified as isolated staging.

## Environment gates

| Gate | Evidence/status |
|---|---|
| API-bound database identity | Unknown; no connection or identity query was run. |
| Isolated staging database | Not proven. The latest repository deployment audit identifies the available Render API `srv-dcgdvlg473hc73a0ag0g` and web `srv-dceql1ss728c7393ckp0` as Production-labelled and connected to `staging-deploy-fix-20261212`. |
| Migration status | Not queried; cannot safely query against an unidentified database. |
| Backup and recovery evidence | Not available/verified. |
| Authorized staging accounts | Not verified. |
| MYR-approved effective-dated test statutory configuration | Not available. The fictional TEST-UP rules below are unit-test data and are not official or MYR-approved rates. |
| MYR bank export specification | Not found in the workspace. No bank export implementation or approved file layout was found. |

## Existing local synthetic evidence (not a staging artifact)

`payroll.service.spec.ts` exercises the real calculation service with an in-memory Prisma test harness and a single fictional employee. Its test-only rule fixture is marked `SYNTHETIC_TEST_ONLY`, jurisdiction `TEST-UP`, and covers 1 February 2024 through 31 January 2025. The fixture has a monthly base of INR 20,000, fixed DA INR 5,000, and fixed HRA INR 5,000. Its fictional test rules specify PF cap INR 20,000 with 10% employee and employer rates; ESI gross threshold INR 25,000 with 1% employee and 2% employer rates; PT slabs encoded in that test; and TDS flat 5%.

That test asserts gross INR 30,000, employee contributions PF INR 2,000, ESI INR 0, PT INR 200, TDS INR 1,500, employer contributions PF INR 2,000 and ESI/PT/TDS INR 0, and total employee deductions INR 3,700 (net INR 26,300). Those figures describe only the in-memory test fixture. The test does not establish attendance/payable-day results for a live period, create a register, generate a PDF, or validate MYR statutory policy. Its effective dates do not cover November 2026.

The requested scenario set is also not represented by that test: it has no full-month/mid-month joiner/unpaid leave/half-day/exit-date matrix. Expanding it into a delivered payroll artifact without verified MYR policy and staging identity would give a misleading acceptance result.

## Existing reporting paths and gaps

- The API exposes tenant-scoped payroll period records and summary totals, and finalized payroll record PDFs. These paths were inspected statically; none were called against a database.
- The existing PDF path is available only for a persisted finalized record. Producing the requested PDF here would require first creating/calculating/finalizing a database payroll and would be unsafe against the unidentified database.
- No register export endpoint or MYR-approved payroll register format was located in the payroll controller/service or web payroll page.
- No bank export endpoint, file schema, encoding, headers/trailer, account validation contract, or test specification was located. A bank file must not be fabricated.
- A live access check, exact rupee reconciliation, request-ID capture, or proof that notifications and email did not fire cannot be supplied without authorized isolated staging accounts and a disposable database.

## Cleanup dry-run

**Not run.** No named audit TEST records were queried and no IDs were collected because the database is unidentified. Deleting by a `TEST` name prefix or presumed record IDs is not safe. After staging identity is proven, create an exact-ID-only inventory with before-values/ownership, then request explicit cleanup authorization before any deletion.

## Dependencies to resume P1-7

1. Independently verified isolated staging API and database identities, branch mapping, and confirmation that no Production customer data is present.
2. Verified migration status and documented backup/recovery evidence.
3. Authorized Admin/HR/Employee staging accounts and a synthetic organization marker/tenant.
4. MYR-approved salary fixtures and effective-dated test statutory configuration for the selected completed payroll period, including rule-version IDs and written rounding/proration expectations.
5. MYR-approved register and bank export requirements; for bank output, exact file type, columns, synthetic identifier rules, amount format, encoding, header/trailer, and validation specification.

Until those are provided and verified, P1-7 remains blocked. Do not finalize payroll or claim that a register and payslip reconcile to the rupee.
