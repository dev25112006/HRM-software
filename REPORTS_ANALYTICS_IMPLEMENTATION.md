# Reports and Analytics

## Scope and access

Organization report queries derive the tenant from the authenticated membership. They do not accept a tenant ID filter. Each report is gated by its module permission and the Reports entitlement; overview categories are further limited by the authenticated permissions and the tenant's active plan module entitlements. Project report rows use the same visibility rule as project listing: project managers see organization projects, while project viewers see projects where they are members and tasks assigned to them. Employee personal reports remain separate.

## Current data and calculation definitions

- Workforce headcount and employment distribution use non-deleted employee profiles. Joiners use `hireDate` in the selected range. Exits use employment records with an `effectiveTo` in range.
- Attendance rate uses present-like records (`PRESENT`, `LATE`, `HALF_DAY`, `EARLY_LEAVE`) divided by all attendance records in the filtered interval. This describes recorded attendance rows, not scheduled workdays.
- Leave approval counts use leave applications whose `startDate` is in range. Cancelled requests remain visible by status, but no separate approval-rate KPI is claimed.
- Payroll totals include finalized payroll records only. The payroll model does not establish bank payment completion, so exports and UI do not label finalized payroll as paid.
- Recruitment reports use job openings, applications, and interviews. Hiring duration and offer acceptance are omitted because the report does not currently derive a verified timestamp pair for those measures.
- Project completion rate is completed eligible tasks divided by eligible tasks created in the selected interval. Overdue means due before the current instant and not completed.
- Asset inventory status is a current snapshot. Assignment counts use assignment records created in the selected interval.
- Helpdesk resolution time is the database average of `resolvedAt - createdAt` for resolved tickets created in the selected interval.
- Training completion rate is completed eligible enrollments divided by eligible enrollments created in the selected interval. Department counts are employee participation counts.
- Onboarding case completion rate is completed onboarding cases divided by non-cancelled eligible onboarding cases whose effective date is in range. Required task completion uses required tasks on those cases.
- Vendor reports describe vendor records only; the model is not treated as an invoice, payment, or procurement ledger.
- Employee document completion is a current-state snapshot based on configured required document types and current document versions; the date selector does not make it historical.

Zero denominators produce a zero rate. Date-only bounds are interpreted as inclusive UTC calendar days; dates are validated and report intervals are limited to three years. Detail reads are capped by the existing DTO page limit (100). CSV/PDF use the existing authorized report export path and organization branding provider.

## Known gaps

This increment adds tenant and permission-scoped data APIs for Projects & Tasks, Assets, Helpdesk, Training, and Onboarding, adds these sections to the existing overview and report navigation, and applies plan entitlements to overview category data and category exports. The existing report API continues to provide Workforce, Attendance, Leave, Payroll, Recruitment, Documents, and Vendors.

The existing generic export format is a branded summary/flattened report, not a chart-embedded PDF with category-specific, multi-table layouts. Existing report sections such as payroll and recruitment do not yet return complete paginated employee/candidate detail rows. Comparisons against the immediately preceding equivalent period, column-level permission metadata, audit events for sensitive exports, and server-side sort/search controls are not currently available in the data model/service contract. These are not presented as supported analytics.

No schema changes or migrations are required for these reports.
