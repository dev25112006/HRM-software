# People Pilot Product Enhancement & Master Guide Audit

**Scope:** Current repository implementation, current checkout state, and the 34-page `People_Pilot_HRM_Master_Guide_Dec2026.pdf` supplied at `C:\Users\akash\Downloads\People_Pilot_HRM_Master_Guide_Dec2026.pdf`.

**Evidence standard:** Source code and committed migration/configuration content establish what this checkout is designed to do. They do not prove that a deployed database has those migrations, that production environment variables are configured, or that a user can complete a live workflow. Those cases are marked **Needs live verification**. Competitor sources below are their own current product pages: useful for capability positioning, not independent product tests or proof of customer outcomes.

**Repository paths:** Paths in this report are relative to the repository root. No application source, schema, pricing, entitlement, database, or PDF was changed. The audit did not start the app, connect to a database, run migrations, or capture screenshots. The existing worktree is dirty and `apps/api/src/ai/employee-ai.service.ts` has unresolved merge-conflict markers, so the current checkout is not a safe basis for a live AI demo or build-based validation.

## 1. Executive summary

People Pilot is a multi-tenant HR application with meaningful backend workflows—not merely a collection of sidebar entries. The repository contains a Next.js web app, a NestJS API, Prisma/PostgreSQL data access, permission checks, plan/module entitlements, and working code paths for employee records/import, attendance, leave, payroll periods, hiring, documents, reports, vendors, assets, helpdesk, training, and subscription administration.

The guide has a useful customer journey and clear role-based framing, but it should **not be distributed unchanged**. Its pages label all product screens as illustrative, and several values in those illustrations are impossible or conflict with plan limits. More importantly, plan/pricing copy and selected feature claims overstate what can be verified from this checkout.

### Highest-priority corrections

1. **P0 — Enterprise per-user price:** The guide quotes **₹79** per Enterprise user/month. The available plan migrations configure **₹59** (₹5,900 minor units); Professional is configured at ₹49. Those migrations and the database were not applied/read in this audit, so the published quote must be checked against the live billing catalog before circulation.
2. **P0 — “Additional users” billing explanation:** Repository billing code calculates the per-user amount using the count of non-deleted organization memberships, rather than only the users above the included employee limit. The guide’s “additional users” wording can imply that only excess users are charged. Confirm the commercial rule and deployed checkout calculation, then show an accurate worked example and clearly separate employee capacity from billable registered-user seats.
3. **P0 — Professional documents:** Professional is configured for at most two uploaded documents per employee and only the **Resume/CV** and **Aadhaar Card** document types. Pages 19 and 25 show broader document workflows without plan qualification. The repository’s migration separately marks advanced documents Enterprise-only.
4. **P0 — Attendance proof:** The code requires an image on check-in/check-out for both plans; GPS evidence is Enterprise-only. The API validates coordinates and capture recency, but this is not geofencing, face matching, or proof that a photo was genuinely captured live. Clarify those boundaries and test camera/location access in the actual deployment.
5. **P0 — AI assistant:** The assistant provider requires `AI_PROVIDER_URL`, `AI_PROVIDER_API_KEY`, and `AI_PROVIDER_MODEL`. The current orchestration service contains unresolved conflict markers. Do not promise or demo AI until the conflict is resolved in the release branch, an API build succeeds, provider configuration is confirmed, and role-scoped live responses are tested.
6. **P0 — Illustrative data quality:** The guide repeatedly labels UI images illustrative, but the figures still look like product evidence. Examples include 248 employees against a stated Enterprise cap of 60 and 5,890 present days in a 90-day employee view. Replace with coherent, sanitized, plan-consistent captures from the running app; do not present the guide’s mock data as live output.
7. **P1 — “Add-on” packaging:** Assets, Helpdesk, Training, AI, Vendors, and advanced analytics appear as plan modules/Enterprise entitlements in repository configuration. No separate standalone add-on price was verified. Distinguish Enterprise-included modules from genuinely purchasable add-ons, or leave add-on availability/pricing as “confirm with MYR.”
8. **P1 — Payroll and workflow claims:** Payroll calculates salary structures/components and unpaid-day deductions and has a controlled period lifecycle. No statutory PF/ESI/PT/TDS calculation, tax filing, bank disbursement, or automatic recurring billing was verified. Recruitment offers can be linked to employee records, but the handoff is an explicit action; do not describe the whole hire-to-payslip flow as automatic.

### Readiness conclusion

**Product capability readiness:** Strong baseline for small and growing organizations, with several real Enterprise workflows.  
**Guide accuracy readiness:** Not ready for external release until P0 claims are corrected and live commercial values are confirmed.  
**Screenshot readiness:** No screenshot in the PDF is verified as a capture from the current product. The routes below are candidates for a controlled demo capture, not evidence that the pictured screens already exist as shown.  
**Release confidence:** Limited by the dirty checkout, unresolved AI conflict, and no live environment/database verification.

## 2. Current product and implementation overview

### Architecture and roles

| Area | Evidence-based summary |
|---|---|
| Frontend | Next.js App Router application under `apps/web/src/app`; client pages call the API through shared web libraries. |
| Backend | NestJS controllers/services under `apps/api/src`; REST route prefixes include `/employees`, `/attendance`, `/leave`, `/payroll`, `/recruitment`, `/vendors`, `/documents`, `/reports`, `/training`, `/helpdesk`, `/assets`, `/settings`, `/subscriptions`, and `/ai`. |
| Persistence | Prisma data access with PostgreSQL schema at `apps/api/prisma/schema.prisma` and migrations under `apps/api/prisma/migrations`. Tenant-scoped queries and organization IDs appear throughout the inspected service code. |
| Authentication | Authenticated API requests carry a user identity, organization context, role, and permission list. Organization settings also expose password/session operations. Live identity-provider, deployment, and session behavior were not tested. |
| Authorization | Permission decorators/guards gate API actions; `SubscriptionAccessGuard` separately gates module access and subscription lifecycle. The frontend sidebar filters modules and some permissions, but backend enforcement is the authority. |
| Organization roles | `org_admin`, `hr_manager`, and `employee` are the core workspace roles represented in code. Platform-level administration is separate, with routes for organizations, plans, subscriptions, users, provisioning, invitations, and audit logs. |
| Workspaces | Admin/HR share much of the operational app; employees use self-service paths such as `/employee/dashboard` and `/employee/profile`, plus role-sensitive pages such as `/payroll`, `/attendance`, `/leave`, and `/documents`. |

### Important implementation caveats

- The API guard checks subscription lifecycle and module entitlements. It also intentionally permits legacy organizations without a `TenantSubscription` record. That compatibility behavior means subscription enforcement is not uniform for every legacy tenant.
- The main frontend sidebar filters items by plan modules and permissions. A hidden menu item is not proof of backend security; conversely, route/API access is still gated in backend code. Test both direct API calls and actual UI roles during a release acceptance test.
- `apps/api/src/platform/plan-configuration.ts` defines 15 supported module keys. The referenced plan migration configures 9 Professional modules and all 15 Enterprise modules. These are module keys, not a direct count of marketing “features.”
- The plan migrations are configuration evidence, not proof of live production catalog state. `SUBSCRIPTION_MODULE_UPDATE_REPORT.md` says those pricing migrations were pending and were not applied in that task; no database was queried for this audit.
- API security headers in `apps/api/src/main.ts` include `Permissions-Policy: camera=(), microphone=(), geolocation=()`. This is appropriate only if it does not inadvertently govern the web document origin used for attendance capture. Confirm the actual web response headers and browser permission behavior, especially if API and web are behind a same-origin proxy.

