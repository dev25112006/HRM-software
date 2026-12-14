# PayU subscription billing configuration

People Pilot uses PayU India Hosted Checkout for organization subscription checkout, Enterprise renewal, and additional-user purchases. Plan prices, seat limits, and per-user charges are loaded from the existing subscription catalog and entitlement snapshots; the browser never supplies an authoritative price.

## Canonical environment names

Use the existing names below in the API's repository-root `.env` (or deployment secret manager). The names in parentheses are equivalent names from some setup notes; the application does not currently read those aliases.

| Purpose | Canonical name | Prompt alias / note |
| --- | --- | --- |
| Enable hosted checkout | `PAYMENT_PROVIDER_MODE=payu` | `PAYU_MODE` is not read |
| Test or live endpoint family | `PAYU_ENV=test` or `production` | |
| Merchant key | `PAYU_MERCHANT_KEY` | server only |
| Merchant salt | `PAYU_MERCHANT_SALT` | `PAYU_SALT` is not read; server only, never expose to the browser |
| Hosted checkout URL | `PAYU_PAYMENT_URL` | Optional; defaults to the official endpoint for `PAYU_ENV` |
| Verify Payment URL | `PAYU_VERIFY_PAYMENT_URL` | `PAYU_VERIFY_URL` is not read; optional, defaults to the official endpoint for `PAYU_ENV` |
| Success callback | `PAYU_SUCCESS_URL` | Public API URL ending in `/api/v1/payments/payu/return` |
| Failure callback | `PAYU_FAILURE_URL` | Public API URL ending in `/api/v1/payments/payu/return` |
| Optional webhook URL | `PAYU_WEBHOOK_URL` | Public API URL ending in `/api/v1/webhooks/payu`; configure it in PayU only if using Hosted Checkout notifications |
| App/result origin | `PUBLIC_APP_URL` | `APP_PUBLIC_URL` is not read; set to the frontend origin so the server can redirect to the result page |
| Frontend build origin | `NEXT_PUBLIC_URL` | The web app does not consume `FRONTEND_URL` as its canonical build-time origin |

The root `.env.example`, `.env.staging.example`, and `.env.production.example` contain the canonical settings without real merchant credentials. Keep test keys and salt in local server configuration only. For production, set `PAYU_ENV=production`, `PAYMENT_PROVIDER_MODE=payu`, and HTTPS callback/app URLs; production environment validation rejects test PayU endpoints.

## Hosted checkout lifecycle

Organization admins and HR managers with `subscriptions.billing.manage` use the authenticated `/subscriptions/checkout` or `/subscriptions/add-on-users/checkout` APIs. The API scopes the operation to the authenticated organization, reads the current catalog/entitlements, stores a pending order and payment, creates a unique transaction ID, and signs the Hosted Checkout form with SHA-512. Renewal and add-on purchases are not applied on a browser redirect alone.

The callback validates PayU's reverse response hash and reconciles the transaction through PayU's Verify Payment API. Only a verified captured payment updates the subscription or additional-user entitlement, payment history, subscription event, and audit record in a database transaction. Pending, failed, cancelled, invalid, duplicate, mismatched, or unverified responses do not grant capacity. The callback endpoint must be publicly reachable by PayU for an end-to-end sandbox test; `localhost` cannot receive PayU server callbacks.

The project does not use the separate PayU Payment Links client-secret webhook scheme. The Hosted Checkout return handler uses the merchant-salt response hash; the optional `/api/v1/webhooks/payu` route expects that Hosted Checkout response format.

## Local setup status

The existing repository-root `.env` has PayU test environment and callback-related settings, but PayU is not enabled and merchant credentials are absent. Before sandbox testing, configure `PAYMENT_PROVIDER_MODE=payu`, `PAYU_MERCHANT_KEY`, `PAYU_MERCHANT_SALT`, and `PUBLIC_APP_URL`. Keep `PAYU_ENV=test`. `PAYU_PAYMENT_URL` and `PAYU_VERIFY_PAYMENT_URL` may use the official test defaults; ensure both callback URLs point to a reachable public HTTPS API when exercising PayU's real callback. No payment is simulated by this integration.
