# P0-5 Source Reconciliation Status — 28 December 2026

## Status

P0-5 remains open. The code paths and synthetic cases were reviewed, but the audit figures cannot be reconciled to source records in this workspace. No tenant-scoped record report, database mutation, authorized staging acceptance test, or deployment was performed.

The repository’s current release tracker says the discovered Render API and web services are labelled Production. That does not prove isolated staging, and no isolated staging database identity or authorized staging account is available here. The local environment therefore was not used to connect to a database.

## Data-flow trace

| Surface | Source and aggregation | Reconciliation meaning |
| --- | --- | --- |
| Admin dashboard attendance cards | `GET /attendance/summary` → `AttendanceService.summary` → `AttendanceSummaryService.summarizeRange` → `classifyDailyAttendance` | Buckets are eligible employee-days for a date. The dashboard’s headline present count is `present + late`; its denominator is `totalEmployees`. |
| Attendance action roster | `GET /attendance/admin/roster` → active employee profiles plus same-date attendance records; an open overnight record from the prior attendance date may be attached. `dailyClassification` comes from the shared summary service. | The roster row count is active profiles. Its raw attendance field is not an employee-day denominator and can include an overnight punch attributed to the prior shift date. |
| Attendance detail table | `GET /attendance` → paged persisted `AttendanceRecord` rows | Only stored rows appear. Missing-punch absences are synthesized in summaries and trends, so raw row counts are not expected to equal employee-day totals. |
| Attendance trends and HR attendance report | `GET /reports/attendance` → `ReportsService.attendance` → shared daily classifications | With no status filter, each trend point is the sum of the daily employee-day buckets. Future, non-working, holiday, and employment-ineligible dates are excluded. A status filter narrows trend and report counts, while the attendance-rate denominator remains all eligible employee-days. |
| Employee monthly attendance | `GET /attendance/me/summary` → shared summary scoped to the authenticated profile; record table/history remains persisted records. `/reports/personal` now also uses the shared summary for employee-day totals. | Month totals include eligible workdays with no record as absent. Employee identity is scoped from the authenticated profile. |
| HR leave summary and employee leave balance | Leave balance endpoints calculate a current-period row from its effective policy, accrual, opening balance, carry-forward lots/expiry, adjustments, used and pending days. `calculateLeaveBalance` computes available as entitlement + accrual + valid carry-forward + adjustment + opening − used − pending. Invalid or unlinked legacy policy rows are not treated as a verified available balance. | The reported Available 48 / Entitlement 0 / Adjustment 48 is algebraically consistent with an adjustment-only balance only if all other included components net to zero. No source balance ID, policy version, dates, ledger entries, or consumption rows were available to establish that this is the actual cause. No adjustment was copied into entitlement. |
| Payroll attendance consumption | Payroll calculates eligible date keys from employment dates, configured holidays/workdays and shift assignments. Approved paid/unpaid leave is applied separately. Existing `ABSENT` records deduct one day, `HALF_DAY` records deduct half a day, and missing attendance blocks non-preview generation. | Payroll is a separate specialized consumer of persisted attendance status and policy records; it does not call the display classifier. The payroll test suite is required to verify its deductions and missing-record gate. This difference must be included in staging acceptance. |

## Aggregation contract and code-side changes

- `totalEmployees` is a daily eligible scheduled employee-day denominator, not a distinct employee count. It is the mutually exclusive sum of present, late, half-day, early-leave, absent, approved-leave, and incomplete classifications.
- Attendance percentage is attended employee-days (`PRESENT + LATE + HALF_DAY + EARLY_LEAVE`) divided by all eligible scheduled employee-days, including approved leave and incomplete days. The response exposes numerator and denominator. A status filter does not silently change the percentage denominator.
- Organization attendance workdays, employee/department shift assignments, holidays, joining and exit dates, future dates, and organization timezone are considered by the shared classifier. Configured Sunday workdays are covered by a synthetic test.
- Admin cards and employee month summaries no longer fall back to raw record grouping if the shared classifier is unavailable. Attendance reports and personal attendance analytics also fail closed instead of returning a divergent raw-record aggregate.
- Stale-punch auto-closure remains default-off. It waits 16 hours, only proposes an assigned shift end no longer than 16 hours, handles overnight shift end in organization timezone, skips active breaks and ambiguous shifts, preserves check-in/source, labels the checkout estimated, and atomically requires the original check-in, null checkout, null correction reason, and unchanged notes. Existing manual correction remains permission-checked and audited.
- Leave encashment is not represented by the current leave transaction enum or leave balance flow. No encashment component was inferred or applied.

## Dry-run and live acceptance

The attendance reconciliation endpoint is tenant-scoped and read-only, requires an explicit bounded date range, returns record references and employee references without names/contact details, and proposes manual review for ambiguous records. It was not run against the current local database because that database’s identity is unverified. There are consequently no source record IDs or source-level proposed corrections to list here.

No live API/UI request IDs, actual values, screenshots, leave application/approval results, payroll-consumption results, or deployed commit evidence exist. The audit values remain unverified and must not be marked reconciled.

## Synthetic test coverage

The API unit tests exercise scheduled/non-scheduled dates, a Sunday organization schedule, local date boundary behavior, approved paid/unpaid and half-day leave classification, missing and invalid punches, mutually exclusive employee-day buckets, stale normal/overnight/long/unassigned shifts, stale closure idempotence/races/default-off behavior, and zero/negative/expired/adjusted/carried-forward leave balances. These tests validate code behavior only; they do not validate the MYR tenant’s source data or policies.

## Exact remaining dependencies

1. A positively identified isolated staging API, web service, and database, with branch mapping and recovery evidence.
2. Authorized staging admin, HR, and employee accounts.
3. A bounded tenant/date scope for the attendance reconciliation report and an authorized source-level leave-balance review.
4. Approved organization work calendar, leave policy versions/effective dates, and correction authorization for any ambiguous source records.
5. Isolated test data/database plus required pre-test backup evidence for API integration tests.
