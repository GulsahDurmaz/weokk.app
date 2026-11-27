import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { CalendarData, CalendarLinks, LiveEvent } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { dateNights } from '../src/dateNight.ts';
import { calendar } from '../src/events.ts';
import { assignWorkout, exerciseInput, exerciseSummary, ignoreWorkout } from '../src/exercise.ts';
import { ensureStudio } from '../src/studios.ts';
import { calendarDebug } from '../src/calendarDebug.ts';
import { buildFeed, decodeIcs, parseIcs } from '../src/ics.ts';
import { createBridge, homeFeed, isDue, normalizeCalendarUrl } from '../src/links.ts';
import { homeScope } from '../src/scope.ts';
import { createCipher } from '../src/secrets.ts';
import { as, event as addEvent, freshDb, join, newHome, ORIGIN } from './helpers.ts';

// Berlin time. 2026-11-30 is a Monday.
const NOW = new Date('2026-11-30T09:00:00Z');
const WINDOW = { zone: 'Europe/Berlin', from: '2026-10-01', to: '2027-02-28' };

const NEW_YORK = [
  'BEGIN:VTIMEZONE', 'TZID:America/New_York',
  'BEGIN:STANDARD', 'DTSTART:20071104T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'END:STANDARD',
  'BEGIN:DAYLIGHT', 'DTSTART:20070311T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'END:DAYLIGHT',
  'END:VTIMEZONE',
];
const BERLIN = [
  'BEGIN:VTIMEZONE', 'TZID:Europe/Berlin',
  'BEGIN:STANDARD', 'DTSTART:19961027T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'END:STANDARD',
  'BEGIN:DAYLIGHT', 'DTSTART:19810329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'END:DAYLIGHT',
  'END:VTIMEZONE',
];
const event = (lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'];
const ics = (...parts: string[][]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', ...parts.flat(), 'END:VCALENDAR'].join('\r\n');

test('ICS: repeating events with EXDATE and a moved occurrence, time zones, all-day', () => {
  const found = parseIcs(
    ics(
      NEW_YORK,
      // Weekly, four times; the second is cancelled, the third moved to the next morning.
      event(['UID:series', 'SUMMARY:Pilates class', 'DTSTART;TZID=America/New_York:20261201T123000', 'RRULE:FREQ=WEEKLY;COUNT=4', 'EXDATE;TZID=America/New_York:20261208T123000']),
      event(['UID:series', 'RECURRENCE-ID;TZID=America/New_York:20261215T123000', 'SUMMARY:Pilates (moved)', 'DTSTART;TZID=America/New_York:20261216T090000']),
      event(['UID:trip', 'SUMMARY:Lisbon', 'DTSTART;VALUE=DATE:20261218', 'DTEND;VALUE=DATE:20261220', 'X-APPLE-CREATOR-IDENTITY:com.apple.mobilecal']),
      // 23:30 UTC is already the next day in Berlin.
      event(['UID:late', 'SUMMARY:Late call', 'DTSTART:20261205T233000Z']),
      event(['UID:floating', 'SUMMARY:No zone', 'DTSTART:20261207T080000']),
      event(['UID:old', 'SUMMARY:Too long ago', 'DTSTART:20250101T100000Z']),
    ),
    WINDOW,
  );
  assert.deepEqual(found.map((o) => [o.title, o.date, o.time]), [
    ['Pilates class', '2026-12-01', '18:30'], // 12:30 in New York
    ['Late call', '2026-12-06', '00:30'],
    ['No zone', '2026-12-07', '08:00'],
    ['Pilates (moved)', '2026-12-16', '15:00'],
    ['Lisbon', '2026-12-18', null],
    ['Pilates class', '2026-12-22', '18:30'],
  ]);
  // The app that made the event, where the calendar says so.
  assert.deepEqual(found.map((o) => o.creator), [null, null, null, null, 'com.apple.mobilecal', null]);
  // Each occurrence of a series has its own stable id.
  assert.equal(new Set(found.map((o) => o.uid)).size, found.length);

  // An endless daily series is cut off at the window.
  const daily = parseIcs(ics(BERLIN, event(['UID:d', 'SUMMARY:Run', 'DTSTART;TZID=Europe/Berlin:20200101T070000', 'RRULE:FREQ=DAILY'])), {
    zone: 'Europe/Berlin',
    from: '2026-12-01',
    to: '2026-12-07',
  });
  assert.deepEqual(daily.map((o) => o.date), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07']);
  // Winter time is applied: 07:00 stays 07:00.
  assert.ok(daily.every((o) => o.time === '07:00'));
});

test('calendar links are encrypted at rest and only public https or webcal addresses are accepted', () => {
  const cipher = createCipher(randomBytes(32));
  const url = 'https://p01-caldav.icloud.com/published/2/secret-token';
  const stored = cipher.encrypt(url);
  assert.equal(cipher.decrypt(stored), url);
  assert.ok(!stored.includes('icloud'));
  assert.notEqual(cipher.encrypt(url), stored); // a fresh iv every time
  assert.throws(() => createCipher(randomBytes(32)).decrypt(stored)); // another key cannot read it
  assert.throws(() => createCipher(randomBytes(16)), /32 bytes/);

  assert.equal(normalizeCalendarUrl(' webcal://p01-caldav.icloud.com/published/2/abc '), 'https://p01-caldav.icloud.com/published/2/abc');
  for (const bad of ['http://example.com/a.ics', 'https://localhost/a.ics', 'https://127.0.0.1/a.ics', 'https://[::1]/a.ics', 'https://intranet/a.ics', 'https://nas.local/a.ics', 'file:///etc/passwd', 'not a link']) {
    assert.throws(() => normalizeCalendarUrl(bad), /link/, bad);
  }
});

test('a link is read every 30 minutes, every 10 on Sunday evening', () => {
  const now = new Date('2026-12-06T18:00:00Z');
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const weekday = { weekday: 3, minutes: 19 * 60 };
  const sundayEvening = { weekday: 7, minutes: 19 * 60 };
  assert.equal(isDue(null, weekday, now), true);
  assert.equal(isDue(ago(20), weekday, now), false);
  assert.equal(isDue(ago(30), weekday, now), true);
  assert.equal(isDue(ago(5), sundayEvening, now), false);
  assert.equal(isDue(ago(10), sundayEvening, now), true);
  assert.equal(isDue(ago(10), { weekday: 7, minutes: 15 * 60 }, now), false); // Sunday afternoon: not yet
  assert.equal(isDue(ago(10), { weekday: 7, minutes: 22 * 60 }, now), false);
});

/** A fake calendar server: serves whatever `body` holds and honours If-None-Match. */
function fakeCalendars() {
  const state = { body: {} as Record<string, string | Uint8Array>, requests: [] as { url: string; headers: Record<string, string> }[], fail: false };
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    state.requests.push({ url: String(url), headers });
    if (state.fail) throw new Error('network down');
    const body = state.body[String(url)];
    if (body === undefined) return new Response('', { status: 404 });
    const text = typeof body === 'string' ? body : Buffer.from(body).toString('latin1');
    const etag = `"${text.length}-${text.slice(-40).replace(/\W/g, '')}"`;
    if (headers['if-none-match'] === etag) return new Response(null, { status: 304 });
    return new Response(body as BodyInit, { status: 200, headers: { etag, 'last-modified': 'Mon, 30 Nov 2026 08:00:00 GMT' } });
  }) as typeof fetch;
  return { state, fetcher };
}

test('polling: workouts go to the pool; other events of a calendar are not stored', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  const stranger = newHome(db, 'X');
  db.prepare('UPDATE members SET weekly_target = 2').run();
  const scope = homeScope(db, g.homeId);
  ensureStudio(scope, 'Pilates');
  ensureStudio(scope, 'Yoga');
  ensureStudio(scope, 'Swim');
  ensureStudio(homeScope(db, stranger.homeId), 'Pilates');

  const cipher = createCipher(randomBytes(32));
  const { state, fetcher } = fakeCalendars();
  const published: LiveEvent['type'][] = [];
  const bridge = createBridge(db, cipher, (_home, type) => published.push(type), fetcher);
  const SPORT = 'https://cal.example.com/sport.ics';
  const US = 'https://cal.example.com/us.ics';
  const link = (kind: string, member: string | null, url: string) =>
    db.prepare('INSERT INTO calendar_links (id, home_id, member_id, kind, url_encrypted) VALUES (?, ?, ?, ?, ?)')
      .run(`${kind}-link`, g.homeId, member, kind, cipher.encrypt(url));
  link('sport', g.memberId, SPORT);
  link('us', null, US);
  // Nothing readable is stored.
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM calendar_links').all()).includes('cal.example.com'));

  state.body[SPORT] = ics(
    BERLIN,
    event(['UID:p1', 'SUMMARY:PILATES Reformer', 'DTSTART;TZID=Europe/Berlin:20261203T183000']),
    event(['UID:y1', 'SUMMARY:Morning yoga flow', 'DTSTART;TZID=Europe/Berlin:20261204T070000']),
    event(['UID:s1', 'SUMMARY:Swim with Emre', 'DTSTART;TZID=Europe/Berlin:20261204T120000']), // any sport of the home counts
    event(['UID:b1', 'SUMMARY:Bouldering', 'X-APPLE-CREATOR-IDENTITY:com.urbansportclub.UrbanSportsClub', 'DTSTART;TZID=Europe/Berlin:20261205T110000']),
    event(['UID:d1', 'SUMMARY:Dentist', 'DTSTART;TZID=Europe/Berlin:20261202T090000']),
  );
  state.body[US] = ics(BERLIN, event(['UID:u1', 'SUMMARY:Dinner out', 'DTSTART;TZID=Europe/Berlin:20261205T200000']), event(['UID:u2', 'SUMMARY:Lisbon', 'DTSTART;VALUE=DATE:20261218']));

  await bridge.refreshDue(NOW);
  const week = () => calendar(scope, {}, NOW);
  // The calendar cannot say whose they are: all of them wait in the pool.
  assert.deepEqual(week().workouts.map((w) => [w.initial, w.sport, w.date, w.time, w.done]), [
    [null, 'Pilates', '2026-12-03', '18:30', false],
    [null, 'Yoga', '2026-12-04', '07:00', false],
    [null, 'Swim', '2026-12-04', '12:00', false],
    [null, 'Bouldering', '2026-12-05', '11:00', false],
  ]);
  assert.deepEqual(calendar(scope, { from: '2026-12-01', to: '2026-12-31' }, NOW).events.map((ev) => [ev.title, ev.date, ev.time, ev.together]), [
  ]);
  // The dentist, the dinner and the trip are in the calendars, but they are not weokk's:
  // neither workouts nor date nights, so nothing of them is kept.
  assert.equal(db.prepare('SELECT count(*) FROM events').pluck().get(), 0);
  // They count as planned on the home screen and nowhere outside this home.
  assert.deepEqual(exerciseInput(scope, NOW)!.members[0], { target: 2, done: 0, booked: 0 });
  assert.deepEqual(exerciseInput(scope, NOW)!.pool, { done: 0, booked: 4 });
  assert.deepEqual(calendar(homeScope(db, stranger.homeId), {}, NOW).workouts, []);
  assert.deepEqual(published, ['calendar.synced']);

  // Unchanged calendars answer 304: the request is conditional and nothing is touched.
  const later = new Date(NOW.getTime() + 31 * 60_000);
  await bridge.refreshDue(later);
  const [sportAgain] = state.requests.slice(-2);
  assert.ok(sportAgain!.headers['if-none-match']);
  assert.equal(sportAgain!.headers['if-modified-since'], 'Mon, 30 Nov 2026 08:00:00 GMT');
  assert.equal(week().workouts.length, 4);
  assert.equal(published.length, 1);
  // Not due yet: no request at all.
  const before = state.requests.length;
  await bridge.refreshDue(new Date(later.getTime() + 5 * 60_000));
  assert.equal(state.requests.length, before);

  // G takes the reformer class, and E links the same shared calendar as well.
  assignWorkout(scope, db.prepare("SELECT id FROM workouts WHERE external_uid = 'p1'").pluck().get() as string, g.memberId);
  db.prepare('INSERT INTO calendar_links (id, home_id, member_id, kind, url_encrypted) VALUES (?, ?, ?, ?, ?)')
    .run('sport-link-e', g.homeId, e.memberId, 'sport', cipher.encrypt(SPORT));
  // A changed event is updated and stays whose it was, a removed one disappears, new ones
  // appear: in the pool, unless their title is one the home has already given to someone.
  state.body[SPORT] = ics(
    BERLIN,
    event(['UID:p1', 'SUMMARY:Pilates Reformer', 'DTSTART;TZID=Europe/Berlin:20261203T193000']),
    event(['UID:p2', 'SUMMARY:Pilates', 'DTSTART;TZID=Europe/Berlin:20261206T100000']),
    event(['UID:p3', 'SUMMARY:pilates reformer', 'DTSTART;TZID=Europe/Berlin:20261206T180000']),
  );
  await bridge.refreshHome(g.homeId, { force: true, now: new Date(later.getTime() + 10 * 60_000) });
  assert.deepEqual(week().workouts.map((w) => [w.initial, w.sport, w.date, w.time]), [
    ['G', 'Pilates', '2026-12-03', '19:30'],
    [null, 'Pilates', '2026-12-06', '10:00'],
    ['G', 'Pilates', '2026-12-06', '18:00'],
  ]);
  // Updated in place, and one workout per event although two links read the same calendar.
  assert.equal(db.prepare('SELECT count(*) FROM workouts').pluck().get(), 3);
  assert.equal(published.length, 2);

  // A failing read is counted and changes nothing.
  state.fail = true;
  await bridge.refreshHome(g.homeId, { force: true, now: new Date(later.getTime() + 20 * 60_000) });
  assert.deepEqual(db.prepare('SELECT failures, last_error FROM calendar_links ORDER BY kind').all(), [
    { failures: 1, last_error: 'network down' },
    { failures: 1, last_error: 'network down' },
    { failures: 1, last_error: 'network down' },
  ]);
  assert.equal(week().workouts.length, 3);
});

