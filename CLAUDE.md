# weokk

The app is called **weokk** (`APP_NAME` in `shared/src/index.ts`): use that name wherever a person reads it. Internal identifiers keep the older spelling "weok" (package names `@weok/*`, `WEOK_*` variables, the `weok_session` cookie, file and folder names) and should not be renamed casually: changing the cookie signs everyone out. The logo SVG still reads "we●k" and needs a new file from the owner.

A personal routine web app (PWA) for a couple, designed to also host a few other couples ("homes").

Signed-out visitors get a public landing page with a demo ("Try weokk": a demo home with sample data, no account, deleted after 3 days). Sections: Meals (weekly meal plan, food collection, optional recipes), Shopping (staples + one-off items), Exercise (workouts read from calendars, weekly targets, comparisons), Date night (one a month, read from calendars; internally still the section id `events` and the path `/events`) (+ a calendar page and a "weeks of my life" view). The home screen shows four circles on a horizon line that grow, press the line, sink (red) or jump depending on each section's state.

## Principles

- As few vendors as possible. Everything runs on ONE server we write ourselves.
- No hosted backends (no Supabase/Firebase), no email service, no third-party auth.
- Ask before adding any dependency that is not listed in the stack below.

## Stack

- `server/`: Node.js + TypeScript, Fastify, better-sqlite3, numbered SQL migrations applied on startup, zod validation, WebSocket for real-time sync, node-cron for scheduled jobs
- `web/`: React + Vite + TypeScript, installable PWA (manifest + service worker), mobile-first for iPhone
- `shared/`: shared types and the pure function `homeState()` that computes the four home-screen circles
- Auth: passkeys only (WebAuthn), invite links, single-use new_home invites created by a system admin
- Production: Caddy in front (HTTPS), one Hetzner Cloud server in Helsinki, Finland (EU), domain weokk.app

## Design tokens

- Background cream `#EEEBE4`, ink `#1A1A1A`, single accent red `#D7261E` (only for "needs attention").
- Typeface: system UI (SF on iPhone). No web fonts are loaded.
- Wordmark: an SVG file with outlined paths (Outfit 800). `web/src/Wordmark.tsx` shows `web/public/logo.svg`, copied from `docs/design/weok-design/brand/weok-logo-flat.svg` by `npm run icons`.
- Minimal, almost no text, perfect circles only.
- The filled black pill (`.cta`) is the primary button of the landing page, the demo start and the demo sheets only.
- The design reference (system design, screen mock-ups, logo SVGs) is in `docs/design/weok-design/`. Read its README and the relevant screens before building or changing a screen.
- **The design canvas is the visual source of truth:** https://claude.ai/artifact/HBUB2akR7cgpaRXco9gGrE (ignore its "Case study board" artboard). The files in `docs/design/weok-design/screens/` are copies of its artboards (byte-identical as of 2026-11-27; 37–64 added 2026-11-30); when the canvas changes, refresh the copies. Artboard titles on the canvas carry behaviour too, e.g. shopping: "one chain of balls, swipe left shifts all by one".
- `npm run screens` (dev only, no dependency: it drives the installed Chrome) renders every screen of the built app next to its design at 390 × 844 into `.screens/`. Use it before and after changing a screen. Its fixtures mark every info card as seen, except on the screens that are about one.
- **`docs/design/weok-design/system-design.md` is the source of truth** for architecture, data model, API and rules. Whenever a decision changes, update that file in the same commit.

## Milestones

1. Skeleton (done)
2. Accounts (passkeys, homes, invites) (done)
3. Home screen + homeState (done)
4. Shopping (done)
5. Meals (done)
6. Exercise (done)
7. Events and calendar (done): 7a inside the app, 7b calendar bridges (iCloud ICS polling, our own ICS feed, setup step 3)
8. Web push + Sunday reset + reminders (done)
9. Deploy (done): live at weokk.app (Hetzner Cloud, Ubuntu 24.04; `deploy/`, `docs/deploy.md`); the owner runs setup and every release from their Mac

Work on one milestone at a time, only when asked. Commit to git at the end of every milestone.

## Commands

