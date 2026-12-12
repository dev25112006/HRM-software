# People Pilot HRM Master Guide — Feature Audit

## 1. Executive summary

**Readiness: not ready to distribute unchanged.** The checked-out source implements a substantial HRM product: multi-role workspaces, core HR operations, attendance photo capture, payroll processing, recruitment, document workflows, reports, role permissions, subscriptions, vendors, assets, helpdesk, training, and an AI employee assistant architecture.

The guide needs corrections or explicit caveats before it is sent to clients:

- The code's subscription calculation adds the per-user fee for **each billable registered organization user**, on top of the plan price. It is not implemented as a fee charged only for users above the plan cap. Show a worked example and confirm the intended commercial wording.
- Professional and Enterprise include 9 and 15 module keys, respectively, in the checked-in catalog migration. The PDF's “10/14” feature counts do not match that registry and need a defined counting rule or removal.
- There is no separate purchasable add-on catalog or add-on checkout flow in the inspected implementation. Do not present modules as optional paid add-ons.
- “AI reporting assistant” overstates the implemented assistant: it is a contextual HR chatbot with a bounded set of HR data categories, and only a few confirmed employee actions. More importantly, the checked-out `employee-ai.service.ts` has unresolved Git conflict markers; AI cannot be treated as release-ready from this worktree.
- Attendance captures and stores a photo and, for Enterprise, requires location evidence. The code does not perform face matching, image authenticity checks, or geofencing. Describe this as **photo and GPS evidence capture**, not image/location “verification.”
- Several plan flags shown in the plan editor are not consumed by runtime authorization. In particular, the `advancedLeaveManagement`, `advancedDocuments`, `attendanceImageCapture`, and `advancedAnalytics` booleans are not the enforcement source; module checks or plan-key-specific logic are used instead.
- Prices and plan limits below are confirmed in the repository's pricing/capability migrations and demo configuration, but the live product catalog and customer subscription snapshots were not queried. Reconfirm active production values before publication.

This is a **static source audit**. No application was started, no database was queried or changed, no screenshots were captured, and the original PDF was not modified. The repository already has unrelated local changes and the AI service conflict; those conditions were preserved. “Fully implemented” below means that a coherent frontend/backend workflow exists in source, not that it was verified against a running deployment.

## 2. Current implementation overview

### Architecture and access control

- **Frontend:** Next.js App Router under `apps/web/src/app`; shared shell, navigation, and role-aware screens are under `apps/web/src/components`.
- **API:** NestJS modules under `apps/api/src`; Prisma/PostgreSQL data access and SQL migrations are under `apps/api/prisma`. Standard module controllers use paths such as `/employees`, `/attendance`, and `/payroll`; commerce endpoints include the explicit `/api/v1` prefix.
- **Authentication and tenancy:** The global API guard chain in `apps/api/src/app.module.ts` applies origin, JWT, tenant, permission, and subscription access checks. Role permissions are distinct from subscription entitlements. Frontend navigation filtering improves usability but is not the security boundary.
- **Roles/workspaces:** Organization Admin, HR Manager, and Employee role keys are used in permissions and UI flows. Employees are redirected from `/dashboard` to `/employee/dashboard`; employee-facing views generally use the authenticated user's own record. Platform Admin is a separate platform role/workspace.
- **Plans:** `apps/api/src/platform/plan-configuration.ts` defines the supported module keys and validates entitlement fields. `apps/api/src/auth/subscription-access.guard.ts` enforces module access on matching API routes; `apps/api/src/auth/permissions.guard.ts` (and controller/service permission checks) separately enforce role access. The frontend also checks the user's modules and permissions in `apps/web/src/components/layout/AppShell.tsx` and `Sidebar.tsx`.
- **Subscription behavior:** Catalog entitlements and subscription snapshots are both used. A subscription snapshot can preserve older plan settings, so a migration or plan editor value alone does not establish a customer's currently effective entitlements. `/subscription` and `/pricing` read catalog/subscription APIs.

### Useful source map

