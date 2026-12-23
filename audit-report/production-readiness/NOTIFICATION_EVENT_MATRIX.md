# Notification event and delivery matrix

This matrix describes repository behavior. It does not claim provider acceptance or inbox delivery unless a staging run records that evidence. Email notifications are persisted to `EmailNotification`, claimed by the queue worker, and retain delivery attempts/status. In-app notifications are tenant- and recipient-scoped in the database and emitted over the authenticated notifications gateway.

| Event | Email behavior and preference | In-app behavior | Failure visibility / verification |
|---|---|---|---|
| Account invitation, activation, password reset and reset confirmation | Account access workflow; reset email is governed by security workflow and is not disabled by organization marketing preferences. Invitations/activation use `accountAccess`. | Membership block/unblock events create recipient-scoped `ACCOUNT_BLOCK` / `ACCOUNT_UNBLOCK` notifications. Password reset has no in-app notice. | Queue status and delivery attempts are available through email management. Provider acceptance/delivery and recipient inbox are not verified in this report. |
| Employee welcome | `employee_welcome`; organization preference `employeeWelcome` applies. | No corresponding in-app event was found in the reviewed employee creation path. | Queue status/attempts and provider failure diagnostics exist; staging delivery is unverified. |
| Recruitment interview scheduled, rescheduled or cancelled | `interview_invitation`, `interview_rescheduled`, `interview_cancelled`; organization preference `interviewNotifications` applies. | No corresponding interview in-app notification was found in the reviewed scheduling path. | Queue status/attempts exist; staging delivery is unverified. |
| Payroll finalized / payslip available | `payslip_available`; organization preference `payslipNotifications` applies. | `PAYSLIP_AVAILABLE` is persisted for each employee and sent via the authenticated gateway. | Finalization records actor/time; email queue status/attempts are available. Delivery/inbox is unverified. |
| Leave approved or rejected | No email enqueue was found in the reviewed approval paths. | `LEAVE_APPROVED` / `LEAVE_REJECTED` notifications are persisted and emitted to the applicant. | In-app persistence/gateway tests exist. No email promise is made in Settings. |
| Late attendance | No email enqueue was found in the reviewed attendance path. | `ATTENDANCE_LATE` is persisted and emitted to configured recipients. | In-app behavior is covered by service tests; no email promise is made in Settings. |
| Announcement, birthday, helpdesk, policy and lifecycle reminders | Policy reminders may enqueue `policy_assignment`; other reviewed event paths do not establish email delivery for every event. | Engagement, helpdesk, policy and lifecycle service paths create in-app notifications. | Event-by-event provider delivery needs staging evidence; Push and SMS are explicitly unavailable in Settings. |

## Security and readiness notes

- Organization email preferences are read at enqueue time. A disabled preference returns without queuing the matching optional email. Password reset and confirmation are intentionally exempt from that preference.
- Queue retry/status is application-level. The email provider webhook must be configured with `BREVO_WEBHOOK_BEARER_TOKEN` for Brevo delivery-state callbacks; absence of this variable blocks webhook status updates, not initial SMTP/API submission.
- MFA is marked unavailable in the settings UI. No launch requirement for MFA is present in the master checklist; this matrix does not imply MFA is implemented.
- Existing unit coverage is in `apps/api/src/email/email.service.spec.ts`, `apps/api/src/notifications/notifications.service.spec.ts`, and the relevant module service specs. Live provider acceptance, webhook delivery, inbox receipt and role-specific browser workflows remain unverified.
