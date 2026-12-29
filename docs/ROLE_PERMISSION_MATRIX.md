# Role permission matrix

This matrix describes the shipped role baseline. Tenant role grants are stored per organization; custom HR grants can differ. API guards, service authorization, and organization predicates are authoritative. Navigation and page checks do not replace them.

| Module | Platform Admin | Organisation Admin | HR Manager (shipped baseline) | Employee (shipped baseline) |
|---|---|---|---|---|
| Dashboard | Platform dashboard and platform aggregates only | Read organization dashboard and analytics | Read organization dashboard and analytics | Read own dashboard and self-service summaries |
| Employees | No tenant employee access | Create, read, update, deactivate, search, and export tenant employees | Create, read, update, deactivate, and search tenant employees; no role administration | Read own profile and permitted directory fields only |
| Onboarding & Offboarding | No tenant lifecycle access | Read/manage cases, tasks, templates, approvals, and offboarding | Read/manage cases, tasks, templates, HR approvals, and offboarding per grants | Read/complete own assigned lifecycle tasks |
| Engagement | No tenant access | Read, create, update, archive, and manage tenant engagement records | Read, create, update, and archive per `engagement.view/manage` grants | Read tenant engagement content per `engagement.view`; no administration |
| Attendance | No tenant access | Read, report, manage punches, policies, and shifts | Read, report, manage punches, policies, and shifts | Read own attendance and clock in/out only |
| Shift | No tenant access | Create, update, assign, deactivate, and view shifts | Manage shifts through attendance management grant | No shift administration |
| Leave | No tenant access | View, request, approve, manage balances and types | View, request, approve, manage balances and types | View own balance and submit own requests |
| Payroll | No tenant payroll access | View, manage salary structures and periods, calculate, review, approve, and finalize | View, manage salary structures and periods, calculate and review; approval/finalization require explicit grants | View own finalized payroll and payslips only |
| Recruitment | No tenant access | Manage jobs, candidates, applications, interviews, offers, and exports | Manage jobs, candidates, applications, interviews, and view offers per grants | No recruitment administration |
| Vendors | No tenant access | Tenant-scoped create, read, update, archive, and purchase administration | Read tenant vendors only by default; writes require an explicit `vendors.manage` tenant grant | No vendor access |
| Projects | No tenant access | Create, read, update, archive, and manage projects and tasks | Create, read, update, and manage projects/tasks by grants | Read permitted projects; task writes follow project membership/manager checks |
| Policies | Platform policy settings only | Create, read, update, publish, archive, and manage audiences | View/manage policies only through explicit grants | Read assigned policies and acknowledge only |
| Reports | Platform reports with platform permissions; no tenant report access | Read and export tenant reports | Read/export only reports allowed by module permissions | Own personal reports only |
| Assets | No tenant access | Create, read, update, assign, deactivate, and manage inventory | Manage inventory and assignments by `assets.manage` grant | Read own assignments only |
| Helpdesk | No tenant access | Read/manage tickets and internal notes | Read/manage tickets and internal notes by grants | Create and read own tickets; no internal notes |
| Training & Development | No tenant access | Create, read, update, archive programs and manage enrollments | Manage programs and enrollments by `training.manage` | Read/enroll in own training by `training.self` |
| Subscription | Platform plan administration only | Read subscription, seats and billing; manage billing only with the corresponding organization grant | No baseline access; explicit billing grant only | No access |
| Documents | Platform document operations only with platform grant | Upload, view, review, manage requirements, and view sensitive documents | Upload, view, review, manage requirements, and view sensitive documents by grants | Upload/read own documents only |
| Settings | Platform settings only | Manage organization settings, roles, security, and email configuration | HR settings only where explicitly granted; no role, billing, or organization security administration | Personal account settings only |

## Action and enforcement rules

- `org_admin` has tenant organization administration authority in services that explicitly recognize that role. Tenant scope still comes from the authenticated active membership; platform permissions are removed from tenant sessions.
- HR Manager is not a blanket administrator. Each API action must be backed by the corresponding tenant permission and service-level scope check. The shipped HR role may view vendors but cannot write them, even if an old role record still contains a stale `vendors.manage` grant. Custom tenant roles can be granted vendor administration deliberately.
- Employee permissions are self-service. Services must bind private records to the authenticated employee and reject cross-employee reads or writes.
- Create/update/archive/deactivate/delete/import/export/approve operations must use the action-specific API permission and tenant predicate. A visible link is not authorization.
- Archive preserves history. Deactivation prevents future use. Permanent deletion is allowed only where the domain supports it and dependencies permit it.
- Subscription entitlement checks apply in addition to role permissions. Project and document membership checks apply in addition to module permissions.
- Direct URL or direct API access must produce the same authorization decision as navigation. Organization A must never read or mutate Organization B data.

## Permission keys in the shipped HR and Employee baselines

HR Manager keys are defined in `apps/api/src/dev/seed-demo-accounts.ts`, `apps/api/src/dev/seed-subscription-demos.ts`, and `apps/api/src/staging/provision-demo-organizations.ts`. They include employee, attendance, leave, recruitment, payroll, vendor viewing, document, training, helpdesk, asset, lifecycle, engagement, and report grants. `projects.view/manage` is included in the enterprise demo HR baseline. The test-role seed is kept aligned.

Employee grants are limited to employee self-service: attendance view/check-in/check-out, leave view/request, own documents, training, helpdesk, assets, lifecycle, engagement, allowed project visibility, and AI chat. No subscription, vendor administration, organization settings, payroll administration, or role management grants are included.

The built-in organization-admin seed derives tenant permissions from the permission catalog and explicitly excludes `platform.*` keys. The platform-admin baseline uses `platform.*` permissions and does not get implicit tenant membership access.
