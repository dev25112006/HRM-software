#!/usr/bin/env bash
# First-time setup of People Pilot HRM on an Ubuntu 24.04 VPS.
# Run as root. Safe to run again: it keeps existing secrets, data and nginx config.
#
#   sudo HRM_DOMAIN=hrm.example.com HRM_CERT_EMAIL=you@example.com bash install.sh
#
# Optional settings (environment variables):
#   HRM_USER      Linux user that owns and runs the app   (default: slip)
#   HRM_BRANCH    Git branch to deploy                    (default: main)
#   HRM_REPO      Git repository URL
#   HRM_DB        PostgreSQL database name                (default: hrm)
#   HRM_API_PORT  Local API port                          (default: 4000)
#   HRM_WEB_PORT  Local web port                          (default: 3000)
#   HRM_SKIP_TLS  Set to 1 to request the HTTPS certificate later
set -Eeuo pipefail

HRM_USER="${HRM_USER:-slip}"
HRM_BRANCH="${HRM_BRANCH:-main}"
HRM_REPO="${HRM_REPO:-https://github.com/dev25112006/HRM-software.git}"
HRM_DB="${HRM_DB:-hrm}"
HRM_API_PORT="${HRM_API_PORT:-4000}"
HRM_WEB_PORT="${HRM_WEB_PORT:-3000}"
HRM_SKIP_TLS="${HRM_SKIP_TLS:-0}"
NODE_VERSION=24.22.1

log() { printf '\n==> %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
trap 'printf "ERROR: install stopped at line %s. Fix the problem above and run it again.\n" "$LINENO" >&2' ERR

[[ $EUID -eq 0 ]] || die "Run this script as root (sudo)."
[[ "${HRM_DOMAIN:-}" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$ ]] || die "Set HRM_DOMAIN to the site's lowercase domain, for example hrm.example.com."
[[ "$HRM_SKIP_TLS" == 1 || "${HRM_CERT_EMAIL:-}" == *@*.* ]] || die "Set HRM_CERT_EMAIL (used by Let's Encrypt), or HRM_SKIP_TLS=1."
[[ "$HRM_USER" =~ ^[a-z_][a-z0-9_-]*$ && "$HRM_USER" != root && "$HRM_USER" != postgres ]] || die "HRM_USER must be a normal Linux user name."
[[ "$HRM_DB" =~ ^[a-z_][a-z0-9_]*$ ]] || die "HRM_DB may contain only lowercase letters, digits and underscores."
[[ "$HRM_API_PORT" =~ ^[0-9]+$ && "$HRM_WEB_PORT" =~ ^[0-9]+$ && "$HRM_API_PORT" != "$HRM_WEB_PORT" ]] || die "The two ports must be different numbers."

port_owner() { ss -ltnpH "sport = :$1" 2>/dev/null | sed -n 's/.*users:(("\([^"]*\)".*/\1/p' | head -1; }
owner="$(port_owner 80)"
[[ -z "$owner" || "$owner" == nginx ]] || die "Port 80 is used by '$owner'. This setup needs nginx on ports 80 and 443."
if [[ ! -e /etc/systemd/system/hrm-api.service ]]; then
  for port in "$HRM_API_PORT" "$HRM_WEB_PORT"; do
    owner="$(port_owner "$port")"
    [[ -z "$owner" ]] || die "Port $port is already used by '$owner'. Choose others with HRM_API_PORT and HRM_WEB_PORT."
  done
fi

# Never take over files that another app on this server already uses.
site=/etc/nginx/sites-available/hrm
if [[ -e "$site" ]] && ! grep -qF "server_name $HRM_DOMAIN;" "$site"; then
  die "$site already exists for another domain. Rename that site first."
fi
for unit in hrm-api hrm-web; do
  file="/etc/systemd/system/$unit.service"
  if [[ -e "$file" ]] && ! grep -q '^Description=People Pilot HRM' "$file"; then
    die "$file already exists for another app. Rename that service first."
  fi
done

log "Installing PostgreSQL, nginx and tools"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -yq ca-certificates curl git nginx openssl postgresql sudo xz-utils certbot python3-certbot-nginx
systemctl enable --now postgresql nginx

log "Preparing Linux user '$HRM_USER'"
id "$HRM_USER" >/dev/null 2>&1 || adduser --disabled-password --gecos "" "$HRM_USER"
HRM_GROUP="$(id -gn "$HRM_USER")"
HRM_HOME="$(getent passwd "$HRM_USER" | cut -d: -f6)/hrm"
for dir in "$HRM_HOME" "$HRM_HOME/releases" "$HRM_HOME/shared" "$HRM_HOME/backups"; do
  install -d -m 750 -o "$HRM_USER" -g "$HRM_GROUP" "$dir"
done
chmod 700 "$HRM_HOME/shared" "$HRM_HOME/backups"
as_user() { runuser -u "$HRM_USER" -- env HOME="$(dirname "$HRM_HOME")" "$@"; }

log "Installing Node.js $NODE_VERSION in /opt (any other Node.js on this server is left alone)"
case "$(uname -m)" in
  x86_64) node_arch=x64 ;;
  aarch64) node_arch=arm64 ;;
  *) die "Unsupported CPU: $(uname -m)" ;;