### Capability status summary

Classification key: **Implemented in source; needs live verification** means a frontend/backend path was found but this audit did not exercise it against a running tenant. **Implemented but limited** means a real workflow exists with an important product boundary. **Not verified/not implemented** means do not advertise it as available. None of the workflows below was live-verified during this audit. The guide itself labels its screen images as illustrative, so those images are not evidence of a working UI.

| Capability | Status | What the implementation supports / caveat |
|---|---|---|
| Organization and employee records | **Implemented in source; needs live verification** | Create, update, list, status change, employee self-profile, organization-scoped directory and CSV import. CSV preview/template/export routes exist; CSV upload is capped at 5 MB. Evidence: `apps/api/src/employees/employees.controller.ts`, `apps/api/src/employees/employees.service.ts`, `/employees`. |
| Organization dashboard and reporting | **Implemented in source; freshness/data quality needs live verification** | Workforce, attendance, leave, payroll, recruitment, document/vendor reports and exports exist. “Live” should mean API-backed current data, not a guaranteed streaming/real-time feed. Evidence: `apps/api/src/reports/reports.controller.ts`, `apps/api/src/reports/reports.service.ts`, `/dashboard`, `/reports`. |
| Attendance and shifts | **Implemented but limited; device/location needs live verification** | Check-in/out, required image evidence, Enterprise GPS evidence, shift definitions/assignments, status/late calculation, corrections and evidence retrieval. No face matching, spoof detection, or geofence was found. Evidence: `apps/api/src/attendance/attendance.controller.ts`, `apps/api/src/attendance/attendance.service.ts`, `/attendance`. |
| Leave | **Implemented in source; policy edge cases need live verification** | Leave types, applications, balances, approvals and organization-scoped workflows. Payroll uses approved unpaid leave in its unpaid-day calculation. Evidence: `apps/api/src/leave/leave.controller.ts`, `apps/api/src/leave/leave.service.ts`, `/leave`. |
| Payroll and payslips | **Implemented but incomplete for statutory compliance; live workflow test pending** | Salary structures/components/assignments, payroll periods, calculation, review/approval/finalization, payroll records, employee records/payslips. Calculation uses unpaid attendance days and approved unpaid leave. No evidence found for statutory deduction engines (PF/ESI/PT/TDS), tax filing, bank transfer, or guaranteed statutory compliance. Evidence: `apps/api/src/payroll/payroll.controller.ts`, `apps/api/src/payroll/payroll.service.ts`, `/payroll`. |
| Recruitment | **Implemented but incomplete for automatic hire handoff; live verification pending** | Job openings, public job pages/application, candidate profiles, applications/stages, interviews/feedback, offers, and explicit offer-to-employee linking. Do not claim automatic candidate conversion or zero re-entry without testing the link workflow. Evidence: `apps/api/src/recruitment/recruitment.controller.ts`, `apps/api/src/recruitment/recruitment.service.ts`, `/recruitment`, `/jobs/[organizationSlug]/[jobSlug]`. |
| Vendor register | **Implemented but limited to a register; not procurement** | Tenant-scoped vendor records, status/category/contact/rating and reporting/export flows. No purchase orders, sourcing, contracts, invoice processing, or spend approvals verified. Evidence: `apps/api/src/vendors/vendors.controller.ts`, `apps/api/src/vendors/vendors.service.ts`, `/vendors`. Enterprise entitlement is configured. |
| Employee documents | **Implemented but plan-limited; encryption configuration needs live verification** | Requirements, uploads, review/approval, versions, expiry, completion and reports. Professional is limited in code to two uploaded documents per employee and Resume/CV + Aadhaar types. Enterprise has advanced documents. Storage uses AES-256-GCM and requires `FILE_STORAGE_ENCRYPTION_KEY`; actual deployment configuration must be checked. Evidence: `apps/api/src/documents/documents.service.ts`, `apps/api/src/documents/document-storage.ts`, `/documents`. |
| Asset Management | **Implemented basic workflow; live verification pending** | Create/update assets, assign, view employee assets/history, submit issue/return requests, resolve requests and record return status/condition. Not a complete procurement/depreciation/ITAM suite. Evidence: `apps/api/src/employee-experience/employee-experience.controller.ts`, `apps/api/src/employee-experience/employee-experience.service.ts`, `/assets`. |
| Employee Helpdesk | **Implemented basic ticket workflow; storage config needs live verification** | Employee ticket creation, categories/priority, history/comments/attachments, HR management/assignment/status updates and internal comments. File storage is shared with document storage and must be configured. Evidence: `apps/api/src/employee-experience/employee-experience.controller.ts`, `apps/api/src/employee-experience/employee-experience.service.ts`, `/helpdesk`. |
| Training & Development | **Implemented but incomplete as an LMS** | Create/publish programs, learning objectives, assign to employees/departments, employee catalog/enrollment, progress and completion approval. No course player, lesson delivery, assessment, certification, or learning-content hosting was verified. Evidence: `apps/api/src/employee-experience/employee-experience.service.ts`, `/training`. |
| AI HR assistant | **Requires further verification; current checkout is conflicted** | `/ai/chat` and AI provider exist in code, with server-side data context for multiple HR domains and permission/plan checks in the conflicted orchestration file. Provider requires three server environment variables. The unresolved conflict makes this checkout unsuitable to build/demo as-is. |
| Role and permission management | **Implemented in source; live role tests needed** | Organization roles and permission keys can be retrieved/updated; personal password and session controls exist. Evidence: `apps/api/src/settings/settings.controller.ts`, `apps/api/src/settings/settings.service.ts`, `/settings/roles`, `/settings`. |
| Plans and subscription management | **Implemented in source; live catalog and billing must be confirmed** | Subscription status, limits/usage, available plans, history, payments, scheduled downgrade and platform administration routes exist. The pricing and entitlement migrations do not prove deployment state. Evidence: `apps/api/src/platform/subscriptions.service.ts`, `apps/api/src/platform/subscription-billing.ts`, `/subscription`, `/platform/subscriptions`. |
| Mobile, integrations, onboarding/offboarding automation | **Not verified/not established as implemented** | No native mobile application, general integration catalog, full onboarding/offboarding checklist engine, or e-signature workflow was established by this audit. Responsive web support should be demonstrated, not equated with a native mobile app. |

### Implemented capabilities that the guide omits or understates

- **Shift management and assignment:** `GET/POST /attendance/shifts`, shift updates, effective-dated employee assignments, and attendance calculations by shift exist in `apps/api/src/attendance/attendance.controller.ts` and `attendance.service.ts`. The guide mentions shifts as setup but does not demonstrate scheduling/assignment.
- **Employee import validation and templates:** Employee CSV import, preview/execute, and CSV/XLSX template endpoints exist in `apps/api/src/employees/employees.controller.ts` and `apps/api/src/reports/reports.controller.ts`; the guide mentions import but not preview/template validation.
- **Public job application and interview feedback:** Public organization/job routes, candidate resume access, interview scheduling and feedback, offers, and explicit offer-to-employee linking are present in `apps/api/src/recruitment/public-recruitment.controller.ts`, `apps/api/src/recruitment/recruitment.controller.ts`, and `apps/api/src/recruitment/recruitment.service.ts`.
- **Document history/expiry and filtered requirements:** Document versions, reviewer decisions, required-document matching, expiry dates and completion/reporting are supported in `apps/api/src/documents/documents.service.ts`; the guide only briefly calls out history and expiry.
- **Employee asset/helpdesk self-service:** Employee issue/return requests, ticket comments/history, and ticket attachments are supported; promote these as real workflows, with the scope and storage configuration caveats above.
- **Access and operational controls:** Organization role permissions, password changes, session listing/revocation, subscription history/payments/downgrades, platform audit-log routes, organization provisioning and invitation management exist in `apps/api/src/settings/`, `apps/api/src/platform/`, and `apps/api/src/account-access/`. Add a concise governance/admin capability page, but do not claim a compliance certification.
- **Attendance audit/evidence and late notifications:** Photo evidence retrieval, corrections and late-arrival notification logic exist in `apps/api/src/attendance/attendance.controller.ts` and `attendance.service.ts`; show the audit trail without calling it fraud prevention.