| Area | Frontend | Backend evidence |
|---|---|---|
| Workspace shell and role-aware nav | `apps/web/src/components/layout/AppShell.tsx`, `apps/web/src/components/layout/Sidebar.tsx` | `apps/api/src/app.module.ts`, `apps/api/src/auth/` |
| Employees and CSV | `/employees`, `apps/web/src/components/employees/EmployeeDirectory.tsx` | `apps/api/src/employees/employees.controller.ts`; `POST /employees/import-csv` |
| Attendance | `/attendance`, `apps/web/src/components/attendance/AttendanceProofCapture.tsx` | `apps/api/src/attendance/attendance.controller.ts`; `AttendanceService`; `AttendanceEvidenceStorage` |
| Leave | `/leave` and nested leave pages | `apps/api/src/leave/leave.controller.ts`, `LeaveService` |
| Payroll | `/payroll` | `apps/api/src/payroll/payroll.controller.ts`, `PayrollService` |
| Recruitment | `/recruitment` and nested jobs, applications, interviews, candidates, offers | `apps/api/src/recruitment/recruitment.controller.ts`, `public-recruitment.controller.ts` |
| Documents | `/documents` and nested employee/report pages | `apps/api/src/documents/documents.controller.ts`, `DocumentsService` |
| Reports | `/reports` | `apps/api/src/reports/reports.controller.ts`, `ReportsService` |
| Vendors | `/vendors` | `apps/api/src/vendors/vendors.controller.ts`, `VendorsService` |
| Assets, helpdesk, training | `/assets`, `/helpdesk`, `/training` | `apps/api/src/employee-experience/employee-experience.controller.ts` and `.service.ts` |
| AI assistant | Floating assistant in authenticated shell; see screenshot section | `apps/api/src/ai/employee-ai.controller.ts`, `employee-ai.service.ts`, `employee-ai-provider.service.ts` |
| Organization roles/settings | `/settings`, `/settings/roles`, `/settings/account-access` | `apps/api/src/settings/settings.controller.ts`, `SettingsService`; `account-access` module |
| Subscription and public pricing | `/subscription`, `/pricing` | `apps/api/src/platform/subscriptions.controller.ts`, `SubscriptionsService`; commerce catalog APIs |

## 3. Feature-by-feature PDF verification

Status labels are based on source evidence and are **not live acceptance-test results**.