- `npm run dev` — server on http://127.0.0.1:3100 (reloads on change) + Vite on http://localhost:5173 (proxies `/health` and `/api` to the server)
- `npm run typecheck` — type-check all three workspaces
- `npm test` — all tests (`node --test`, files in `shared/test`, `server/test` and `web/test`; no test library). Web tests cover pure modules only (no DOM)
- `npm run invite` — CLI: creates a single-use new_home invite (valid 7 days) and prints the link; with `-- --admin` its owner becomes a system admin
- `npm run make-admin -- <member id>` — CLI: makes a member a system admin
- `npm run vapid-key` — CLI: prints a new key for Web Push
- `npm run calendar-debug` — CLI: reads every linked calendar like the sync and prints, per event, what the sync makes of it and why (no links or secrets in the output). The first thing to run when a workout "is missing"
- `npm run build` — production build of `web/` into `web/dist`
- `npm run icons` — regenerate the logo, the app icons (an ink dot on cream) and the favicon fallbacks in `web/public`

## Deploy

- `deploy/` holds the Caddyfile (domain from `WEOK_DOMAIN`), the systemd unit and the scripts; `docs/deploy.md` gives the owner the exact commands in order. The app is live. What is still open on the operations side is in the owner's private note (`private/`, git-ignored), not in the repository. **Never connect to the server yourself**: the owner runs everything from their Mac.
- Scripts run on the owner's computer: `setup.sh` (one-time; as root, then locks root out), `set-keys.sh` (asks for the two keys at a hidden prompt and pipes them to the server), `deploy.sh`, `rollback.sh`; they share `lib.sh` (host, admin user and key file; `docs/deploy.md` writes `<admin>` and names no key file, keep it that way). Scripts run on the server: `setup-server.sh`, `write-env.sh`, `weokk-cli.sh` (installed as `sudo weokk invite` etc.).
- On the server everything a person sees is spelled `weokk`: user `weokk`, `/srv/weokk`, `/var/lib/weokk`, `/etc/weokk/env` (root only, 600), `weokk.service`. The `WEOK_*` variables and the database file name `weok.db` keep the old spelling.
- Keys never go through a command argument, a log line or a file in the repository. Keep the local scripts working in macOS's bash 3.2.
- A release is a commit: `deploy.sh` refuses a dirty tree, backs up the database before the new code can migrate it, and switches back if `/health` does not answer. Five releases are kept.
- In production Caddy serves `web/dist` and proxies `/api`; the Node server never serves the web app. Node runs the `.ts` sources directly there as well.
- Files under `deploy/` must keep LF line endings (`.gitattributes`).

## Conventions

- npm workspaces monorepo; all dependencies are installed from the root (`npm install <pkg> -w server`).
- No build step for TypeScript on the server or in `shared/`: Node runs the `.ts` files directly (type stripping). Never use TypeScript features that need transformation — `enum`, `namespace`, constructor parameter properties (`erasableSyntaxOnly` enforces this). Write relative imports with the `.ts` extension and use `import type` for types.
- Migrations live in `server/migrations/NNN_name.sql`. Never edit one that has been applied; add a new numbered file. They run on server startup, each in a transaction, tracked in `schema_migrations`.
- Dependencies added with the owner's approval beyond the stack list: `@vitejs/plugin-react`, the `@types/*` packages, `@simplewebauthn/server`, `@simplewebauthn/browser`, `@fastify/websocket`, `ical.js` (ICS parsing; chosen over `node-ical` for having no dependencies). Cookies, routing in the web app, icons and the dev runner are hand-written on purpose.
- `WEOK_SECRET_KEY` (32 bytes as 64 hex characters or base64; `openssl rand -hex 32`) encrypts secrets stored in the database, and `WEOK_VAPID_PRIVATE_KEY` (`npm run vapid-key`) signs push messages. Both are required in production and generated into `server/data/` in development.
- **Keep both keys in a password manager, outside the server and outside its backups.** A backup is only safe to store elsewhere because the key is not in it. Losing `WEOK_SECRET_KEY` means calendar links must be entered again and notifications turned on again; replacing the VAPID key silences every device until notifications are turned on again.
- `WEOK_BACKUP_DIR` (default `server/data/backups`) receives the nightly database copies; `WEOK_VAPID_SUBJECT` (default `https://weok.app`) is the contact address push services see.
- The SQLite file is `server/data/weok.db` (override with `WEOK_DB`). The server listens on port 3100; `PORT` and `HOST` override.
- `WEOK_ORIGIN` (default `http://localhost:5173`) is the origin the browser sees: passkeys are bound to its hostname, invite links are built from it, and the session cookie is `Secure` unless it is plain http (localhost).
- The PWA manifest, service worker (`web/public/sw.js`) and icons are hand-written — no PWA plugin. The service worker is registered everywhere but caches nothing on localhost.