## 3. Professional and Enterprise packaging (repository-configured view)

The values below come from `apps/api/prisma/migrations/20261129130000_update_professional_enterprise_pricing/migration.sql` and `apps/api/prisma/migrations/20261129170000_professional_enterprise_capabilities/migration.sql` plus the current API billing helpers. They are **not live-catalog verified**.

| Entitlement | Professional configured | Enterprise configured | Client-guide treatment |
|---|---|---|---|
| Employee and registered-user capacity | 15 employees / 15 users | 60 employees / 60 users | Capacity is configured separately as employee and user limits, even though the values match. Explain both. |
| Flat catalog price | ₹2,699 monthly; ₹29,666 yearly | ₹5,999 monthly; ₹65,999 yearly | Values match the guide and produce its stated catalog-only annual savings. Confirm active live catalog before publishing. |
| Per-user monthly fee | ₹49 | **₹59**, not the guide’s ₹79 | Critical correction, subject to commercial/live confirmation. |
| Per-user billing arithmetic | Per-user fee × counted organization memberships | Same | Current helper multiplies by billable registered users for the full selected interval. It is not documented as “only seats above 15/60.” Confirm and explain the actual billing rule. |
| Core modules | Dashboard, employees, attendance, leave, recruitment, payroll, reports, settings, documents | All Professional modules plus vendors, AI reporting, advanced analytics, asset management, employee helpdesk, training & development | Nine Professional module keys vs. 15 Enterprise keys. The guide’s 10/14 “features” are not module counts and should not be presented as if derived from the registry. |
| Attendance image / GPS | Image capture required; GPS not required | Image capture required; GPS required | Do not say both image and location are Enterprise-only. The image is required in both according to service logic; location is Enterprise. |
| Documents | Core documents module; max 2 documents/employee and only Resume/CV + Aadhaar types in service logic | Advanced documents enabled; broader document catalogue | “Employee documents” belongs in both plans only with this limitation stated. |
| Advanced leave | `advancedLeaveManagement: false` | `true` | Basic leave is present in both. Precisely define what “advanced” adds before selling it. |
| Detailed payslips | `detailedPayslips: false` | `true` | Basic payroll and employee payroll records exist. Specify detail levels in the matrix; verify rendered payslips on both plans. |
| AI assistant | `aiChatbot: false` | `true` | Enterprise entitlement exists in config; end-to-end functionality is not verified in this checkout. |
| Vendor / analytics / assets / helpdesk / training | Excluded by configured modules/flags | Included by configured modules/flags | Current configuration treats these as Enterprise capabilities, not proven separately priced add-ons. |

### Pricing and access conclusions

- The flat price and annual savings arithmetic in the guide matches the referenced migration values: ₹2,699 × 12 − ₹29,666 = ₹2,722; ₹5,999 × 12 − ₹65,999 = ₹5,989.
- The ₹79 Enterprise seat fee conflicts with the configured ₹59. Do not replace guide pricing with source values until the active production catalog, historical subscription snapshots, and commercial approval are checked.
- `SubscriptionsService.findCurrent` counts organization memberships whose users are not deleted and are not platform admins; it does not use a “members above included cap” calculation. `calculateBillingTotalMinor` applies the configured per-user fee to that count for one or 12 months. Clarify whether the business intends this total, and define the billable population explicitly (admins/HR/employee accounts; inactive memberships; trial/legacy organizations).
- The product has independent plan and role gates. The web sidebar checks permissions and plan modules; the backend `SubscriptionAccessGuard` and permission decorators enforce API access. A legacy no-subscription-row exception remains, so the statement “every module always follows subscription plan access” needs a production tenant test.
- No live database, pricing catalog, tax handling, quote, or payment provider was inspected. The guide’s “prices are correct as of November 2026” and “written quotation is final” must be validated by MYR before release.

## 4. Market and competitor research

The comparison is based on official product pages, which are vendor-authored and change over time. Feature presence below is **publicly described by the vendor**, not independently tested. No competitor pricing, customer satisfaction, adoption rate, or comparative performance claim is made here.