| PDF claim/area | Audit classification | Evidence and correction |
|---|---|---|
| Product is a role-based HRM platform | **Fully implemented** | Authenticated shell, role-specific navigation, employee dashboard, tenant checks, and permission guards exist. Present the three organization roles as workspaces, but distinguish Platform Admin as an operational platform role rather than a customer workspace. |
| Organization Admin and HR Manager workspaces | **Fully implemented** | Both use the HRM shell and have distinct permissions/actions; see `AppShell.tsx`, `Sidebar.tsx`, and the protected API controllers. Admin-only operations (such as subscription checkout and selected vendor rating actions) remain restricted. |
| Employee self-service workspace | **Fully implemented for evidenced self-service workflows** | `/employee/dashboard`, `/employee/profile`, `/attendance`, `/leave`, `/payroll`, `/documents`, `/assets`, `/helpdesk`, and `/training` provide authenticated self-service surfaces. Do not imply profile-photo upload: the profile UI states that upload storage is not configured. |
| Employee directory, employee records, CSV import | **Fully implemented, with a workflow limitation** | `/employees`; API `GET/POST/PATCH /employees` and `POST /employees/import-csv`. Import has a CSV template, per-row results, and error export. The UI explicitly says this employee-creation flow does **not** issue invitations; do not promise automated invitations as part of CSV import. |
| Attendance dashboard and shifts | **Fully implemented in source** | `/attendance`; API `/attendance`, `/attendance/summary`, `/attendance/shifts`, `/attendance/shift-assignments`, employee history, and manual updates. Includes shift assignment and attendance status/late calculations. |
| Attendance image and location “verification” | **Incorrectly described if “verification” means identity or authenticity verification** | The frontend captures a camera photo; API `POST /attendance/check-in` and `/attendance/check-out` require an image (5 MB cap) on both plans. Evidence is stored privately through `AttendanceEvidenceStorage`. Enterprise can require current GPS coordinates/accuracy/time; the service validates ranges and freshness and stores coordinates. No facial recognition, proof-of-life, geofence, or image-authenticity check was found. Call this **attendance photo and GPS evidence capture**. |
| Professional versus Enterprise attendance | **Fully implemented as configured; live entitlement remains unverified** | The approved capability migration sets image capture true for both plans, location required false for Professional and true for Enterprise. `AttendanceService.requirements()` and evidence validation implement that distinction. The `attendanceImageCapture` flag itself is not used to turn image capture on/off; image is currently required unconditionally. |
| Leave requests, balances, approvals | **Fully implemented for the core workflow** | Leave API/service has application, balance, type, and approval routes; employee and management pages exist under `/leave`. However, the `advancedLeaveManagement` plan boolean is not read in runtime feature logic, and no separate Enterprise-only leave workflow was found. Avoid describing a distinct advanced workflow as an implemented plan differentiator. |
| Payroll processing and payslips | **Fully implemented for the evidenced payroll workflow** | `/payroll`; API supports salary structures/components/assignments and payroll periods through calculate, review, approve, finalize, records, and summaries. Employee `/payroll/my/records` returns finalized payslips. The service removes calculation details from standard payslips and returns detailed information only when `detailedPayslips` is enabled (or for payroll managers). Do not promise statutory/tax compliance or automatic bank disbursement without separate verification. |
| Recruitment pipeline | **Fully implemented for the evidenced workflow** | `/recruitment`, `/recruitment/applications`, `/recruitment/candidates`, `/recruitment/interviews`, `/recruitment/offers`, and `/recruitment/jobs`; API has job publish/close, public job/application endpoints, candidate/application stage, interview feedback, offers, and employee linking. Describe these concrete workflows rather than implying a third-party job-board integration. |
| Documents and advanced document management | **Core workflow implemented; plan distinction is partially implemented** | `/documents` supports employee document upload, requirements, review, versions/history, expiry data, reporting, and secure private file access. The Professional plan is limited in `DocumentsService` to Resume/CV and Aadhaar and two uploaded documents per employee. Enterprise can use configured document types; the migration leaves `maxDocumentsPerEmployee` and `maxStorageMb` unspecified for Enterprise. The `advancedDocuments` boolean is not used as a runtime gate. Do not advertise a fixed Enterprise storage quota or unlimited capacity without checking production configuration. |
| Reports and analytics | **Partially implemented relative to broad “advanced analytics” claims** | `/reports` and endpoints include overview, personal, workforce, attendance, leave, payroll, recruitment, documents, vendors, export, employee-import preview/execute, and template routes. The subscription guard checks the `advanced-analytics` module for reports overview and selected exports. The `advancedAnalytics` boolean is not itself used as the gate. Do not call this predictive analytics, real-time BI, or an AI reporting suite without evidence. |
| Vendor Management | **Implemented, but narrower than a procurement/supplier lifecycle platform** | Enterprise module `/vendors` has tenant-scoped CRUD, status, filtering, statistics, audit history, and CSV export (`apps/api/src/vendors/`). No purchase orders, contract lifecycle, invoice processing, payment, or renewal-alert workflow was found. This is an Enterprise module in the capability migration; no standalone vendor add-on purchase flow was found. |
| Asset Management | **Implemented** | Enterprise `/assets` supports inventory creation, assignment, condition, history, employee issue/return requests, and management resolution. API routes are in `employee-experience.controller.ts`; business logic is in `employee-experience.service.ts`. No procurement, depreciation, or automated asset lifecycle functionality was found. |
| Employee Helpdesk | **Implemented** | Enterprise `/helpdesk` supports employee tickets, history, replies, attachments, manager assignment/status updates, and internal notes when permitted. Attachments use private storage and the UI/API enforce a 5 MB cap. Do not promise SLA automation or external ticketing integration. |
| Training & Development | **Partially implemented relative to a full LMS claim** | Enterprise `/training` supports program setup, objectives, publish/archive, department/employee assignment, enrollment/progress states, and HR completion review. No course-player/content hosting, exam/assessment engine, credential issuance, or external LMS integration was found. Call it a training-program and completion-tracking module, not a complete LMS. |
| AI Reporting / HR AI Chatbot | **Partially implemented / needs live verification; checked-out source is not release-ready** | `POST /ai/chat` has an AI provider adapter and context retrieval for selected employee/HR categories. It is permission- and Enterprise-module-gated in surrounding code; server environment requires `AI_PROVIDER_URL`, `AI_PROVIDER_API_KEY`, and `AI_PROVIDER_MODEL`. Current assistant behavior is constrained to supplied HR data, not a general analytics/report builder. Only a few confirmed actions (leave request, helpdesk ticket, asset return request) are represented. `apps/api/src/ai/employee-ai.service.ts` contains unresolved `<<<<<<<`, `=======`, and `>>>>>>>` conflict markers, so the checked-out code is not syntactically complete and must not be demoed as working until resolved and validated. |
| Add-on modules | **Not implemented as purchasable add-ons** | Plan entitlements list modules and prices plans, but the inspected catalog/checkout model exposes plans and plan prices, not separate module add-on SKUs, subscription add-on records, or add-on checkout. Remove “three purchasable add-ons” unless the commercial flow exists outside this repository and is verified. |
| “10 features” / “14 features” plan counts | **Incorrect or ambiguous against the source catalog** | The capability migration configures 9 Professional module keys (`dashboard`, `employees`, `attendance`, `leave`, `recruitment`, `payroll`, `reports`, `settings`, `documents`) and 15 Enterprise module keys (those plus `vendors`, `ai-reporting`, `advanced-analytics`, `asset-management`, `employee-helpdesk`, `training-development`). The repository does not define 10/14 as canonical totals. Because these keys mix user-facing modules and underlying capabilities, either publish a named feature-by-feature matrix or remove totals. |
| “Data flows automatically between all modules” | **Needs live verification / overbroad** | Source shows integration points (for example recruitment offer-to-employee linking, payroll to employee records, and reports over HR data). It does not prove that every module synchronizes data bidirectionally or in real time. Name only verified integrations and validate them with a demo tenant. |
| Demo playbook and client claims | **Needs live verification** | Demo accounts are controlled by environment flags and configured demo identities (`AuthService.demoLogin`); their availability, current role permissions, seeded records, and plan snapshots were not tested. Do not put credentials in the PDF. Validate each click path on a sanitized demo tenant first. |