test('the import looks back 30 days and ahead 90; what was imported earlier stays as history', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId);
  ensureStudio(scope, 'Pilates');
  const cipher = createCipher(randomBytes(32));
  const { state, fetcher } = fakeCalendars();
  const bridge = createBridge(db, cipher, () => {}, fetcher);
  const [SPORT, US] = ['https://cal.example.com/sport.ics', 'https://cal.example.com/us.ics'];
  const insert = db.prepare('INSERT INTO calendar_links (id, home_id, member_id, kind, url_encrypted) VALUES (?, ?, ?, ?, ?)');
  insert.run('sport-link', g.homeId, g.memberId, 'sport', cipher.encrypt(SPORT));
  insert.run('us-link', g.homeId, null, 'us', cipher.encrypt(US));
  const day = (date: string) => `DTSTART;VALUE=DATE:${date.replaceAll('-', '')}`;
  // Today is 30 November: the window is 31 October to 28 February.
  state.body[SPORT] = ics(
    event(['UID:a', 'SUMMARY:Pilates long ago', day('2026-08-01')]),
    event(['UID:b', 'SUMMARY:Pilates the day before', day('2026-10-30')]),
    event(['UID:c', 'SUMMARY:Pilates first day', day('2026-10-31')]),
    event(['UID:d', 'SUMMARY:Pilates later', day('2026-12-02')]),
    event(['UID:e', 'SUMMARY:Pilates last day', day('2027-02-28')]),
    event(['UID:f', 'SUMMARY:Pilates too far ahead', day('2027-03-01')]),
  );
  state.body[US] = ics(event(['UID:u1', 'SUMMARY:Old date night', day('2026-10-01')]), event(['UID:u2', 'SUMMARY:Date night dinner', day('2026-11-14')]), event(['UID:u3', 'SUMMARY:Dinner', day('2026-11-15')]));
  // Imported by an earlier reading, and no longer in the calendar file: it is older
  // than the window, so it is history and stays (the year's counts depend on it).
  db.prepare("INSERT INTO workouts (id, home_id, member_id, label, title, date, source, external_uid, link_id) VALUES ('history', ?, ?, 'Pilates', 'Pilates in summer', '2026-07-10', 'calendar', 'x1', 'sport-link')").run(g.homeId, g.memberId);

  await bridge.refreshDue(NOW);
  const titles = (table: string) => db.prepare(`SELECT title FROM ${table} ORDER BY date`).pluck().all();
  assert.deepEqual(titles('workouts'), ['Pilates in summer', 'Pilates first day', 'Pilates later', 'Pilates last day']);
  assert.deepEqual(titles('events'), ['Date night dinner']);

  // The window rolls: a month later the first day has left it. The event is gone from
  // the calendar too by then, but the workout that was imported stays.
  state.body[SPORT] = ics(event(['UID:d', 'SUMMARY:Pilates later', day('2026-12-02')]));
  await bridge.refreshDue(new Date('2026-12-30T09:00:00Z'));
  assert.deepEqual(titles('workouts'), ['Pilates in summer', 'Pilates first day', 'Pilates later']);
});

