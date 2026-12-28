# Attendance and leave reconciliation

## Shared day classification

`AttendanceReconciliationEngine` runs the same deterministic day classifier for the HR attendance summary and payroll calculation. Its input contains the employee's employment dates, the applicable work schedule, active holiday records, approved leave, and the attendance source row. Pending, rejected, and cancelled leave applications are not attendance leave.

For each employee and date, the classifier applies these rules:

1. Dates before hire or after exit are outside the employee's eligible range.
2. The attendance record's shift schedule takes precedence, followed by the effective employee or department shift assignment, then configured organization workdays (`attendancePolicy.workdays`, with the legacy `settings.workingDays` value still read where present).
3. A policy-counted approved leave is classified as leave, including on a holiday or weekly-off date when the recorded leave policy counts that date. Overlapping approved leave is a reconciliation error.
4. An active holiday or a date outside the selected work schedule is otherwise not a scheduled workday. A missing applicable schedule is `INCOMPLETE`; it never becomes an absence.
5. Future dates without policy-counted approved leave are projected and do not count as missing punches.
6. On other scheduled dates, a missing attendance row is absent. Missing punches, invalid punch order, invalid breaks, negative late minutes, or contradictory status and punches are incomplete and are not converted to a payroll deduction.
7. Valid attendance is reported as present, late, half-day, or early departure using the recorded status and punch evidence. The configured `payrollAttendanceDeduction` controls absence and half-day proration. `lateAffectsPayroll` can flag late arrivals for payroll review, but it does not invent a salary deduction. Early departures remain visible in the source breakdown and do not directly change pay.

Attendance source rows carry their record ID, source, shift, correction reason, and correcting user into HR and payroll breakdowns. A record created for approved leave is not treated as a second absence. Payroll keys attendance, unpaid leave, and holiday deductions by date and applies at most one day-level deduction for that date.

## Leave balance formula

The confirmed available balance is:

```text
available = entitlement + accrued + valid carry-forward + adjustments + opening balance
            - (used - carry-forward already represented in used)
requestable = available - pending reservations
```

Pending requests reserve capacity, so they reduce requestable days but do not reduce the displayed confirmed available balance. Only an approved request moves days from pending to used. Rejection or cancellation releases its pending reservation. Cancelling approved leave restores only the recorded original consumption allocations and carry-forward lot; missing or inconsistent historical allocations block the operation for reconciliation.

Carry-forward availability comes from unexpired lots and any legacy balance fields. Expired lots are excluded. Accrual is calculated from the linked, effective leave-policy version and employee dates. Ledger and consumption IDs are returned with the balance diagnostic; differences between the stored cache and calculated sources are reported instead of silently rewritten.

Leave-day counts use the application's recorded policy version, including its configured weekend, weekly-off, holiday, and partial-day settings. Payroll recomputes that count and blocks if it does not match the approved application's recorded days.

## Payroll cutoff and corrections

Payroll calculation uses a serializable database transaction and stores a source-level attendance/leave breakdown with its cutoff date in each payroll record. Calculation cannot proceed through missing or inconsistent scheduled attendance. A finalized period cannot be recalculated; subsequent attendance corrections do not mutate the finalized payroll snapshot. The existing payroll adjustment request and approval flow is the correction path after finalization.

Recalculating a draft or calculated, unfinalized period takes a row lock on the payroll period and replaces its records in the same transaction. Concurrent attendance or leave writes either precede the payroll snapshot or cause the serializable transaction to fail; the caller must refresh and calculate again.

HR can inspect read-only attendance findings at `GET /attendance/admin/reconciliation?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD`. The report includes source record references, day calculations where they can be safely derived, mismatches, and affected employee profile IDs. It does not repair data or change payroll.

## Organization setup still required

No company schedule or statutory/business rule is inferred by this engine. Before payroll calculation, an organization must configure its actual workdays or applicable shifts. HR must also configure and maintain its leave-policy versions, active holiday calendar, opening balances, accrual settings, carry-forward and expiry policy, and authorized adjustments. The code does not reconstruct missing historical ledger evidence.

The organization must separately decide whether late arrival or early departure should cause a direct salary deduction, including thresholds, rounding, and any grace rules. The current late setting only flags review, and the direct deduction mechanism is not configured. Until that business rule is represented in the application, these events remain reportable and do not change payroll. Existing attendance and leave permissions continue to control visibility and correction actions.
