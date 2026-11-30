# Deploying weokk

One server (Hetzner Cloud, Ubuntu 24.04), the domain **weokk.app**, and everything is run
from your Mac, where the SSH key lives (`~/.ssh/weokk_ed25519`).

The app is live at weokk.app, set up and released with these scripts. Every script can be
run again. Scripts that have not been needed yet (`deploy/rollback.sh`,
`deploy/setup.sh --again`) have only been syntax-checked.

## The first time, in order

All commands are typed on the Mac, in the repository folder.

### 0. Before you start

```sh
git pull
npm ci
node --version                       # 22.18 or newer; the server gets Node 26
dig +short weokk.app                 # must print the server's IPv4 address
ssh -i ~/.ssh/weokk_ed25519 root@weokk.app true    # must return without asking for a password
```

- The last command asks once whether to trust the server: answer `yes`.
- In Cloudflare the `A` and `AAAA` records of `weokk.app` must stay **DNS only** (grey
  cloud), or Caddy cannot get its certificate. Add the same two records for `www`
  (DNS only) so that `www.weokk.app` redirects; without them only the log complains.
- If the name does not resolve yet, put `WEOKK_HOST=<the server's IPv4>` in front of each
  `deploy/…` command below.

### 1. Create the two keys and save them

```sh
openssl rand -hex 32                 # WEOK_SECRET_KEY: 64 characters
npm run vapid-key                    # WEOK_VAPID_PRIVATE_KEY: the 43 characters after the "="
```

**Save both in your password manager now.** They are shown in your terminal only; nothing
writes them to a file. When both are saved, clear the window (`clear`, or close it).

### 2. Set up the server (once)

```sh
deploy/setup.sh
```

Takes a few minutes. It logs in as root and:

- creates the admin user **`deploy`** with your public key (`~/.ssh/weokk_ed25519.pub`)
  and sudo;
- installs Node 26 and Caddy (for `weokk.app`), the firewall (only 22, 80, 443 open) and
  automatic security updates (the server restarts itself at 03:30 UTC when an update
  needs it);
- creates the unprivileged user `weokk`, the folders, the backup folder and the service;
- checks that `deploy` can log in and use sudo, and **only then** turns off root login
  and password login.

From now on root cannot log in. To run the setup again later (for example after changing
`deploy/Caddyfile` or `deploy/weokk.service`): `deploy/setup.sh --again`.

### 3. Put the keys on the server (once)

```sh
deploy/set-keys.sh
```

It asks for each key: paste it and press Enter. Nothing appears while you paste. The keys
go straight to `/etc/weokk/env` on the server, which only root can read. They are never
printed and never stored on the Mac or in the repository.

### 4. Ship the app

```sh
deploy/deploy.sh
```

Runs the type check and the tests, builds the web app, copies the release, starts the
service and checks `https://weokk.app/health`. On the very first run the last check can
fail for a minute while Caddy fetches the certificate; try
`curl https://weokk.app/health` again shortly after.

### 5. Create the first home

```sh
ssh -i ~/.ssh/weokk_ed25519 deploy@weokk.app sudo weokk invite
```

It prints a link that works once, for 7 days. Open it **on your iPhone in Safari**. The
owner of this first home is the system admin and can create further invites in the app.

### 6. On the iPhone

1. Open the site in Safari, Share → **Add to Home Screen**. Passkeys and notifications
   only work fully from the installed app.
2. Passkeys created on `localhost` during development do not carry over: a passkey is
   bound to the domain. Everyone sets up again through an invite link.
3. Settings → **Turn on notifications**, then **Send a test**. This is the first time push
   meets Apple's real push service; if nothing arrives, look at the server log (below).
4. Settings → Calendars → **Add this app's calendar to iPhone**.

## Every later release

```sh
deploy/deploy.sh
```

It refuses to run with uncommitted changes: a release is always a commit. Before the new
code can migrate the database it takes a copy (`pre-<release>.db`). If the new release
does not answer within 20 seconds it switches back by itself and says so.

## Going back

```sh
deploy/rollback.sh --list
deploy/rollback.sh                   # the release before the live one
deploy/rollback.sh <release>
```

The last 5 releases are kept. Rolling back switches the code only; migrations are never
undone. If the release you leave had added a migration, restore the database from before
it, too:

### Restoring a backup

```sh
ssh -i ~/.ssh/weokk_ed25519 deploy@weokk.app
sudo ls -l /var/lib/weokk/backups/
sudo systemctl stop weokk
sudo -u weokk cp /var/lib/weokk/weok.db /var/lib/weokk/weok.db.broken   # keep what is there
sudo -u weokk cp /var/lib/weokk/backups/<file>.db /var/lib/weokk/weok.db
sudo -u weokk rm -f /var/lib/weokk/weok.db-wal /var/lib/weokk/weok.db-shm
sudo systemctl start weokk
```