/** Folds a line the way calendar servers do: every 75 bytes, wherever that falls, even inside a character. */
function foldBytes(line: string): Buffer {
  const bytes = Buffer.from(line, 'utf8');
  const parts: Buffer[] = [];
  for (let start = 0; start < bytes.length; start += start === 0 ? 75 : 74) {
    parts.push(start === 0 ? bytes.subarray(0, 75) : Buffer.concat([Buffer.from('\r\n '), bytes.subarray(start, start + 74)]));
  }
  return Buffer.concat([...parts, Buffer.from('\r\n')]);
}

test('real booking titles: upper case, long folded lines, two classes at the same time', async () => {
  const BUILD = 'BUILD: Control (3 Sets) 🇬🇧 - BEAT81 - BEAT81 - Kudamm HYBRID';
  const WELLHUB = 'Wellhub - BEAT81 - Kudamm HYBRID - BUILD: Control (3 Sets) with Maximilian Mustermann 🇬🇧';
  // A fold in the middle of the flag: decoding line by line would destroy it.
  const padded = `SUMMARY:${'x'.repeat(65)}🇬🇧 BEAT81`;
  assert.ok(!foldBytes(padded).toString('utf8').includes('🇬🇧'));
  assert.equal(decodeIcs(foldBytes(padded)), `${padded}\r\n`);

  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  const scope = homeScope(db, g.homeId);
  const cipher = createCipher(randomBytes(32));
  const { state, fetcher } = fakeCalendars();
  const bridge = createBridge(db, cipher, () => {}, fetcher);
  const SPORT = 'https://cal.example.com/shared-secret-path.ics';
  db.prepare('INSERT INTO calendar_links (id, home_id, member_id, kind, url_encrypted) VALUES (?, ?, ?, ?, ?)')
    .run('sport-link', g.homeId, g.memberId, 'sport', cipher.encrypt(SPORT));
  const booking = (uid: string, title: string, start: string, creator?: string) =>
    event([`UID:${uid}`, `SUMMARY:${title}`, `DTSTART;TZID=Europe/Berlin:${start}`, ...(creator ? [`X-APPLE-CREATOR-IDENTITY:${creator}`] : [])]);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', ...BERLIN,
    // We go together and each of us books: two events, the same minute, different UIDs.
    ...booking('A1B2-0001', BUILD, '20261102T073500'),
    ...booking('A1B2-0002', WELLHUB, '20261102T073500', 'com.gympass.gympass'),
    ...booking('A1B2-0003', WELLHUB, '20261123T073500', 'com.gympass.gympass'),
    // Exactly the same title, sport and minute as another event: still its own workout.
    ...booking('A1B2-0004', BUILD, '20261123T073500'),
    ...booking('A1B2-0005', BUILD, '20261123T073500'),
    ...booking('A1B2-0006', 'Dentist', '20261124T090000'),
    ...booking('A1B2-0007', BUILD, '20261001T073500'), // before the window
    'END:VCALENDAR',
  ];
  state.body[SPORT] = Buffer.concat(lines.map(foldBytes));

  await bridge.refreshDue(NOW);
  const stored = () => db.prepare('SELECT date, time, title, label, member_id IS NULL AS pool, ignored FROM workouts ORDER BY date, external_uid').all();
  // Every booking is there, with its whole title. Nobody typed in a studio: the Wellhub
  // titles name "BEAT81", and the other events of the file are then recognised by it.
  assert.deepEqual(stored(), [
    { date: '2026-11-02', time: '07:35', title: BUILD, label: 'Beat81', pool: 1, ignored: 0 },
    { date: '2026-11-02', time: '07:35', title: WELLHUB, label: 'Beat81', pool: 1, ignored: 0 },
    { date: '2026-11-23', time: '07:35', title: WELLHUB, label: 'Beat81', pool: 1, ignored: 0 },
    // One UID, one workout: nothing is merged because title, sport and time are equal.
    // (The same title at the same time, one per person, is handed out one each.)
    { date: '2026-11-23', time: '07:35', title: BUILD, label: 'Beat81', pool: 0, ignored: 0 },
    { date: '2026-11-23', time: '07:35', title: BUILD, label: 'Beat81', pool: 0, ignored: 0 },
  ]);
  assert.equal(exerciseSummary(scope, g.memberId, 'M', NOW).pool.length, 3);
  assert.deepEqual([exerciseSummary(scope, g.memberId, 'M', NOW).me.now.length, exerciseSummary(scope, e.memberId, 'M', NOW).me.now.length], [1, 1]);

  // "Not a workout" is by the exact whole title: the other class of that morning stays,
  // and so would a title that differs by one character.
  ignoreWorkout(scope, db.prepare("SELECT id FROM workouts WHERE external_uid = 'A1B2-0002'").pluck().get() as string);
  assert.deepEqual(stored().map((row) => (row as { ignored: number }).ignored), [0, 1, 1, 0, 0]);
  state.body[SPORT] = Buffer.concat([...lines.slice(0, -1), ...booking('A1B2-0008', `${WELLHUB}!`, '20261125T073500'), 'END:VCALENDAR'].map(foldBytes));
  await bridge.refreshHome(g.homeId, { force: true, now: new Date(NOW.getTime() + 61_000) });
  assert.deepEqual(db.prepare("SELECT ignored FROM workouts WHERE external_uid = 'A1B2-0008'").pluck().get(), 0);

  // The debug report: every event of the calendar with what became of it and why.
  const report = await calendarDebug(db, cipher, fetcher, NOW);
  const decision = (uid: string, title: string, day: string) => {
    const rows = report.split('\n');
    const at = rows.findIndex((row, index) => row.includes(day) && row.includes(title) && !rows.slice(0, index).some((earlier) => earlier === row && uid.endsWith('5')));
    return rows[at + 1]!.trim();
  };
  assert.match(report, /Home of G and E · Europe\/Berlin/);
  assert.match(report, /studios: Beat81 \(\d+\)/);
  assert.match(report, /import window: 2026-10-31 to 2027-02-28/);
  assert.match(report, /Calendar · last read .* · last reading ok/);
  assert.match(decision('1', BUILD, '2026-11-02'), /^imported → pool \(unassigned\) · studio: Beat81 \(the title contains the known studio "beat81"\)$/);
  assert.match(decision('2', WELLHUB, '2026-11-02'), /^ignored: "not a workout" \(its exact title is on the list\); see Settings → Not workouts · studio: Beat81 \(named in the booking app's title\)$/);
  assert.match(decision('4', BUILD, '2026-11-23'), /^imported → [GE] · studio: Beat81 \(the title contains the known studio "beat81"\)$/);
  assert.match(decision('6', 'Dentist', '2026-11-24'), /^skipped: not weokk's \(not a workout: no known studio in the title; no creator app; not a date night\)$/);
  assert.match(decision('7', BUILD, '2026-10-01'), /^skipped: outside the import window \(before 2026-10-31\)$/);
  assert.match(report, /\[com\.gympass\.gympass\]/);
  // No address and no secret in it.
  assert.ok(!report.includes('cal.example.com') && !report.includes('shared-secret-path') && !/https?:|webcal/.test(report));
  // A calendar that cannot be read is reported, not thrown.
  state.fail = true;
  assert.match(await calendarDebug(db, cipher, fetcher, NOW), /could not be read: network down/);
});

test('a changed calendar window is read again in full; a title with non-ASCII capitals is learned', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  join(db, g, 'E');
  const scope = homeScope(db, g.homeId);
  const first = db.prepare("INSERT INTO workouts (id, home_id, label, title, date, source) VALUES (?, ?, 'Yoga', ?, ?, 'calendar')");
  first.run('w1', g.homeId, 'KÖRPER & Yoga', '2026-12-01');
  first.run('w2', g.homeId, 'körper & yoga', '2026-12-03');
  first.run('w3', g.homeId, 'ÉTIREMENT Yoga', '2026-12-02');
  assignWorkout(scope, 'w1', g.memberId);
  assert.deepEqual(db.prepare('SELECT id, member_id IS NULL AS pool FROM workouts ORDER BY id').all(), [{ id: 'w1', pool: 0 }, { id: 'w2', pool: 0 }, { id: 'w3', pool: 1 }]);
  ignoreWorkout(scope, 'w3');
  first.run('w4', g.homeId, 'étirement yoga', '2026-12-09');
  assert.equal(exerciseSummary(scope, g.memberId, 'W', NOW).pool.length, 1);
  assignWorkout(scope, 'w3', null); // put back: both come back
  assert.equal(exerciseSummary(scope, g.memberId, 'W', NOW).pool.length, 2);

  // Migration 015 makes every link forget its last answer, so the next reading is full.
  db.prepare("INSERT INTO calendar_links (id, home_id, member_id, kind, url_encrypted, etag, last_modified, last_checked) VALUES ('l', ?, ?, 'sport', 'x', 'tag', 'then', 'then')").run(g.homeId, g.memberId);
  db.exec(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'migrations', '015_reread_calendars.sql'), 'utf8'));
  assert.deepEqual(db.prepare('SELECT etag, last_modified, last_checked FROM calendar_links').get(), { etag: null, last_modified: null, last_checked: null });
});

