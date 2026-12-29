#!/usr/bin/env bash
# Build and switch to the newest commit of the configured branch.
# Run as the app user (slip):  bash ~/hrm/deploy.sh
# Go back to an earlier build: bash ~/hrm/deploy.sh --rollback
set -Eeuo pipefail

main() {
  local home shared current previous sha release
  home="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
  shared="$home/shared"
  current="$home/current"
  [[ $EUID -ne 0 ]] || { echo "Run this as the app user, not root." >&2; exit 1; }
  [[ -r "$shared/.env" && -r "$shared/deploy.env" ]] || { echo "Run install.sh first." >&2; exit 1; }
  # shellcheck disable=SC1091
  source "$shared/deploy.env"
  export PATH="$shared/bin:/opt/hrm-node/bin:$PATH" CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1

  exec 9>"$shared/deploy.lock"
  flock -n 9 || { echo "Another deploy is running." >&2; exit 1; }
  previous="$(readlink "$current" 2>/dev/null || true)"

  if [[ "${1:-}" == --rollback ]]; then
    release="$(cat "$shared/previous-release" 2>/dev/null || true)"
    [[ -n "$release" && -d "$release" ]] || { echo "No earlier build to go back to." >&2; exit 1; }
    echo "==> Going back to $(basename "$release") (database changes are kept)"
    switch_to "$release"
    [[ -z "$previous" ]] || echo "$previous" > "$shared/previous-release"
    return
  fi

  echo "==> Fetching $HRM_BRANCH"
  git --git-dir="$home/repo.git" fetch -q "$HRM_REPO" "$HRM_BRANCH"
  sha="$(git --git-dir="$home/repo.git" rev-parse FETCH_HEAD)"
  release="$home/releases/$(date -u +%Y%m%d%H%M%S)-${sha:0:7}"
  mkdir "$release"
  trap 'echo "Deploy failed; the running version was not changed." >&2; rm -rf "$release"' ERR
  git --git-dir="$home/repo.git" archive "$sha" | tar -x -C "$release"
  ln -s "$shared/.env" "$release/.env"

  echo "==> Installing packages and building ${sha:0:7}"
  cd "$release"
  # Package scripts call pnpm by name; provide the version pinned in package.json.
  mkdir -p "$shared/bin"
  corepack enable --install-directory "$shared/bin" pnpm
  pnpm install --frozen-lockfile --prod=false
  pnpm --filter @hrm/shared build
  pnpm --filter @hrm/api build
  # Only public values reach the website build, never the API's secrets.
  (set -a; source "$shared/web.env"; set +a; pnpm --filter @hrm/web build)

  if [[ -n "$previous" ]]; then
    echo "==> Backing up the database"
    bash "$release/deploy/vps/backup.sh"
  fi
  echo "==> Updating the database"
  pnpm --filter @hrm/api prisma:migrate:deploy
  trap - ERR

  if ! switch_to "$release"; then
    if [[ -n "$previous" && -d "$previous" ]]; then
      echo "The new version did not become healthy; returning to the previous one." >&2
      switch_to "$previous" || true
    fi
    echo "See: sudo journalctl -u hrm-api -u hrm-web -n 100" >&2
    exit 1
  fi
  [[ -z "$previous" ]] || echo "$previous" > "$shared/previous-release"
  install -m 755 "$release/deploy/vps/deploy.sh" "$home/deploy.sh.new" && mv "$home/deploy.sh.new" "$home/deploy.sh"

  # Keep the live build, the rollback target and one more.
  find "$home/releases" -mindepth 1 -maxdepth 1 -type d | sort -r | tail -n +4 | while read -r old; do
    [[ "$old" == "$release" || "$old" == "$previous" ]] || rm -rf "$old"
  done
  echo "==> Live: ${sha:0:7}"
}

switch_to() {
  ln -sfn "$1" "$current.new" && mv -T "$current.new" "$current"
  sudo -n /usr/bin/systemctl restart hrm-api hrm-web
  local _
  for _ in $(seq 1 45); do
    if curl -fs -o /dev/null --max-time 5 "http://127.0.0.1:$HRM_API_PORT/health/readiness" \
      && curl -fs -o /dev/null --max-time 5 "http://127.0.0.1:$HRM_WEB_PORT/login"; then
      return 0
    fi
    sleep 2
  done
  return 1
}

main "$@"; exit
