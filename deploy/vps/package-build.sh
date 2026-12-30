#!/usr/bin/env bash
# Pack a finished build for the VPS. Used by GitHub Actions after the checks pass.
#   bash deploy/vps/package-build.sh <output.tar.gz>
set -Eeuo pipefail
root="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)"
test -s "$root/apps/api/dist/main.js"
test -s "$root/apps/web/.next-production/BUILD_ID"

# deploy.sh refuses a build that was made for a different server or site.
cat > "$root/build-info" <<INFO
commit=$(git -C "$root" rev-parse HEAD)
machine=$(uname -m)
node=$(node --version)
site=$NEXT_PUBLIC_URL
api=$API_INTERNAL_HOSTPORT
INFO

# Leave out caches, tools used only for building or testing, and any .env file.
tar -C "$root" -I 'gzip -5' -cf "$1" \
  --exclude=./.git --exclude=./ci-logs --exclude=./.env --exclude='./.env.local' \
  --exclude='./.cache' --exclude='./apps/*/.cache' \
  --exclude='./apps/web/.next-production/cache' \
  --exclude='./node_modules/.pnpm/*musl*' \
  --exclude='./node_modules/.pnpm/@swc+core*' \
  --exclude='./node_modules/.pnpm/playwright*' \
  --exclude='./node_modules/.pnpm/prettier@*' .
ls -lh "$1"
