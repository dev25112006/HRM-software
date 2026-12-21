# People Pilot HRM: single-service Render staging

This deployment uses one public Render Docker Web Service for Next.js and NestJS, plus one private Render Postgres database resource. The database is persistent storage, not a second application service. No deploy is triggered automatically by this repository configuration.

## Repository and build layout

```text
apps/web/       Next.js 15.5 app (apps/web/next.config.ts)
apps/api/       NestJS 11 API and Prisma 6.19.3
  prisma/
    schema.prisma
    migrations/*/migration.sql
packages/shared/ Shared TypeScript package consumed by both apps
pnpm-workspace.yaml  apps/* and packages/*
pnpm-lock.yaml       pnpm 10.5.2 lockfile
```

The root production build builds `@hrm/shared` before the API and web packages. `apps/api` builds Prisma Client and NestJS output at `apps/api/dist`; the web package builds Next production output at `apps/web/.next-production`. The root package requires Node `>=24.22.1 <25` and pnpm `>=10.5.2 <11`. The Dockerfile pins Node 24 and activates the lockfile's pnpm 10.5.2.

The API reads `DATABASE_URL`, listens on its private container loopback port 4000, and connects through Prisma's `apps/api/prisma/schema.prisma`. The web process listens on Render's `PORT` (10000 by default) on `0.0.0.0`. Only that web port is exposed publicly.

## Same-origin API routing

At production build time, `apps/web/next.config.ts` sets the browser API base to `<NEXT_PUBLIC_URL>/api-backend`. A Next.js rewrite forwards `/api-backend/*` to `API_INTERNAL_URL` (default `http://127.0.0.1:4000`) while removing only the proxy prefix. Existing Nest routes such as `/auth`, `/vendors`, `/health`, and `/api/v1/...` therefore retain their original paths. A second rewrite forwards the Socket.IO `/socket.io/*` transport path to Nest so the existing notification gateway can negotiate polling or a WebSocket upgrade on the same origin.

Next rewrites proxy the original HTTP method, query, body, headers, cookies, and response headers. Browser requests, including multipart uploads, cookie-based authentication, and Socket.IO upgrades, remain same-origin. Set `CORS_ORIGIN` to the exact public app origin because Nest sees the browser's origin on proxied requests. The staging health check uses `/api-backend/health/readiness`, which checks API and database readiness.

## Persistent uploads

The Blueprint currently configures encrypted PostgreSQL `StoredFile` storage (`STORAGE_PROVIDER=postgres`). The API also supports Cloudinary authenticated media. To switch staging, first add the Cloudinary schema migration, verify the Cloudinary account supports authenticated uploads and expiring private downloads, enter the API-only credentials below, set `STORAGE_PROVIDER=cloudinary`, and run the documented dry-run before explicitly migrating records. Existing PostgreSQL bytes remain encrypted and are retained as rollback copies. Do not clean them up automatically.

Private Cloudflare R2 remains supported for existing objects. Keep its settings available until all required R2 records have been migrated and verified. The Cloudinary integration does not change existing module authorization or tenant-scoped routes; API file reads remain authenticated and Cloudinary assets use the `authenticated` delivery type.

## Render Blueprint

`render.yaml` creates exactly one web service (`people-pilot-hrm-staging`) and one Postgres resource (`people-pilot-staging-db`). They use the Singapore region, one service instance, and paid staging sized plans so the Postgres data remains persistent and the single container has memory for both Node processes. Adjust plans/region before syncing if your account or residency requirements differ.

The web service has automatic deployment disabled. Its pre-deploy command prints Prisma migration status, then refuses to migrate unless `RENDER_MIGRATION_REVIEWED_COMMIT` exactly equals the commit being deployed (`RENDER_GIT_COMMIT`). It accepts Prisma's expected “pending migrations” state, and accepts a missing migration ledger only after the same explicit commit review gate (for example, a newly provisioned empty Render database that you have confirmed contains no application tables/data). Diverged history, failed migrations, connection errors, and unrecognized status errors stop the deploy. After the gate it runs `prisma migrate deploy`; it never runs `db push`, `migrate resolve`, or a reset.

Review **all** pending migration files and the actual staging database schema/history before setting the review marker. Prisma status alone is not a schema-drift audit. Confirm the configured `DATABASE_URL` is the intended staging database, compare each pending migration's expected objects with the actual schema and `_prisma_migrations`, and resolve any disagreement before authorizing that commit. Do not set the review marker if the database is unreachable or the migration state is unclear. The earlier out-of-order vendor migration has been made idempotent for the `VendorPurchase` columns created by the later vendor-purchases migration; it still raises an error if it finds the vendor-code index with an incompatible definition.

## Render environment variables

The Blueprint wires `DATABASE_URL` to the private database connection and sets the non-secret runtime values. Supply these values when syncing the Blueprint:

