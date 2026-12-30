# Deploy People Pilot HRM on an Ubuntu VPS

Everything runs on one Ubuntu 24.04 server: nginx, the website, the API and
PostgreSQL. The app belongs to the Linux user `slip` and runs as that user.
Uploaded files are encrypted and stored in the same PostgreSQL database, so no
outside database or storage service is needed.

## Before you start

- Point a DNS A record (for example `hrm.example.com`) at the server.
- Open ports 80 and 443 in the provider's firewall.
- Have at least 2 GB of memory and 15 GB of free disk. The installer adds swap on small servers.
- If other sites already run on the server, they must use nginx. The installer
  adds its own site file and stops if port 80, 3000 or 4000 belongs to something else.

## Install

Log in as a user with `sudo`, then:

```bash
git clone https://github.com/dev25112006/HRM-software.git /tmp/hrm-install
sudo HRM_DOMAIN=hrm.example.com HRM_CERT_EMAIL=you@example.com \
  bash /tmp/hrm-install/deploy/vps/install.sh
```

The server follows the `main` branch. The other options are listed at the top of
`install.sh`. Running it again is safe: it keeps the secrets, data and
nginx site. If the DNS record is not ready, the app is still installed; run the
same command again later to get the HTTPS certificate. Sign-in only works over HTTPS.

Create the first platform administrator:

```bash
sudo -iu slip bash /home/slip/hrm/current/deploy/vps/create-admin.sh
```

**Copy `/home/slip/hrm/shared/.env` somewhere safe outside the server.** Uploaded
files cannot be read without its `FILE_STORAGE_ENCRYPTION_KEY`, even from a backup.

## Email

The app starts without email, but sends nothing until it is configured. Edit
`/home/slip/hrm/shared/.env`, set `SMTP_HOST`, `SMTP_PORT` and `SMTP_FROM_EMAIL`
together (and `SMTP_USER` with `SMTP_PASSWORD` if the server needs a login), then
run `sudo systemctl restart hrm-api`. Password reset emails may also need
`SYSTEM_RESEND_API_KEY` and `SYSTEM_RESEND_FROM_EMAIL`.

## Update and roll back

```bash
sudo -iu slip bash /home/slip/hrm/deploy.sh              # newest commit of the branch
sudo -iu slip bash /home/slip/hrm/deploy.sh --rollback   # previous build
```

Run by hand, an update is built on the server, which needs about 3 GB of memory
and can slow down other sites for several minutes. It builds beside the running version, backs up the database, applies
migrations, switches over and checks health. If the new version is unhealthy it
returns to the previous build. Database migrations are not undone by a rollback.
Change `HRM_BRANCH` in `/home/slip/hrm/shared/deploy.env` to follow another branch.

## Automatic updates from GitHub

Every push or merge to `main` runs the checks in `.github/workflows/ci.yml`. If
they pass, GitHub keeps the finished build and tells the server to deploy that
exact commit. The server downloads the build and does not compile anything, so
its other sites stay responsive. The backup, health check and return to the
previous build above also apply. If the checks fail, the live site is not touched.

To turn it on, log in to the server as root and run:

```bash
rm -rf /root/hrm-autodeploy
git clone --depth 1 https://github.com/dev25112006/HRM-software.git /root/hrm-autodeploy
bash /root/hrm-autodeploy/deploy/vps/setup-autodeploy.sh
```

It prints one long line. In GitHub, open Settings > Secrets and variables >
Actions > New repository secret, name it `VPS_DEPLOY_KEY` and paste the line. Then
open Actions > HRM Monorepo CI > Run workflow to deploy the first time.

- The key can only deploy commits of the configured branch. It cannot open a
  shell or send code. The server fetches the build itself and accepts it only if
  it comes from this repository's own checks of that commit on that branch, and
  matches GitHub's checksum.
- The site address, API port and Node.js version are fixed into the build. If you
  change them on the server, change them in `ci.yml` too. Otherwise the deploy
  stops and says what differs.
- GitHub deletes builds after 3 days. To deploy an older commit again, start a new
  run instead of re-running only the deploy job.
- The provider's firewall must let GitHub reach the server's SSH port.
- Running the setup again replaces the key, so update the secret afterwards.
- To turn it off, delete the secret, and remove the line ending in
  `hrm-github-deploy` from `/home/slip/.ssh/authorized_keys`.
- GitHub shows progress only, because its log is public. The full logs are in
  `/home/slip/hrm/logs`.
- After a manual `--rollback`, the next push to `main` deploys again.

## Backups

A backup runs daily at 02:30 server time and before every update. Files are kept
for 14 days in `/home/slip/hrm/backups`. They contain HR data and sit on the same
disk as the database, so copy them to another machine regularly.

To restore a backup into a new database and check it before using it:

```bash
sudo -u postgres createdb -O hrm hrm_restored
sudo cat /home/slip/hrm/backups/<file>.dump | sudo -u postgres pg_restore --no-owner --role=hrm -d hrm_restored
```

To go live with it, change the database name at the end of `DATABASE_URL` in
`shared/.env` and restart `hrm-api`.

## Where things are

| What | Where |
| --- | --- |
| Live build | `/home/slip/hrm/current` |
| Settings and secrets | `/home/slip/hrm/shared/.env` |
| Logs | `sudo journalctl -u hrm-api -u hrm-web -f` |
| Health | `https://<domain>/api-backend/health/readiness` |
| nginx site | `/etc/nginx/sites-available/hrm` |
