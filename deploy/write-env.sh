#!/usr/bin/env bash
# Writes /etc/weokk/env, the settings and secrets of the weokk server. Runs ON THE SERVER
# as root, installed as /usr/local/sbin/weokk-write-env; deploy/set-keys.sh calls it.
#
# The two keys arrive on standard input, one per line (WEOK_SECRET_KEY, then
# WEOK_VAPID_PRIVATE_KEY): never as arguments, where other users could see them, and
# they are never printed. The file is readable by root only; systemd reads it for the
# service before it drops to the weokk user.
#
#   weokk-write-env             refuses if keys are already there
#   weokk-write-env --replace   overwrites them (see docs/deploy.md, "The keys", first)
set -euo pipefail
umask 077

[ "$(id -u)" -eq 0 ] || { echo "Run this as root." >&2; exit 1; }
REPLACE=0
[ "${1:-}" = "--replace" ] && REPLACE=1

IFS= read -r SECRET || true
IFS= read -r VAPID || true

# 32 bytes as 64 hex characters or as base64.
[[ "$SECRET" =~ ^[0-9a-fA-F]{64}$ || "$SECRET" =~ ^[A-Za-z0-9+/]{43}=?$ ]] \
  || { echo "WEOK_SECRET_KEY does not look right (64 hex characters expected). Nothing was written." >&2; exit 1; }
# 32 bytes as base64url.
[[ "$VAPID" =~ ^[A-Za-z0-9_-]{43}$ ]] \
  || { echo "WEOK_VAPID_PRIVATE_KEY does not look right (43 characters from 'npm run vapid-key' expected). Nothing was written." >&2; exit 1; }

. /etc/caddy/weokk.env # WEOK_DOMAIN, written by setup-server.sh
[ -n "${WEOK_DOMAIN:-}" ] || { echo "No domain in /etc/caddy/weokk.env: run deploy/setup.sh first." >&2; exit 1; }

if [ "$REPLACE" -eq 0 ] && grep -q '^WEOK_SECRET_KEY=.' /etc/weokk/env 2>/dev/null; then
  echo "/etc/weokk/env already holds keys. Nothing was changed." >&2
  echo "Replacing them has consequences (docs/deploy.md, 'The keys'); if you mean it: deploy/set-keys.sh --replace" >&2
  exit 1
fi

install -d -o root -g root -m 700 /etc/weokk
NEW="$(mktemp /etc/weokk/env.XXXXXX)"
trap 'rm -f "$NEW"' EXIT
cat > "$NEW" <<EOF
# Settings and secrets of the weokk server, written by weokk-write-env.
# Keep the two keys in your password manager as well, NOT with the server's backups.
WEOK_ORIGIN=https://$WEOK_DOMAIN
WEOK_VAPID_SUBJECT=https://$WEOK_DOMAIN
WEOK_DB=/var/lib/weokk/weok.db
WEOK_BACKUP_DIR=/var/lib/weokk/backups
WEOK_SECRET_KEY=$SECRET
WEOK_VAPID_PRIVATE_KEY=$VAPID
EOF
chown root:root "$NEW"
chmod 600 "$NEW"
mv "$NEW" /etc/weokk/env
echo "   /etc/weokk/env written (readable by root only)"

# A running app picks the settings up with a restart.
if [ -e /srv/weokk/current ]; then
  systemctl restart weokk
  echo "   weokk restarted"
fi
