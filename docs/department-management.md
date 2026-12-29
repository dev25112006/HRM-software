# Department limits and archive behavior

Department plan limits apply to active departments. The limit query is scoped to the organization and excludes soft-deleted and inactive rows. Archiving an active department frees an active department slot; it does not delete the department or its employee, attendance, leave, payroll, or other historical references. Archived departments are excluded from employee assignment options and active setup readiness counts.

Reactivating an archived department consumes an active slot and is checked against the same configured plan limit as creation. Enterprise organizations without a configured department cap remain uncapped. The department management response reports the same active-only count used by the limit check.

Department archive preview is a dry-run operation that requires the authenticated organization context and an explicit department ID. It returns tenant-scoped relationship counts and proposes archive-only behavior. It does not mutate data. The archive operation itself is a separate authenticated action. No cleanup is run automatically, and a department is never deleted by the preview or archive workflow.
