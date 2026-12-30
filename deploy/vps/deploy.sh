#!/usr/bin/env bash
# Build and switch to the newest commit of the configured branch.
# Run as the app user (slip):  bash ~/hrm/deploy.sh
# Go back to an earlier build: bash ~/hrm/deploy.sh --rollback
# GitHub Actions uses --from-github over SSH, set up by setup-autodeploy.sh.
set -Eeuo pipefail

main() {
  local home shared current previous sha release wanted="" run_id="" live
  home="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
  shared="$home/shared"
  current="$home/current"
  [[ $EUID -ne 0 ]] || { echo "Run this as the app user, not root." >&2; exit 1; }
  [[ -r "$shared/.env" && -r "$shared/deploy.env" ]] || { echo "Run install.sh first." >&2; exit 1; }
  # shellcheck disable=SC1091
  source "$shared/deploy.env"
  export PATH="$shared/bin:/opt/hrm-node/bin:$PATH" CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1

  if [[ "${1:-}" == --from-github ]]; then
    from_github "$home"
    return
  fi
  if [[ "${1:-}" == --commit ]]; then
    wanted="${2:-}" run_id="${3:-}"
    [[ "$wanted" =~ ^[0-9a-f]{40}$ ]] || { echo "Deploy failed: --commit needs a full commit id." >&2; exit 1; }
  fi

  exec 9>"$shared/deploy.lock"
  # An automatic deploy waits for a running one; a person is told right away.
  flock -w "$([[ -n "$wanted" ]] && echo 1200 || echo 0)" 9 || { echo "Another deploy is running." >&2; exit 1; }
  previous="$(readlink "$current" 2>/dev/null || true)"

  if [[ "${1:-}" == --rollback ]]; then
    release="$(cat "$shared/previous-release" 2>/dev/null || true)"
    [[ -n "$release" && -d "$release" ]] || { echo "No earlier build to go back to." >&2; exit 1; }
    echo "==> Going back to $(basename "$release") (database changes are kept)"
    switch_to "$release"
    [[ -z "$previous" ]] || echo "$previous" > "$shared/previous-release"
    return
  fi

  # The live site and the server's other sites go first.
  renice -n 19 $$ >/dev/null || true
  ionice -c 2 -n 7 -p $$ 2>/dev/null || true

  echo "==> Fetching $HRM_BRANCH"
  git --git-dir="$home/repo.git" fetch -q "$HRM_REPO" "$HRM_BRANCH"
  sha="$(git --git-dir="$home/repo.git" rev-parse FETCH_HEAD)"
  if [[ -n "$wanted" ]]; then
    # Deploy exactly the commit that passed the checks, and only from this branch.
    git --git-dir="$home/repo.git" merge-base --is-ancestor "$wanted" "$sha" \
      || { echo "Deploy failed: ${wanted:0:7} is not on $HRM_BRANCH." >&2; exit 1; }
    sha="$wanted"
    live="${previous##*-}"
    if [[ -n "$live" && "$live" != "${sha:0:7}" ]] \
      && git --git-dir="$home/repo.git" merge-base --is-ancestor "$sha" "$live" 2>/dev/null; then
      echo "==> Skipped: the live version $live is newer than ${sha:0:7}"
      return
    fi
  fi
  release="$home/releases/$(date -u +%Y%m%d%H%M%S)-${sha:0:7}"
  mkdir "$release"
  trap 'echo "Deploy failed; the running version was not changed." >&2; rm -rf "$release"' ERR
  if [[ -n "$run_id" ]]; then
    echo "==> Downloading the build of ${sha:0:7} from GitHub"
    git --git-dir="$home/repo.git" show "$sha:deploy/vps/fetch-build.mjs" > "$release/fetch-build.mjs"
    node "$release/fetch-build.mjs" "$HRM_REPO" "$HRM_BRANCH" "$sha" "$run_id" "$release/build.tar.gz"
    tar -xzf "$release/build.tar.gz" -C "$release" --no-same-owner
    rm "$release/build.tar.gz" "$release/fetch-build.mjs"
    check_build "$release" "$sha"
    ln -s "$shared/.env" "$release/.env"
    cd "$release"
  else
    build_here
  fi

  if [[ -n "$previous" ]]; then
    echo "==> Backing up the database"
    bash "$release/deploy/vps/backup.sh"
  fi
  echo "==> Updating the database"
  (cd apps/api && node scripts/prisma.cjs migrate deploy)
  trap - ERR

  if ! switch_to "$release"; then
    if [[ -n "$previous" && -d "$previous" ]]; then
      echo "The new version did not become healthy; returning to the previous one." >&2
      if switch_to "$previous"; then
        echo "==> The previous version is live again" >&2
      else
        echo "Deploy failed: the previous version is not responding either. Check the site now." >&2
      fi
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

# Used when a person runs this script. It needs about 3 GB of memory.
build_here() {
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
}

# The website build has the site address and API port fixed inside it.
check_build() {
  local expected
  expected="$(
    source "$shared/web.env"
    printf 'commit=%s\nmachine=%s\nnode=%s\nsite=%s\napi=%s' \
      "$2" "$(uname -m)" "$(node --version)" "$NEXT_PUBLIC_URL" "$API_INTERNAL_HOSTPORT"
  )"
  if [[ "$(cat "$1/build-info")" != "$expected" ]]; then
    echo "The build does not fit this server. It has:"; cat "$1/build-info"
    echo "This server needs:"; echo "$expected"
    echo "Deploy failed: the build was made for different server settings."
    return 1
  fi
}

