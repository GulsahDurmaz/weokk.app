#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu LTS server for weok. Run it ON THE SERVER, as root:
#
#   sudo bash setup-server.sh <domain> <deploy-user>
#
#   <domain>       e.g. weok.app (its DNS A/AAAA records must already point to this server)
#   <deploy-user>  the account you log in with over SSH; deploy.sh uses it too
#
# It installs Node and Caddy, opens only ports 22/80/443, turns off password logins,
# turns on automatic security updates, creates the unprivileged "weok" user and puts the
# service and web server configuration in place. It does not deploy the app: run
# deploy.sh from your computer afterwards. Safe to run again.
set -euo pipefail

DOMAIN="${1:?Usage: setup-server.sh <domain> <deploy-user>}"
DEPLOY_USER="${2:?Usage: setup-server.sh <domain> <deploy-user>}"
NODE_MAJOR=24
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

[ "$(id -u)" -eq 0 ] || { echo "Run this as root (sudo)." >&2; exit 1; }
id "$DEPLOY_USER" >/dev/null 2>&1 || { echo "No such user: $DEPLOY_USER" >&2; exit 1; }

# Password logins are about to be switched off. Refuse to do that unless the deploy user
# can get in with a key, or the server would lock everyone out.
KEYS="$(getent passwd "$DEPLOY_USER" | cut -d: -f6)/.ssh/authorized_keys"
[ -s "$KEYS" ] || { echo "$DEPLOY_USER has no SSH key in $KEYS. Add one first (ssh-copy-id)." >&2; exit 1; }

echo "== Packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get -y upgrade
apt-get -y install curl ca-certificates gnupg ufw unattended-upgrades debian-keyring debian-archive-keyring apt-transport-https build-essential python3

echo "== Node $NODE_MAJOR"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" != "$NODE_MAJOR" ]; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get -y install nodejs
fi
node --version

echo "== Caddy"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get -y install caddy
fi

echo "== Firewall: 22, 80, 443 only"
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp # HTTP/3
ufw --force enable

echo "== SSH: keys only"
cat > /etc/ssh/sshd_config.d/10-weok.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
EOF
sshd -t
systemctl reload ssh

echo "== Automatic security updates"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF

echo "== Users and directories"
# The app runs as "weok": no login, no home, no privileges.
id weok >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin weok
# The deploy user may read the data directory (to back it up before a release).
usermod -aG weok "$DEPLOY_USER"
# Caddy serves the built web app from the releases.
install -d -o "$DEPLOY_USER" -g weok -m 2755 /srv/weok /srv/weok/releases
# The database and its backups: the app and the weok group, nobody else.
install -d -o weok -g weok -m 2770 /var/lib/weok /var/lib/weok/backups
install -d -o root -g weok -m 750 /etc/weok

echo "== Environment file"
if [ ! -f /etc/weok/env ]; then
  cat > /etc/weok/env <<EOF
# Settings and secrets of the weok server. Keep a copy of the two keys in your password
# manager, NOT with the server's backups: see docs/deploy.md.
WEOK_ORIGIN=https://$DOMAIN
WEOK_DB=/var/lib/weok/weok.db
WEOK_BACKUP_DIR=/var/lib/weok/backups
WEOK_VAPID_SUBJECT=https://$DOMAIN
# 32 random bytes as 64 hex characters:  openssl rand -hex 32
WEOK_SECRET_KEY=
# From your computer:  npm run vapid-key
WEOK_VAPID_PRIVATE_KEY=
EOF
  echo "   created /etc/weok/env. Fill in the two keys before the first deploy."
fi
chown root:weok /etc/weok/env
chmod 640 /etc/weok/env

echo "== Service"
install -m 644 "$HERE/weok.service" /etc/systemd/system/weok.service
systemctl daemon-reload
systemctl enable weok

# The deploy user may restart the app, and nothing else, without a password.
cat > /etc/sudoers.d/weok <<EOF
$DEPLOY_USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart weok, /usr/bin/systemctl status weok, /usr/bin/systemctl is-active weok
EOF
chmod 440 /etc/sudoers.d/weok
visudo -cf /etc/sudoers.d/weok

echo "== Caddy"
install -m 644 "$HERE/Caddyfile" /etc/caddy/Caddyfile
echo "WEOK_DOMAIN=$DOMAIN" > /etc/caddy/weok.env
install -d /etc/systemd/system/caddy.service.d
cat > /etc/systemd/system/caddy.service.d/weok.conf <<'EOF'
[Service]
EnvironmentFile=/etc/caddy/weok.env
EOF
install -d -o caddy -g caddy /var/log/caddy
systemctl daemon-reload
WEOK_DOMAIN="$DOMAIN" caddy validate --config /etc/caddy/Caddyfile
systemctl enable caddy
systemctl restart caddy

cat <<EOF

Done. Next:
  1. Put the two keys into /etc/weok/env (sudo nano /etc/weok/env).
  2. Log out and in again, so that $DEPLOY_USER is in the weok group.
  3. From your computer:  deploy/deploy.sh $DEPLOY_USER@$DOMAIN
EOF