## 4. Professional vs Enterprise comparison

### Source-configured plan comparison

The values below come from `apps/api/prisma/migrations/20261129130000_update_professional_enterprise_pricing/migration.sql`, `20261129170000_professional_enterprise_capabilities/migration.sql`, and related billing code. They are **repository configuration**, not confirmation of the live production catalog.

| Capability | Professional | Enterprise | Evidence / qualification |
|---|---|---|---|
| Monthly plan price (INR) | ₹2,699 | ₹5,999 | Price migration stores 269,900 and 599,900 minor units. |
| Annual plan price (INR) | ₹29,666 | ₹65,999 | Migration stores 2,966,600 and 6,599,900 minor units. |
| Per-user monthly fee | ₹49 | ₹59 | Entitlements store 4,900 and 5,900 minor units. |
| Registered-user cap | 15 | 60 | `maxUsers`; distinct from the employee cap. |
| Employee cap | 15 | 60 | `maxEmployees`; employee usage is separately counted. |
| Core modules | Dashboard, employees, attendance, leave, recruitment, payroll, reports, settings, documents | Same | `modules` in capability migration. |
| Attendance photo capture | Included; required by current service | Included; required by current service | Migration sets `attendanceImageCapture: true` for both; service currently requires an image regardless of this flag. |
| GPS attendance | Not required; GPS evidence rejected on Professional | Required by configured Enterprise snapshot | Current service validates and stores coordinates; not geofencing or identity verification. |
| Documents | Resume/CV and Aadhaar; up to 2 uploaded documents per employee | Configurable document types; no Enterprise document/storage cap established by the migration | `DocumentsService` has Professional-specific restrictions; `advancedDocuments` flag itself is not consumed. |
| Payslip detail | Standard | Detailed | `PayrollService.hasDetailedPayslips()` reads `detailedPayslips`. |
| Vendors | Not included | Included | `vendors` module in Enterprise catalog. |
| Advanced analytics | Not included | Included as a module | Guard gates selected reports by module; boolean `advancedAnalytics` is not used directly. |
| AI assistant | Not included | Included as a module, subject to permission and provider configuration | Provider is environment-configured; current orchestration file contains unresolved conflict markers. |
| Asset management | Not included | Included | Module gate plus self/manage permissions. |
| Employee helpdesk | Not included | Included | Module gate plus self/manage permissions. |
| Training & development | Not included | Included | Module gate plus self/manage permissions. |
| Advanced leave workflows | Flag false | Flag true | The `advancedLeaveManagement` flag is not consumed in runtime checks; no distinct Enterprise-only workflow was evidenced. |

