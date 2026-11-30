#!/usr/bin/env bash
# One-time setup of the server. Run it on your own computer, in the repository:
#
#   deploy/setup.sh            the first time: logs in as root
#   deploy/setup.sh --again    any later time: logs in as the admin user and uses sudo
#
# It copies deploy/ and your public SSH key to the server and runs setup-server.sh there.
# Only after it has seen that the new admin user can log in and use sudo does it switch
# off root login and password login, so a mistake cannot lock you out.
#
# Next: deploy/set-keys.sh, then deploy/deploy.sh (docs/deploy.md has the whole order).
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
. deploy/lib.sh

case "${1:-}" in
  "") LOGIN=root; SUDO="" ;;
  --again) LOGIN="$WEOKK_ADMIN"; SUDO="sudo " ;;
  *) echo "Usage: deploy/setup.sh [--again]" >&2; exit 1 ;;
esac
[ -f "$WEOKK_SSH_KEY.pub" ] || { echo "Public key not found: $WEOKK_SSH_KEY.pub" >&2; exit 1; }

echo "== Copy the setup files to $LOGIN@$WEOKK_HOST"
# The public key travels inside the archive as admin.pub. COPYFILE_DISABLE keeps macOS
# from adding its own "._" files.
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp deploy/* "$STAGE/"
cp "$WEOKK_SSH_KEY.pub" "$STAGE/admin.pub"
COPYFILE_DISABLE=1 tar -czf - -C "$STAGE" . \
  | ssh "${SSH_OPTS[@]}" "$LOGIN@$WEOKK_HOST" \
      "${SUDO}sh -c 'rm -rf /opt/weokk-setup && mkdir -m 700 /opt/weokk-setup && tar -xzf - -C /opt/weokk-setup --no-same-owner'"

echo "== Set up the server"
ssh "${SSH_OPTS[@]}" "$LOGIN@$WEOKK_HOST" \
  "${SUDO}bash /opt/weokk-setup/setup-server.sh '$WEOKK_DOMAIN' '$WEOKK_ADMIN'"

echo "== Check that $WEOKK_ADMIN can log in and use sudo"
if ! ssh "${SSH_OPTS[@]}" -o BatchMode=yes "$WEOKK_ADMIN@$WEOKK_HOST" 'sudo -n true'; then
  echo "!! $WEOKK_ADMIN@$WEOKK_HOST cannot log in with $WEOKK_SSH_KEY or cannot use sudo." >&2
  echo "!! Root login was left as it is. Find out why, then run this script again." >&2
  exit 1
fi

echo "== SSH: keys only, no root"
admin_ssh 'sudo bash /opt/weokk-setup/setup-server.sh --lock-ssh'

cat <<EOF

The server is set up. From now on log in as $WEOKK_ADMIN:
  ssh -i $WEOKK_SSH_KEY $WEOKK_ADMIN@$WEOKK_HOST

Next:
  deploy/set-keys.sh     paste the two keys (once)
  deploy/deploy.sh       ship the app
EOF