Everything entered after that backup is lost. Try this once on purpose before you rely on it.

## What is where

| File (repository) | Runs on | What it is |
| --- | --- | --- |
| `deploy/lib.sh` | Mac | Host, admin user and SSH key shared by the scripts below |
| `deploy/setup.sh` | Mac | One-time setup: copies `deploy/` to the server and runs `setup-server.sh` |
| `deploy/set-keys.sh` | Mac | Asks for the two keys and sends them to the server |
| `deploy/deploy.sh` | Mac | Ships the current commit |
| `deploy/rollback.sh` | Mac | Returns to an earlier release |
| `deploy/setup-server.sh` | server, root | The actual setup |
| `deploy/write-env.sh` | server, root | Writes `/etc/weokk/env` (installed as `weokk-write-env`) |
| `deploy/weokk-cli.sh` | server, root | `sudo weokk invite` and the other admin commands |
| `deploy/Caddyfile` | server | HTTPS, the built web app, `/api` passed on to Node |
| `deploy/weokk.service` | server | systemd unit: runs the app as the user `weokk` |

| Path (server) | What lives there |
| --- | --- |
| `/srv/weokk/releases/<time>-<commit>/` | One folder per release (5 kept) |
| `/srv/weokk/current` | Symlink to the live release |
| `/var/lib/weokk/weok.db` | The database (user `weokk` only) |
| `/var/lib/weokk/backups/` | Nightly copies (`weok-YYYY-MM-DD.db`, 14 kept) and one before each deploy (`pre-<release>.db`, 5 kept) |
| `/etc/weokk/env` | Origin, paths and the two secret keys (root only) |
| `/opt/weokk-setup/` | The copy of `deploy/` the setup ran from |

Internal names keep the older spelling: the settings are `WEOK_…` and the database file
is `weok.db`.

Other settings, as environment variables in front of a command: `WEOKK_HOST` (where SSH
connects; default `weokk.app`), `WEOKK_ADMIN` (default `deploy`), `WEOKK_SSH_KEY`
(default `~/.ssh/weokk_ed25519`).

## The keys

- `WEOK_SECRET_KEY` and `WEOK_VAPID_PRIVATE_KEY` live in `/etc/weokk/env` and in your
  password manager, **nowhere else**: not in the repository, not next to the backups.
- A database backup without the secret key can be stored anywhere; the calendar links and
  notification subscriptions in it are unreadable.
- **Losing or replacing `WEOK_SECRET_KEY`:** calendar links must be entered again and
  notifications turned on again. Nothing else is lost.
- **Replacing `WEOK_VAPID_PRIVATE_KEY`:** every device stops receiving notifications until
  they are turned on again.
- `deploy/set-keys.sh` refuses to overwrite keys that are already there. To replace them
  on purpose: `deploy/set-keys.sh --replace` (it asks for both).
- Copy a backup off the server regularly (the nightly ones only protect against
  mistakes, not against losing the server):

  ```sh
  ssh -i ~/.ssh/weokk_ed25519 deploy@weokk.app "sudo cat /var/lib/weokk/backups/weok-$(date +%F).db" > weok-$(date +%F).db
  ```

## Looking at what the server does

```sh
ssh -i ~/.ssh/weokk_ed25519 deploy@weokk.app
sudo systemctl status weokk
sudo journalctl -u weokk -f              # the app's log
sudo journalctl -u caddy -n 50           # certificates and web server problems
sudo tail -f /var/log/caddy/weokk.log    # requests
```

Other admin commands on the server: `sudo weokk make-admin <member id>` and
`sudo weokk calendar-debug`.

### If nobody is system admin any more

Only a system admin can create invites for new homes in the app. If the home of the only
system admin is deleted (Settings → "Delete home"), that right is gone with it, while
other homes live on. Get it back with an invite whose owner becomes a system admin:

```sh
ssh -i ~/.ssh/weokk_ed25519 deploy@weokk.app sudo weokk invite --admin
```

It prints a link that works once, for 7 days, like `sudo weokk invite`. Whoever opens it
creates a new home and is a system admin. Give this link to nobody you would not trust
with that. (When no home is left at all, plain `sudo weokk invite` is enough: the owner
of the first home is always a system admin.)

A job or a calendar read that fails three times in a row sends the system admins a push.

## Not done yet

- **Rate limiting** on the sign-in and invite endpoints (the system design asks for it).
  Stock Caddy has no rate limiter, and the server has none either.
- **Off-site backups** are a manual copy for now. Hetzner's own server backups can be
  switched on in its console.
- **Restoring from backup** has never been tried.
- **Monitoring** beyond the admin push: nothing checks from outside that the site is up.