**Billing wording that must be corrected or confirmed (P0):**

`calculateMonthlyTotalMinor()` calculates `flat plan price + per-user fee × billableUsers`; annual billing calculates `annual plan price + per-user monthly fee × billableUsers × 12`. This applies the fee to every billable organization user, not only users above the plan cap. For one billable user, source logic would yield ₹2,748/month for Professional and ₹6,058/month for Enterprise, before any unverified taxes or other charges. Annual totals for one user would be ₹30,254 and ₹66,707 respectively.

The current subscription usage query counts non-deleted, non-platform organization memberships; it is not the same as employee count, and the query does not filter memberships by `isActive`. The caps (`maxUsers` and `maxEmployees`) are separate. The guide should state the actual billable-user definition and show the formula, or the billing behavior should be confirmed by the business owner before publication. Do not describe the per-user charge as “only for additional users above the included seats” unless the commercial rule and code are changed and re-verified.

### Enforcement consistency

- **Backend module enforcement exists** in `SubscriptionAccessGuard` for routes mapped in `PLAN_MODULES`, including vendors, AI, assets, helpdesk, training, documents, and reports. Separate role permission checks also exist.
- **Frontend visibility is generally aligned** through `Sidebar` plan-module/permission filtering and `AppShell` route checks. It is a convenience layer; backend guards remain authoritative.
- **AI, asset, helpdesk, and training** have explicit module flag/module checks in the subscription guard and permission-specific controller/service operations.
- **Vendors** are plan-module gated and `VendorsService` checks active tenant membership and role permission.
- **Documents** are enabled as a module on both plans; Professional restrictions are instead applied through plan-key-specific document-type and count rules. `advancedDocuments` is not a runtime entitlement gate.
- **Detailed payslips** use the `detailedPayslips` snapshot/catalog flag. **GPS attendance** uses `attendanceLocationRequired`; image capture is unconditional in the current service. **Advanced leave** has no runtime feature check. **Advanced analytics** route checks use the module key rather than the boolean flag.
- **Live customer entitlements can differ** because subscription snapshots are retained. The API's current subscription endpoint exposes effective plan/usage information, but it was not queried during this audit.

## 5. Missing and incorrectly documented features

### Corrections before publication

