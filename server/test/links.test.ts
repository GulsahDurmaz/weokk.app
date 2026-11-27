import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import type { CalendarData, CalendarLinks, EventList, LiveEvent } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { addEvent, calendar, listEvents } from '../src/events.ts';
import { addSport, assignWorkout, exerciseInput } from '../src/exercise.ts';
import { buildFeed, parseIcs } from '../src/ics.ts';
import { createBridge, homeFeed, importFrom, isDue, normalizeCalendarUrl } from '../src/links.ts';
import { homeScope } from '../src/scope.ts';
import { createCipher } from '../src/secrets.ts';
import { as, freshDb, join, newHome, ORIGIN } from './helpers.ts';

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
  const state = { body: {} as Record<string, string>, requests: [] as { url: string; headers: Record<string, string> }[], fail: false };
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    state.requests.push({ url: String(url), headers });
    if (state.fail) throw new Error('network down');
    const text = state.body[String(url)];
    if (text === undefined) return new Response('', { status: 404 });
    const etag = `"${text.length}-${text.slice(-40).replace(/\W/g, '')}"`;
    if (headers['if-none-match'] === etag) return new Response(null, { status: 304 });
    return new Response(text, { status: 200, headers: { etag, 'last-modified': 'Mon, 30 Nov 2026 08:00:00 GMT' } });
  }) as typeof fetch;
  return { state, fetcher };
}

test('polling: sport events become workouts in the pool, the Us calendar becomes events together', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  const stranger = newHome(db, 'X');
  db.prepare('UPDATE members SET weekly_target = 2').run();
  const scope = homeScope(db, g.homeId);
  addSport(scope, g.memberId, 'Pilates');
  addSport(scope, g.memberId, 'Yoga');
  addSport(scope, e.memberId, 'Swim');
  addSport(homeScope(db, stranger.homeId), stranger.memberId, 'Pilates');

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
  assert.deepEqual(listEvents(scope, NOW).events.map((ev) => [ev.title, ev.date, ev.time, ev.together]), [
    ['Dinner out', '2026-12-05', '20:00', true],
    ['Lisbon', '2026-12-18', null, true],
  ]);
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

test('the import starts a week before the home was created; older imports are removed, what was learned stays', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId);
  addSport(scope, g.memberId, 'Pilates');
  // Created on 20 November, late in the evening in Berlin: the first day is the 13th.
  db.prepare("UPDATE homes SET created_at = '2026-11-20T22:30:00.000Z' WHERE id = ?").run(g.homeId);
  assert.equal(importFrom(scope), '2026-11-13');

  const cipher = createCipher(randomBytes(32));
  const { state, fetcher } = fakeCalendars();
  const bridge = createBridge(db, cipher, () => {}, fetcher);
  const [SPORT, US] = ['https://cal.example.com/sport.ics', 'https://cal.example.com/us.ics'];
  const insert = db.prepare('INSERT INTO calendar_links (id, home_id, member_id, kind, url_encrypted) VALUES (?, ?, ?, ?, ?)');
  insert.run('sport-link', g.homeId, g.memberId, 'sport', cipher.encrypt(SPORT));
  insert.run('us-link', g.homeId, null, 'us', cipher.encrypt(US));
  const day = (date: string) => `DTSTART;VALUE=DATE:${date.replaceAll('-', '')}`;
  state.body[SPORT] = ics(
    event(['UID:a', 'SUMMARY:Pilates long ago', day('2026-08-01')]),
    event(['UID:b', 'SUMMARY:Pilates the day before', day('2026-11-12')]),
    event(['UID:c', 'SUMMARY:Pilates first day', day('2026-11-13')]),
    event(['UID:d', 'SUMMARY:Pilates later', day('2026-12-02')]),
    event(['UID:e', 'SUMMARY:Pilates too far ahead', day('2027-06-01')]), // more than 90 days ahead
  );
  state.body[US] = ics(event(['UID:u1', 'SUMMARY:Old dinner', day('2026-11-01')]), event(['UID:u2', 'SUMMARY:Dinner', day('2026-11-14')]));

  // What an earlier, wider import left behind: a workout of G's, one in the pool, one put
  // aside, an imported event; and an event added in the app, which is not an import.
  const old = db.prepare("INSERT INTO workouts (id, home_id, member_id, label, title, date, source, external_uid, link_id, ignored) VALUES (?, ?, ?, 'Pilates', ?, ?, 'calendar', ?, 'sport-link', ?)");
  old.run('old-mine', g.homeId, g.memberId, 'Pilates Reformer', '2026-10-05', 'x1', 0);
  old.run('old-pool', g.homeId, null, 'Pilates Mat', '2026-11-12', 'x2', 0);
  old.run('old-aside', g.homeId, null, 'Pilates documentary', '2026-10-20', 'x3', 1);
  db.prepare("INSERT INTO events (id, home_id, title, date, together, source, external_uid) VALUES ('old-event', ?, 'Imported long ago', '2026-10-01', 1, 'calendar', 'x4')").run(g.homeId);
  addEvent(scope, g.memberId, { title: 'Added by hand', date: '2026-10-01' });
  db.prepare("INSERT INTO workout_titles (home_id, title, member_id) VALUES (?, 'pilates reformer', ?)").run(g.homeId, g.memberId);
  db.prepare("INSERT INTO ignored_titles (home_id, title) VALUES (?, 'pilates documentary')").run(g.homeId);

  await bridge.refreshDue(NOW);
  const titles = (table: string) => db.prepare(`SELECT title FROM ${table} ORDER BY date`).pluck().all();
  assert.deepEqual(titles('workouts'), ['Pilates first day', 'Pilates later']);
  assert.deepEqual(titles('events'), ['Added by hand', 'Dinner']);
  // What the home taught us is kept.
  assert.equal(db.prepare('SELECT count(*) FROM workout_titles').pluck().get(), 1);
  assert.equal(db.prepare('SELECT count(*) FROM ignored_titles').pluck().get(), 1);

  // The clean-up does not wait for the calendar to change: it also runs on a 304.
  old.run('old-again', g.homeId, null, 'Pilates Mat', '2026-11-01', 'x5', 0);
  await bridge.refreshDue(new Date(NOW.getTime() + 31 * 60_000));
  assert.ok(state.requests.at(-1)!.headers['if-none-match']);
  assert.deepEqual(titles('workouts'), ['Pilates first day', 'Pilates later']);
});

