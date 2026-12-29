#!/usr/bin/env bash
# Dump the HRM database, including uploaded files, to ~/hrm/backups.
# Restore: see deploy/vps/README.md
set -Eeuo pipefail
umask 077

release="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)"
home="$(cd "$release/../.." && pwd)"
keep_days="${HRM_BACKUP_KEEP_DAYS:-14}"
url="$(sed -n 's/^DATABASE_URL=//p' "$home/shared/.env")"
[[ "$url" =~ ^postgresql://([^:]+):([^@]+)@([^:/]+):([0-9]+)/([a-z0-9_]+)$ ]] || { echo "DATABASE_URL has an unexpected format." >&2; exit 1; }

file="$home/backups/hrm-$(date -u +%Y%m%dT%H%M%SZ).dump"
trap 'rm -f "$file.partial"' EXIT
PGPASSWORD="${BASH_REMATCH[2]}" pg_dump -Fc -h "${BASH_REMATCH[3]}" -p "${BASH_REMATCH[4]}" \
  -U "${BASH_REMATCH[1]}" -d "${BASH_REMATCH[5]}" -f "$file.partial"
mv "$file.partial" "$file"
find "$home/backups" -name 'hrm-*.dump' -mtime "+$keep_days" -delete
echo "Saved $file"