test('one calendar: workouts and date nights are read from the same link, and nothing else is kept', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  join(db, g, 'E');
  const scope = homeScope(db, g.homeId);
  ensureStudio(scope, 'Yoga');
  const cipher = createCipher(randomBytes(32));
  const { state, fetcher } = fakeCalendars();
  const bridge = createBridge(db, cipher, () => {}, fetcher);
  const SHARED = 'https://cal.example.com/shared.ics';
  db.prepare("INSERT INTO calendar_links (id, home_id, kind, url_encrypted) VALUES ('home', ?, 'us', ?)").run(g.homeId, cipher.encrypt(SHARED));
  const at = (uid: string, title: string, start: string) => event([`UID:${uid}`, `SUMMARY:${title}`, `DTSTART;TZID=Europe/Berlin:${start}`]);
  state.body[SHARED] = ics(
    BERLIN,
    at('n1', 'DATE NIGHT – Restaurant Lucia', '20261219T200000'),
    at('n2', 'Date night yoga for two', '20261128T180000'), // a date night, although it names a studio
    at('n3', 'date night at home', '20261230T190000'),
    at('y1', 'Yoga', '20261203T180000'),
    at('d1', 'Dinner with friends', '20261205T190000'),
    at('u1', 'Lisbon', '20261212T100000'),
  );

  await bridge.refreshDue(NOW);
  const events = () => db.prepare('SELECT title, date FROM events ORDER BY date').all().map((row) => [(row as { title: string }).title, (row as { date: string }).date]);
  // A workout is a workout; a date night is a date night, also when its title names a
  // studio; the dinner and the trip are neither and are not stored.
  assert.deepEqual(db.prepare('SELECT title FROM workouts').pluck().all(), ['Yoga']);
  assert.deepEqual(events(), [
    ['Date night yoga for two', '2026-11-28'],
    ['DATE NIGHT – Restaurant Lucia', '2026-12-19'],
    ['date night at home', '2026-12-30'],
  ]);
  // The date night section takes only the date nights: November's has been (it is
  // 30 November); December's next one is Lucia.
  assert.deepEqual([dateNights(scope, NOW).night?.title, dateNights(scope, NOW).done], ['Date night yoga for two', true]);
  const december = dateNights(scope, new Date('2026-12-02T09:00:00Z'));
  assert.deepEqual([december.night?.title, december.night?.time, december.months[10], december.months[11]], ['DATE NIGHT – Restaurant Lucia', '20:00', 'done', 'planned']);
  // The calendar page shows the workout; the dinner with friends that week is not weokk's.
  const week = calendar(scope, { from: '2026-11-30', to: '2026-12-06' }, NOW);
  assert.deepEqual([week.workouts.map((w) => w.title), week.events.map((ev) => ev.title)], [['Yoga'], []]);
  assert.deepEqual(calendar(scope, { from: '2026-12-14', to: '2026-12-20' }, NOW).events.map((ev) => ev.title), ['DATE NIGHT – Restaurant Lucia']);

  // Moved in the calendar: it moves here. Removed from it: it goes. An event that the
  // home comes to know as a studio becomes a workout.
  ensureStudio(scope, 'Lisbon');
  state.body[SHARED] = ics(BERLIN, at('n1', 'DATE NIGHT – Restaurant Lucia', '20261220T193000'), at('y1', 'Yoga', '20261203T180000'), at('u1', 'Lisbon', '20261212T100000'));
  await bridge.refreshHome(g.homeId, { force: true, now: new Date(NOW.getTime() + 61_000) });
  assert.deepEqual(events(), [['DATE NIGHT – Restaurant Lucia', '2026-12-20']]);
  assert.deepEqual(db.prepare('SELECT title FROM workouts ORDER BY date').pluck().all(), ['Yoga', 'Lisbon']);
});