test('our own feed: events added in the app plus shopping and cooking, behind an unguessable address', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const other = newHome(db, 'X');
  const scope = homeScope(db, g.homeId);
  addEvent(scope, g.memberId, { title: 'Dinner; at Ayşe’s, 8pm', date: '2026-12-04', time: '20:00', note: 'Bring wine\nand a plant' });
  addEvent(scope, g.memberId, { title: 'Lisbon', date: '2026-12-18' });
  db.prepare("INSERT INTO events (id, home_id, title, date, source, external_uid) VALUES ('imported', ?, 'From iCloud', '2026-12-05', 'calendar', 'u1')").run(g.homeId);
  addEvent(homeScope(db, other.homeId), other.memberId, { title: 'Not ours', date: '2026-12-04' });

  const feed = homeFeed(scope, NOW);
  assert.ok(feed.startsWith('BEGIN:VCALENDAR\r\n') && feed.endsWith('END:VCALENDAR\r\n'));
  assert.match(feed, /SUMMARY:Dinner\\; at Ayşe’s\\, 8pm/);
  assert.match(feed, /DTSTART;TZID=Europe\/Berlin:20261204T200000\r\n/);
  assert.match(feed, /DESCRIPTION:Bring wine\\nand a plant/);
  assert.match(feed, /DTSTART;VALUE=DATE:20261218/);
  // Shopping on Saturdays at 10, cooking on Sundays at 15, starting from the coming one.
  assert.match(feed, /DTSTART;TZID=Europe\/Berlin:20261205T100000\r\nDURATION:PT1H\r\nRRULE:FREQ=WEEKLY;BYDAY=SA\r\nSUMMARY:Shopping/);
  assert.match(feed, /DTSTART;TZID=Europe\/Berlin:20261206T150000\r\nDURATION:PT1H\r\nRRULE:FREQ=WEEKLY;BYDAY=SU\r\nSUMMARY:Cooking/);
  // The feed brings the zone's own rules: summer time from the last Sunday of March,
  // winter time from the last Sunday of October.
  assert.match(feed, /BEGIN:VTIMEZONE\r\nTZID:Europe\/Berlin\r\n/);
  assert.match(feed, /BEGIN:DAYLIGHT\r\nDTSTART:20250330T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nTZOFFSETFROM:\+0100\r\nTZOFFSETTO:\+0200\r\nEND:DAYLIGHT/);
  assert.match(feed, /BEGIN:STANDARD\r\nDTSTART:20251026T030000\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nTZOFFSETFROM:\+0200\r\nTZOFFSETTO:\+0100\r\nEND:STANDARD/);
  // A phone that has travelled to New York reads dinner at 20:00 Berlin as 14:00 there,
  // and a summer event correctly too (Berlin is then 6 hours ahead as well, both on DST).
  const abroad = parseIcs(feed, { zone: 'America/New_York', from: '2026-12-04', to: '2026-12-04' });
  assert.deepEqual(abroad.map((o) => [o.title, o.time]), [['Dinner; at Ayşe’s, 8pm', '14:00']]);
  // Imported events are not echoed back, and other homes are not in it.
  assert.ok(!feed.includes('From iCloud') && !feed.includes('Not ours'));
  // It is a valid calendar: our own parser reads it back.
  const back = parseIcs(feed, { zone: 'Europe/Berlin', from: '2026-12-01', to: '2026-12-08' });
  assert.deepEqual(back.map((o) => [o.title, o.date, o.time]), [
    ['Dinner; at Ayşe’s, 8pm', '2026-12-04', '20:00'],
    ['Shopping', '2026-12-05', '10:00'],
    ['Cooking', '2026-12-06', '15:00'],
  ]);
  // Long lines are folded at 75 bytes without breaking characters.
  const long = buildFeed({ name: 'x', zone: 'UTC', now: NOW, events: [{ id: 'e', title: 'ş'.repeat(100), date: '2026-12-01', time: null, note: '' }], weekly: [] });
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
  assert.ok(served.body.includes('SUMMARY:Lisbon') && !served.body.includes('Not ours'));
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

test('calendar links API: your own sport link, the home\'s us link, nothing across homes', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  const other = newHome(db, 'X');
  addSport(homeScope(db, g.homeId), g.memberId, 'Pilates');
  const { state, fetcher } = fakeCalendars();
  const app = buildApp(db, { origin: ORIGIN, logger: false, fetch: fetcher });
  const call = (memberId: string, method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: as(db, memberId), payload });
  const links = async (memberId: string) => (await call(memberId, 'GET', '/api/calendar-links')).json<CalendarLinks>();

  state.body['https://cal.example.com/g.ics'] = ics(BERLIN, event(['UID:p1', 'SUMMARY:Pilates', `DTSTART;VALUE=DATE:${tomorrow().replaceAll('-', '')}`]));
  state.body['https://cal.example.com/us.ics'] = ics(event(['UID:u1', 'SUMMARY:Dinner', `DTSTART;VALUE=DATE:${tomorrow().replaceAll('-', '')}`]));

  const saved = await call(g.memberId, 'PUT', '/api/calendar-links', { sport: 'webcal://cal.example.com/g.ics', us: 'https://cal.example.com/us.ics' });
  assert.equal(saved.statusCode, 200);
  // Saving reads the calendars at once.
  assert.deepEqual(saved.json<CalendarLinks>().sport.linked, true);
  assert.ok(saved.json<CalendarLinks>().sport.checkedAt);
  assert.equal(saved.json<CalendarLinks>().sport.failing, false);
  const range = `?from=${tomorrow()}&to=${tomorrow()}`;
  const shared = (await call(e.memberId, 'GET', `/api/calendar${range}`)).json<CalendarData>();
  assert.deepEqual(shared.workouts.map((w) => [w.initial, w.sport]), [[null, 'Pilates']]);
  assert.deepEqual((await call(e.memberId, 'GET', '/api/events')).json<EventList>().events.map((ev) => ev.title), ['Dinner']);

  // The partner sees the home's us link as linked, but G's sport link is not theirs.
  assert.deepEqual([(await links(e.memberId)).us.linked, (await links(e.memberId)).sport.linked], [true, false]);
  // Another home has no links and gets nothing from them.
  assert.deepEqual([(await links(other.memberId)).us.linked, (await links(other.memberId)).sport.linked], [false, false]);
  assert.deepEqual((await call(other.memberId, 'GET', `/api/calendar${range}`)).json<CalendarData>().workouts, []);
  // The address itself never comes back out of the API.
  assert.ok(!JSON.stringify(await links(g.memberId)).includes('cal.example.com'));

  // Bad addresses are refused; a broken calendar shows as failing.
  assert.equal((await call(g.memberId, 'PUT', '/api/calendar-links', { sport: 'http://cal.example.com/g.ics' })).statusCode, 400);
  assert.equal((await call(g.memberId, 'PUT', '/api/calendar-links', { us: 'https://localhost/x.ics' })).statusCode, 400);
  assert.equal((await links(g.memberId)).sport.linked, true); // the refused change did not remove the old link
  const broken = (await call(e.memberId, 'PUT', '/api/calendar-links', { sport: 'https://cal.example.com/missing.ics' })).json<CalendarLinks>();
  assert.deepEqual([broken.sport.linked, broken.sport.failing], [true, true]);

  // E links the same shared calendar instead: still one workout. When G then removes
  // their link, E's link keeps it; removing the last link removes what it brought in.
  const workouts = async () => (await call(e.memberId, 'GET', `/api/calendar${range}`)).json<CalendarData>().workouts;
  assert.equal((await call(e.memberId, 'PUT', '/api/calendar-links', { sport: 'https://cal.example.com/g.ics' })).json<CalendarLinks>().sport.failing, false);
  assert.equal((await workouts()).length, 1);
  assert.equal((await call(g.memberId, 'PUT', '/api/calendar-links', { sport: null })).json<CalendarLinks>().sport.linked, false);
  assert.equal((await workouts()).length, 1);
  assert.equal((await call(e.memberId, 'PUT', '/api/calendar-links', { sport: null })).json<CalendarLinks>().sport.linked, false);
  assert.deepEqual(await workouts(), []);
  assert.equal((await call(e.memberId, 'GET', '/api/events')).json<EventList>().events.length, 1); // the us link is still there

  assert.equal((await call(g.memberId, 'POST', '/api/calendar-links/refresh')).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/calendar-links' })).statusCode, 401);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/calendar-links', payload: {} })).statusCode, 401);
  await app.close();
});

function tomorrow(): string {
  return new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
}
