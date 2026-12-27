# P1 organization role and permission matrix

This matrix documents the application access boundary used by the P1 remediation. API guards, tenant scoping, ownership checks, and service role checks remain authoritative. Navigation visibility is only a convenience.

| Capability | Organization Admin | HR Manager | Employee |
|---|---|---|---|
| Organization employee, department, attendance, leave, and settings administration | Allowed where the route permission is granted | Allowed for HR permissions; organization wide settings remain permission scoped | Denied; self-service endpoints only |
| Payroll calculation and preparation | Allowed with payroll permissions | Allowed with payroll preparation permissions | Own payslips and tax declaration only |
| Payroll approval, finalization, payment, reversals, and adjustment decisions | Allowed with the specific financial permission | Denied by controller role metadata and service checks | Denied |
| Private employee bank, tax, and statutory details | Allowed with payroll view permission | Denied by service authorization | Own tax declaration only; cannot read other employees |
| Subscription view | Allowed with subscriptions.view | Allowed with subscriptions.view | Denied |
| Subscription checkout, renewals, user add-ons, and billing changes | Allowed with subscriptions.billing.manage | Denied | Denied |
| Employee settings route and navigation | Allowed according to settings permissions | Allowed according to settings permissions | Denied; no Settings link is rendered |

Cross-tenant reads and writes must resolve the requested record under the authenticated `organizationId`; employee self-service additionally binds the employee profile to the authenticated user. Session expiry is handled by the shared API client refresh/clear flow and does not widen permissions.

Evidence: payroll financial controller tests assert HR denial even with a permission grant; employee route tests deny direct settings paths; payroll service checks protect private employee details. Live role and tenant verification remains pending because the available Render services are Production-labelled and no isolated staging accounts were verified.