test('migration: events once added by hand are removed for good', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  addEvent(db, g.homeId, 'Housewarming', '2026-12-05', '19:00', 'manual', 'Bring wine');
  addEvent(db, g.homeId, 'Date night', '2026-12-11', '20:00', 'manual'); // by hand: goes too
  const night = addEvent(db, g.homeId, 'Date night – Lucia', '2026-12-19', '20:00'); // from the calendar: stays
  db.exec(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'migrations', '022_no_manual_events.sql'), 'utf8'));
  assert.deepEqual(db.prepare('SELECT id FROM events').pluck().all(), [night]);
  assert.equal(dateNights(homeScope(db, g.homeId), new Date('2026-12-02T09:00:00Z')).night?.id, night);
});

test('migration: calendar events that are not date nights are no longer kept', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const insert = db.prepare('INSERT INTO events (id, home_id, title, date, source) VALUES (?, ?, ?, ?, ?)');
  insert.run('meeting', g.homeId, 'Team meeting', '2026-12-01', 'calendar');
  insert.run('night', g.homeId, 'DATE NIGHT – Lucia', '2026-12-05', 'calendar');
  insert.run('night2', g.homeId, 'Our date night', '2026-11-07', 'calendar');
  insert.run('trip', g.homeId, 'Lisbon', '2026-12-18', 'calendar');
  insert.run('by-hand', g.homeId, 'Added in the app long ago', '2026-12-02', 'manual');
  db.exec(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'migrations', '021_only_date_nights.sql'), 'utf8'));
  // Date nights stay; so does what was once added by hand (it is not from the calendar).
  assert.deepEqual(db.prepare('SELECT id FROM events ORDER BY id').pluck().all(), ['by-hand', 'night', 'night2']);
});