## Accounts and data access

- **Home scoping:** request handlers read and write home-owned data only through `homeScope(db, session.homeId)` (`server/src/scope.ts`). Every statement must filter on `:home_id`, which the helper binds itself; unscoped SQL throws. Raw `db.prepare` is only for the auth plumbing (sessions, passkeys, invites). Every new home-owned table gets a `home_id` column, and `server/test/accounts.test.ts` holds the cross-home isolation test — extend it when adding sections.
- **Secrets are stored only as SHA-256 hashes:** invite tokens, session tokens, recovery codes. They are high-entropy random values, so a plain hash is enough.
- **Home role and system admin are two separate things.** `members.role` is the position inside a home: `owner` (opened the new_home invite) or `member`. `members.is_system_admin` is the system-level flag: only system admins can create new_home invites and see system totals (`/api/admin/*`). It is set only by `npm run make-admin` or automatically for the owner of the very first home on an empty database. Owning a home must never grant system rights — friend couples get new_home invites too.
- **Invites:** `new_home` (system admins or the CLI; creates a home and its `owner`) and `join_home` (any member, 48 hours). Both single use. The token travels in the URL fragment (`/invite#token`) so it never appears in server logs.
- **Passkeys only:** discoverable credentials with user verification required. Challenges live in memory for 5 minutes (`server/src/flows.ts`).
- **Sessions:** cookie `weok_session`, 30 days, HttpOnly, SameSite=Lax. Non-GET requests with a foreign `Origin` header are refused.
- **Rate limits** (`server/src/rateLimit.ts`, wired in one hook in `routes.ts`): per address, in memory. Sign-in, register, recover and `invites/check` share `AUTH_PER_IP_PER_10_MIN`; creating invites and recovery codes `INVITES_PER_IP_PER_HOUR`. A new route that takes or hands out a secret goes into that hook's lists. No rate-limit package.
- **Recovery code:** 12 words from the 256-word list in `server/src/words.ts`, shown once. Using it replaces the member's passkeys, signs out their sessions and issues a new code.
- **Nobody is removed and re-invited.** Someone who cannot sign in and lost their code gets a new recovery code from the home's owner (`issueRecoveryCode`, `POST /api/members/:id/recovery-code`; in Settings, a tap on the person's initial). Owner only, own home only.
- Members have no name, only an `initial` (one letter) and a `birthday`.
- **Ending a home** (`server/src/homes.ts`; Settings, at the bottom): "Download my data" (`GET /api/home/export`, anyone in the home; never put a secret or an internal id into the export), "Delete home" (`DELETE /api/home` with `confirm: "DELETE"`, **owner only**; the `homes` row goes and everything cascades, members' passkeys and sessions included) or, for everyone else, "Leave home" (`POST /api/home/leave`: only that member; their workouts go back to the pool). Every new home-owned table must cascade from `homes`; add it to `HOME_TABLES` in `server/test/homes.test.ts`.
- **Admin invite:** `npm run invite -- --admin` (on the server `sudo weokk invite --admin`) creates a new_home invite with `invites.grants_admin = 1`: its owner becomes a system admin. It exists for when the only system admin's home was deleted. Only the CLI can set it; `/api/admin/invites` never does.

## Visitors, the demo, homes of one, info cards

- **Landing page:** signed-out people see `Landing` at `/` (`web/src/Landing.tsx`, which also holds `DemoStart`, `Impressum` and `Privacy`); sign-in is at `/signin`. `/impressum` and `/privacy` show the owner's name, city and email (`OWNER` in `Landing.tsx`; no street address, by the owner's choice).
- **Not for search engines:** `web/index.html` carries `<meta name="robots" content="noindex, nofollow">` (one page, so every screen has it) and `web/public/robots.txt` disallows everything. Keep both until the owner says otherwise.
- **Demo homes** (`server/src/demo.ts`, designs 37–50): `POST /api/demo` creates a home with `homes.demo = 1`, the visitor as its only real member, optionally a `simulated` partner, and sample data (`seedDemo`, placed relative to today; it must leave exactly one circle red: exercise). No passkey, no invite: only the session cookie. Deleted after `DEMO_DAYS` (3) by the job ticker; capped at `DEMO_MAX_HOMES`; `DEMO_PER_IP_PER_HOUR` per address.
- **A demo home is a home.** It goes through the same routes, `homeScope` and rules; do not add `if (demo)` branches to section code (the one exception: assigning and ignoring a workout pass `learn: false`, so that hand-made workouts keep waiting in the pool). The other differences live in `demo.ts`: the hook that refuses what is "Not in the demo" (invites, calendar links, push, recovery codes, admin), and the demo-only routes `/api/demo/workouts` and `/api/demo/date-nights`, which store rows exactly like imported calendar events. Real homes still have no way to add a workout or a date night by hand.
- **Demo homes never count as real homes:** any query over all homes for a total or a "first home" check must filter `demo = 0`.
- **Web:** `Session.demo` / `me.home.demo`; `useDemo()` and `DemoLabel`, `DemoNote`, `NotInDemoRow` in `web/src/demo.tsx`; the two add sheets in `web/src/DemoAdd.tsx`; `DemoSettings` in `Settings.tsx`.
- **Homes of one** need no flag: screens follow `me.members.length` / `others.length` (no partner badge or nudges, compare Last | Sports, the pool's sideways swipe is "mine"). Keep every new two-person feature working with one member.
- **Info cards** (designs 51–64): wording only in `tipCards()` (`shared/src/tips.ts`: real vs demo, with or without a partner); drawing in `web/src/Tips.tsx` (`useTip(id, …)` returns `show` for the page's `InfoButton` and the `card` to render). Seen is per member on the server (`members.tips_seen`, `POST /api/tips/seen`), never in the browser. A new page that deserves a card gets an id in `TIP_IDS`.

## Shopping

- `server/src/items.ts` holds the rules and the routes (`/api/items`); `web/src/Shopping.tsx` is the page (designs 14–16 and 30).
- A staple is `unknown` (nobody has looked: the default for a new one), `needed` (out) or `home`; a one-off is `needed` or `bought`. `home` and `bought` record who bought it and when. Only `needed` counts for the home circle and the reminder. "Bought this week" is computed at read time from `bought_at` (since Sunday 00:00 in the home's time zone, `shoppingWeekStart`); the Sunday reset (`resetShoppingWeek`) turns staples at home back to unknown and removes last week's bought one-offs.
- The home's shopping time is `homes.shopping_time`, stored as `'D HH:MM'` (D = ISO weekday). Time-zone helpers are in `server/src/time.ts`.
- The one-off items are a plain four-column grid of every needed item; the page scrolls vertically. The staples row scrolls sideways. Holding an item opens its sheet.

## Meals

- `server/src/meals.ts` holds the rules and routes (`/api/meals`, `/api/foods`); `web/src/Meals.tsx` is the page and the recipe card (designs 11–13).
- `mealWeek()` decides which week the page and the home screen are about: the current week on weekdays, the coming week from Saturday 00:00 (home time). `planned_meals.week_start` is that week's Monday as `YYYY-MM-DD`.
- Up to `MEAL_SLOTS` (4) meals per week, a food at most once. A new meal has `DEFAULT_PORTIONS` (4).
- "Needed for a meal" on shopping items is set only by `ingredientsToShopping()` (the card's button) and cleared when the item is bought.
- Gestures: a planned meal's circle opens its card; its portion dots are tapped to eat or restore a portion. In the collection a tap opens the food's card, and a food is planned by dragging it up onto a circle (hold briefly, then move; `FoodRow` in `Meals.tsx`) or with "Add to this week" on its card. `planMeal(..., { replace })` puts a food into an occupied slot in place.
- The collection is permanent: nothing but "Delete this food" removes a food. Never delete or hide foods when planning or in a job.
- The meals-per-week target and the default portions are home settings (`homes.meals_target`, `homes.default_portions`), not the constants: read them through `listMeals().target` / `mealsInput().target`. The constants are only the defaults.

## Exercise

- `server/src/exercise.ts` holds the rules and routes (`/api/exercise`, `/api/workouts`, `/api/recurring`), `server/src/studios.ts` the studios (`/api/studios`); `web/src/Exercise.tsx` is the page (designs 17–21).
- **Studios** (`server/src/studios.ts`) replace the old personal sports list: a studio is where a workout took place, belongs to the home and is detected from the calendar event by `detectStudio()` (Wellhub and Urban Sports Club title formats, a known studio name in the title, the LOCATION, else the title). People only correct them: `renameStudio`, `mergeStudios`, `setWorkoutStudio`; `studio_aliases` and `studio_titles` remember that for future events. `workouts.label` is the studio's name, kept in step with `studio_id`; the API calls it `sport`.
- Workouts belong to a person or to the pool: rows carry `home_id`, and `member_id` where they are someone's. Every query goes through `homeScope`. `exerciseSummary(scope, memberId, period)` is the one source for the exercise page: it returns lists of done workouts (mine now and before, each other member's now, the pool), and the page counts them. **Never add a separate count query**: a number on the page must be the length of a list it can show.
- **Workouts come only from calendars.** There is no manual logging and no route that creates or removes a workout. A workout is done on its day (today or earlier) and booked while its day is ahead: count with the SQL fragments `DONE` and `BOOKED` from `exercise.ts`.
- **The pool:** a calendar cannot say whose a booking is, so a workout may have no owner (`member_id` NULL). `detectStudio()` decides what is a workout (a booking app in `SPORT_BOOKING_APPS` made it, or the title contains a known studio name), `autoAssign()` hands out the certain ones (a learned title in `workout_titles`; the same title at the same time, one each) `assignWorkout()` is the swipe to a side and `ignoreWorkout()` the swipe up ("not a workout": the row stays with `ignored = 1`, so every query over pool or home workouts must filter `ignored = 0`; they are shown nowhere, the calendar page included). Compare titles and studio names with `titleKey()` in code, never with SQL `lower()` (ASCII only), and tell events apart by UID only. Show a workout by its `title` (the event's full title); `label` / `sport` is the matched sport name, for counting only. Pool workouts count for the home circle only; everything personal uses assigned workouts. Design decisions are in system-design.md.
- The sport-related settings rows are `ExerciseRows` in `web/src/ExerciseSettings.tsx`: shown on the main settings page and on `/exercise/settings` (the dumbbell button on the exercise page). Add a sport setting there, once.
- **Privacy:** home members see each other's workouts with full titles (exercise page lists for week, month and year, and the shared calendar) and each repeating sport. Studios are shared by the home. **Unassigned workouts count for no person**: any per-person query must filter on `member_id = <that member>`; only the home circle (`poolProgress`) counts the pool.
- `trackedWeek()` is the week the home circle is about (the coming week on Sunday) with its `daysLeft`; the exercise page shows the current week, month or year (`periodStarts`) with two independent selectors, compare (partner | Last | Sports) and period (W | M | Y).
- `web/src/Horizon.tsx` draws balls on a horizon line for both the home screen and the exercise page. Callers pass target poses (`scene.ts`); the component eases, lays out and animates. A ball with lift bounces once when it appears and then rests; nothing bounces continuously. In a scrolling strip the bounce waits until the ball is mostly visible. With `fit` (the home screen) balls that do not fit are all drawn smaller by one factor (`web/src/fit.ts`), so all four circles are always visible and nothing scrolls. With `scroll` (the exercise page) balls keep their absolute size and the whole strip scrolls sideways. On the exercise page a ball's size comes from its count alone (`exerciseBall()` in shared: 40 px × √count, capped at 300): never scale balls relative to each other or per view. `Stage` in `Exercise.tsx` makes room for them: it lowers the line below the pool's fixed area by the tallest ball, and the page scrolls when it has to.

## Events and calendar

- **The heart is date night only** (`server/src/dateNight.ts`, `web/src/DateNight.tsx`, designs 22 and 23 = canvas artboards "DateNight" and "DateNightMissing"): a calendar event whose title contains "date night" (`isDateNight`), one per calendar month. `GET /api/date-nights`; the section id stays `events`. Nothing is added or edited in the app, and there are no event reminders.
- `server/src/events.ts` holds the shared calendar (`/api/calendar`), read-only; `web/src/Calendar.tsx` (24–26: W, M and L views) shows weokk's own things only: workouts with titles, date nights, shopping and cooking times, birthdays and the "we met" anniversary (`occasions`, computed, not stored). Other calendar events are neither stored nor shown, and neither are "not a workout" events.
- Dates are plain `YYYY-MM-DD` strings and times `HH:MM`, both wall-clock in the home's zone. The web app never converts them through the phone's time zone (`web/src/time.ts`).
- Repeating sports (`recurring_sports`) are expectations, not bookings: they never count towards the target. The calendar marks one as unbooked when there is no workout of that person and sport on its day.
- **Calendar bridges** (`server/src/links.ts`, `ics.ts`, `secrets.ts`): **one calendar link per home** (either person sets it; `CalendarLinksForm` with its guide, "Paste link" and a preview from `POST /api/calendar-links/preview` before saving); a `node-cron` job polls it with ETag / If-Modified-Since. Workouts go to the pool (one per event UID and home); date nights become events (`source = 'calendar'`, matched by `external_uid`); nothing else from the calendar is stored. The link row is stored with `kind = 'us'`; kind `sport` is history. The import window is rolling: 30 days back, 90 ahead (`IMPORT_PAST_DAYS`, `IMPORT_FUTURE_DAYS`); rows that have left it stay as history and are never removed by a reading. Our own feed is `GET /api/ics/<secret>.ics` (the shopping and cooking times as weekly entries, nothing else); its times carry the home's TZID with a generated VTIMEZONE (`server/src/vtimezone.ts`).
- Link addresses and the feed secret are secrets: stored only encrypted (`createCipher`, key from `WEOK_SECRET_KEY`; a generated `server/data/dev-secret.key` in development) and never returned by the API. `normalizeCalendarUrl` is the only gate for addresses the server will fetch; keep it strict.
- The scheduler (`refreshDue`) is the one place that reads rows across homes; everything it then does goes through that link's own `homeScope`.
- Jobs (the polling) start only when `buildApp` gets `jobs: true` (`index.ts`); tests pass a fake `fetch` instead.

## Notifications, updates and jobs

- **Web Push** is our own code (`server/src/push.ts`: VAPID token + `aes128gcm` encryption with `node:crypto`), not a package. Send with `pusher.notify(homeId, memberIds, message)`. Keep pushes few: nudges, the reminders, admin alerts. **Never push for ordinary activity** (adding an item, logging a workout).
- The permission prompt may only follow a tap (`web/src/push.ts`, called from the settings row). The service worker (`web/public/sw.js`) shows the notification and opens the app; it is registered on localhost too (without caching) so push can be tried in desktop Chrome.
- **Updates card** (`server/src/updates.ts`, `web/src/Updates.tsx`): call `recordActivity(scope, memberId, section, text)` in a route when someone does something the others should see; one short line, and not for every small change. Unread = newer than `members.updates_seen_at`.
- **Jobs** (`server/src/jobs.ts`): a ticker every minute; each job is "latest occurrence not yet in `job_runs`", computed in the home's time zone, so missed jobs run once after a restart. Add a job as one `once(...)` line in `tick` with how late it may still run. Week-dependent state (tracked week, repeating sports) is derived from the date at read time, never written by a job.
- The backup job and the calendar scheduler are the only code that touches all homes at once.

## Real-time sync

- `GET /api/ws` (`@fastify/websocket`), authenticated by the session cookie; `server/src/live.ts` keeps one channel per home. **Every route that writes must call `publish(homeId, type, id, data)`** (defined in `routes.ts`): it broadcasts the event and then `home.state` with the new circles. Event types are the `LiveEvent` union in `shared/src/index.ts`; add new ones there.
- Web: `useLive` and `useForeground` in `web/src/live.ts`. A screen applies or refetches on events and always refetches when the app returns to the foreground.
- Bottom sheets use `web/src/Sheet.tsx` (tap outside, swipe down from the handle, or Escape to close). Never use `alert`/`confirm`.

## Home screen

- **Exercise** is red when nothing is planned or done for the tracked week, or when fewer days are left (`daysLeft`) than workouts still missing; otherwise black, growing with done + booked.
- **Rules:** `shared/src/homeState.ts` is the only place that decides a circle's `size` (0–1), `state` (`empty`/`sinking`/`normal`/`pressing`/`jumping`) and `lift`. It is pure: no clock, no I/O. Every threshold is in `shared/src/constants.ts`. `shared/src/scenarios.ts` holds the inputs for design screens 01–07; the tests and the dev panel both use them.
- **Server:** `GET /api/home` returns `homeState(homeInput(scope))`. `server/src/home.ts` builds the input in the home's time zone (`homes.timezone`). All four sections are live: each is `null` (an empty ring) only while the home has never had any data for it.
- **Drawing:** the client only draws. `web/src/scene.ts` (geometry, dips, bounce; ported from design screen 08), `web/src/Horizon.tsx` (SVG, easing loop, Reduce Motion) and `web/src/Home.tsx` (the screen). Pixel radii per section live in `scene.ts`, not in `homeState`.
- **The heart when done:** `homeState` gives the date night circle the state `done` after this month's date night: a grey empty ring at the default size without a dip (`Pose.flat`), with a solid red heart inside (`BallSpec.iconColor` and `iconFilled`). The only place red does not mean "needs attention".
- **Shared settings rows** live in `web/src/SettingsRows.tsx` (calendar, we met on, birthday, bought every week, shopping time, weekly time picker) and `ExerciseRows`; the section settings pages (`/exercise/settings`, `/events/settings`; `/shopping/settings` is the shopping time plus "bought this week") and the main settings page all use them. Never copy a row.
- **Date rows** (`DateRow` in `SettingsRows.tsx`: birthdays, "We met on"): the row shows the date as text ("8 Jul 1993", or "Add") and the native date field covers the whole row invisibly, so a tap anywhere opens the phone's picker. Never put a bare `<input type="date">` into a row: on the iPhone an empty one has no width and cannot be tapped. Name birthday rows with `birthdayLabel()` (`web/src/time.ts`): "Your birthday" for oneself, "E’s birthday" for anyone else. Every member can set their own birthday in Settings (demo visitors too) and their partner's in Date night settings.
- **Red balls:** a "needs attention" ball is always drawn by `SinkingBall` (`web/src/SinkingBall.tsx`): crisp above the line, a blurred reflection below. Never draw a red ball any other way; `Horizon` uses it for sinking circles and the date night page for a month without one.
- **Dev panel:** `web/src/DevPanel.tsx` fakes the sections' data and is loaded only when `import.meta.env.DEV`; it must never appear in a production build.
- **Header:** the gear (top left) opens settings; a swipe in from the left edge opens the calendar (`web/src/gestures.ts`, tested in `web/test/home.test.ts`); no swipe opens settings. The calendar page mirrors it: a swipe in from its right edge returns home (`calendarSwipeTarget`; the page follows the finger), while swipes starting elsewhere keep their meaning (the M view changes the month). The partner's initial (top right) is always visible in a home of two or more (a home of one has none) and opens the updates card: filled while something is unread, outlined otherwise. The circled "i" next to the gear replays the tour.
- **Navigation:** `navigate(path)` goes one step in; a back button calls `goBack(parent)` (`web/src/nav.ts`), which steps back through the history so that no stale entry stays behind for the phone's own back swipe. Never implement a back button with `navigate`.
- **IDs** are UUIDs in every table: TEXT primary keys from `crypto.randomUUID()`. Never rely on id order; use `rowid` or `created_at` for "oldest first".
- **Brand assets:** `npm run icons` copies `web/public/logo.svg` from `docs/design/weok-design/brand/weok-logo-flat.svg`, draws the app icons (`icon-dot-*.png`: a single ink dot on a cream square; no app badge, no `navigator.setAppBadge`). When the icon changes, give the files new names and update `index.html`, the manifest and `sw.js`: iOS reuses a cached icon by its address, and the `favicon-*.png` fallbacks from `web/public/favicon.svg` (a single ink circle, transparent background — the browser tab icon). The logo is for the header only.
