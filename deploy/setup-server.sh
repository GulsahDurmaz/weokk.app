#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 server for weokk. It runs ON THE SERVER as root;
# you do not start it yourself: deploy/setup.sh copies it there and runs it.
#
#   setup-server.sh <domain> <admin-user>   everything except the SSH lock-down
#   setup-server.sh --lock-ssh              no root login, no password login
#
# The first form creates the admin user (your SSH key from admin.pub next to this file,
# sudo without a password), installs Node and Caddy, opens only ports 22/80/443, turns on
# automatic security updates, creates the unprivileged "weokk" user, the directories and
# the systemd service. It does not deploy the app and does not write the keys.
# Safe to run again.
set -euo pipefail

NODE_MAJOR=26 # the version the app is developed and tested with
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

[ "$(id -u)" -eq 0 ] || { echo "Run this as root." >&2; exit 1; }

if [ "${1:-}" = "--lock-ssh" ]; then
  # Refuse unless somebody other than root can get in with a key and use sudo.
  ADMIN="$(cat /etc/weokk/admin-user 2>/dev/null || true)"
  [ -n "$ADMIN" ] && [ -s "/home/$ADMIN/.ssh/authorized_keys" ] && [ -f /etc/sudoers.d/90-weokk-admin ] \
    || { echo "The admin user is not set up yet; SSH stays as it is." >&2; exit 1; }
  # sshd uses the first value it reads, and this file sorts before the provider's own
  # (50-cloud-init.conf), so these win.
  cat > /etc/ssh/sshd_config.d/10-weokk.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
EOF
  sshd -t
  systemctl reload-or-restart ssh
  echo "   root login and password login are off"
  exit 0
fi

DOMAIN="${1:?Usage: setup-server.sh <domain> <admin-user>}"
ADMIN="${2:?Usage: setup-server.sh <domain> <admin-user>}"
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] || { echo "Not a domain name: $DOMAIN" >&2; exit 1; }
[[ "$ADMIN" =~ ^[a-z][a-z0-9_-]{0,31}$ ]] && [ "$ADMIN" != root ] && [ "$ADMIN" != weokk ] \
  || { echo "Not a usable admin user name: $ADMIN" >&2; exit 1; }
[ -s "$HERE/admin.pub" ] && ssh-keygen -l -f "$HERE/admin.pub" >/dev/null \
  || { echo "$HERE/admin.pub is missing or is not a public SSH key." >&2; exit 1; }

echo "== Admin user $ADMIN"
id "$ADMIN" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$ADMIN"
usermod -aG sudo "$ADMIN"
install -d -o "$ADMIN" -g "$ADMIN" -m 700 "/home/$ADMIN/.ssh"
install -o "$ADMIN" -g "$ADMIN" -m 600 "$HERE/admin.pub" "/home/$ADMIN/.ssh/authorized_keys"
# The account has no password (key only), so sudo must not ask for one.
echo "$ADMIN ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/90-weokk-admin
chmod 440 /etc/sudoers.d/90-weokk-admin
visudo -cf /etc/sudoers.d/90-weokk-admin >/dev/null
install -d -o root -g root -m 700 /etc/weokk
echo "$ADMIN" > /etc/weokk/admin-user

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
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  chmod 644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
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

echo "== Automatic security updates"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
# A kernel or library fix only takes effect after a restart: do it by itself, at night
# (server time is UTC). The app is back within a minute and catches up on missed jobs.
cat > /etc/apt/apt.conf.d/52weokk-reboot <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "03:30";
EOF
systemctl enable --now unattended-upgrades

echo "== The weokk user and its directories"
# The app runs as "weokk": no login, no home, no privileges.
id weokk >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin weokk
# Releases: written by the admin user (deploy.sh), read by the app and by Caddy.
install -d -o "$ADMIN" -g "$ADMIN" -m 755 /srv/weokk /srv/weokk/releases
# The database and its backups: the app only.
install -d -o weokk -g weokk -m 750 /var/lib/weokk /var/lib/weokk/backups

echo "== Helper commands"
# weokk-write-env: writes /etc/weokk/env (used by deploy/set-keys.sh).
# weokk: the app's admin commands with the server's settings, e.g.  sudo weokk invite
install -o root -g root -m 755 "$HERE/write-env.sh" /usr/local/sbin/weokk-write-env
install -o root -g root -m 755 "$HERE/weokk-cli.sh" /usr/local/sbin/weokk

echo "== Service"
install -o root -g root -m 644 "$HERE/weokk.service" /etc/systemd/system/weokk.service
systemctl daemon-reload
systemctl enable weokk # started by the first deploy

echo "== Caddy for $DOMAIN"
install -o root -g root -m 644 "$HERE/Caddyfile" /etc/caddy/Caddyfile
echo "WEOK_DOMAIN=$DOMAIN" > /etc/caddy/weokk.env
install -d /etc/systemd/system/caddy.service.d
cat > /etc/systemd/system/caddy.service.d/weokk.conf <<'EOF'
[Service]
EnvironmentFile=/etc/caddy/weokk.env
EOF
install -d -o caddy -g caddy /var/log/caddy
systemctl daemon-reload
# As the caddy user: validating as root would leave a root-owned log file behind.
runuser -u caddy -- env WEOK_DOMAIN="$DOMAIN" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl enable caddy
systemctl restart caddy

echo "== Server setup finished"
