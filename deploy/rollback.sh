#!/usr/bin/env bash
# Returns the server to an earlier release. Run it from your computer:
#
#   deploy/rollback.sh <user>@<host>              back to the release before the live one
#   deploy/rollback.sh <user>@<host> <release>    back to a named release
#   deploy/rollback.sh <user>@<host> --list       show the releases on the server
#
# It only switches the code. The database is not touched: if the release you are leaving
# added a migration, the older code may not understand the newer schema. In that case
# also restore the backup taken before that deploy (docs/deploy.md, "Restoring a backup").
set -euo pipefail

TARGET="${1:?Usage: deploy/rollback.sh <user>@<host> [<release> | --list]}"
WANTED="${2:-}"

ssh "$TARGET" WANTED="$WANTED" 'bash -s' <<'REMOTE'
set -euo pipefail
cd /srv/weok/releases
CURRENT="$(basename "$(readlink /srv/weok/current)")"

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

ln -sfn "/srv/weok/releases/$WANTED" /srv/weok/current
sudo /usr/bin/systemctl restart weok
for _ in $(seq 1 20); do
  if curl -fsS --max-time 2 http://127.0.0.1:3100/health >/dev/null 2>&1; then
    echo "Now live: $WANTED (was $CURRENT)"
    [ -f "/var/lib/weok/backups/pre-$CURRENT.db" ] && echo "Database backup from before $CURRENT: /var/lib/weok/backups/pre-$CURRENT.db"
    exit 0
  fi
  sleep 1
done
echo "!! $WANTED does not answer either." >&2
sudo /usr/bin/systemctl status weok --no-pager || true
exit 1
REMOTE