esac
node_dir="/opt/node-v$NODE_VERSION-linux-$node_arch"
if [[ ! -x "$node_dir/bin/node" ]]; then
  tmp="$(mktemp -d)"
  archive="node-v$NODE_VERSION-linux-$node_arch.tar.xz"
  curl -fsSL --retry 3 -o "$tmp/$archive" "https://nodejs.org/dist/v$NODE_VERSION/$archive"
  curl -fsSL --retry 3 -o "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"
  (cd "$tmp" && grep " $archive\$" SHASUMS256.txt | sha256sum -c -)
  tar -xJf "$tmp/$archive" -C /opt --no-same-owner
  rm -rf "$tmp"
fi
ln -sfn "$node_dir" /opt/hrm-node

# The Next.js build needs about 3 GB. Small servers get swap instead of a crash.
total_mb="$(awk '/^(MemTotal|SwapTotal):/ {s+=$2} END {print int(s/1024)}' /proc/meminfo)"
if (( total_mb < 3500 )) && [[ ! -e /swapfile-hrm ]]; then
  log "Only ${total_mb} MB of memory: adding a 3 GB swap file"
  fallocate -l 3G /swapfile-hrm && chmod 600 /swapfile-hrm && mkswap /swapfile-hrm >/dev/null
  swapon /swapfile-hrm
  echo '/swapfile-hrm none swap sw 0 0' >> /etc/fstab
fi

