# Role and module permission matrix

Organization roles and permissions are stored per tenant, so HR Manager and custom-role grants are configurable rather than globally fixed. The table describes the shipped role baseline and the server checks that must still pass. API guards and service ownership/tenant predicates are authoritative; frontend route and navigation checks only prevent inappropriate page access.

| Module | Platform Admin | Organization Admin | HR Manager | Employee |
|---|---|---|---|---|
| Dashboard | Platform dashboard only (`platform.*`) | Organization dashboard | Organization dashboard | Employee dashboard only |
| Employees | No tenant access | Tenant-wide management grants | `employees.view/create/update/deactivate` per assigned grants | Self-scoped profile/list only; no management actions |
| Attendance | No tenant access | Tenant grants | `attendance.view/manage/report` per grant | Own attendance with `attendance.view/checkin/checkout` |
| Leave | No tenant access | Tenant grants | `leave.view/request/approve/manage.*` per grant | Own requests and balances with `leave.view/request` |
| Payroll | No tenant access | Tenant grants | `payroll.view/manage.salary/manage.periods/calculate/review/approve/finalize` per grant | Own finalized records and declarations, ownership checked by service |
| Documents | Platform-specific operations only | Tenant grants | `documents.view/upload/review/requirements.manage/sensitive.view` per grant | Own documents via `documents.self` |
| Assets | No tenant access | Tenant grants | `assets.manage` per grant | Own assignments via `assets.self` |
| Helpdesk | No tenant access | Tenant grants | `helpdesk.manage/internal` per grant | Own tickets via `helpdesk.self` |
| Training | No tenant access | Tenant grants | `training.manage` per grant | Self enrollments via `training.self` |
| Lifecycle | Platform-specific operations only | Tenant grants | Lifecycle view/manage/tasks/templates/approval permissions per grant | Own onboarding/offboarding via `lifecycle.self` |
| Engagement | No tenant access | Tenant grants | `engagement.view/manage` per grant | Tenant engagement only with `engagement.view` |
| Reports | Platform aggregate reports with `platform.tenants.view` | Tenant reports | Per-report module permission; personal report is self-scoped | `/reports` and `/reports/personal` only |
| Projects and tasks | No tenant access | Tenant grants | `projects.view/manage` per grant, membership and manager checks | Project-member visibility; writes restricted to project managers |
| Vendors | No tenant access | Tenant grants | `vendors.view/manage` per grant | No baseline access |
| Organization settings | Platform settings only | Tenant settings | Field-filtered settings by permission | Personal settings only |
| Subscription/security | Platform subscription administration uses `platform.*` grants | Tenant billing/security grants | Explicit billing/security grants only | Personal account security only |

`org_admin` is not a global API permission bypass: decorators still check their named permission and service-level exceptions are explicit. The organization role seed assigns organization-scoped permissions to the built-in Admin role. `platform_admin` permissions are filtered from tenant roles and tenant requests are rejected when the actor has no tenant context.

## Route audit result

`AppShell` now applies a shared direct-route access matrix for attendance, leave, payroll, documents, assets, helpdesk, training, engagement, policies, vendors, projects, recruitment, reports, settings, and role-specific dashboards. Navigation uses the same grants for Engagement. A denied page does not relax or replace the corresponding API guard.

Backend module controllers were reviewed for global auth/tenant/permission guards and service-level scope checks. In particular, employee collection access uses authenticated-user scoping for employee role, payroll self endpoints bind to the authenticated employee, leave self endpoints bind to the session user, and projects constrain non-managers to membership/manager scope. Organization settings resolve the tenant from the active session and filter returned fields for non-admin roles. Platform settings and reports use platform role/permission checks.
