#!/usr/bin/env bash
# Ships the current commit to the server. Run it on your own computer, in the repository:
#
#   deploy/deploy.sh
#
# It runs the tests, builds the web app here, copies a new release to the server, backs up
# the database (migrations run when the new server starts), switches to the release,
# restarts the service and checks that it answers. If it does not, it switches back. The
# last 5 releases stay on the server for rollback.sh.
#
# Needs: bash, ssh, tar, git, curl, node/npm (on Windows: Git Bash or WSL).
set -euo pipefail

KEEP=5
cd "$(dirname "${BASH_SOURCE[0]}")/.."
. deploy/lib.sh

if [ -n "$(git status --porcelain)" ]; then
  echo "There are uncommitted changes. Commit or stash them: a release is always a commit." >&2
  exit 1
fi
RELEASE="$(date -u +%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD)"

echo "== Is the server ready?"
admin_ssh 'sudo test -s /etc/weokk/env' \
  || { echo "The server has no /etc/weokk/env yet (or cannot be reached). Run deploy/setup.sh, then deploy/set-keys.sh." >&2; exit 1; }

echo "== Checks"
npm run typecheck
npm test
npm run build

echo "== Copy release $RELEASE"
# Only what the server needs: sources of server and shared, the built web app, the manifests.
COPYFILE_DISABLE=1 tar -czf - \
  package.json package-lock.json \
  shared/package.json shared/src \
  server/package.json server/src server/migrations \
  web/package.json web/dist \
  | admin_ssh "umask 022 && mkdir -p /srv/weokk/releases/$RELEASE && tar -xzf - -C /srv/weokk/releases/$RELEASE"

echo "== Install, back up, switch"
admin_ssh RELEASE="$RELEASE" KEEP="$KEEP" 'bash -s' <<'REMOTE'
set -euo pipefail
umask 022
DIR="/srv/weokk/releases/$RELEASE"
DB=/var/lib/weokk/weok.db
BACKUPS=/var/lib/weokk/backups
PREVIOUS="$(readlink /srv/weokk/current 2>/dev/null || true)"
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

# A consistent copy of the database before the new release can migrate it. The data
# belongs to the weokk user, so the copy is made as that user.
if sudo test -f "$DB"; then
  sudo -u weokk /usr/bin/node server/src/cli.ts backup "$DB" "$BACKUPS/pre-$RELEASE.db" >/dev/null
  echo "   database backed up to $BACKUPS/pre-$RELEASE.db"
  sudo -u weokk sh -c "ls -1t $BACKUPS/pre-*.db | tail -n +$((KEEP + 1)) | xargs -r rm -f"
fi

ln -sfn "$DIR" /srv/weokk/current
sudo systemctl restart weokk

if healthy; then
  echo "   $RELEASE is live"
else
  echo "!! The new release does not answer." >&2
  if [ -n "$PREVIOUS" ] && [ -d "$PREVIOUS" ]; then
    ln -sfn "$PREVIOUS" /srv/weokk/current
    sudo systemctl restart weokk
    echo "!! Switched back to $(basename "$PREVIOUS")." >&2
    echo "!! If the new release had already migrated the database, restore" >&2
    echo "!! $BACKUPS/pre-$RELEASE.db (see docs/deploy.md, 'Restoring a backup')." >&2
  fi
  sudo systemctl status weokk --no-pager || true
  exit 1
fi

# Keep the newest releases; the live one always stays.
cd /srv/weokk/releases
ls -1d */ | sed 's#/##' | sort -r | tail -n +$((KEEP + 1)) | { grep -vxF "$RELEASE" || true; } | xargs -r rm -rf
REMOTE

echo "== From outside"
if curl -fsS --max-time 10 "https://$WEOKK_DOMAIN/health" >/dev/null 2>&1; then
  echo "   https://$WEOKK_DOMAIN answers"
else
  echo "!! The app runs on the server, but https://$WEOKK_DOMAIN/health did not answer from here." >&2
  echo "!! On a first deploy Caddy may need a minute for its certificate; otherwise see" >&2
  echo "!! docs/deploy.md, 'Looking at what the server does'." >&2
fi

echo "== Done: $RELEASE"