test('migration: of a home\'s links one is kept, the one most recently read successfully', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  const lonely = newHome(db, 'X');
  const none = newHome(db, 'Y');
  // The shape before the migration: a sport link per person and an us link per home.
  db.exec('CREATE UNIQUE INDEX calendar_links_sport ON calendar_links (member_id) WHERE kind = \'sport\'');
  const insert = db.prepare('INSERT INTO calendar_links (id, home_id, member_id, kind, url_encrypted, etag, last_checked, failures) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  insert.run('g-sport', g.homeId, g.memberId, 'sport', 'x', 'tag', '2026-11-27T10:00:00.000Z', 0);
  insert.run('e-sport', g.homeId, e.memberId, 'sport', 'x', 'tag', '2026-11-27T12:00:00.000Z', 0); // read last, successfully
  insert.run('us', g.homeId, null, 'us', 'x', 'tag', '2026-11-27T13:00:00.000Z', 2); // read later, but failing
  insert.run('x-sport', lonely.homeId, lonely.memberId, 'sport', 'x', null, null, 0); // never read: still the one to keep
  db.prepare("INSERT INTO workouts (id, home_id, label, date, source, external_uid, link_id) VALUES ('w', ?, 'Yoga', '2026-12-01', 'calendar', 'u1', 'g-sport')").run(g.homeId);
  db.prepare("INSERT INTO events (id, home_id, title, date, source, external_uid, link_id) VALUES ('ev', ?, 'Date night', '2026-12-05', 'calendar', 'u2', 'us')").run(g.homeId);
  db.prepare("INSERT INTO events (id, home_id, title, date, source) VALUES ('manual', ?, 'Added by hand', '2026-12-06', 'manual')").run(g.homeId);

  db.exec(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'migrations', '018_one_calendar.sql'), 'utf8'));
  assert.deepEqual(db.prepare('SELECT id, home_id, member_id, kind, etag, last_checked FROM calendar_links ORDER BY id').all(), [
    { id: 'e-sport', home_id: g.homeId, member_id: null, kind: 'us', etag: null, last_checked: null },
    { id: 'x-sport', home_id: lonely.homeId, member_id: null, kind: 'us', etag: null, last_checked: null },
  ]);
  // What the dropped links brought in belongs to the kept one now; nothing is lost.
  assert.deepEqual(db.prepare('SELECT id, link_id FROM workouts').all(), [{ id: 'w', link_id: 'e-sport' }]);
  assert.deepEqual(db.prepare('SELECT id, link_id FROM events ORDER BY id').all(), [{ id: 'ev', link_id: 'e-sport' }, { id: 'manual', link_id: null }]);
  assert.equal(db.prepare('SELECT count(*) FROM calendar_links WHERE home_id = ?').pluck().get(none.homeId), 0);
});

