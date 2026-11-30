# weok – design handoff

Put this folder in the repo as `docs/design/`. It holds everything decided in design:

- `system-design.md` – architecture, data model, API, jobs, home screen physics, security, decisions.
- `screens/` – the final screen designs, numbered in reading order (see the index below).
- `brand/weok-logo.svg` – final logo (expressive: red dot sinks into a short line, soft reflection below). Use at large sizes.
- `brand/weok-logo-flat.svg` – flat logo (no line, no reflection). Use for small sizes and the header. The app icon is not the wordmark: it is a single ink dot on the cream square, static, without a badge.

Both logos are outlined paths: no font needs to be loaded.

## How to read the screen files

The files are copies of the artboards on the design canvas, refreshed on 2026-11-27; screens 37–64 (the landing page, the demo, the legal pages and the info cards, from the canvas rows "Demo – for visitors (LinkedIn)", "Demo – first-open info cards" and "First-open info cards – real app") were added on 2026-11-30. Besides the numbered screens there are `35-meals-drag-to-plan.html` (dragging a food up onto a circle) and `36-date-night-done-on-home.html` (the two options for a date night that has been; B was chosen: grey ring, red heart).

Each `screens/*.html` file is the source of an artboard from a design canvas. It will not run on its own (it expects the canvas runtime: `support.js`, `<x-dc>`, `renderVals()`), but every value is in the markup: inline styles, SVG geometry, sizes, colours and copy. Read them as the exact spec. Frames are 390 × 844 (iPhone).

`08-home-live-physics-prototype.html` contains a working JavaScript implementation of the home screen physics (growth, press, sink, real bounce with ground contact). Use its `renderVals()` and tick loop as the reference for the real animation.

## Design tokens

| Token | Value | Use |
| --- | --- | --- |
| Cream | `#EEEBE4` | App background |
| Ink | `#1A1A1A` | Circles, text, icons |
| Signal red | `#D7261E` | Only for "needs attention": sinking circles, empty slots to fill, unplanned targets |
| Dark grey | `#5A5853` | Weeks of my life: weeks before meeting |
| Hairlines | Ink at 8–25 % opacity | Horizon line, dividers |
| Type | System UI (SF on iPhone) | Everything in the app; numbers light (300) with tabular figures |

Shapes are perfect circles only. No faces, no decorative lines or sparkles. Almost no text on the home screen.

## Rules that are not obvious from a single screen

**Home**
- Four circles on one horizon line: Meals, Shopping, Exercise, Date night. Each circle's size reflects only its own data; a growing circle pushes the others aside; all four are always visible, so when they no longer fit the screen they are all drawn smaller by the same factor (relative sizes, gaps and dips kept). The home screen never scrolls.
- Neglected → small, red, sinks below the line with a blurred red reflection.
- Full / heavy → grows and presses the line into a dip (deeper with size).
- Weekly sport target reached by both people → the Exercise ball bounces; each workout above target bounces higher. On landing it presses the line, the dip grows with size and fall height.
- A gear in the top left opens settings; swiping in from the left edge opens the calendar, and swiping in from the calendar's right edge returns home (the page follows the finger). A small initial in a black circle in the top right means unread updates from the partner; tapping it opens the updates card with one-tap nudges.
- Reduce Motion: no bouncing; transitions stay.

**Meals**
- 3 meals = a full week. On Saturday unfilled slots turn red.
- Portion dots under each meal fade as portions are eaten.
- A recipe is optional; a recipe card can send all ingredients to shopping in one tap.

**Meals (interactions)**
- Tap a food in the collection: its card. Hold briefly and drag it up onto one of the week's circles: it is planned into that slot (an occupied circle is replaced; elsewhere in the top area the first empty slot). The dragged food is a small black circle with its name; the slot under it is highlighted. The card also has "Add to this week".
- The collection is permanent; a planned food stays in it with a small mark. The bowl icon opens the meals settings (cooking time, default portions, meals per week); the cooking time on the divider can be tapped to change it.