1. **P0 — Explain pricing precisely.** State plan base price, per-billable-user fee, the formula, caps, annual billing, and whether taxes/other charges apply. Confirm what happens to inactive memberships and which account types count.
2. **P0 — Remove or substantiate add-ons.** The source supports plan-level module entitlements, not separate paid add-ons.
3. **P0 — Resolve plan feature counts.** The canonical catalog is 9 Professional and 15 Enterprise module keys. If the guide counts “features” differently, list exactly what is being counted.
4. **P0 — Correct attendance wording.** Say “required photo capture on both configured plans; Enterprise can require GPS evidence.” Do not imply facial verification, identity matching, geofencing, or anti-spoof verification.
5. **P0 — Correct AI scope and readiness.** Describe an HR assistant answering from bounded HR context, not a fully featured reporting/analytics assistant. Resolve the checked-out merge conflict, verify provider configuration, then test the assistant before claiming availability.
6. **P0 — Confirm the live catalog.** `/pricing` reads the live catalog, while migrations and subscription snapshots represent configured/versioned values. Compare production active prices, limits, modules, and actual checkout totals with the guide.
7. **P1 — Clarify Enterprise differentiators.** Vendors, AI, advanced analytics, assets, helpdesk, and training are Enterprise modules in the migration. Advanced leave is not a distinct runtime workflow. Advanced document behavior exists, but the boolean flag is not the actual gate.
8. **P1 — Bound broad workflow claims.** Vendor records are not a procurement suite; training programs are not a full LMS; helpdesk has no evidenced SLA automation; payroll source does not establish statutory compliance or disbursement; attendance does not prove physical presence.
9. **P1 — Explain CSV import limitations.** Employee CSV import has row validation/results and an error download, but does not issue employee invitations.
10. **P1 — Avoid universal integration and “live” claims.** Some module integrations and aggregate reports are present. Real-time synchronization across all modules was not established.

### Implemented functionality worth adding or elevating

If these are absent from the guide, consider adding them with concise, evidence-based language:

- Employee CSV import with template, per-row outcome, and failed-row export (`/employees`; `POST /employees/import-csv`).
- Recruitment public job pages and candidate application flow, plus interview feedback and offer-to-employee linking.
- Document requirement configuration, review states, version history, expiry tracking, and document completion reports.
- Shift configuration/assignment and late attendance notifications.
- Fine-grained organization role permissions and account-access block/unblock history (`/settings/roles`, `/settings/account-access`).
- Session management (view/revoke personal sessions), notification history, and subscription history/payment views.
- Vendor status/statistics/audit history and CSV export (describe only these implemented vendor capabilities).
- Employee asset issue/return requests, helpdesk ticket history/internal notes, and training completion review.

## 6. Features to highlight to customers

Prioritize the implementation's verifiable workflows rather than abstract module counts:

1. Role-based workspaces with permission-checked organization data.
2. Employee records and practical CSV onboarding/import.
3. Attendance workflow with required photo evidence and plan-dependent GPS requirement.
4. Configurable payroll processing lifecycle and employee payslip access.
5. Recruitment from published role through application, interview, offer, and employee linkage.
6. Employee document submission, review, version history, expiry, and completion tracking.
7. Enterprise operational workflows: vendor records, asset assignment/return, employee helpdesk, and training assignment/completion review.
8. Subscription usage visibility, employee/user caps, and controlled role permissions.

Avoid claims of regulatory certification, automatic legal compliance, facial verification, predictive analytics, fully automated HR, or complete LMS/procurement capabilities unless separately evidenced.

## 7. Screenshot recommendations

These are route recommendations, not captured screenshots. Static page existence is **not** proof of a functioning deployed screen. Use a sanitized demo organization with fictional employees, salaries, candidates, tickets, and assets; remove email addresses, IDs, secrets, and real employee details.