test('our own feed: the home\'s shopping and cooking times, behind an unguessable address', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const other = newHome(db, 'X');
  const scope = homeScope(db, g.homeId);
  // Nothing but the two weekly times is in it: not what came from the linked calendar,
  // and not events once added by hand (that feature is gone; such rows are deleted).
  addEvent(db, g.homeId, 'Date night', '2026-12-05', '20:00');
  addEvent(db, g.homeId, 'Added by hand long ago', '2026-12-04', '20:00', 'manual');
  db.prepare("UPDATE homes SET name = 'Gül & Emre; home, sweet home' WHERE id = ?").run(g.homeId);
  db.prepare("UPDATE homes SET shopping_time = '5 18:30' WHERE id = ?").run(other.homeId);

  const feed = homeFeed(scope, NOW);
  assert.ok(feed.startsWith('BEGIN:VCALENDAR\r\n') && feed.endsWith('END:VCALENDAR\r\n'));
  assert.match(feed, /X-WR-CALNAME:Gül & Emre\\; home\\, sweet home/); // text is escaped
  // Shopping on Saturdays at 10, cooking on Sundays at 15, starting from the coming one.
  assert.match(feed, /DTSTART;TZID=Europe\/Berlin:20261205T100000\r\nDURATION:PT1H\r\nRRULE:FREQ=WEEKLY;BYDAY=SA\r\nSUMMARY:Shopping/);
  assert.match(feed, /DTSTART;TZID=Europe\/Berlin:20261206T150000\r\nDURATION:PT1H\r\nRRULE:FREQ=WEEKLY;BYDAY=SU\r\nSUMMARY:Cooking/);
  // The feed brings the zone's own rules: summer time from the last Sunday of March,
  // winter time from the last Sunday of October.
  assert.match(feed, /BEGIN:VTIMEZONE\r\nTZID:Europe\/Berlin\r\n/);
  assert.match(feed, /BEGIN:DAYLIGHT\r\nDTSTART:20250330T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nTZOFFSETFROM:\+0100\r\nTZOFFSETTO:\+0200\r\nEND:DAYLIGHT/);
  assert.match(feed, /BEGIN:STANDARD\r\nDTSTART:20251026T030000\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nTZOFFSETFROM:\+0200\r\nTZOFFSETTO:\+0100\r\nEND:STANDARD/);
  // A phone that has travelled to New York reads shopping at 10:00 Berlin as 04:00 there.
  const abroad = parseIcs(feed, { zone: 'America/New_York', from: '2026-12-05', to: '2026-12-05' });
  assert.deepEqual(abroad.map((o) => [o.title, o.time]), [['Shopping', '04:00']]);
  // Nothing from the calendar is echoed back, nothing added by hand, nothing of another home.
  assert.equal((feed.match(/BEGIN:VEVENT/g) ?? []).length, 2);
  assert.ok(!feed.includes('Date night') && !feed.includes('Added by hand') && !feed.includes('T183000'));
  // It is a valid calendar: our own parser reads it back.
  const back = parseIcs(feed, { zone: 'Europe/Berlin', from: '2026-12-01', to: '2026-12-08' });
  assert.deepEqual(back.map((o) => [o.title, o.date, o.time]), [
    ['Shopping', '2026-12-05', '10:00'],
    ['Cooking', '2026-12-06', '15:00'],
  ]);
  // Long lines are folded at 75 bytes without breaking characters.
  const long = buildFeed({ name: 'x', zone: 'UTC', now: NOW, weekly: [{ id: 'w', title: 'ş'.repeat(100), weekday: 2, time: '10:00', from: '2026-12-01' }] });
  assert.ok(long.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
  assert.equal(parseIcs(long, { zone: 'UTC', from: '2026-12-01', to: '2026-12-01' })[0]!.title, 'ş'.repeat(100));

  // Over HTTP: created on request, readable without a session, replaced on regeneration.
  const app = buildApp(db, { origin: 'https://weok.app', logger: false });
  const post = (memberId: string, url: string) => app.inject({ method: 'POST', url, headers: as(db, memberId) });
  const links = async (memberId: string) => (await app.inject({ url: '/api/calendar-links', headers: as(db, memberId) })).json<CalendarLinks>();
  assert.equal((await links(g.memberId)).feedUrl, null);
  const first = (await post(g.memberId, '/api/calendar-links/feed')).json<{ feedUrl: string }>().feedUrl;
  assert.match(first, /^webcal:\/\/weok\.app\/api\/ics\/[\w-]{43}\.ics$/);
  assert.equal((await links(g.memberId)).feedUrl, first);
  assert.equal((await links(other.memberId)).feedUrl, null);
  const path = (url: string) => new URL(url.replace('webcal:', 'https:')).pathname;
  const served = await app.inject({ url: path(first) });
  assert.equal(served.statusCode, 200);
  assert.match(served.headers['content-type'] as string, /^text\/calendar/);
  assert.ok(served.body.includes('SUMMARY:Shopping') && !served.body.includes('Added by hand'));
  assert.equal((await app.inject({ url: '/api/ics/guess.ics' })).statusCode, 404);
  assert.equal((await app.inject({ url: '/api/ics/.ics' })).statusCode, 404);
  // Only hashes and ciphertext of the secret are stored.
  const secret = path(first).split('/').pop()!.replace('.ics', '');
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM homes').all()).includes(secret));
  const second = (await post(g.memberId, '/api/calendar-links/feed')).json<{ feedUrl: string }>().feedUrl;
  assert.equal((await app.inject({ url: path(first) })).statusCode, 404);
  assert.equal((await app.inject({ url: path(second) })).statusCode, 200);
  await app.close();
});