env_file="$HRM_HOME/shared/.env"
pg() { runuser -u postgres -- psql -v ON_ERROR_STOP=1 -tA "$@"; }
if [[ ! -e "$env_file" ]]; then
  log "Creating PostgreSQL database '$HRM_DB' and the app's secrets"
  [[ -z "$(pg -c "SELECT 1 FROM pg_database WHERE datname = '$HRM_DB'")" ]] || die "Database '$HRM_DB' already exists but $env_file does not. Restore that file, or choose another HRM_DB."
  [[ -z "$(pg -c "SELECT 1 FROM pg_roles WHERE rolname = '$HRM_DB'")" ]] || die "PostgreSQL role '$HRM_DB' already exists. Choose another HRM_DB."
  db_password="$(openssl rand -hex 24)"
  # Through stdin, so the password never appears in the process list.
  pg >/dev/null <<<"CREATE ROLE $HRM_DB LOGIN PASSWORD '$db_password';"
  pg -c "CREATE DATABASE $HRM_DB OWNER $HRM_DB ENCODING 'UTF8' TEMPLATE template0" >/dev/null
  db_port="$(pg -c 'SHOW port')"
  (umask 077; cat > "$env_file.tmp" <<ENV
# Live settings for People Pilot HRM. Keep a private copy of this file off the
# server: without FILE_STORAGE_ENCRYPTION_KEY, uploaded files cannot be read.
# After a change here run: sudo systemctl restart hrm-api
NODE_ENV=production
DEPLOYMENT_ENV=production
LOG_LEVEL=info

API_BEHIND_LOCAL_PROXY=true
API_HOST=127.0.0.1
API_PORT=$HRM_API_PORT
TRUSTED_PROXY_IPS=127.0.0.1
CORS_ORIGIN=https://$HRM_DOMAIN
PUBLIC_APP_URL=https://$HRM_DOMAIN
APP_URL=https://$HRM_DOMAIN
AUTH_COOKIE_SAME_SITE=lax

DATABASE_URL=postgresql://$HRM_DB:$db_password@127.0.0.1:$db_port/$HRM_DB
JWT_SECRET=$(openssl rand -hex 32)
ORDER_ACCESS_SECRET=$(openssl rand -hex 32)

# Uploaded files are encrypted and kept in this server's PostgreSQL.
STORAGE_PROVIDER=postgres
FILE_STORAGE_ENCRYPTION_KEY=$(openssl rand -hex 32)
DOCUMENT_MAX_FILE_SIZE_MB=5

# Outgoing email. Fill these in to send invitations and notifications.
SMTP_HOST=
SMTP_PORT=
SMTP_SECURE=
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM_EMAIL=
SMTP_FROM_NAME=People Pilot
# Password reset emails need a Resend account with a verified sender domain.
SYSTEM_RESEND_API_KEY=
SYSTEM_RESEND_FROM_EMAIL=

PAYMENT_PROVIDER_MODE=disabled
PAYU_ENV=production
ENV
  )
  chown "$HRM_USER:$HRM_GROUP" "$env_file.tmp"
  mv "$env_file.tmp" "$env_file"
else
  log "Keeping existing settings in $env_file"
fi

(umask 077; cat > "$HRM_HOME/shared/web.env" <<ENV
NODE_ENV=production
NEXT_PUBLIC_URL=https://$HRM_DOMAIN
API_INTERNAL_HOSTPORT=127.0.0.1:$HRM_API_PORT
ENV
)
(umask 077; cat > "$HRM_HOME/shared/deploy.env" <<ENV
HRM_BRANCH=$HRM_BRANCH
HRM_REPO=$HRM_REPO
HRM_API_PORT=$HRM_API_PORT
HRM_WEB_PORT=$HRM_WEB_PORT
ENV
)
chown "$HRM_USER:$HRM_GROUP" "$HRM_HOME/shared/"{web,deploy}.env

log "Installing services that run as '$HRM_USER'"
service_common="User=$HRM_USER
Group=$HRM_GROUP
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full"
cat > /etc/systemd/system/hrm-api.service <<UNIT
[Unit]
Description=People Pilot HRM API
After=network-online.target postgresql.service
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
$service_common
WorkingDirectory=$HRM_HOME/current/apps/api
EnvironmentFile=$env_file
ExecStart=/opt/hrm-node/bin/node dist/main.js

