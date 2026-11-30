<p align="center">
  <img src="docs/readme/hero.png" alt="weokk – a shared week, on one line. Two phones showing four circles on a horizon line." width="100%">
</p>

# weokk

**A shared week, on one line.**

<!-- DEMO VIDEO ─────────────────────────────────────────────────────────────
     Gülşah: edit this file on github.com, put the cursor on the empty line
     below this comment and drag the MP4 into the editor. GitHub uploads it
     and inserts a https://github.com/user-attachments/assets/… link, which
     it shows as a video player. Keep that link on a line of its own.
     ──────────────────────────────────────────────────────────────────────── -->

<!-- /DEMO VIDEO -->

weokk is a small web app for two people who keep starting routines and forgetting them by
Thursday. There are no dashboards and no checklists on its home screen: just four circles
on a horizon line, for meals, shopping, exercise and date night. Each one sinks, swells
or jumps with the state of the week, so you can see what is slipping before you have to
look for it.

<p align="center">
  <img src="docs/readme/screens.png" alt="Five screens of the app: home, meals, shopping, exercise by studio over the year, and the week calendar." width="100%">
</p>

<p align="center">
  <img src="docs/readme/shots/landing.png" alt="The landing page: the wordmark, one red circle sinking into the horizon line, and the button Try weokk." width="19%">
  <img src="docs/readme/shots/demo-home.png" alt="The home screen of a demo home: three black circles and the red exercise circle sinking." width="19%">
  <img src="docs/readme/shots/tour.png" alt="The second card of the tour: Red means it needs you, with a spotlight on the red circle." width="19%">
  <img src="docs/readme/shots/demo-exercise.png" alt="Exercise in the demo: the pool of unassigned workouts on top, two balls with counts on the line." width="19%">
  <img src="docs/readme/shots/demo-date-night.png" alt="Date night in the demo: this month's date night as a black ball, the year as twelve small circles." width="19%">
</p>

<p align="center"><sub>The app itself, rendered by <code>npm run screens</code>: landing page, demo home, the tour, exercise and date night.</sub></p>

## How it reads

| A circle… | means |
| --- | --- |
| is an **empty ring** | nothing there yet |
| **sinks and turns red** | needs attention: no food left, no date night this month, the week's sport cannot be reached any more |
| **grows and presses the line** | full: a long shopping list, a complete meal plan |
| **jumps** | both of you reached your weekly sport target |

Red is used for nothing else, with one exception: once this month's date night has been,
its circle becomes a grey empty ring with a solid red heart inside, until the month ends.
There, and only there, red means "done".

## What is in it

- **Meals**: a permanent collection of foods with optional recipes. Drag a food up onto
  one of the week's four circles to plan it; portions fade as they are eaten. A recipe
  sends its ingredients to the shopping list in one tap.
- **Shopping**: things you buy every week stand on a shelf: an empty ring means nobody has
  looked, a lone grey dot means it is out, full means it is at home. One-off items are a grid
  of circles that closes up as you buy them; the page simply scrolls.
- **Exercise**: nothing is logged by hand. Workouts are read from the calendar your booking
  apps write to, and one swipe says whose each one is. Two balls sized by raw count compare
  you with your partner, with last week, or studio by studio; the studios are found in the
  bookings themselves.
- **Date night**: one evening for the two of you every month, read from the calendar by
  its title. The heart is red until one is planned and grows a little as it comes closer;
  once it has been, it rests as a grey ring with a red heart. Twelve small circles show the year.
- **Calendar**: a week and month view of the app's own things only (workouts, cooking and
  shopping times, date nights, birthdays, the day you met), and *Weeks of my life*: a
  hundred years of weeks, the ones together in black.
- **Two people, one home**: changes appear on the other phone at once, initials show who
  added or did what, and four one-tap nudges ("Going shopping – add anything?") arrive as notifications.
- **One calendar**: the couple's shared iCloud calendar is read for sport bookings and date
  nights (a public link, pasted once, with a preview of what was found), and the app
  publishes its own calendar feed.
- **A demo for visitors**: the landing page offers "Try weokk": a demo home with sample
  data, for one person or with a simulated partner, without an account. It is deleted after
  3 days. In the demo, workouts and date nights are added by hand; in a real home they come
  from the calendar.
- **Info cards**: a three-step tour on the home screen and one card per section, shown once
  per person and again from the small "i" on each page.
