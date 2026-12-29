# Reports acceptance matrix

Audit source: `ReportsDashboard.tsx` report library, `ReportsService`, and `REPORT_EXPORT_FIELDS`.

Audited definitions: 59. Organization reports use /reports/{section}; exports use /reports/export and support CSV, XLSX, and PDF. Service authorization is role and permission based, with organization scope derived from the authenticated actor. overview and personal have dedicated routes and do not appear in the 59-item management library.

| Section | Report | Purpose | API data group | Permission | Tenant scope | Export | Privacy review |
|---|---|---|---|---|---|---|---|
| workforce | Headcount Summary (`headcount`) | Current total and active workforce counts. | `byStatus` | `employees.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| workforce | Employee Directory (`directory`) | Paginated employee roster with employment status, department and designation. | `rows` | `employees.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| workforce | Employee Status Report (`employee-status`) | Active and inactive employee counts by recorded status. | `byStatus` | `employees.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| workforce | Department-wise Employees (`department`) | Employee distribution by department. | `byDepartment` | `employees.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| workforce | Designation-wise Employees (`designation`) | Employee distribution by designation. | `byDesignation` | `employees.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| workforce | Employment Type Mix (`employment-type`) | Headcount by recorded employment type. | `byEmploymentType` | `employees.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| workforce | New Joiner Trend (`joiners`) | Monthly employee joining counts in the selected period. | `joinersByMonth` | `employees.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| workforce | Recent Joiner Register (`joiner-register`) | Recent joiners with hire date and department. | `recentJoiners` | `employees.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| workforce | Employee Exit Summary (`exit-summary`) | Employment record exits recorded in the selected period. | `exits` | `employees.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| attendance | Daily Attendance Register (`daily-register`) | Paginated attendance records for the selected dates. | `history` | `attendance.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| attendance | Attendance Status Summary (`status-summary`) | Present, absent, late and other recorded statuses. | `byStatus` | `attendance.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| attendance | Department-wise Attendance (`department`) | Attendance record volume grouped by department. | `byDepartment` | `attendance.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| attendance | Late Arrival Report (`late-arrivals`) | Late attendance records in the selected period. | `history` | `attendance.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| attendance | Absenteeism Report (`absenteeism`) | Absence records in the selected period. | `history` | `attendance.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| attendance | Monthly Attendance Summary (`monthly-summary`) | Daily attendance status counts in the selected period. | `trendByStatus` | `attendance.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| attendance | Early Departure Report (`early-departures`) | Attendance records marked early departure. | `history` | `attendance.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| leave | Leave Register (`leave-register`) | Recent requests with employee, type, dates and status. | `recentApplications` | `leave.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| leave | Leave Approval Status (`status`) | Requests grouped by approval status. | `byStatus` | `leave.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| leave | Leave Type Utilization (`type`) | Requests and requested days grouped by leave type. | `byType` | `leave.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| leave | Department-wise Leave (`department`) | Request volume and days grouped by department. | `byDepartment` | `leave.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| leave | Leave Balance Summary (`balances`) | Available and used leave day totals for active employees. | `balanceSummary` | `leave.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| leave | Monthly Leave Trends (`monthly-trends`) | Leave request counts and days by month and leave type. | `byMonthAndType` | `leave.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| payroll | Payroll Summary (`summary`) | Finalized payroll totals for the selected period. | `totals` | `payroll.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| payroll | Payroll Period Status (`period-status`) | Payroll periods grouped by workflow status. | `byStatus` | `payroll.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| payroll | Monthly Payroll Cost (`monthly-cost`) | Finalized payroll totals grouped by period. | `byMonth` | `payroll.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| payroll | Department Payroll Cost (`department-cost`) | Finalized gross, deductions and net by department. | `byDepartment` | `payroll.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| recruitment | Recruitment Pipeline (`pipeline`) | Applications grouped by current recruitment stage. | `applicationsByStage` | `recruitment.view.dashboard` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| recruitment | Candidate Application Register (`application-register`) | Application reference, job, stage, source and application date. | `applicationRows` | `recruitment.view.dashboard` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| recruitment | Job Opening Status Summary (`opening-status`) | Openings grouped by recorded status. | `jobsByStatus` | `recruitment.view.dashboard` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| recruitment | Applications Over Time (`application-trend`) | Applications received by month in the selected period. | `applicationsByMonth` | `recruitment.view.dashboard` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| recruitment | Hiring Activity Summary (`hiring-activity`) | Open, closed and filled opening counts with interviews. | `hiringActivity` | `recruitment.view.dashboard` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| documents | Document Verification Status (`verification`) | Current document versions grouped by review status. | `currentVersionsByStatus` | `documents.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| documents | Department Document Completion (`department`) | Required and approved documents by department. | `byDepartment` | `documents.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| documents | Required Document Completion Summary (`completion-summary`) | Required, approved, pending, rejected and missing counts. | `completion` | `documents.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| vendors | Vendor Register (`register`) | Paginated vendor records in this organization. | `rows` | `vendors.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| vendors | Vendor Status Report (`status`) | Vendor counts by status. | `byStatus` | `vendors.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| vendors | Vendor Category Report (`category`) | Vendor counts by category. | `byCategory` | `vendors.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| vendors | Vendor Purchase Summary (`purchases`) | Valid purchase count and total amount for the selected period. | `purchases` | `vendors.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| vendors | Vendor Purchase Comparison (`purchases-by-vendor`) | Valid purchase value grouped by vendor. | `purchasesByVendor` | `vendors.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| projects | Task Register (`tasks`) | Paginated tasks with project, due date and assignees. | `rows` | `projects.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| projects | Task Status Report (`task-status`) | Tasks grouped by workflow status. | `byTaskStatus` | `projects.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| projects | Project Status Report (`project-status`) | Projects grouped by status. | `byProjectStatus` | `projects.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| projects | Overdue Tasks Report (`overdue-tasks`) | Uncompleted tasks past their recorded due date. | `rows` | `projects.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| assets | Asset Inventory (`inventory`) | Paginated assets and recorded assignments. | `rows` | `assets.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| assets | Asset Status Report (`status`) | Inventory grouped by asset status. | `byStatus` | `assets.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| assets | Asset Category Report (`category`) | Inventory grouped by category. | `byCategory` | `assets.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| assets | Asset Assignment Status (`assignment-status`) | Assignments grouped by their recorded status. | `assignmentsByStatus` | `assets.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| helpdesk | Ticket Register (`register`) | Paginated tickets in the selected reporting period. | `rows` | `helpdesk.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| helpdesk | Ticket Status Report (`status`) | Tickets grouped by status. | `byStatus` | `helpdesk.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| helpdesk | Ticket Priority Report (`priority`) | Tickets grouped by recorded priority. | `byPriority` | `helpdesk.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| helpdesk | Ticket Category Report (`category`) | Tickets grouped by support category. | `byCategory` | `helpdesk.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| helpdesk | Monthly Ticket Trend (`monthly-trend`) | Tickets created by month in the selected period. | `createdByMonth` | `helpdesk.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| training | Training Program Register (`programs`) | Paginated programs and enrollment summaries. | `rows` | `training.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| training | Training Completion Report (`completion`) | Enrollment counts grouped by completion status. | `byStatus` | `training.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| training | Department Participation (`department`) | Training participation grouped by department. | `byDepartment` | `training.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| training | Training Completion Summary (`completion-summary`) | Completed enrollments and overall completion rate. | `trainingSummary` | `training.manage` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| onboarding | Onboarding Case Register (`cases`) | Paginated onboarding cases and required checklist tasks. | `rows` | `lifecycle.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| onboarding | Onboarding Status Report (`status`) | Cases grouped by lifecycle status. | `byStatus` | `lifecycle.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |
| onboarding | Required Onboarding Task Status (`task-status`) | Required onboarding checklist tasks by status. | `requiredTasksByStatus` | `lifecycle.view` | Authenticated organization | CSV / XLSX / PDF | See minimization note below |

