# Local Enterprise demo accounts

The web app defaults to `http://localhost:4000`; the API loads the repository
root `.env`, which configures the local `hrm_dev` database. The Enterprise
subscription seed normally uses `apps/api/.env.demo-subscriptions.local` and a
separate database, so its accounts are not automatically available to the API
on port 4000.

To provision the Enterprise tenant in the database used by the local API, run
from the repository root:

```powershell
pnpm --filter @hrm/api demo:seed:enterprise-api
```

This mode requires `NODE_ENV=development`, a loopback `hrm_dev` database, and
`ALLOW_PEOPLE_PILOT_DEMO_SEED=YES` in the ignored local demo configuration. It
uses the `DATABASE_URL` from the root `.env`; it does not switch the API's
database. The transaction creates or verifies the dedicated Enterprise
organization, its three tenant accounts, memberships, roles, employee
profiles, and a non-billing Enterprise trial. Conflicting identities stop the
seed without overwriting existing account state. The existing Platform Admin
is verified and reused, not replaced.

Demo passwords are supplied through ignored local environment files and are
never printed by the seed:

| Role | Login email | Local password variable |
| --- | --- | --- |
| Platform Admin | `platform-admin@hrm.local.test` | `DEMO_PLATFORM_ADMIN_PASSWORD` in `apps/api/.env.demo-accounts.local` |
| Organization Admin | `enterprise-admin@peoplepilot.local` | `DEMO_ENTERPRISE_ADMIN_PASSWORD` in `apps/api/.env.demo-subscriptions.local` |
| HR Manager | `enterprise-hr@peoplepilot.local` | `DEMO_ENTERPRISE_HR_PASSWORD` in `apps/api/.env.demo-subscriptions.local` |
| Employee | `enterprise-employee@peoplepilot.local` | `DEMO_ENTERPRISE_EMPLOYEE_PASSWORD` in `apps/api/.env.demo-subscriptions.local` |

The seed hashes passwords with the same scrypt helper used by authentication.
The login page routes these roles to `/platform`, `/dashboard`,
`/hr/dashboard`, and `/employee/dashboard`, respectively.
