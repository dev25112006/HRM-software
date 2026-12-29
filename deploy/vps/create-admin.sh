#!/usr/bin/env bash
# Create the first platform administrator. Run as the app user (slip).
set -Eeuo pipefail
cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../../apps/api"
read -rp "Administrator email: " HRM_ADMIN_EMAIL
read -rsp "Password (at least 16 characters): " HRM_ADMIN_PASSWORD; echo
read -rsp "Repeat the password: " repeated; echo
[[ "$HRM_ADMIN_PASSWORD" == "$repeated" ]] || { echo "The passwords do not match." >&2; exit 1; }
export HRM_ADMIN_EMAIL HRM_ADMIN_PASSWORD
exec /opt/hrm-node/bin/node dist/platform/create-platform-admin.js