### Shared review notes

- All 59 configured library definitions map to a data key and a report section; the API export field map is section-scoped and rejects unmapped report IDs.
- Workforce directory projections no longer select email, avatar, or user UUID. Department/designation aggregates return names and counts without foreign keys.
- Attendance rows return employee reference and display name, but not the user UUID or avatar. Employee personal reports are scoped using the authenticated user and active organization.
- Payroll organization reports require `payroll.view` (or organization-admin role); personal payroll entries are only returned to the authenticated employee when finalized.
- Organization payroll aggregates group by currency and do not sum unlike currencies. Payroll table values carry a currency code and are formatted per currency; mixed-currency KPI cards direct the viewer to the breakdown.
- Other operational registers return fields necessary to identify and understand the business records. Role-level access applies; report-level field restrictions beyond category permissions are not separately modeled.
- Filter option IDs remain in the authenticated response because the UI needs them to submit tenant-scoped filters. Export metadata says a filter was applied and does not echo those IDs.
- Exports use the same service methods and tenant filters as on-screen data. CSV/XLSX/PDF are generated server-side. CSV escaping and formula neutralization are covered in `common/tabular-files.spec.ts`.

### Phase 2 P0 verification update (2026-12-23)

This update records verification of the Phase 2 work on branch `staging-deploy-fix-20261212`, based on the current repository source. It supplements the 59-report matrix above.

