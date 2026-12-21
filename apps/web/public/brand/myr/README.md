# MYR dashboard logo assets

Place the supplied, approved MYR logo files in this directory using these names:

- `professional.png`
- `enterprise.png`
- `organization-admin.png`
- `hr-admin.png`

The dashboard resolves a role-specific logo first (`org_admin` or `hr_manager`), then the subscription plan logo. Set the matching public web environment variable to the asset path, for example `NEXT_PUBLIC_MYR_PROFESSIONAL_LOGO_PATH=/brand/myr/professional.png`. Other variables are `NEXT_PUBLIC_MYR_ENTERPRISE_LOGO_PATH`, `NEXT_PUBLIC_MYR_ORG_ADMIN_LOGO_PATH`, and `NEXT_PUBLIC_MYR_HR_ADMIN_LOGO_PATH`.

The MYR artwork attached in the task is not present as a file in this repository, so no lookalike or broken image path is included. Until the approved image is placed here and configured, the dashboard uses the existing People Pilot logo asset (`/brand/people-pilot-logo.png`), which includes its existing “Powered by MYR” branding.