# Entry point of the GitHub Actions SSH key. The key can run nothing else. It
# names a commit, and the server itself downloads and verifies the build of that
# commit, so the key cannot send code. The deploy continues if the connection
# drops. GitHub's log is public, so it gets progress lines only.
from_github() {
  local home="$1" commit="${SSH_ORIGINAL_COMMAND:-}" log pid run_id="" token=""
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "Deploy failed: expected a commit id." >&2; exit 1; }
  # GitHub's token for this one run. It expires when the run ends.
  read -r -t 20 run_id token || true
  [[ "$run_id" =~ ^[0-9]+$ && -n "$token" ]] || { echo "Deploy failed: expected a run number and token." >&2; exit 1; }
  (umask 077; mkdir -p "$home/logs")
  find "$home/logs" -name 'deploy-*.log' -mtime +30 -delete
  log="$home/logs/deploy-$(date -u +%Y%m%d%H%M%S)-${commit:0:7}.log"
  (umask 077; : > "$log")
  setsid bash "$home/deploy.sh" --commit "$commit" "$run_id" >> "$log" 2>&1 <<<"$token" &
  pid=$!
  tail -n +1 -f --pid="$pid" "$log" \
    | grep --line-buffered -E '^(==> |Deploy failed|The new version did not|Another deploy)' || true
  if ! wait "$pid"; then
    echo "The deploy failed. Full log on the server: $log" >&2
    exit 1
  fi
}

switch_to() {
  ln -sfn "$1" "$current.new" && mv -T "$current.new" "$current"
  sudo -n /usr/bin/systemctl restart hrm-api hrm-web
  # A busy server can need minutes to start the app. Switching back too early
  # would only restart it again and keep the site offline for longer.
  local deadline=$((SECONDS + ${HRM_HEALTH_SECONDS:-300}))
  while (( SECONDS < deadline )); do
    if curl -fs -o /dev/null --max-time 5 "http://127.0.0.1:$HRM_API_PORT/health/readiness" \
      && curl -fs -o /dev/null --max-time 5 "http://127.0.0.1:$HRM_WEB_PORT/login"; then
      return 0
    fi
    sleep 2
  done
  return 1
}

main "$@"; exit