| Area | Verified implementation | Regression evidence | Live QA |
|---|---|---|---|
| Payroll | Decimal-based calculations, effective-dated salary assignments, proration, attendance/leave deductions, currency-separated reporting, and payroll state locking were reviewed. | Focused suite passed: `pnpm --filter @hrm/api test --runInBand src/payroll src/attendance src/leave src/reports` (22 suites, 290 tests). | NOT VERIFIED: no authorized staging employee/payroll workflow was available for this run. |
| Attendance | Shared attendance classification and the service/report consumers were reviewed. Persisted `HALF_DAY` and `EARLY_LEAVE` statuses were incorrectly folded into `PRESENT`; fixed in the shared classifier and report buckets. | Classifier and report regressions cover both statuses; included in the 290-test run. Web dashboard test includes both buckets. | NOT VERIFIED: no authorized staging attendance workflow was available for this run. |
| Leave | Balance, concurrency, carry-forward allocation/reversal, partial-day and mixed joiner/exit proration paths and tests were reviewed. No reproducible defect was found in the reviewed code. | Leave suites included in the 290-test run. | NOT VERIFIED: no authorized staging leave approval workflow was available for this run. |
| Dashboard | Management dashboard metrics consume report/attendance APIs; attendance chart now keeps half-day and early-leave counts distinct. Employee dashboard uses the authenticated personal-report endpoints. | `pnpm --filter @hrm/web test` passed, including `dashboard-attendance.test.mjs`; web typecheck passed. | NOT VERIFIED: dashboard values were not compared against live tenant data. |
| Reports, privacy and tenant isolation | Rechecked all 59 library definitions against the export field map and service section map. Server-side permissions and active-organization scope remain in the service; payroll totals remain grouped by currency. | Report service/controller tests passed as part of the 22-suite run. | NOT VERIFIED: no cross-tenant staging probes or live export download were performed. |
| Cross-module consistency | Confirmed payroll consumes approved leave and attendance records; payroll reports consume finalized persisted payroll records; attendance dashboard and reports now preserve recorded attendance status categories. | API regression suites and web tests passed. No isolated database integration workflow was run. | NOT VERIFIED: complete employee-to-payroll workflow needs authorized staging data. |

Validation on 2026-12-23: API and web typechecks passed. API production build passed. Web production build compiled and generated all 84 static pages after running with the repository-required build-only `API_INTERNAL_HOSTPORT` and `NEXT_PUBLIC_URL` values; a first sandboxed attempt was blocked by Windows `spawn EPERM`, and the authorized unsandboxed retry completed. Build environment values were local compile-time origins, not deployed service configuration.

This is implementation and regression-test evidence, not a live QA or deployment claim. No staging/production data was changed and no deployment was performed.