**Shopping**
- One-off items: a four-column grid of circles, all of them, growing downwards; the page scrolls. Buying one shrinks it away and the grid closes the gap.
- Everything is circles of the same size, in a 4-column grid.
- Top row = staples (bought every week), horizontally scrollable, 4 visible. Three states: grey empty ring = unknown (nobody has looked); only a small grey dot, no ring = out at home, needs buying (a small grey bowl instead when this week's meals need it); filled black = at home. A tap cycles unknown → out → at home → out …; holding opens "Mark as unknown" and "Remove". Every Sunday at 00:05 the week starts again: what was at home is unknown, what was out stays out.
- Below = one-off items in reading order. Empty ring = needed; tap → turns black (bought), then shrinks and disappears and the grid closes the gap.
- Items show no initials: not who added them, not who bought them.
- The basket button top right opens one page: the shopping day and time at the top, and under it what was bought this week as black circles with names (resets weekly). Tapping a bought item there undoes the purchase and sends it back to the list. The basket is filled there; tapping it again goes back. Tapping the shopping time on the divider changes it right there.

**Exercise**
- Nothing is logged by hand: workouts are read from the home's calendar. New bookings fall into a pool at the top; a swipe to a side gives one to its owner, a swipe up says "not a workout". Studios (e.g. Beat81, YTTP) are found in the bookings.
- The page always shows exactly two balls with raw counts inside; size = raw count. Compare with: partner, last period, or studio by studio; each over the week, month or year (W / M / Y). In the studios view the strip scrolls sideways.
- The heavier ball presses the line. Reaching your weekly target makes your ball start bouncing.

**Events and calendar**
- Date night (screens 22 and 23): the heart section is one thing only, a date night once per calendar month, read from the calendars by its title. Planned or done: only a black ball with the day and "weekday · time" inside and the full title below, no horizon line. Not planned: the red ball sinking into a horizon line (crisp above, a blurred reflection below) and "No date night this month yet". Below, the year as twelve circles: filled = happened, faint ring = missed, thick ring = this month (red if not planned), faint = future. Tapping the ball shows the details; nothing is added or edited.
- Calendar page: W (week list, Monday first), M (month grid, dots for date nights, birthdays and the anniversary), L (Weeks of my life). It shows only the app's own things: workouts with titles, cooking and shopping times, date nights, the members' birthdays and the "we met" anniversary. Other calendar events are not shown.
- Week view top: per person, small dots for the weekly sport target: black = done or booked, red ring = not yet planned. The indicator switches to the coming week every Sunday.
- Sport bookings from the home's calendar appear as outlined rings with the time and the person's initial. A recurring sport that is not booked this week shows small and red at its slot.
- Weeks of my life: 100 rows × 52 dots. Weeks before meeting in dark grey, weeks together in black, future faint, this week ringed. The numbers on top: weeks lived, weeks together.

**People**
- Each person is shown by their initial (bold, 10 px) under items and balls. Up to 4 people per home.
- A home can be one person. Then there is no partner initial on the home screen and no nudges; Exercise compares only Last | Sports and the pool has no sides (sideways = mine, up = not a workout); the Exercise circle is about that person's target alone. Date night stays: there are always four circles. When a partner joins, the two-person features appear by themselves.

**Settings: the end of the page**
- Under "Sign out": "Download my data" (quiet grey, like "Sign out") and below it, as the last thing on the page, "Delete home" for the home's owner or "Leave home" for anyone else, in signal red (13 px semibold). It is the one destructive thing in the app; red is used for it and for nothing else in settings.
- "Delete home" opens a sheet that lists what goes and asks the owner to type DELETE; its filled button stays disabled until then. "Leave home" opens a sheet with one sentence and a button. Neither is on the artboards.
- Afterwards the person is on the landing page with a grey note at the top: what happened, and "You can also remove the weokk passkey in the Passwords app."

**Landing page and demo** (screens 37–50)
- Signed-out visitors see the landing page at `/`: wordmark, "A shared week, on one line.", one sentence, the horizon with one red circle sinking, "Try weokk", the note about the demo, a small "Sign in" link, and Impressum and Privacy at the bottom. Signed-in people go straight to their home.
- "Try weokk" asks for an initial and "Just me" or "With a partner" (plus the partner's initial). Nothing else: no account, no email, no passkey. The partner is simulated.
- A demo home starts full of sample data, with exactly one circle red and sinking (exercise), and everything in it works.
- Every demo screen carries a small "DEMO" label at the top centre (a 24 px outlined pill, 11 px grey capitals).
- Only in the demo, things are added by hand: a filled black 52 px "+" at the bottom right of Exercise (studio, day, time → the workout falls into the pool) and of Date night (day, time, optional title). Each page says so in a short grey note (12 px on a 5 % ink panel, 12 px radius): in weokk these come from the shared calendar.
- What a demo home does not have is shown greyed (45 %) with "Not in the demo": notifications, the calendar link, invites. Demo settings end with "Reset demo" (outlined) and "Leave the demo" (underlined, grey).
- Demo homes are deleted after 3 days.
- The filled black pill ("Try weokk", "Start the demo", "Add to the pool", "Plan it") is the one primary button of a screen; it appears only on these screens and sheets.

**Info cards** (screens 51–64)
- The home screen has a three-step tour, each section one card: the screen dims to 55 % ink, a rounded spotlight stays on the thing explained, and a card sits at the bottom (24 px radius, title 18 px semibold, up to three lines with small dots, step dots on the left, Skip / Next / Got it on the right).
- They appear by themselves only once per person (remembered on the server, so not again on a new phone), and whenever the info button is tapped: a small circled "i" next to the gear on the home screen and next to the back button in each section. The info button is not on the artboards; it has the gear's weight (20 px, 50 % ink).
- Real homes get the real-app texts, demo homes the demo texts (Exercise and Date night differ). In a home of one the tour has no partner line and the pool card says "Sideways: yours".
- The tour's second card points at whichever circle is red at that moment and names it; with no red circle it shows all four.

**Legal pages** (screens 47 and 48)
- `/impressum` and `/privacy`, in English, plain text on cream, reachable from the landing page. They show the owner's name, city and country (no street address) and email; in the app the email is a link.
