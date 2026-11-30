# Shared by the scripts you run on your own computer (setup.sh, set-keys.sh, deploy.sh,
# rollback.sh). Not run by itself. Every value can be overridden from the environment,
# e.g.  WEOKK_HOST=<the server's IP> deploy/deploy.sh  while DNS is not ready yet.

# The public name of the app: Caddy gets its certificate for it and passkeys are bound to it.
WEOKK_DOMAIN="${WEOKK_DOMAIN:-weokk.app}"
# Where SSH connects. The domain works because its DNS records point straight at the server.
WEOKK_HOST="${WEOKK_HOST:-$WEOKK_DOMAIN}"
# The account setup.sh creates on the server for you: SSH key only, may use sudo.
WEOKK_ADMIN="${WEOKK_ADMIN:-deploy}"
# Your private SSH key; the public half is expected next to it as <key>.pub.
WEOKK_SSH_KEY="${WEOKK_SSH_KEY:-$HOME/.ssh/weokk_ed25519}"

if [ ! -f "$WEOKK_SSH_KEY" ]; then
  echo "SSH key not found: $WEOKK_SSH_KEY (set WEOKK_SSH_KEY to use another one)." >&2
  exit 1
fi

# Only this key is offered, and the server is remembered under one name whether it is
# reached by domain or by IP address.
SSH_OPTS=(-i "$WEOKK_SSH_KEY" -o IdentitiesOnly=yes -o HostKeyAlias="$WEOKK_DOMAIN" -o StrictHostKeyChecking=accept-new)

# admin_ssh <command…>: run a command on the server as the admin user.
admin_ssh() {
  ssh "${SSH_OPTS[@]}" "$WEOKK_ADMIN@$WEOKK_HOST" "$@"
}
