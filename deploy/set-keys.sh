#!/usr/bin/env bash
# Puts the two secret keys on the server, in /etc/weokk/env (readable by root only).
# Run it on your own computer, once, after deploy/setup.sh:
#
#   deploy/set-keys.sh             asks you to paste both keys; nothing is shown as you paste
#   deploy/set-keys.sh --replace   overwrite keys that are already there
#                                  (read docs/deploy.md, "The keys", before you do)
#
# Generate the keys first and save them in your password manager:
#   WEOK_SECRET_KEY          openssl rand -hex 32
#   WEOK_VAPID_PRIVATE_KEY   npm run vapid-key
#
# The keys go from the prompt straight through SSH: they are never printed, never written
# to a file on this computer and never passed as a command argument.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
. deploy/lib.sh

FLAG="${1:-}"
[ -z "$FLAG" ] || [ "$FLAG" = "--replace" ] || { echo "Usage: deploy/set-keys.sh [--replace]" >&2; exit 1; }

# ask <NAME>: reads one pasted value without showing it, into the variable VALUE.
# A copied "NAME=value" line and stray spaces are accepted.
ask() {
  IFS= read -rs -p "Paste $1 and press Enter (it stays hidden): " VALUE </dev/tty
  echo >/dev/tty
  VALUE="${VALUE#"${VALUE%%[![:space:]]*}"}"
  VALUE="${VALUE%"${VALUE##*[![:space:]]}"}"
  VALUE="${VALUE#"$1"=}"
}

ask WEOK_SECRET_KEY
SECRET="$VALUE"
[[ "$SECRET" =~ ^[0-9a-fA-F]{64}$ || "$SECRET" =~ ^[A-Za-z0-9+/]{43}=?$ ]] \
  || { echo "That is not a secret key: 64 hex characters are expected (openssl rand -hex 32). Got ${#SECRET} characters." >&2; exit 1; }

ask WEOK_VAPID_PRIVATE_KEY
VAPID="$VALUE"
[[ "$VAPID" =~ ^[A-Za-z0-9_-]{43}$ ]] \
  || { echo "That is not a VAPID key: 43 characters are expected (npm run vapid-key). Got ${#VAPID} characters." >&2; exit 1; }
unset VALUE

echo "== Write /etc/weokk/env on $WEOKK_HOST"
# printf is part of the shell, so the keys do not show up in the process list.
printf '%s\n%s\n' "$SECRET" "$VAPID" | admin_ssh "sudo /usr/local/sbin/weokk-write-env $FLAG"
unset SECRET VAPID
echo "== Done"