[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/hrm-web.service <<UNIT
[Unit]
Description=People Pilot HRM website
After=network-online.target hrm-api.service
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
$service_common
WorkingDirectory=$HRM_HOME/current/apps/web
EnvironmentFile=$HRM_HOME/shared/web.env
ExecStart=/opt/hrm-node/bin/node node_modules/next/dist/bin/next start -H 127.0.0.1 -p $HRM_WEB_PORT

[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/hrm-backup.service <<UNIT
[Unit]
Description=Back up the People Pilot HRM database
After=postgresql.service

[Service]
Type=oneshot
User=$HRM_USER
Group=$HRM_GROUP
ExecStart=/bin/bash $HRM_HOME/current/deploy/vps/backup.sh
UNIT
cat > /etc/systemd/system/hrm-backup.timer <<UNIT
[Unit]
Description=Daily People Pilot HRM database backup

[Timer]
OnCalendar=*-*-* 02:30:00
Persistent=true

[Install]
WantedBy=timers.target
UNIT
# The app user may restart its own two services, and nothing else, as root.
echo "$HRM_USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart hrm-api hrm-web" > /etc/sudoers.d/hrm-deploy
chmod 440 /etc/sudoers.d/hrm-deploy
visudo -cqf /etc/sudoers.d/hrm-deploy
systemctl daemon-reload
systemctl enable -q hrm-api hrm-web

log "Configuring nginx for $HRM_DOMAIN"
if [[ ! -e "$site" ]]; then
  # nginx refuses to start with an IPv6 listener on a server without IPv6.
  ipv6_filter=""
  [[ -e /proc/net/if_inet6 ]] || ipv6_filter='/listen \[::\]/d'
  sed -e "s/@DOMAIN@/$HRM_DOMAIN/g" -e "s/@API_PORT@/$HRM_API_PORT/g" -e "s/@WEB_PORT@/$HRM_WEB_PORT/g" -e "$ipv6_filter" > "$site" <<'NGINX'
map $http_upgrade $hrm_connection_upgrade {
    default upgrade;
    ''      close;
}
server {
    listen 80;
    listen [::]:80;
    server_name @DOMAIN@;
    client_max_body_size 55m;

    proxy_http_version 1.1;
    proxy_set_header Host $host;
    # Overwritten, not appended: the API trusts this value for login limits.
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $hrm_connection_upgrade;
    proxy_read_timeout 120s;

    location /api-backend/ {
        proxy_pass http://127.0.0.1:@API_PORT@/;
        # The API scopes its refresh cookie to /auth, which the browser sees here.
        proxy_cookie_path /auth /api-backend/auth;
    }
    location /socket.io/ {
        proxy_pass http://127.0.0.1:@API_PORT@;
    }
    location / {
        proxy_pass http://127.0.0.1:@WEB_PORT@;
    }
}
NGINX
else
  echo "Keeping existing $site"
fi
# Some control panels load only *.conf from sites-enabled, so use that name.
rm -f /etc/nginx/sites-enabled/hrm
ln -sfn "$site" /etc/nginx/sites-enabled/hrm.conf
nginx -t
nginx -T 2>/dev/null | grep -F "server_name $HRM_DOMAIN;" >/dev/null || die "nginx does not load /etc/nginx/sites-enabled. Include that folder in /etc/nginx/nginx.conf, then run this script again."
systemctl reload-or-restart nginx
if command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then
  ufw allow 'Nginx Full'
fi

log "Building and starting the app (this takes several minutes)"
# Clone first: deploy.sh comes from the branch being deployed.
if [[ ! -d "$HRM_HOME/repo.git" ]]; then
  as_user git clone -q --bare "$HRM_REPO" "$HRM_HOME/repo.git"
fi
as_user git --git-dir="$HRM_HOME/repo.git" fetch -q "$HRM_REPO" "$HRM_BRANCH"
as_user git --git-dir="$HRM_HOME/repo.git" show FETCH_HEAD:deploy/vps/deploy.sh > /tmp/hrm-deploy.$$ \
  || die "Branch '$HRM_BRANCH' does not contain deploy/vps/deploy.sh."
install -m 755 -o "$HRM_USER" -g "$HRM_GROUP" /tmp/hrm-deploy.$$ "$HRM_HOME/deploy.sh"
rm -f /tmp/hrm-deploy.$$
(cd "$HRM_HOME" && as_user bash "$HRM_HOME/deploy.sh")
systemctl enable -q --now hrm-backup.timer

if [[ "$HRM_SKIP_TLS" != 1 ]]; then
  log "Requesting the HTTPS certificate"
  certbot --nginx --non-interactive --agree-tos --redirect -m "$HRM_CERT_EMAIL" -d "$HRM_DOMAIN" \
    || die "The app is running, but the certificate failed. Read the message above: usually the DNS A record of $HRM_DOMAIN does not point to this server yet. Then run this script again."
fi

cat <<DONE

Done. https://$HRM_DOMAIN is served by hrm-api and hrm-web, running as '$HRM_USER'.

Create the first administrator:
  sudo -iu $HRM_USER bash $HRM_HOME/current/deploy/vps/create-admin.sh
Then copy $env_file to a safe place outside this server.
DONE