| Product/source | Publicly described capabilities relevant to this audit | Product lesson for People Pilot |
|---|---|---|
| [Zoho People](https://www.zoho.com/people/) | Core HR, hiring/onboarding workflows, attendance, document management, HR helpdesk, performance/learning, payroll/expense integrations, analytics, engagement surveys, integrations and mobile app. | Make the employee lifecycle story tangible; show where hiring and payroll connect, plus employee-accessible mobile workflows. |
| [Keka](https://www.keka.com/hr-software) | HR data/workflows, integrations, reporting/analytics, role/access control and security/compliance messaging. | Pair the module matrix with an outcome-focused workflow and explicit access/security proof. Avoid copying claims that are not implemented. |
| [greytHR](https://www.greythr.com/hr-software/) | Employee records, onboarding, leave, attendance, documents, HR workflows, employee self-service, helpdesk/chatbot, lifecycle/checklist and asset-management content. | For Indian SME positioning, lifecycle checklists, clear employee self-service, and a credible India payroll/compliance story are familiar product expectations. |
| [Darwinbox](https://www.darwinbox.com/) | Enterprise HCM positioning, AI, core HR, talent management, workforce management, payroll, people analytics and engagement. | Enterprise differentiation is stronger when AI/analytics sit within concrete HR workflows and data governance, not as a standalone chatbot claim. |
| [BambooHR](https://www.bamboohr.com/) | Hiring/onboarding tasks, employee data/reporting, payroll/time, employee experience, performance, compensation, AI and integrations. | A concise lifecycle narrative and polished, real screenshots can make broad modules understandable to buyers. |
| [Rippling](https://www.rippling.com/) | Unified HR, payroll, IT and finance apps, workflow automation, shared data/permissions, reporting and AI. | A longer-term differentiation could be dependable HR data handoffs and automation. Do not claim unified HR/IT/finance functionality without building it. |
| [Workday HCM](https://www.workday.com/en-us/products/human-capital-management.html) | HCM workflows with AI, hiring, employee service, payroll, workforce planning and agents with human oversight. | Explain what AI does, what data it can access, how it is permission-scoped, and where a person approves actions. |

These pages substantiate market-visible feature patterns, not that every pattern is required for People Pilot. The operational problems cited in the vendor pages (manual work, spreadsheet consolidation, fragmented tools) are reasonable **customer-discovery hypotheses**, not independently established People Pilot customer research. Validate with SME interviews before committing roadmap budget.

## 5. Product opportunities and recommendations

Packaging suggestions below are product recommendations, not current entitlements. They do not authorize a price or plan change.

### Quick wins

#### A. Make plan limits, fees, and access legible

- **Problem / users:** Buyers cannot reliably calculate an invoice or determine which employee features require Enterprise.
- **How:** Show plan fee, billing interval, employee cap, registered-user cap, billable-user definition, whether base price includes any seats, taxes, and one worked example. Add a “Professional documents: 2 files/employee (Resume/CV and Aadhaar)” note. List GPS separately from photo evidence.
- **Customer value:** Fewer pricing surprises, better plan fit, and more trust before a sales call.
- **Market expectation:** Competitor pricing/feature packaging is usually presented as a clear plan comparison, although this audit did not compare competitor prices.
- **Suggested package:** Both plans; no entitlement change implied.
- **Complexity / impact:** Low / High.
- **Dependencies / risks:** Commercial owner must confirm live fee, billable membership definition, exceptions, old subscription snapshots, and active migration state.
- **Type:** Documentation/product-positioning improvement.

#### B. Replace mock screens with honest, sanitized captures

- **Problem / users:** Clients may mistake polished illustrative UI and inconsistent figures for live product evidence.
- **How:** Capture the actual web app in a dedicated fictional demo tenant after acceptance testing. Remove emails, IDs, secrets, and real staff data; use arithmetic that fits the demo plan limits and date ranges.
- **Customer value:** Prospects see a credible product, not just a promise or static concept.
- **Market expectation:** High-quality product tours are common across the researched vendor pages; People Pilot can compete on credibility without imitating their UI.
- **Suggested package:** Both plans; show plan-specific states where needed.
- **Complexity / impact:** Low / High.
- **Dependencies / risks:** Stable app build, approved demo accounts/data, user consent/policy, live API and entitlement checks; currently blocked for AI by the merge conflict.
- **Type:** Marketing/product-positioning improvement.

#### C. Define “connected HR” with verified handoffs

- **Problem / users:** “Everything is in sync” and “no spreadsheets in between” sound like automatic integrations even where staff still initiate actions.
- **How:** Diagram verified handoffs: approved unpaid leave/absence and half-days are considered in payroll calculation; recruitment offer-to-employee linking is an explicit action; document approval updates completion. Mark manual steps.
- **Customer value:** Buyers can understand where the product saves work and where a human still owns the handoff.
- **Suggested package:** Both plans.
- **Complexity / impact:** Low / High.
- **Dependencies / risks:** Confirm current data behavior in staging, including dates/time zones and payroll edge cases.
- **Type:** Positioning/documentation improvement.

### High-value improvements

#### D. Employee lifecycle checklists and task automation

- **Problem / users:** Growing SMEs need repeatable onboarding/offboarding without missed documents, access actions, equipment, or approvals.
- **Target users:** HR, managers, employees, and IT/admin delegates.
- **How:** Add reusable hire/transfer/leave templates, owners, due dates, conditional tasks, reminders, sign-off evidence, and a timeline attached to the employee record.
- **Customer value:** Fewer missed steps, clearer ownership and a more consistent first/last employee experience.
- **Market comparison:** Lifecycle workflows/checklists are publicly described by greytHR and Zoho People; implementation details and plan packaging differ and were not independently tested.
- **Suggested package:** Core checklist templates in Professional; cross-department workflows and automation policies in Enterprise.
- **Complexity / impact:** Medium / High.
- **Dependencies / risks:** Employee lifecycle states, notifications, permissions, audit trail, deactivation/reactivation, data retention and integrations.
- **Type:** New feature.

#### E. Turn recruitment into a controlled hire handoff

- **Problem / users:** Manual offer-to-employee transition risks duplicate data and missing onboarding setup.
- **Target users:** HR/recruiters and hiring managers.
- **How:** On accepted offer, present a reviewed “create employee” step that maps candidate data, validates duplicates, records consent, creates a draft employee, and assigns onboarding tasks. Keep human approval before record creation.
- **Customer value:** Less re-entry and a controlled, traceable transition from recruiting to employment.
- **Market comparison:** ATS/onboarding connection is publicly described by Zoho People and BambooHR; People Pilot already has an offer link endpoint but the guide should not call it automatic.
- **Suggested package:** Professional baseline; Enterprise automation/approval rules.
- **Complexity / impact:** Medium / High.
- **Dependencies / risks:** Candidate consent, schema mapping, duplicate resolution, permissions, audit history, invitation and employee-capacity checks.
- **Type:** Improvement to existing recruitment.

#### F. Make payroll India-ready only after a compliance product definition

- **Problem / users:** Indian employers need confidence that payroll outputs support their applicable deductions, filings, and reconciliations; generic component arithmetic is not enough.
- **Target users:** Payroll/HR leads, finance, business owners.
- **How:** First scope supported jurisdictions/states and employer sizes; then build versioned statutory rule tables, effective dates, employee declarations, validation, reconciliation reports, exception review and auditable payslip breakdown. Clearly distinguish calculation assistance from official filing/payment.
- **Customer value:** Lower manual reconciliation effort and greater confidence in payroll outputs within a clearly supported scope.
- **Market comparison:** Zoho People describes payroll integrations and statutory compliance/reporting; Keka markets compliance workflows. These are public vendor claims, not a benchmark of correctness.
- **Suggested package:** Core lawful payroll calculation in Professional; advanced multi-location controls/reports in Enterprise only if commercially and legally sound.
- **Complexity / impact:** High / High.
- **Dependencies / risks:** Indian payroll/legal expertise, frequent rule updates, state and establishment applicability, payroll data security, implementation/support capacity. Do not market compliance until independently tested.
- **Type:** New feature / substantial extension.

#### G. Harden and explain the AI assistant

- **Problem / users:** HR wants quick answers, but inaccurate or over-broad access to employee data creates trust and privacy risks.
- **Target users:** Employees for self-service; authorized HR/Admin for aggregate reports.
- **How:** Resolve the conflict, prove permission-filtered context, show sources/freshness, restrict sensitive fields, log prompts/actions safely, provide explicit confirmation before mutations, and add an admin-controlled provider health state and data-processing notice.
- **Customer value:** Faster answers without asking customers to trust opaque, unbounded access to HR records.
- **Market comparison:** Zoho, Darwinbox, BambooHR, Rippling, and Workday publicly position AI within HR workflows; Workday emphasizes oversight in its public Payroll Agent description. Such positioning is not evidence that People Pilot has equivalent capabilities.
- **Suggested package:** Start with read-only, scope-limited Enterprise assistant; gate action-taking separately after security, privacy, and audit review.
- **Complexity / impact:** Medium–High / High.
- **Dependencies / risks:** Conflict resolution, model/provider contract, tenant isolation, sensitive data policy, prompt injection testing, rate limits, human confirmation, availability/cost.
- **Type:** Improvement to a currently unverified capability.

### Enterprise differentiators

#### H. Useful people analytics with definitions and drill-down

- **Problem / users:** Management needs reliable answers to headcount, turnover, attendance, leave and hiring questions.
- **How:** Publish metric definitions and period boundaries; add saved filters, trend comparisons, scheduled exports and role-scoped drill-down. Explain data freshness and missing-data behavior.
- **Customer value:** Decisions become faster and easier to defend because the numbers have clear definitions and traceable scope.
- **Market comparison:** Analytics/reporting is publicly featured by Zoho People, Darwinbox, BambooHR, Keka, Rippling and Workday.
- **Suggested package:** Standard reports in Professional; advanced cross-period analytics/export/scheduled reports in Enterprise.
- **Complexity / impact:** Medium / High.
- **Dependencies / risks:** Data quality, timezone consistency, permissions, report performance and metric governance.
- **Type:** Improvement.

#### I. Operational integrations and auditability

- **Problem / users:** Growing customers need HR data to reach accounting, identity, communication, and payroll systems without risky manual exports.
- **How:** Start with stable versioned APIs/webhooks, idempotency, integration health, scoped credentials, audit records, and a small set of customer-validated integrations. Keep export as fallback.
- **Customer value:** Less double entry and fewer data mismatches across systems customers already use.
- **Market comparison:** Integrations/unified platform capabilities are publicly described by Zoho, Keka, BambooHR and Rippling.
- **Suggested package:** Basic imports/exports in Professional; managed integrations, granular access and audit controls in Enterprise.
- **Complexity / impact:** High / High.
- **Dependencies / risks:** API lifecycle, security reviews, support burden, partner agreements, data-protection and reconciliation.
- **Type:** New platform capability.

### Longer-term opportunities

#### J. Employee engagement and performance

- **Problem / users:** SMEs often lack a consistent lightweight cycle for feedback, goals, recognition and growth.
- **How:** Begin with optional pulse check-ins, manager/employee goals, review cycles, acknowledgement, exportable history and clear retention rules; avoid turning a small HRMS into a broad talent suite prematurely.
- **Customer value:** More regular, documented conversations about performance and employee experience without requiring a heavyweight suite.
- **Market comparison:** Engagement, performance, recognition, and appraisal products are publicly described by Zoho People, BambooHR, Darwinbox and Keka.
- **Suggested package:** Simple review/check-in tools in Enterprise or a paid add-on only after validation.
- **Complexity / impact:** Medium–High / Medium–High.
- **Dependencies / risks:** Fairness, transparency, privacy, organizational adoption and manager enablement.
- **Type:** New feature.

#### K. Mobile-first employee self-service

- **Problem / users:** Frontline and distributed teams need fast, accessible attendance and self-service from phones.
- **How:** Validate responsive web usage first; improve low-bandwidth/mobile forms, camera permission prompts, accessibility, push/email notification choices and offline-safe drafts. Consider a native app only if customer discovery supports it.
- **Customer value:** Employees can complete common tasks with fewer delays and less reliance on desktop access.
- **Market comparison:** Zoho People publicly describes Android/iOS apps; the researched pages emphasize mobile access as a user experience expectation.
- **Suggested package:** Available to both plans; do not charge extra for basic employee usability.
- **Complexity / impact:** Medium / High.
- **Dependencies / risks:** Device/browser matrix, data protection on shared devices, camera/GPS consent, offline conflict handling.
- **Type:** Improvement/new application layer.

## 6. Exact PDF page-by-page review

| PDF page | Current section | Evidence-based finding | Recommended change | Screenshot needed |
|---:|---|---|---|---|
| 1 | Cover / product overview | Shows 248 employees, which exceeds the stated 60-employee Enterprise cap; calls AI/Assets/Helpdesk/Training add-ons. The entire document labels screens illustrative. | Use a real sanitized cover image and a short truthful value proposition. Either remove operational counts or use a demo tenant consistent with its plan. Separate included Enterprise modules from separately priced add-ons. | Yes—real admin dashboard/brand cover. |
| 2 | Contents | Section navigation is useful; page numbers align to the 34-page guide. | Keep, then update after edits; use consistent module naming and add a compact “what is included” index. | No. |
| 3 | Product at a glance | Says 13 connected modules, 10 core + 3 add-ons and AI included Enterprise. Current module registry has 15 keys (9 Professional, 15 Enterprise); separate add-on pricing is unverified. | Replace counts with a clear core/Enterprise table based on the verified package. Avoid “connected” unless data handoffs are specified. | Yes—simple actual product overview, not a fabricated dashboard collage. |
| 4 | Roles & access | Role descriptions are broadly consistent; Employee access to recruitment and subscription is denied in the table. “Tune visibility” must not imply role permissions can override plan entitlements. | State role permissions and plan entitlements are separate; include Platform Admin as an internal administrative role, not a customer workspace. | Optional—permission matrix from actual UI. |
| 5 | Getting started | CSV import, policy setup, invites, and three-role demo are plausible; specific login UI/sample figures are illustrative. | Add a preflight: live subscription, email delivery, storage key, provider integrations, imported-data check, demo-safe account. Avoid implying every region has configured payroll rules. | Replace sign-in illustration with real, sanitized onboarding sequence only if capture helps. |
| 6 | Plans & pricing | ₹79 Enterprise per-user quote conflicts with ₹59 repository config; per-user billing applies to counted memberships in code, not clearly only users above cap. Prices/limits are not live verified. | Confirm catalog and commercial rule. Show employee/user caps separately, per-user billing formula and worked example, tax/interval, migration/legacy caveat if relevant. Keep final quote confirmation. | Yes—only after commercial verification; screenshot optional. |
| 7 | Feature comparison | 10/14 feature counts are not module counts. Basic documents exist in Professional but are capped at two files and two permitted types; advanced documents is Enterprise. Attendance photo vs GPS is conflated. | Rebuild rows from entitlement + workflow evidence. Mark Professional document cap; distinguish image (both) / GPS (Enterprise); define advanced analytics and detailed payslip differences. | Optional—clean real plan comparison from approved catalog. |
| 8 | Admin workspace intro | Admin role and module inventory are illustrative; plan-dependent modules are mixed into a single sidebar. | Show only modules actually enabled for the selected demo plan; do not show disabled modules as available. | Yes—real Admin workspace capture. |
| 9 | Admin dashboard | API-backed dashboard/reports exist; 248 employees exceeds Enterprise cap and “live” freshness is unverified. | Use coherent demo data, add “updated as of” behavior if available, and replace unverified “live” with “current workforce overview.” | Yes—high-priority actual dashboard. |
| 10 | Settings | Organization/personal settings are present; “switching an area on makes setup available” should be checked against persisted settings and exact configuration behavior. | Replace blanket “run everywhere” claim with specific settings and permissions. Verify the advertised toggles before explaining them. | Yes—capture actual settings tabs/sections only. |
| 11 | Configuration catalogue | Claims 17 switchable areas; count/coverage was not confirmed in live UI and not all listed items necessarily correspond to independent toggles. | Reconcile the list against actual settings API/UI; label menu links vs. persisted configuration areas correctly. | Optional—actual catalogue only after count verified. |
| 12 | HR Manager intro | Workspace and module overview broadly match role-oriented frontend navigation; illustrated figures are fictional. | Keep after role permissions and Enterprise-only links are reconciled. | Yes—real HR workspace. |
| 13 | Employees | Directory and CSV import are backed by API routes; CSV endpoint supports preview/template/execute and has a 5 MB upload limit. | Keep the CSV import demonstration, but validate a sample file, duplicate handling, capacity limits, and onboarding invitations in staging. Remove all personal-looking demo emails. | Yes—directory + preview/import result, with synthetic records. |
| 14 | Attendance | Photo is required for both plans; GPS required for Enterprise. It is not face or geofence verification. Browser camera/GPS permissions need deployment testing. | Rewrite as “photo evidence; GPS coordinates required on Enterprise.” Remove “discourages proxy attendance” unless the threat model has been validated. Explain consent/accuracy and limitations. | Yes—HR overview and employee capture flow; only after device permission check. |
| 15 | Leave | Basic application, balance and approval flows exist. Some advanced leave capability is Enterprise-configured. | Keep core workflow; label policy differences accurately and show one request’s submit → approve/reject → balance update. | Yes—real pending request and approval outcome. |
| 16 | Payroll | Salary structures, components, assignment and period lifecycle exist. Guide does not state whether statutory compliance or payment is included, but broader “payroll” can imply it. | Specify “salary calculation and payslip workflow”; name supported deductions only after validation. Explicitly say statutory filing/payment scope if absent. | Yes—one sanitized draft-to-finalized period with a real payslip. |
| 17 | Recruitment | Pipeline, interviews, feedback and offers are implemented; employee linking is explicit, not proven automatic. | Keep, but replace “no re-keying” and automatic end-to-end implication with the actual offer-to-employee review/link step. Confirm public job application and consent. | Yes—real pipeline and offer/handoff. |
| 18 | Vendors | Enterprise vendor register is present; not full procurement. | Rename/describe as “Vendor directory and status tracking.” Remove implication of procurement, purchase orders or invoice management. | Yes—basic register if this Enterprise screen is real and populated with synthetic data. |
| 19 | Documents | Requirements, review and completion exist; Professional document access is restricted. “Full files” across both plans is inaccurate. | Add Professional’s two types/two-file cap and Enterprise advanced document scope. Mention expiry/versioning only after live UI confirmation. | Yes—Enterprise reviewer screen; separate Professional entitlement view. |
| 20 | Employee workspace intro | Self-service modules exist; recruitment workspace exclusion is plausible. | Keep with clear qualification that self-service pages depend on role, plan and permissions; do not claim “every team member” until employee accounts are provisioned. | Yes—actual employee workspace. |
| 21 | Employee dashboard | 5,890 present days in a 90-day period is impossible. Some counts/units are not credible. | Recalculate examples from real demo data. Show definitions/time period for hours and attendance rate; remove impossible totals. | Yes—real self-service dashboard, sanitized. |
| 22 | Profile & personal settings | Employee profile editing and read-only employment details are supported; a profile photo URL is not the same as upload. | Clarify exactly which attributes employees can edit, and distinguish URL field from photo upload if that is the current UI. | Optional—real profile plus settings. |
| 23 | Attendance & leave | Repeats GPS capture as a general employee workflow, conflicting with Professional entitlement. | Label image capture both plans and GPS Enterprise only. Show employee’s own history; don’t offer correction to employees unless permissions actually allow it. | Yes—one plan-specific employee flow. |
| 24 | Payslips & reports | Employee payroll records and personal reporting exist; payslip detail level is plan-configured. | Mark detailed payslip scope by plan and distinguish reports from tax forms/statutory statements not verified. | Yes—employee payslip after finalization; avoid real compensation. |
| 25 | My documents | Professional page shows many document types despite backend limiting Professional to Aadhaar/Resume and two uploads per employee. | Split the example by plan or make this explicitly Enterprise. Keep default 5 MB storage limit only after confirming deployed `DOCUMENT_MAX_FILE_SIZE_MB`; use synthetic files. | Yes—Professional and Enterprise views if materially different. |
| 26 | Add-on intro | Describes three modules as add-ons and AI as Enterprise; current configuration treats the modules as Enterprise entitlements. Standalone add-on commerce not verified. | State “Enterprise capabilities” unless a separate add-on catalog and order flow are confirmed. | Optional—plan-specific workspace. |
| 27 | Asset Management | Basic inventory, assignment, issue/return requests and management resolution are implemented. | Keep as an asset register/workflow, not full IT asset or procurement management. Validate role-specific employee requests and return lifecycle. | Yes—manager assignment and employee request/history. |
| 28 | Employee Helpdesk | Ticket workflow/history exists. Attachment UI/storage supports PDF/JPEG/PNG and uses encrypted storage when its required key is configured; deployed limit/configuration needs verification. | Retain secure-ticket benefit with precise wording: encryption/configuration requirement, file types and deployment limit. Verify attachments and internal comments. | Yes—ticket list/detail with fictional employee and sensitive data hidden. |
| 29 | Training & Development | Program/catalogue, assignment, employee status and completion review exist; it is not a full course LMS. | Call it “Training program tracking” unless course content/player, assessments and certificates are added. | Yes—actual program list/enrollment state, not a fake course player. |
| 30 | AI assistant | API/controller/provider exist but orchestration file is conflicted and provider needs environment configuration. Assistant scope, actions, and live answers are not verified. | Pause client claims/demos until compile and live role-scoped test. Then disclose data scope and whether actions are read-only or require confirmation. | Not now. Future capture only after build, provider, privacy and authorization tests. |
| 31 | Hire-to-payslip | Some handoffs exist: unpaid leave/attendance deductions feed payroll; accepted offer can be linked to employee. No complete automatic end-to-end orchestration was verified. | Turn into a “supported workflow with human steps” swimlane; label manual review/link/invitation/asset/training actions. | Yes—real flow sequence, not a composite mock screen. |
| 32 | 20-minute demo | Useful sales order; depends on live accounts, sample records, provider and plan state. | Make the demo plan conditional: replace AI segment until verified; include a no-AI fallback. Test every login and workflow beforehand. | No, except use real screen captures at steps. |
| 33 | Channel partner guide | Repeats ₹79 Enterprise user price and overbroad feature claims; target verticals are positioning hypotheses, not validated references. | Correct the fee and billing definition, provide do/don’t claims, escalation path for compliance/security questions, and a current approved feature sheet. | No. |
| 34 | Contact / closing | Contact numbers, website, legal entity and geographies are not verified by code. | Have MYR verify contact details, trading/legal entity, supported regions/currencies, tax wording and quotation process. | Optional brand closing only. |

## 7. Screenshot recommendations by exact PDF page

All current guide images are marked “Illustrative sample data shown on screens.” Therefore **none is verified as a current-app screenshot**. Recommended captures below should only be made in a clean demo/staging tenant with fictional records and a live acceptance test. “Ready” means source routes/workflows are present; it does not mean this audit visually verified the running screen.

| PDF page | Feature / exact route | Role | What to capture / demo scenario | Customer value | Screenshot readiness |
|---:|---|---|---|---|---|
| 1, 9 | Dashboard — `/dashboard` | Organization Admin or HR Manager | Current workforce cards, date/dept filter, attendance/leave chart using a tenant within its plan limit. | Opens with visible operational value; replaces the guide’s impossible 248-employee illustration. | **Route-backed; capture after live data/metric check.** |
| 13 | Employee directory / CSV — `/employees` | HR Manager or Organization Admin with employee-create permission | Directory, CSV template/preview, validation summary, then imported synthetic employee. | Shows a tangible onboarding/migration workflow, not just a list. | **Backend-backed; verify duplicate/capacity handling and import in staging.** |
| 14, 23 | Attendance overview/punch — `/attendance` | HR Manager for overview; Employee for own punch | A clean shift/status view; separately demonstrate photo capture, and Enterprise GPS prompt if entitled. | Addresses timekeeping accountability while accurately explaining evidence boundaries. | **Conditional. Confirm browser permissions; do not imply face matching/geofence.** |
| 15 | Leave — `/leave` (approval: `/leave/approvals`) | Employee for request; HR Manager/Admin for approval | Submit fictional leave request, approve/reject as authorized HR, show resulting status/balance. | Demonstrates a complete, easy-to-understand loop. | **Source-backed; live balance and approval test required.** |
| 16, 24 | Payroll / payslip — `/payroll` | HR Manager/Admin; Employee for own payslip | One synthetic salary structure, calculated period, review/finalize, employee payslip. | Demonstrates actual payroll lifecycle and self-service. | **Source-backed; label as salary calculation, not statutory filing/payment.** |
| 17 | Recruitment pipeline — `/recruitment` | HR Manager/Admin with recruitment permissions | Opening → candidate → application stage → interview/feedback → offer; show manual offer-to-employee link. | Makes hiring workflow and handoff legible. | **Source-backed; use only fictional candidates and validate link flow.** |
| 18 | Vendor register — `/vendors` | HR Manager/Admin with `vendors.view` | Search/filter and one fictional agency/vendor status; avoid procurement imagery. | Shows supplier contact organization for the use case actually implemented. | **Enterprise route-backed; verify tenant entitlement.** |
| 19, 25 | Documents — `/documents`; employee file `/documents/employees/[employeeId]` | HR Manager/Admin; Employee for self upload | Enterprise review/requirements; separate Professional view showing only permitted types and quota. | Demonstrates review, completion and audit trail without overselling plan coverage. | **Source-backed; storage-key, file-type, size and plan checks required.** |
| 21, 22 | Employee dashboard/profile — `/employee/dashboard`, `/employee/profile` | Employee | Personal attendance/leave summary and editable personal vs HR-owned employment fields. | Proves employee self-service and clarifies who controls data. | **Route-backed; verify values, permissions and mobile layout.** |
| 27 | Asset register/requests — `/assets` | HR Manager/Admin; Employee self-service state | Register/assign one laptop; employee submits issue or return; HR resolves it. | Shows issue/return workflow rather than generic equipment inventory. | **Source-backed; verify request-state transition in Enterprise demo.** |
| 28 | Helpdesk — `/helpdesk` | Employee and HR Manager/Admin | Create fictional ticket, reply/assign/resolve, show history; use a test attachment. | Makes employee support concrete and demonstrates traceability. | **Source-backed; confirm encrypted storage config and actual upload cap.** |
| 29 | Training — `/training` | HR Manager/Admin and Employee | Publish a program, assign to employee, employee requests completion, HR reviews. | Shows training assignment and completion accountability. | **Source-backed as program tracking; not ready to imply a course player/LMS.** |
| 30 | AI assistant — `/dashboard` with assistant UI; API `POST /ai/chat` | Enterprise employee or authorized HR/Admin | One role-appropriate question with source/freshness and, if enabled, explicit confirmation before an action. | Can demonstrate trusted self-service only after implementation is buildable and configured. | **Not ready: unresolved conflict/provider configuration/live permissions.** |
| 10–11 | Settings and configuration — `/settings`, `/settings/roles` | Organization Admin; role manager permission as configured | Organization settings and a least-privilege role/permission example. | Establishes administrative control and governance. | **API/UI evidence exists; verify the exact 17-area count and role edit flow.** |
| 6, 7 | Plan/subscription — `/subscription` | Organization Admin with subscription permissions | Active plan, caps, usage, current interval and accurate billing example from live catalog. | Resolves buyer questions without relying on a static price mockup. | **Not ready until live catalog, seat formula and quotation are confirmed.** |

### Capture hygiene

- Use a dedicated demo tenant populated only with invented people and data. Do not reuse a real client or employee dataset.
- Ensure visible employee, candidate, vendor, support, payroll, document, contact, and account details are fictional. Avoid email addresses that look deliverable.
- Use a plan-consistent employee/user count; verify dashboard totals and date-window arithmetic before capture.
- Do not show credentials, tokens, browser autofill, provider keys, internal admin URLs, production data, or screenshots of a broken/empty state.
- Capture through the real web app only. A design mockup for a proposed feature must be explicitly labelled “future concept” and kept out of the evidence gallery.

## 8. Commercial positioning and recommended guide structure

### Recommended positioning

Lead with **“one practical HR workspace for employee records, attendance, leave, hiring and payroll workflows, with employee self-service and optional Enterprise operations.”** Describe what is connected today; do not claim a unified automated lifecycle, a mobile app, statutory-compliant payroll, fraud-proof attendance, or universal live analytics without evidence.

Position Professional around reliable daily operations for a small team. Position Enterprise around the actual additional configured modules and controls: GPS attendance, advanced documents/leave/payslip details, vendor register, advanced reports, assets, helpdesk, training and AI (AI only after verified). Avoid “complete feature set” until every listed capability is verified and its limits are stated.

### Suggested future guide order

1. Executive overview and ideal customer fit (avoid unverified vertical success claims).
2. A short “what is included today” capability summary.
3. Professional vs Enterprise comparison with verified limits, billable-user formula, annual/monthly price and quotation caveat.
4. Core HR walkthrough: employee records/import, attendance, leave, payroll.
5. Hiring, documents and reporting workflows; identify manual handoffs.
6. Employee self-service: own profile, attendance, leave, payslip and documents.
7. Enterprise differentiators and exact boundaries: GPS (not geofence), advanced docs, analytics, vendors, assets, helpdesk, training, AI (only after release verification).
8. Roles, permissions, subscription control, data storage and security statements that have been approved.
9. A 15–20 minute demo playbook based on real routes and a tested tenant.
10. Clear implementation/onboarding next steps, support contacts, scope/region and final quotation disclaimer.

### Messaging do/don’t

| Avoid until verified | Prefer accurate phrasing |
|---|---|
| “No spreadsheets in between” | “Centralizes the supported HR workflows; some handoffs still require HR review/action.” |
| “Live workforce analytics” | “Current workforce dashboard with date and department filters” (unless freshness SLA is proven). |
| “Photo and location verification prevents proxy attendance” | “Photo evidence is required; Enterprise can require GPS coordinates. This is not face matching or geofencing.” |
| “Full payroll compliance” | “Salary structures, configurable components, unpaid-day calculations and a payroll approval lifecycle.” |
| “Complete vendor management” | “Vendor directory with status, category, contacts and rating.” |
| “Training courses/LMS” | “Training program catalogue, assignment, progress and completion review.” |
| “AI HR chatbot is ready for all employees” | No client claim until build/provider/privacy/role tests pass; then describe supported categories and limits. |
| “Additional seats only cost ₹X” | Quote the confirmed formula and included capacity; specify the exact billable user population and interval. |

## 9. UI/UX and product presentation opportunities

These are audit recommendations, not claims that a live visual inspection was completed.

1. **Consistency:** Use the same feature names in sidebar, plan cards, matrix, in-app labels and guide. In particular distinguish “Documents” from “Advanced documents,” “AI reporting” from “AI actions,” and vendor register from procurement.
2. **Progressive explanation:** Add in-app plan badges/tooltips for GPS, advanced documents, detailed payslips and Enterprise modules, with a transparent upgrade action that does not obscure employee workflows.
3. **User context:** Each sensitive screen should make “my data” vs “organization data” and HR-owned vs employee-editable values obvious.
4. **Permission affordances:** Show why a page/action is unavailable and which role/plan setting governs it; never rely on sidebar hiding alone.
5. **Mobile attendance:** Provide clear browser permission prompts, explain why photo/GPS is required, show location accuracy/time, and handle denied permission gracefully. Validate final `Permissions-Policy` on the web page origin.
6. **Analytics trust:** Provide filter chips, applied-period labels, metric definitions, empty states and “as of” timestamps. Avoid unqualified “live.”
7. **Payroll clarity:** Separate setup, calculation, review, approval, finalization and payment/export status. Make unsupported statutory calculations visibly out of scope.
8. **AI trust:** Display data sources/freshness, scope and confirmation step; provide an understandable “no data available” answer and a no-AI alternative.
9. **Demo data:** Ship an approved fixture and resettable staging tenant (only if later authorized), with synthetic contacts and arithmetic-consistent records. Mark illustrative mockups as such and avoid mixing mock numbers with real product screenshots.
10. **Accessibility/readability:** Validate keyboard navigation, contrast, smaller-screen layouts, tables, loading/error states and clear empty states in the live application before screenshots.

## 10. Prioritized roadmap, risks and next steps

| Priority | Work item | Why / acceptance evidence |
|---|---|---|
| **P0** | Confirm live Professional/Enterprise catalog, ₹49/₹59 vs quoted values, yearly prices, taxes, employee/user caps, and billable membership formula. | Signed-off price sheet plus checkout/subscription page values agree for a test tenant. Resolve legacy subscription snapshot behavior. |
| **P0** | Correct plan matrix for modules, Professional document cap/types, attendance photo/GPS, and Enterprise flags. | Each row maps to a backend entitlement and at least one role/plan acceptance test. |
| **P0** | Resolve the AI service conflict in the release branch and establish provider/config/permission/privacy test coverage before any AI sales claim. | Clean API build; no conflict markers; live provider test returns scoped, current answers; denied roles/plan fail closed; action confirmation is verified. |
| **P0** | Replace impossible figures and all illustrative product UI intended as proof. | Every screenshot is a real sanitized capture; totals match, dates are coherent, and data obeys selected plan limits. |
| **P1** | Verify exact settings catalogue count, role permissions, document encryption config/upload limits, attendance web permissions, and add-on sales model. | Acceptance checklist and approved written definitions; distinguish features included in Enterprise from separately sold products. |
| **P1** | Update descriptions for payroll scope, vendor scope, training scope, recruitment handoff and dashboard freshness. | Guide wording is bounded by verified workflows; unsupported statutory, procurement, LMS, automatic handoff, or real-time claims removed. |
| **P1** | Run end-to-end acceptance in a non-production fictional tenant for the screenshot/demo flows. | Successful role-specific route tests for employee, HR, org admin and platform admin; no production/private data. |
| **P2** | Rebuild guide hierarchy and visual system around customer problems, concise plan value, real screenshots, and a tested demo. | Prospect review can locate plan fit, onboarding, core workflows, limits and next steps quickly. |
| **P2** | Validate target segments and objections with customer interviews before emphasizing industry-specific claims. | Documented interviews and prioritized evidence, not assumptions from competitor marketing. |
| **P3** | Explore engagement/performance, enhanced scheduling, native mobile, integrations, lifecycle automation and richer analytics as discovery-backed roadmap items. | Product discovery, security/privacy review, implementation sizing and plan economics approved before development. |

### Risks and dependencies

- **Commercial source of truth:** Migration configuration may not equal active production values; plan snapshots may preserve historical pricing until renewal.
- **Checkout arithmetic:** Membership-counting rules can surprise customers if marketing says “additional users.” Clarify active/inactive membership, admin/HR accounts, trial users, over-cap behavior and renewal semantics.
- **AI safety and reliability:** The current checkout has unresolved conflict markers; the provider is external and env-configured. Do not claim it is operational or use real payroll/employee data in a demo before privacy/security acceptance.
- **Sensitive files:** Document storage requires an encryption key. Verify key management, backup/restore and retention in the deployed storage environment; never put key material in this guide.
- **Attendance privacy and device behavior:** Image/GPS capture requires user-facing consent, permission, and precise policy language; location accuracy is not proof of physical presence.
- **Payroll/legal scope:** Statutory obligations vary by location and establishment. Obtain qualified payroll/legal review before adding compliance claims.
- **Dirty/unmerged working tree:** Existing changes are preserved. The report reflects this checkout and should be rechecked against the clean release branch.
- **Marketing evidence:** Competitor pages are vendor marketing and not customer research. Avoid copying competitor claims or quantified outcomes.

### Recommended next steps

1. Product/commercial owner confirms live plan values, caps, add-on packaging and billing formula.
2. Engineering resolves the current AI conflict independently and provides a clean release candidate for verification.
3. Product/QA runs role-and-plan acceptance tests for the screens and workflows listed above in a fictional tenant.
4. Legal/security/payroll owners approve attendance, file encryption, AI privacy and payroll scope wording.
5. Update the guide and screenshots only after steps 1–4; retain an internal trace from every claim to its route/API/entitlement.

## Features Recommended for Future Implementation — Not Currently Verified in the Product

The following are **proposals**, not existing product claims. Some overlap with partial foundations in the current repository.

| Proposed feature | Customer value / target | Suggested behavior | Packaging idea | Complexity / impact | Dependencies and risks | Status/type |
|---|---|---|---|---|---|---|
| Employee onboarding/offboarding checklists | Fewer missed tasks for HR, managers and new hires | Reusable lifecycle templates, owners, deadlines, reminders, approvals, evidence and employee timeline | Core templates Professional; cross-team automation Enterprise | Medium / High | Employee lifecycle model, notifications, access revocation, retention and audit | **Not verified; new capability** |
| Workflow automation builder | Reduce repeated approvals and follow-up for HR teams | Rule-triggered tasks/approvals based on status, dates, department and plan-safe permissions | Enterprise | High / High | Safe rule execution, versioning, retries, audit, access controls | **Not verified; new capability** |
| India statutory payroll and filing support | Improve payroll trust for Indian employers | Versioned and reviewable statutory rules, declarations, validation, reconciliation and export; separately scope filing/payment | Professional baseline only after legal scope; advanced controls Enterprise | High / High | Payroll/legal expertise, jurisdiction/state coverage, frequent updates and liability | **Not verified; new capability** |
| E-signatures and document generation | Reduce manual offer/contract circulation | Approved templates, merge fields, consent, signature provider integration and versioned signed copies | Enterprise or separately approved service | Medium–High / High | E-sign provider, jurisdiction, consent and audit requirements | **Not verified; new capability** |
| Course content, assessment and certificates | Progress beyond program assignment tracking | Lessons/resources, completion criteria, quiz/assessment and certificate record | Enterprise or Training add-on only after product design | Medium–High / Medium | Content ownership, accessibility, storage and certificate integrity | **Not verified; training enhancement** |
| Engagement/pulse feedback and performance reviews | Give SMEs a lightweight structured feedback loop | Optional surveys, goals/check-ins, review cycles and manager/employee history | Enterprise after customer validation | Medium / Medium–High | Privacy, anonymity guarantees, fairness and employee trust | **Not verified; new capability** |
| Integrations/API/webhooks | Reduce duplicate entry with accounting, identity and communication tools | Versioned API, scoped tokens, signed webhooks, idempotency, logs and health/retry UX | Basic exports Professional; managed integrations Enterprise | High / High | Security, support, partner agreements and data reconciliation | **Not verified; new platform capability** |
| Mobile-first / native employee access | Improve self-service for frontline and distributed teams | First validate responsive web; then consider native app, notifications and offline-safe drafts | Basic responsive access both plans | Medium–High / High | Device coverage, app support, camera/GPS privacy, shared-device security | **Native app not verified; improvement/new layer** |
| Explainable HR analytics | Faster, safer decision support | Metric definitions, freshness, saved filters, period comparison and permission-scoped drill-down | Standard reports Professional; advanced analytics Enterprise | Medium / High | Data quality, metric governance, permission tests and performance | **Advanced scope partly present; enhancement** |
| AI assistance with sources and safe actions | Faster answers with trust and clear human control | Show source/freshness, restrict sensitive content, test prompt safety and require explicit confirmation for writes | Start Enterprise, read-only; separately approve actions | Medium–High / High | Current source conflict, provider, privacy, role scoping, monitoring and cost | **AI route/provider present but not verified operationally** |

