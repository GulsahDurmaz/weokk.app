#!/usr/bin/env bash
# Ships the current commit to the server. Run it from your computer, in the repository:
#
#   deploy/deploy.sh <user>@<host>
#
# It runs the tests, builds the web app, copies a new release to the server, backs up the
# database (migrations run when the new server starts), switches to the release, restarts
# the service and checks that it answers. If it does not, it switches back. The last 5
# releases stay on the server for rollback.sh.
#
# Needs: bash, ssh, tar, git, node/npm (on Windows: Git Bash or WSL).
set -euo pipefail

TARGET="${1:?Usage: deploy/deploy.sh <user>@<host>}"
KEEP=5
cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [ -n "$(git status --porcelain)" ]; then
  echo "There are uncommitted changes. Commit or stash them: a release is always a commit." >&2
  exit 1
fi
RELEASE="$(date -u +%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD)"

echo "== Checks"
npm run typecheck
npm test
npm run build

echo "== Copy release $RELEASE"
# Only what the server needs: sources of server and shared, the built web app, the manifests.
tar -czf - \
  package.json package-lock.json \
  shared/package.json shared/src \
  server/package.json server/src server/migrations \
  web/package.json web/dist \
  deploy \
  | ssh "$TARGET" "mkdir -p /srv/weok/releases/$RELEASE && tar -xzf - -C /srv/weok/releases/$RELEASE"

echo "== Install, back up, switch"
ssh "$TARGET" RELEASE="$RELEASE" KEEP="$KEEP" 'bash -s' <<'REMOTE'
set -euo pipefail
DIR="/srv/weok/releases/$RELEASE"
PREVIOUS="$(readlink /srv/weok/current 2>/dev/null || true)"
healthy() {
  for _ in $(seq 1 20); do
    curl -fsS --max-time 2 http://127.0.0.1:3100/health >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

cd "$DIR"
# Production dependencies of the server only; the web app is already built.
npm ci --omit=dev --workspace server --workspace shared --include-workspace-root

# A consistent copy of the database before the new release can migrate it.
if [ -f /var/lib/weok/weok.db ]; then
  node server/src/cli.ts backup /var/lib/weok/weok.db "/var/lib/weok/backups/pre-$RELEASE.db"
  echo "   database backed up to /var/lib/weok/backups/pre-$RELEASE.db"
  ls -1t /var/lib/weok/backups/pre-*.db 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
fi

ln -sfn "$DIR" /srv/weok/current
sudo /usr/bin/systemctl restart weok

if healthy; then
  echo "   $RELEASE is live"
else
  echo "!! The new release does not answer." >&2
  if [ -n "$PREVIOUS" ] && [ -d "$PREVIOUS" ]; then
    ln -sfn "$PREVIOUS" /srv/weok/current
    sudo /usr/bin/systemctl restart weok
    echo "!! Switched back to $(basename "$PREVIOUS")." >&2
    echo "!! If the new release had already migrated the database, restore" >&2
    echo "!! /var/lib/weok/backups/pre-$RELEASE.db (see docs/deploy.md, 'Restoring a backup')." >&2
  fi
  sudo /usr/bin/systemctl status weok --no-pager || true
  exit 1
fi

# Keep the newest releases, never the live one's predecessor chain beyond KEEP.
cd /srv/weok/releases
ls -1d */ | sed 's#/##' | sort -r | tail -n +$((KEEP + 1)) | xargs -r rm -rf
REMOTE

echo "== Done: $RELEASE"