test('calendar link API: one link per home, a preview before saving, nothing across homes', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  const other = newHome(db, 'X');
  const { state, fetcher } = fakeCalendars();
  const app = buildApp(db, { origin: ORIGIN, logger: false, fetch: fetcher });
  const call = (memberId: string, method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: as(db, memberId), payload });
  const links = async (memberId: string) => (await call(memberId, 'GET', '/api/calendar-links')).json<CalendarLinks>();
  const preview = (memberId: string, url: string) => call(memberId, 'POST', '/api/calendar-links/preview', { url });
  const today = (await call(g.memberId, 'GET', '/api/exercise')).json<{ today: string }>().today;
  const day = (offset: number) => `DTSTART;VALUE=DATE:${new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10).replaceAll('-', '')}`;

  state.body['https://cal.example.com/shared.ics'] = ics(
    event(['UID:w1', 'SUMMARY:Wellhub - BEAT81 - Kudamm HYBRID - BUILD', day(-3), 'X-APPLE-CREATOR-IDENTITY:com.gympass.gympass']),
    event(['UID:w2', 'SUMMARY:BUILD: Control - BEAT81 - BEAT81 - Kudamm HYBRID', day(-2)]), // recognised by the studio the first one names
    event(['UID:w3', 'SUMMARY:Wellhub - BEAT81 - Kudamm HYBRID - BURN', day(1), 'X-APPLE-CREATOR-IDENTITY:com.gympass.gympass']), // booked: not "in the last 30 days"
    event(['UID:n1', 'SUMMARY:Date night', day(1)]),
    event(['UID:n2', 'SUMMARY:Date Night at home', day(-10)]),
    event(['UID:d1', 'SUMMARY:Dinner', day(1)]),
    event(['UID:o1', 'SUMMARY:Wellhub - BEAT81 - Kudamm HYBRID - Long ago', day(-200), 'X-APPLE-CREATOR-IDENTITY:com.gympass.gympass']),
  );
  state.body['https://cal.example.com/page.html'] = '<html><body>Not a calendar</body></html>';

  // Before saving: read it right away and say what was found. Nothing is written.
  const found = await preview(g.memberId, ' webcal://cal.example.com/shared.ics ');
  assert.equal(found.statusCode, 200);
  assert.deepEqual(found.json(), { workouts: 2, dateNights: 2, events: 6, days: 30 });
  assert.deepEqual([(await links(g.memberId)).calendar.linked, db.prepare('SELECT count(*) FROM studios').pluck().get(), db.prepare('SELECT count(*) FROM workouts').pluck().get()], [false, 0, 0]);
  // A link that cannot be read, or is no calendar, says so in words a person can act on.
  const messages = async (url: string) => {
    const response = await preview(g.memberId, url);
    return [response.statusCode, response.json<{ error?: string; message?: string }>().error ?? response.json<{ message?: string }>().message];
  };
  assert.deepEqual(await messages('https://cal.example.com/missing.ics'), [400, 'This link could not be read. Check that Public Calendar is turned on, then copy the link again.']);
  assert.deepEqual(await messages('https://cal.example.com/page.html'), [400, 'This link does not lead to a calendar. Copy the link from Public Calendar › Share Link.']);
  assert.equal((await preview(g.memberId, 'http://cal.example.com/shared.ics')).statusCode, 400);
  assert.equal((await preview(g.memberId, 'https://localhost/x.ics')).statusCode, 400);
  assert.equal((await preview(g.memberId, '')).statusCode, 400);

  // Saving reads the calendar at once.
  const saved = await call(g.memberId, 'PUT', '/api/calendar-links', { calendar: 'webcal://cal.example.com/shared.ics' });
  assert.equal(saved.statusCode, 200);
  assert.deepEqual([saved.json<CalendarLinks>().calendar.linked, saved.json<CalendarLinks>().calendar.failing, Boolean(saved.json<CalendarLinks>().calendar.checkedAt)], [true, false, true]);
  const range = `?from=${today}&to=${new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)}`;
  const shared = async (memberId: string) => (await call(memberId, 'GET', `/api/calendar${range}`)).json<CalendarData>();
  assert.deepEqual((await shared(e.memberId)).workouts.map((w) => [w.initial, w.sport]), [[null, 'Beat81']]);
  assert.deepEqual((await shared(e.memberId)).events.map((ev) => ev.title), ['Date night']); // "Dinner" is in the calendar, but not weokk's
  assert.equal(db.prepare('SELECT count(*) FROM workouts').pluck().get(), 3); // the one from 200 days ago is outside the window

  // It is the home's link: the partner sees it as linked and may replace it. One link, never two.
  assert.equal((await links(e.memberId)).calendar.linked, true);
  assert.equal((await call(e.memberId, 'PUT', '/api/calendar-links', { calendar: 'https://cal.example.com/shared.ics' })).json<CalendarLinks>().calendar.failing, false);
  assert.equal(db.prepare('SELECT count(*) FROM calendar_links').pluck().get(), 1);
  assert.equal(db.prepare('SELECT count(*) FROM workouts').pluck().get(), 3);
  // Another home has no link and gets nothing from this one; its preview knows none of our studios.
  assert.equal((await links(other.memberId)).calendar.linked, false);
  assert.deepEqual([(await shared(other.memberId)).workouts, (await shared(other.memberId)).events], [[], []]);
  // The address itself never comes back out of the API.
  assert.ok(!JSON.stringify(await links(g.memberId)).includes('cal.example.com'));
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM calendar_links').all()).includes('cal.example.com'));

  // Bad addresses are refused and leave the link alone; a broken calendar shows as failing.
  assert.equal((await call(g.memberId, 'PUT', '/api/calendar-links', { calendar: 'http://cal.example.com/shared.ics' })).statusCode, 400);
  assert.equal((await call(g.memberId, 'PUT', '/api/calendar-links', { calendar: 'https://localhost/x.ics' })).statusCode, 400);
  assert.equal((await links(g.memberId)).calendar.linked, true);
  const broken = (await call(e.memberId, 'PUT', '/api/calendar-links', { calendar: 'https://cal.example.com/missing.ics' })).json<CalendarLinks>();
  assert.deepEqual([broken.calendar.linked, broken.calendar.failing], [true, true]);
  assert.equal(db.prepare('SELECT count(*) FROM workouts').pluck().get(), 3); // a failed reading changes nothing

  // Removing the link removes what it brought in from today on; the past stays.
  assert.equal((await call(g.memberId, 'PUT', '/api/calendar-links', { calendar: null })).json<CalendarLinks>().calendar.linked, false);
  assert.deepEqual([(await shared(e.memberId)).workouts, (await shared(e.memberId)).events], [[], []]);
  assert.equal(db.prepare('SELECT count(*) FROM workouts').pluck().get(), 2);
  assert.equal(db.prepare('SELECT count(*) FROM calendar_links').pluck().get(), 0);

  assert.equal((await call(g.memberId, 'POST', '/api/calendar-links/refresh')).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/calendar-links' })).statusCode, 401);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/calendar-links', payload: {} })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/calendar-links/preview', payload: { url: 'https://cal.example.com/shared.ics' } })).statusCode, 401);
  await app.close();
});

function tomorrow(): string {
  return new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
}