| Variable | Value or rule |
| --- | --- |
| `JWT_SECRET` | Unique random value, at least 32 characters. Never reuse development or production credentials. |
| `FILE_STORAGE_ENCRYPTION_KEY` | Exactly 64 hexadecimal characters (32 random bytes). Back up securely and do not rotate without re-encrypting stored files. |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name; API-only secret setting. Required when `STORAGE_PROVIDER=cloudinary`. |
| `CLOUDINARY_API_KEY` | Cloudinary API key; API-only secret setting. |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret; API-only secret setting. Never expose it to Next.js or a `NEXT_PUBLIC_*` variable. |
| `CLOUDINARY_SECURE` | Keep `true` in staging and production. |
| `EMAIL_PROVIDER_URL` and `EMAIL_PROVIDER_API_KEY` | Configure the existing production email relay as a complete pair; Nest's production environment validation requires email delivery to be configured. |
| `RENDER_MIGRATION_REVIEWED_COMMIT` | Leave unset until migration review. Before a manual deploy, set to the exact Git commit SHA whose migration history and SQL were reviewed. |

Configured by the Blueprint: `NODE_ENV=production`, `DEPLOYMENT_ENV=staging`, `PORT=10000`, `API_PORT=4000`, `API_HOST=127.0.0.1`, `API_INTERNAL_URL=http://127.0.0.1:4000`, `PAYMENT_PROVIDER_MODE=disabled`, `PAYU_ENV=test`, `AUTH_COOKIE_SAME_SITE=lax`, and initially `STORAGE_PROVIDER=postgres`. Set `STORAGE_PROVIDER=cloudinary` only after Cloudinary credentials and the reviewed migration are ready. The app's `NEXT_PUBLIC_URL`, `PUBLIC_APP_URL`, `APP_URL`, and `CORS_ORIGIN` start at `https://people-pilot-hrm-staging.onrender.com`. Update all four if you attach a custom domain, then rebuild the app so the public URL embedded in the Next bundle matches.

Optional existing variables include `DOCUMENT_MAX_FILE_SIZE_MB`, `FILE_UPLOAD_LIMITS_JSON`, `SMTP_*` (use instead of the email relay pair), and `AI_PROVIDER_URL`, `AI_PROVIDER_API_KEY`, and `AI_PROVIDER_MODEL` (set all or none). Do not put private credentials in a `NEXT_PUBLIC_*` variable.

## Safe staging migration and deploy steps

1. Commit the reviewed Docker, proxy, and startup changes. Create/sync the Render Blueprint with auto-deploy off. Supply the secrets above; do not set the migration review marker yet.
2. Verify the generated Render Postgres database is staging-only and in the intended region. Connect with its **internal** URL. Do not use a development or production database URL.
3. From a trusted shell with the staging `DATABASE_URL` set, run the read-only status command and inspect each listed pending SQL file and database schema/history:

   ```sh
   pnpm --filter @hrm/api prisma:migrate:status
   ```

   If there is drift, an out-of-order migration, or an unexpected applied/pending state, stop and reconcile it in a reviewed migration first. Do not mark a migration applied to bypass the conflict.
4. After the review, set `RENDER_MIGRATION_REVIEWED_COMMIT` to the exact commit SHA to deploy. In the Render dashboard choose **Manual Deploy** for that commit. The pre-deploy script repeats `migrate status`, checks the SHA gate, and runs `prisma migrate deploy`; the application starts only if that succeeds.
5. Confirm the deploy's `/api-backend/health/readiness` health check is green, then smoke-test login, cookie refresh/logout, an API route under `/api/v1`, and a multipart file upload/download. Verify uploads remain readable after a redeploy.
6. For each later deploy, repeat the migration review and update the marker to that exact reviewed commit before manually deploying it. Auto-deploy remains off.

## Local production build and run

Build with the same pnpm workspace lockfile and a staging origin (no production secrets are build arguments):

```sh
docker build \
  --build-arg NEXT_PUBLIC_URL=https://people-pilot-hrm-staging.onrender.com \
  -t people-pilot-hrm:staging .
```

For a local container smoke test, supply a disposable staging database URL and secrets at runtime, not in the image. The container command starts both production processes under a small Node supervisor. It forwards termination signals, gives Nest time to drain, and exits non-zero if either child exits unexpectedly; `tini` reaps child processes. Do not use development watchers in this container.

## Exact service settings

- **Service type:** Web Service
- **Runtime:** Docker
- **Dockerfile:** `./Dockerfile` at repository root
- **Docker context:** repository root (`.`)
- **Build command:** Dockerfile build (no separate frontend/backend services)
- **Start command:** Dockerfile `CMD` (`node apps/deployment/start.cjs`)
- **Pre-deploy command:** `node apps/deployment/predeploy-migrations.cjs`
- **Health check:** `/api-backend/health/readiness`
- **Public port:** `PORT` (Render default 10000), bound on `0.0.0.0`
- **Instances:** one
- **Auto deploy:** off; manually deploy only a migration-reviewed commit
- **Persistent app files:** encrypted bytes in Render Postgres, or private Cloudflare R2 if explicitly configured

The `render.yaml` Blueprint provisions the app service and database resource together. Do not create a second Render web service for Next.js or NestJS.