- **Your data is yours**: anyone can download their home's data as one JSON file; the owner
  can delete the home with everything in it, and anyone else can leave it.

## Principles

- **As few vendors as possible.** Everything runs on one server we write ourselves: no
  hosted backend, no email service, no third-party sign-in. The only outside parts are the
  server provider, the domain and the phones' own push services.
- **Passkeys only.** No passwords and no email addresses. A home is joined through a
  single-use invite link. (The demo has neither: only a session cookie, and no way into a
  real home.)
- **One person is enough.** A home works for one person; what needs two (the partner's
  updates, nudges, comparing with each other) appears when a partner joins.
- **Every home is sealed.** One server can host several homes; every query is scoped to the
  signed-in person's home through a single helper, and tests check that nothing crosses over.
- **Shapes, not words.** Cream, ink and one red; perfect circles only; the system typeface.
- **Only what is ours.** The linked calendar holds a whole life; the app takes workouts and
  date nights from it and leaves meetings and appointments where they are. They are not
  shown and not stored.
- **Read, don't ask.** Workouts and date nights come from the calendars you already keep.
  Nothing is logged or added by hand; the app only asks you to correct what it got wrong.
- **No red inside shopping.** On the shopping shelf a small grey dot on its own (or a grey
  bowl, when a meal needs it) says that thing has run out. The only red shopping ever shows
  is its circle on the home screen, sinking when the list needs attention. Shopping shows
  no initials either; who bought what is not the point.
- **Drag to plan, tap to read.** In meals a tap always opens a card and never changes the
  week; a food is planned by carrying it up to a circle (or with one button on its card).
  The collection underneath is permanent: planning and a new week leave it as it is.
- **Scrolling is the phone's.** Where there is more than fits, the page (or a row) scrolls
  the way everything on the phone scrolls; the app invents no paging or chains of its own.
- **The home screen is one glance.** All four circles are always on the screen. If they grow
  too wide they shrink together, by the same factor, rather than scroll or slip off the edge.
- **A count is a size.** On the exercise page a ball's area is its number of workouts, the
  same in every view. On the home screen a circle's size is its section's state, not a count.

## Built with

| | |
| --- | --- |
| Server | Node.js and TypeScript, Fastify, SQLite (better-sqlite3), WebSocket for live sync, node-cron for jobs |
| Web | React and Vite, installable as a PWA, designed for the iPhone |
| Shared | Types and `homeState()`, the one pure function that decides how the four circles look |
| Sign-in | WebAuthn passkeys (SimpleWebAuthn) |
| Notifications | Web Push with our own VAPID keys, implemented with `node:crypto` |

Node runs the TypeScript sources directly; the server has no build step.

## Running it

Needs Node 22.18 or newer.

```sh
npm install
npm run dev          # server on :3100, web app on http://localhost:5173
npm run invite       # prints a single-use link that creates the first home
```

The quickest look needs no invite: open `http://localhost:5173` and tap **Try weokk** for a
demo home with sample data.

For a real home, open the printed link, enter an initial and a birthday, and create a
passkey (passkeys work on `localhost`). Invite the second person from settings.

```sh
npm test             # rules, home isolation, calendar bridges, push, jobs, the demo
npm run typecheck
npm run screens      # renders every screen next to its design at 390 × 844
```

## Where things are

```
shared/   types, thresholds and homeState()
server/   API, migrations, jobs, calendar bridges, push
web/      the app
deploy/   Caddyfile, systemd unit, setup and release scripts
docs/     system design, screen designs, deployment notes
```

- [System design](docs/design/weok-design/system-design.md): architecture, data model, API, the rules behind the circles
- [Deploying](docs/deploy.md): one small server at weokk.app, set up and released from the owner's computer

## Design

Concept, UX and UI design by Gülşah Durmaz. The full case study:

<p align="center">
  <a href="docs/readme/case-study.png"><img src="docs/readme/case-study.png" alt="weokk case study: the problem, the visual language of four circles on a horizon, the home screen in five different weeks, the inner pages (meals, shopping, exercise, date night, calendar, weeks of my life), one shared calendar with a pool of bookings, and the colour and type system." width="720"></a>
</p>

## License

The code is released under the [MIT License](LICENSE). The design work, the case study,
the logo and the name weokk are not: they remain © Gülşah Durmaz, all rights reserved.
