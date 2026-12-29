# HRM Software - Deployment Guide

## Target Deployment Platforms

- **Frontend**: Next.js → Vercel
- **Backend**: NestJS → Render
- **Database**: PostgreSQL → Render PostgreSQL

## Environment Configuration

### 1. Environment Variables

Copy `.env.production.example` to `.env` and fill in real values:

```bash
cp .env.production.example .env
```

Required production settings include:
- `DATABASE_URL` - PostgreSQL connection string from the database provider
- `JWT_SECRET` - Generate with `openssl rand -hex 32`
- `FILE_STORAGE_ENCRYPTION_KEY` - Generate a persistent 32-byte hex key with `openssl rand -hex 32`; document and attendance uploads are encrypted and stored in PostgreSQL.
- `CORS_ORIGIN` - Exact frontend origin(s), comma-separated
- `NEXT_PUBLIC_API_BASE_URL` and `PUBLIC_APP_URL` - Public API and frontend origins

The API supports an optional provider-independent email relay via
`EMAIL_PROVIDER_URL` and `EMAIL_PROVIDER_API_KEY`. Password reset and
provisioning welcome email delivery use this relay. Configure and verify a
reachable provider before relying on email-dependent workflows.

### Demo accounts

Demo login is disabled by default. To enable it in a non-production environment, set
`DEMO_MODE_ENABLED=true` and configure the four server-side demo account email
variables: `DEMO_PLATFORM_ADMIN_EMAIL`, `DEMO_ORG_ADMIN_EMAIL`,
`DEMO_HR_MANAGER_EMAIL`, and `DEMO_EMPLOYEE_EMAIL`. Keep all four identities
dedicated to the demo; tenant accounts must belong only to the `hrm-demo`
organization.

Production demo login remains disabled unless both `DEMO_MODE_ENABLED=true` and
`DEMO_MODE_ALLOW_PRODUCTION=true` are explicitly set. Only enable it for an
isolated demo environment with no customer data. Demo passwords are used only by
the local provisioning command and are not needed by the running API.

Provisioning is intentionally restricted to `NODE_ENV=development` and the
local PostgreSQL database named `hrm_dev`. Set four distinct emails and
strong, unique passwords (at least 12 characters) in
`apps/api/.env.demo-accounts.local`, then run this from PowerShell:

```powershell
$env:NODE_ENV='development'; pnpm --filter @hrm/api demo:seed
```

The script is repeatable and creates only missing demo records. It refuses to
overwrite accounts, roles, or the reserved demo organization when their state
does not match the expected mapping. It does not run migrations or modify
customer records.

### 2. PostgreSQL Configuration

For development, use a local PostgreSQL service or a dedicated development
database and set `DATABASE_URL` in `.env`. On macOS with Homebrew PostgreSQL 16,
start the service with `brew services start postgresql@16`.

For production Render PostgreSQL:
- Create a PostgreSQL database on Render
- Update `DATABASE_URL` in `.env` to point to the Render PostgreSQL endpoint
- Run Prisma migrations (see below)

### 3. Prisma Migration Deployment

#### Development (local PostgreSQL):
```bash
pnpm --filter @hrm/api prisma:generate
pnpm db:migrate:dev
```

#### Production (Render):
```bash
# 1. Set the DATABASE_URL environment variable to your Render PostgreSQL connection string
# 2. Run migrations via Render's CLI or Docker
pnpm db:migrate:deploy
pnpm --filter @hrm/api build
```

Run the deployment migration command once per release, before starting or replacing API instances. API instances do not run migrations at startup. The build generates Prisma Client, and deployment artifacts must include `apps/api/prisma/migrations`. Use `GET /health` for process liveness and `GET /health/readiness` for database connectivity plus required commerce schema readiness; readiness returns 503 until both checks pass.

### 4. Frontend (Vercel)

The Next.js app is configured for Vercel:

```bash
# Install dependencies
pnpm install

# Build for production
pnpm build

# Deploy to Vercel
vercel
vercel --prod
```

Vercel will automatically use the `NEXT_PUBLIC_*` environment variables from the dashboard.