| Feature | Exact frontend route | Role | What to show | Why it sells | Screenshot readiness |
|---|---|---|---|---|---|
| Workforce dashboard | `/dashboard` | Organization Admin or HR Manager | Workforce analytics and quick actions from `DashboardAnalytics` | Best overview of the day-to-day HR workspace | UI exists; verify the live data and populated charts first. |
| Employee directory and CSV import | `/employees` | Organization Admin or HR Manager with employee create permission | Searchable directory plus the CSV import/template or row-results dialog | Shows practical onboarding at scale, not just a list | UI and API exist; use synthetic rows and test import in demo tenant. |
| Attendance and evidence | `/attendance` | Employee for own punch; HR Manager/Admin for workforce view | Employee camera-capture modal; Enterprise GPS capture if configured; manager attendance summary/history | Demonstrates a concrete attendance workflow and plan distinction | UI/API exist; live camera/geolocation permissions and upload must be tested. Never describe as face verification. |
| Payroll processing / payslips | `/payroll` | HR Manager/Admin for processing; Employee for own finalized payslips | Period state, review/finalize controls, summary; separately show employee payslip detail level | High-value operational workflow and employee self-service | UI/API exist; only show synthetic salary data and finalized demo records. |
| Recruitment pipeline | `/recruitment/applications` | HR Manager or Admin with recruitment permissions | Applications, stage movement, linked job/candidate; optionally use `/recruitment/interviews` for feedback | Shows a full recruiting lifecycle rather than a static jobs list | UI/API exist; test stage changes and seeded fictitious candidates. |
| AI HR assistant | `/employee/dashboard` with the assistant widget opened (no dedicated chat page was found) | Enterprise Employee, HR Manager, or Admin with `ai.chat` and provider configured | Ask a non-sensitive question whose answer is present in demo data; show source/freshness if available | Differentiates Enterprise only if it answers reliably from real context | **Not ready now:** resolve source conflict, configure provider, and validate data/permission boundaries before capture. |
| Vendor management | `/vendors` | Organization Admin or HR Manager with vendor permissions | Vendor status/statistics, filters, audit detail, CSV action | Clear Enterprise operational differentiator | UI/API exist; populate fictional vendor data and live-verify. |
| Asset inventory and assignment | `/assets` | Organization Admin/HR Manager with `assets.manage` | Inventory, assignment, condition, and employee return-request resolution | Makes asset accountability visible | UI/API exist; use fake asset tags/serials and test assignment/return. |
| Employee helpdesk | `/helpdesk` | Employee for own ticket history; HR Manager/Admin for queue | Ticket list/detail, reply/status, attachment list; internal note only in manager view | Shows traceable employee support workflow | UI/API exist; use fake tickets and attachments; verify permissions. |
| Training program dashboard | `/training` | HR Manager/Admin with `training.manage` | Program, department assignment, completion counts and review queue | Shows Enterprise employee development tracking | UI/API exist; describe as program/completion tracking, not an LMS. |
| Role and permission management | `/settings/roles` | Organization Admin or HR Manager authorized to manage roles | Permission set for a custom organization role | Demonstrates controlled access rather than a generic “settings” screen | UI/API exist; verify actor permissions and use a harmless demo role. |
| Subscription and plan usage | `/subscription` | Organization Admin for billing; HR Manager for permitted view | Effective plan, usage, limits, interval, and available upgrade/downgrade actions | Makes plan limits and lifecycle tangible | UI/API exist; confirm live catalog, totals, and snapshot before showing prices. |
| Employee self-service | `/employee/dashboard` | Employee | Personal summary and links to attendance, leave, documents, payroll, and Enterprise modules | Shows the employee experience in one view | UI exists; use a fictional employee and confirm each linked route. |
| Document completion | `/documents` | HR Manager/Admin with document permissions | Completion status, requirements, review queue, expiry/version evidence | Strong compliance-operations story without making certification claims | UI/API exist; use non-sensitive sample documents and verify display/download access. |

## 8. Recommended PDF content changes

Suggested client-facing order:

1. **Executive overview:** one concise paragraph on whom the platform serves and what operational problems it addresses.
2. **Role-based workflow:** Organization Admin, HR Manager, and Employee journeys; keep Platform Admin out of the customer-workspace comparison.
3. **Core HR:** employees, attendance, leave, payroll, recruitment, documents, reports.
4. **Professional vs Enterprise:** a precise feature matrix that distinguishes plan modules from underlying capabilities and includes role/permission prerequisites.
5. **Enterprise differentiators:** GPS attendance evidence, vendor records, asset management, employee helpdesk, training-program tracking, AI assistant (only after release validation), and selected advanced reports.
6. **Pricing and limits:** current live-catalog amounts, annual/monthly terms, explicit per-user formula, registered-user versus employee caps, billing examples, and a “verified on” date.
7. **Security and access controls:** tenant scoping, role permissions, private document/evidence storage as supported by code; do not imply an external certification.
8. **Customer demo flow:** a short Admin → HR Manager → Employee sequence with fictional demo data and verified plan entitlements.
9. **Screenshots:** replace generic/placeholder imagery with captures from the routes above, clearly captioning role, plan, and workflow.
10. **Implementation boundary/availability notes:** AI provider dependency, Enterprise-only modules, configurable limits, and any feature still in pilot.

**Update:** feature-comparison tables, AI and attendance copy, add-on callouts, plan counts, price breakdown, and screenshots.  
**Remove or rewrite:** any “10/14 module” totals without a defined count, purchasable add-on prices unsupported by the catalog, and claims of facial/image/location verification or all-module real-time synchronization.  
**Add:** role-based demo flow, employee CSV limitations, detail on employee versus registered-user caps, explicit AI scope, and concrete module workflows.  
**Do not change:** the original PDF in this audit. No revised PDF was produced.

## 9. Implementation gaps and priority levels

| Priority | Gap / action |
|---|---|
| **P0** | Resolve the existing conflict markers in `apps/api/src/ai/employee-ai.service.ts`; run the API typecheck/build and focused AI tests before any client-facing AI demo. This audit did not edit that file. |
| **P0** | Confirm with the commercial owner whether per-user charges apply to every billable organization membership, including inactive memberships, or only to users above a base allowance. Align the PDF, production catalog, checkout, and subscription display. |
| **P0** | Reconcile PDF plan feature counts and remove any “three purchasable add-ons” claims unless separate add-on purchase entitlements are verified. |
| **P0** | Correct attendance language to evidence capture; test camera/GPS behavior and storage in the intended demo environment. |
| **P0** | Verify live production prices, active price versions, plan entitlements, and customer snapshot behavior against the PDF before distribution. |
| **P1** | Decide whether `advancedLeaveManagement`, `advancedDocuments`, `attendanceImageCapture`, and `advancedAnalytics` booleans are authoritative entitlements. Current runtime behavior does not consistently consume those fields. Align plan editor, guard, services, and documentation; no entitlement changes were made in this audit. |
| **P1** | Confirm and document Enterprise document/storage limits. The reviewed migration does not set Enterprise `maxDocumentsPerEmployee` or `maxStorageMb`; do not invent a cap. |
| **P1** | Validate the AI provider, allowed roles/categories, action confirmation flow, and permitted response data on an isolated demo tenant after resolving the conflict. |
| **P1** | Add a demo QA checklist for core workflows and confirm that all seeded records are fictional and no real employee data appears in screenshots. |
| **P2** | Rebuild plan comparison and screenshot pages around concrete product workflows and role-based paths rather than feature-count badges. |
| **P2** | Add captions for role, plan, and data state to every screenshot; avoid showing empty states or personally identifiable information. |
| **P3** | Consider separately defining future add-on SKUs or a fuller LMS/procurement capability only if the product roadmap and commercial model call for them. |

## 10. Final readiness assessment

The **source implementation supports a credible HRM product story**, including several substantial Enterprise modules that older project audit notes described as absent. The guide should be revised to reflect the newer asset, helpdesk, training, and AI-related source while avoiding claims broader than their workflows.

The guide is **not cleared for client distribution as-is** because pricing semantics and plan-count/add-on claims may mislead, attendance “verification” wording can imply unsupported checks, and the AI source in this worktree is conflicted. Production catalog values, configured AI availability, data seeding, and screenshot behavior remain **needs live verification**.

This deliverable is the requested audit report only. No application source, plans, prices, permissions, business logic, database, or original PDF was modified. Screenshots and an improved PDF were not created.
