#!/usr/bin/env bash
# The app's admin commands ON THE SERVER, installed as /usr/local/sbin/weokk:
#
#   sudo weokk invite                    single-use invite link for a new home
#   sudo weokk make-admin <member id>    make a member a system admin
#   sudo weokk calendar-debug            what the sync makes of every linked calendar
#
# It reads the server's settings from /etc/weokk/env (root only) and runs the command of
# the live release as the unprivileged weokk user, like the service itself.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || exec sudo "$0" "$@"
[ -s /etc/weokk/env ] || { echo "/etc/weokk/env is missing: run deploy/set-keys.sh on your computer first." >&2; exit 1; }
[ -d /srv/weokk/current ] || { echo "Nothing is deployed yet: run deploy/deploy.sh on your computer first." >&2; exit 1; }

set -a
. /etc/weokk/env
set +a
export NODE_ENV=production
cd /srv/weokk/current
exec runuser -u weokk -- /usr/bin/node server/src/cli.ts "$@"