For this pnpm monorepo:
- Set the Vercel project Root Directory to `apps/web`.
- Install command: `pnpm install --frozen-lockfile`.
- Build command: `pnpm --filter @hrm/shared build && pnpm --filter @hrm/web build`.
- Set `NEXT_PUBLIC_API_BASE_URL` to the real HTTPS API origin before building; the production build rejects HTTP origins. Placeholder hosts are for local verification only.

### 5. Backend (Render)

The NestJS app targets Render:

```bash
# Install dependencies
pnpm install

# Build the production bundle
pnpm build

# Start the server
node dist/main
```

For this pnpm monorepo:
- Set the Render service root to the repository root.
- Build command: `pnpm install --frozen-lockfile && pnpm --filter @hrm/shared build && pnpm --filter @hrm/api build`.
- Start command: `pnpm --filter @hrm/api start:prod`.
- Health-check path: `/health/readiness`.
- Back up the PostgreSQL database and `FILE_STORAGE_ENCRYPTION_KEY` together. Uploaded documents and attendance evidence are stored as encrypted PostgreSQL blobs.
Render will use the environment variables from the dashboard.

### 6. CORS Configuration

The CORS origin is configured in the `.env` file:
- `CORS_ORIGIN=http://localhost:3000` (development)
- `CORS_ORIGIN=https://your-domain.com` (production)

Update the `API_HOST` and `CORS_ORIGIN` variables based on your deployment setup.

For cookie authentication, deploy the frontend and API on HTTPS origins under
the same registrable domain (for example, `app.example.com` and
`api.example.com`). Configure the exact frontend origin in `CORS_ORIGIN`.
Separate Vercel and Render default hostnames are cross-site and are not a
recommended: the application requires an explicit `AUTH_COOKIE_SAME_SITE` in
production. Use `lax` for same-site custom domains. `none` is only for a
deliberately cross-site topology, always sets `Secure`, and can still be blocked
by browser third-party-cookie policies. Do not switch to `none` just to silence
cookie errors; verify the real production domains in supported browsers first.
Cookies are host-only (no `Domain` attribute), which is appropriate when the API
sets and receives them on its own API hostname.

Production Render API configuration must include:

- `NODE_ENV=production`, `DEPLOYMENT_ENV=staging` or `production`,
  `PAYMENT_PROVIDER_MODE=disabled` or `payu`, and Render's assigned `PORT`.
  Bind with `API_HOST=0.0.0.0`.
- `DATABASE_URL` and a unique `JWT_SECRET` of at least 32 characters.
- `FILE_STORAGE_ENCRYPTION_KEY`: required for encrypted application data in
  every production deployment, including when Cloudinary or R2 is selected.
  Use a stable, unique 64-character hexadecimal key and retain a secure backup.
- `CORS_ORIGIN`: exact comma-separated HTTPS frontend origins; no wildcard or
  path. The API refuses production startup if this is missing or invalid.
- `AUTH_COOKIE_SAME_SITE`: explicitly choose `lax`, `strict`, or `none` after
  confirming the frontend/API site relationship.
- An email transport: either HTTPS `EMAIL_PROVIDER_URL` plus
  `EMAIL_PROVIDER_API_KEY`, or `SMTP_HOST`, `SMTP_PORT`, and `SMTP_FROM_EMAIL`.
  If SMTP authentication is used, configure both `SMTP_USER` and
  `SMTP_PASSWORD`. Email transport is required for production delivery.
