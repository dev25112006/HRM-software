# Transactional email delivery

All supported transactional mail is rendered and stored by `EmailService` in the encrypted `EmailNotification` outbox. Authentication and account access (activation, reset, confirmation), employee onboarding, leave review, policy assignment, payslip availability, recruitment interviews, Commerce order updates, and platform invitations use the shared service. Templates contain links or a notice to sign in; payroll amounts and leave reasons are not sent in email.

## Provider configuration

Organization mail uses the provider and encrypted credentials configured in that organization's Email Settings. Configure `FILE_STORAGE_ENCRYPTION_KEY` before saving credentials or queuing encrypted messages. The key must be 64 hexadecimal characters and is server-only.

For platform and Commerce messages without tenant transport, configure either:

- `EMAIL_PROVIDER_URL` and `EMAIL_PROVIDER_API_KEY` together for the existing HTTP adapter. The endpoint must be an HTTPS URL in production. It receives a JSON POST with `to`, `subject`, `text`, and `html`, a bearer authorization header, and an `Idempotency-Key` header. A successful 2xx response may include `messageId` or `id` and `x-request-id`.
- `BREVO_API_KEY` and `BREVO_FROM_EMAIL` together, with optional `BREVO_FROM_NAME` and `BREVO_REPLY_TO`, for the platform Brevo adapter. Brevo delivery webhooks require `BREVO_WEBHOOK_BEARER_TOKEN`.

Do not put provider credentials in browser variables or source control. The application validates paired HTTP URL/key settings at startup. No provider credentials or sender identity are supplied by this repository.

## Queue and status behavior

The worker atomically claims queued items, applies four bounded attempts with exponential jittered backoff capped at six hours, and stores a sanitized failure code, provider ID and provider response metadata. Idempotency keys are unique, and provider requests receive the key where supported. Sensitive rendered payloads are encrypted at rest and cleared after provider acceptance.

`PENDING` and `RETRYING` mean waiting for an attempt. `SENT` means the provider accepted the request; it does not prove delivery. Brevo webhooks can advance supported messages to `DELIVERED`, `BOUNCED`, or `COMPLAINED`. Other adapters remain at `SENT` unless they provide a configured status webhook. Permanent or exhausted failures become `FAILED`. Platform flows return `QUEUED` after enqueue and never describe queue acceptance as delivery.

Run the API worker continuously and monitor structured `email.delivery.*` and `email.queue.*` events. Actual delivery depends on valid provider credentials, an authorized sender/domain, DNS authentication, and an available provider endpoint.
