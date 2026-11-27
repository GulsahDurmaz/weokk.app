# Deploying weok

Everything here is prepared but **has not been run against a real server yet**: no domain
and no provider are chosen. Expect to fix small things on the first run.

The files:

| File | What it is |
| --- | --- |
| `deploy/setup-server.sh` | One-time setup of a fresh Ubuntu LTS server |
| `deploy/Caddyfile` | HTTPS, the built web app, `/api` passed on to Node. The domain is a variable |
| `deploy/weok.service` | systemd unit: runs the server as the unprivileged user `weok` |
| `deploy/deploy.sh` | Ships the current commit: tests, build, copy, database backup, switch, health check |
| `deploy/rollback.sh` | Returns to an earlier release (the last 5 are kept) |

On the server:

| Path | What lives there |
| --- | --- |
| `/srv/weok/releases/<time>-<commit>/` | One directory per release |
| `/srv/weok/current` | Symlink to the live release |
| `/var/lib/weok/weok.db` | The database |
| `/var/lib/weok/backups/` | Nightly copies (`weok-YYYY-MM-DD.db`, 14 kept) and one before each deploy (`pre-<release>.db`, 5 kept) |
| `/etc/weok/env` | Domain, paths and the two secret keys |

## What you have to do yourself

### Once you have picked a domain and a server

1. **Server:** any provider, in Europe. Ubuntu LTS (24.04 or newer), 2 vCPU and 2–4 GB RAM
   are plenty. Turn on the provider's weekly disk backup if it has one.
2. **SSH key:** create the server with your public SSH key, and log in with a normal user
   that may use `sudo` (not as root). The setup script turns password logins off and
   refuses to run if that user has no key.
3. **DNS:** point the domain's `A` record (and `AAAA` if the server has IPv6) at the
   server, and `www` as well. Caddy can only get its certificate once this resolves.
4. **Keys:** generate both and **save them in your password manager first**:
   - `WEOK_SECRET_KEY`: `openssl rand -hex 32`
   - `WEOK_VAPID_PRIVATE_KEY`: `npm run vapid-key` (in this repository)

### First installation

```sh
# From your computer: copy the deploy files to the server and run the setup there.
scp -r deploy <user>@<server>:weok-deploy
ssh <user>@<server>
sudo bash weok-deploy/setup-server.sh <domain> <user>
sudo nano /etc/weok/env        # paste the two keys
exit                           # log out once, so the new group membership applies

# Back on your computer:
deploy/deploy.sh <user>@<server>
```

Then create the first home. On the server:

```sh
cd /srv/weok/current
sudo -u weok env $(sudo grep -v '^#' /etc/weok/env | xargs) node server/src/cli.ts invite
```

Open the printed link on your phone. The owner of this first home is the system admin.

### On the iPhone

1. Open the site in Safari, Share → **Add to Home Screen**. Passkeys and notifications
   only work fully from the installed app.
2. Passkeys created on `localhost` during development do not carry over: the passkey is
   bound to the domain. Everyone sets up again through an invite link.
3. Settings → **Turn on notifications**, then **Send a test**. This is the first time push
   meets Apple's real push service; if nothing arrives, look at the server log (below).
4. Settings → Calendars → **Add this app's calendar to iPhone**.

## Every later release

```sh
deploy/deploy.sh <user>@<server>
```

It refuses to run with uncommitted changes. If the new release does not answer within 20
seconds it switches back by itself and says so.

## Going back

```sh
deploy/rollback.sh <user>@<server> --list
deploy/rollback.sh <user>@<server>              # the release before the live one
deploy/rollback.sh <user>@<server> <release>
```

Rolling back switches the code only. Migrations are never undone. If the release you
leave had added a migration, restore the database from before it, too:

### Restoring a backup

```sh
ssh <user>@<server>
sudo systemctl stop weok
sudo -u weok cp /var/lib/weok/weok.db /var/lib/weok/weok.db.broken   # keep what is there
sudo -u weok cp /var/lib/weok/backups/<file>.db /var/lib/weok/weok.db
sudo -u weok rm -f /var/lib/weok/weok.db-wal /var/lib/weok/weok.db-shm
sudo systemctl start weok
```

Everything entered after that backup is lost. Try this once on purpose before you rely on it.

## The keys

- `WEOK_SECRET_KEY` and `WEOK_VAPID_PRIVATE_KEY` live in `/etc/weok/env` and in your
  password manager, **nowhere else**: not in the repository, not next to the backups.
- A database backup without the secret key can be stored anywhere; the calendar links and
  notification subscriptions in it are unreadable.
- **Losing `WEOK_SECRET_KEY`:** calendar links must be entered again and notifications
  turned on again. Nothing else is lost.
- **Replacing `WEOK_VAPID_PRIVATE_KEY`:** every device stops receiving notifications until
  they are turned on again.
- Copy the backups off the server regularly (the nightly ones only protect against
  mistakes, not against losing the server):
  `scp <user>@<server>:/var/lib/weok/backups/weok-$(date +%F).db .`

## Looking at what the server does

```sh
sudo systemctl status weok
sudo journalctl -u weok -f              # the server's log
sudo tail -f /var/log/caddy/weok.log    # requests
```

A job or a calendar read that fails three times in a row sends the system admins a push.

## Not done yet

- **Rate limiting** on the sign-in and invite endpoints (the system design asks for it).
  Stock Caddy has no rate limiter, and the server has none either.
- **Off-site backups** are a manual `scp` for now.
- **Restoring from backup** has never been tried.
- **Monitoring** beyond the admin push: nothing checks from outside that the site is up.
