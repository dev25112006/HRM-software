#!/usr/bin/env bash
# Let GitHub Actions update this server after the checks pass on main.
# Run as root, after install.sh. Running it again replaces the key.
#
#   sudo bash setup-autodeploy.sh
#
# Optional: HRM_USER (default: slip), HRM_SSH_HOST (default: the site's domain),
# HRM_SSH_PORT (default: read from the SSH server's settings)
set -Eeuo pipefail

HRM_USER="${HRM_USER:-slip}"
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
trap 'printf "ERROR: setup stopped at line %s.\n" "$LINENO" >&2' ERR

[[ $EUID -eq 0 ]] || die "Run this script as root (sudo)."
id "$HRM_USER" >/dev/null 2>&1 || die "Linux user '$HRM_USER' does not exist. Run install.sh first."
user_home="$(getent passwd "$HRM_USER" | cut -d: -f6)"
home="$user_home/hrm"
[[ -r "$home/shared/web.env" && -L "$home/current" ]] || die "The app is not installed in $home. Run install.sh first."

sshd="$(command -v sshd || true)"
[[ -n "$sshd" ]] || die "This server has no SSH server (openssh-server)."
settings="$("$sshd" -T -C "user=$HRM_USER,host=github,addr=192.0.2.1")"
setting() { awk -v name="$1" '$1 == name { $1 = ""; print substr($0, 2) }' <<<"$settings"; }
[[ "$(setting pubkeyauthentication)" == yes ]] || die "SSH key login is turned off in sshd_config (PubkeyAuthentication)."
[[ " $(setting authorizedkeysfile) " == *" .ssh/authorized_keys "* ]] || die "sshd_config uses a custom AuthorizedKeysFile, which this script does not support."
if grep -qE '^(allow|deny)(users|groups) ' <<<"$settings"; then
  echo "NOTE: sshd_config limits who may log in. Make sure '$HRM_USER' is allowed:"
  grep -E '^(allow|deny)(users|groups) ' <<<"$settings"
fi
port="${HRM_SSH_PORT:-$(setting port | head -1)}"
host="${HRM_SSH_HOST:-$(sed -n 's#^NEXT_PUBLIC_URL=https://##p' "$home/shared/web.env")}"
[[ "$port" =~ ^[0-9]+$ && "$host" =~ ^[A-Za-z0-9.:-]+$ ]] || die "Set HRM_SSH_HOST and HRM_SSH_PORT."
[[ -r /etc/ssh/ssh_host_ed25519_key.pub ]] || die "This server has no ed25519 host key. Run: ssh-keygen -A"

as_user() { runuser -u "$HRM_USER" -- "$@"; }
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
ssh-keygen -q -t ed25519 -N "" -C hrm-github-deploy -f "$tmp/key"

# This version of deploy.sh knows --from-github; later deploys keep it current.
as_user tee "$home/deploy.sh.new" < "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/deploy.sh" >/dev/null
as_user chmod 755 "$home/deploy.sh.new"
as_user mv "$home/deploy.sh.new" "$home/deploy.sh"

# "restrict" plus a fixed command: this key can deploy, and nothing else.
# Written as the app user, so a link in its home cannot redirect root's write.
line="restrict,command=\"/bin/bash $home/deploy.sh --from-github\" $(cat "$tmp/key.pub")"
# shellcheck disable=SC2016
as_user bash -c '
  set -Eeuo pipefail
  umask 077
  mkdir -p "$1/.ssh"
  chmod 700 "$1/.ssh"
  file="$1/.ssh/authorized_keys"
  touch "$file"
  { sed -e "/ hrm-github-deploy\$/d" -e "\$a\\" "$file"; printf "%s\n" "$2"; } > "$file.new"
  mv "$file.new" "$file"
' _ "$user_home" "$line"

{
  echo "$HRM_USER $host $port"
  echo "hrm-vps $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
  cat "$tmp/key"
} > "$tmp/bundle"

cat <<DONE

Done. GitHub will connect to $HRM_USER@$host on port $port.

Copy the whole line between the marks. It is a password: paste it only into
GitHub > Settings > Secrets and variables > Actions, as VPS_DEPLOY_KEY.

----------------------------------------------------------------
$(base64 -w0 "$tmp/bundle")
----------------------------------------------------------------
DONE
