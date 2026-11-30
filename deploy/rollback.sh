#!/usr/bin/env bash
# Returns the server to an earlier release. Run it on your own computer:
#
#   deploy/rollback.sh              back to the release before the live one
#   deploy/rollback.sh <release>    back to a named release
#   deploy/rollback.sh --list       show the releases on the server
#
# It only switches the code. The database is not touched: if the release you are leaving
# added a migration, the older code may not understand the newer schema. In that case
# also restore the backup taken before that deploy (docs/deploy.md, "Restoring a backup").
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
. deploy/lib.sh
WANTED="${1:-}"
[[ "$WANTED" =~ ^(--list|[0-9a-f-]*)$ ]] || { echo "Not a release name: $WANTED" >&2; exit 1; }

admin_ssh WANTED="$WANTED" 'bash -s' <<'REMOTE'
set -euo pipefail
cd /srv/weokk/releases
CURRENT="$(basename "$(readlink /srv/weokk/current)")"

if [ "$WANTED" = "--list" ]; then
  for release in $(ls -1d */ | sed 's#/##' | sort -r); do
    [ "$release" = "$CURRENT" ] && echo "* $release (live)" || echo "  $release"
  done
  exit 0
fi

if [ -z "$WANTED" ]; then
  # The newest release that is older than the live one.
  WANTED="$(ls -1d */ | sed 's#/##' | sort -r | awk -v current="$CURRENT" '$0 < current { print; exit }')"
  [ -n "$WANTED" ] || { echo "There is no release older than $CURRENT." >&2; exit 1; }
fi
[ -d "$WANTED" ] || { echo "No such release: $WANTED" >&2; exit 1; }

ln -sfn "/srv/weokk/releases/$WANTED" /srv/weokk/current
sudo systemctl restart weokk
for _ in $(seq 1 20); do
  if curl -fsS --max-time 2 http://127.0.0.1:3100/health >/dev/null 2>&1; then
    echo "Now live: $WANTED (was $CURRENT)"
    if sudo test -f "/var/lib/weokk/backups/pre-$CURRENT.db"; then
      echo "Database backup from before $CURRENT: /var/lib/weokk/backups/pre-$CURRENT.db"
    fi
    exit 0
  fi
  sleep 1
done
echo "!! $WANTED does not answer either." >&2
sudo systemctl status weokk --no-pager || true
exit 1
REMOTE