- Storage credentials conditional on `STORAGE_PROVIDER`: Cloudinary requires
  `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`;
  R2 requires `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
  `R2_BUCKET_NAME`, and HTTPS `R2_ENDPOINT`.

Configure all credentials through Render's secret environment settings. Never
put their values in this guide or repository. Blank strings count as unset.

Browser requests use HttpOnly cookies with `credentials: include`; the global
OriginGuard validates state-changing requests against the same exact origin
allowlist. A missing Origin/Referer is rejected when auth cookies are present.
Non-browser callers must use a non-cookie authentication mechanism; provider
webhooks use their provider signature validation. This repository does not
currently provide general-purpose service-account credentials for arbitrary
third-party API clients, so do not use cookie login or disable OriginGuard as an
integration workaround.

### 7. Email Provider

Email delivery uses the configured provider-independent HTTP relay. Set
`EMAIL_PROVIDER_URL` and `EMAIL_PROVIDER_API_KEY`, then verify delivery from a
non-production environment. Without these settings, password reset delivery
and other email-dependent workflows are not production-ready.

### 8. Payment Gateway

The application includes a PayU hosted checkout adapter, callback hash
validation, server-side `verify_payment` reconciliation, event deduplication,
and subscription activation after verified payment. Unit tests cover these
paths, but merchant sandbox credentials and an external callback transaction
have not been verified. `PAYMENT_PROVIDER_MODE` must explicitly be `payu` for
subscription checkout; `sandbox` is a signed local demo and `disabled` turns
payments off. Keep payments disabled until the merchant's test environment
passes end-to-end checkout and callback verification. Configure the PayU test
key/salt, API success/failure callback URLs, public app URL, and—if enabled for
the merchant—PayU webhook URL in the API secret store. Never expose the salt
through frontend settings. Recurring mandates, automatic renewal debits,
provider invoices, and refunds are not implemented. PayU SI/Zion recurring
products require account activation; see `PAYU_INTEGRATION_AUDIT.md`.

### 9. Database Backups

Configure provider-managed encrypted backups and point-in-time recovery for the
production PostgreSQL instance. Set retention to at least 35 daily restore
points and retain WAL/PITR for at least 7 days (target RPO: 15 minutes). Add a
separate daily logical backup encrypted with the organization's KMS-managed key
and stored in a private, versioned backup bucket in a separate account. Retain
35 daily and 12 monthly copies. Do not write an unencrypted `pg_dump` to disk
or restore into the live database as a verification step.

Before enabling this configuration, the deployment owner must select the
provider, backup bucket, encryption key, access identities, retention lock, and
alert destination. None of those provider credentials or settings are supplied
by this repository. Restore drills must target a new isolated disposable
database, verify `prisma migrate status` and application readiness, and record
the backup checksum, restore duration, migration state, and health result.
Keep restored HR data private and remove it through the provider's approved
disposal process after the drill.

### 10. Monitoring and Error Logging

The project uses:
- `LOG_LEVEL` environment variable to control verbosity
- Error handling middleware in NestJS
- Sentry or similar error tracking (to be configured)

Add Sentry DSN to `.env`:
```
SENTRY_DSN=https://key@sentry.io/123
```

### 10. CI/CD

#### GitHub Actions (example)

```yaml
name: CI/CD

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: pnpm Actions@v3
      - run: pnpm install --frozen-lockfile
      - run: pnpm test

  build:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: pnpm Actions@v3
      - run: pnpm install --frozen-lockfile
      - run: pnpm build

  deploy:
    needs: build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - run: vercel --prod --token $VERCEL_TOKEN
```

### 11. Domain Configuration

Update the following after domain setup:
- `NEXT_PUBLIC_URL` - Your frontend domain
- `API_BASE_URL` - Your API domain
- DNS records pointing to Vercel/Render

### 12. Production Checklist

- [ ] Set `NODE_ENV=production`
- [ ] Generate secure `JWT_SECRET`
- [ ] Configure the Supabase PostgreSQL `DATABASE_URL`
- [ ] Set up `CORS_ORIGIN` for production domain
- [ ] Configure and verify email relay delivery
- [ ] Implement and verify a real payment provider adapter (sandbox mode only today)
- [ ] Configure `FILE_STORAGE_ENCRYPTION_KEY` and back it up securely with the database
- [ ] Run `pnpm prisma migrate deploy`
- [ ] Test registration flow
- [ ] Test onboarding wizard
- [ ] Test lead management
- [ ] Verify tenant isolation
- [ ] Set up monitoring/alerting
- [ ] Configure domain names
- [ ] Enable HTTPS/SSL
