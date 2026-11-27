import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { homeState, SPORT_BOOKING_APPS } from '@weok/shared';
import type { ExerciseSummary, StatsPeriod, Workout } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { calendar } from '../src/events.ts';
import {
  assignWorkout,
  autoAssign,
  exerciseInput,
  exerciseSummary,
  ignoreWorkout,
  periodStarts,
  trackedWeek,
} from '../src/exercise.ts';
import { deleteStudio, detectStudio, ensureStudio, listStudios, mergeStudios, renameStudio, setWorkoutStudio, tidyName } from '../src/studios.ts';
import { homeInput } from '../src/home.ts';
import { homeScope } from '../src/scope.ts';
import { as, freshDb, join, newHome, ORIGIN, workout } from './helpers.ts';

// Berlin time. 2026-11-30 is a Monday.
const at = (iso: string) => new Date(iso);
const MONDAY = at('2026-11-30T18:00:00Z');
const TUESDAY = at('2026-12-01T18:00:00Z');
const THURSDAY = at('2026-12-03T18:00:00Z');
const SATURDAY = at('2026-12-05T18:00:00Z');
const SUNDAY = at('2026-12-06T10:00:00Z');

function couple() {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  const scope = homeScope(db, g.homeId);
  db.prepare('UPDATE members SET weekly_target = 2').run();
  const add = (memberId: string | null, sport: string, date: string, time: string | null = null, title = sport) =>
    workout(db, g.homeId, memberId, sport, date, time, title);
  return { db, g, e, scope, add };
}

/** What the Sports view shows: a person's own list of the period, counted by sport. */
function bySport(workouts: Workout[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const entry of workouts) counts.set(entry.sport, (counts.get(entry.sport) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

test('studios belong to the home; a workout is done on its day; each ball is a list of workouts', () => {
  const { g, e, scope, add } = couple();
  const pilates = ensureStudio(scope, 'Pilates').id;
  assert.equal(ensureStudio(scope, 'pilates').id, pilates);
  ensureStudio(scope, 'Beat81');

  add(g.memberId, 'Pilates', '2026-11-27'); // last week
  add(g.memberId, 'Pilates', '2026-11-30');
  add(g.memberId, 'Pilates', '2026-12-03', '18:30'); // Thursday
  add(g.memberId, 'Pilates', '2026-12-05'); // Saturday: still ahead
  add(e.memberId, 'Beat81', '2026-12-01');

  const mine = exerciseSummary(scope, g.memberId, 'W', THURSDAY);
  assert.deepEqual([mine.me.initial, mine.me.target, mine.period], ['G', 2, 'W']);
  // Studios belong to the home, with how many workouts each has, busiest first.
  assert.deepEqual(mine.studios, [{ id: pilates, name: 'Pilates', count: 4 }, { id: mine.studios[1]!.id, name: 'Beat81', count: 1 }]);
  // Today's workout counts as done; Saturday's is only booked and in no ball yet.
  assert.deepEqual(mine.me.now.map((w) => [w.date, w.time, w.title, w.done, w.owner, w.ownerId]), [
    ['2026-11-30', null, 'Pilates', true, 'G', g.memberId],
    ['2026-12-03', '18:30', 'Pilates', true, 'G', g.memberId],
  ]);
  assert.deepEqual(mine.me.before.map((w) => w.date), ['2026-11-27']);
  assert.equal(exerciseSummary(scope, g.memberId, 'W', at('2026-12-02T18:00:00Z')).me.now.length, 1);
  assert.equal(exerciseSummary(scope, g.memberId, 'W', SATURDAY).me.now.length, 3);
  // The partner's ball is a list too, with titles and owner.
  assert.deepEqual(mine.others.map(({ now, ...rest }) => rest), [{ id: e.memberId, initial: 'E', target: 2 }]);
  assert.deepEqual(mine.others[0]!.now.map((w) => [w.date, w.title, w.owner, w.fromCalendar]), [['2026-12-01', 'Beat81', 'E', true]]);
  // The same model from the other phone: there E is "me".
  const theirs = exerciseSummary(scope, e.memberId, 'W', THURSDAY);
  assert.deepEqual(theirs.studios, mine.studios);
  assert.deepEqual([theirs.me.now.length, theirs.others[0]!.initial, theirs.others[0]!.now.length], [1, 'G', 2]);

  // Renaming a studio renames what was done there.
  assert.equal(renameStudio(scope, pilates, 'Reformer Loft'), pilates);
  assert.deepEqual(bySport(exerciseSummary(scope, g.memberId, 'W', THURSDAY).me.now), [['Reformer Loft', 2]]);
});

test('every compare mode works for week, month and year', () => {
  const { g, e, scope, add } = couple();
  assert.deepEqual(periodStarts('W', 'Europe/Berlin', at('2026-11-25T20:00:00Z')), { start: '2026-11-23', before: '2026-11-16' });
  assert.deepEqual(periodStarts('M', 'Europe/Berlin', at('2026-11-25T20:00:00Z')), { start: '2026-11-01', before: '2026-10-01' });
  assert.deepEqual(periodStarts('M', 'Europe/Berlin', at('2027-01-10T20:00:00Z')), { start: '2027-01-01', before: '2026-12-01' });
  assert.deepEqual(periodStarts('Y', 'Europe/Berlin', at('2026-11-25T20:00:00Z')), { start: '2026-01-01', before: '2025-01-01' });

  add(g.memberId, 'Yoga', '2025-06-01'); // last year
  add(g.memberId, 'Yoga', '2026-03-10');
  add(g.memberId, 'Yoga', '2026-10-20'); // last month
  add(g.memberId, 'Yoga', '2026-11-03');
  add(g.memberId, 'Pilates', '2026-11-10');
  add(g.memberId, 'Pilates', '2026-11-17'); // last week
  add(g.memberId, 'Pilates', '2026-11-24');
  add(g.memberId, 'Pilates', '2026-11-25'); // today
  add(g.memberId, 'Pilates', '2026-11-27'); // booked for Friday: in no ball yet
  add(g.memberId, 'Yoga', '2026-12-20');
  add(e.memberId, 'Swim', '2026-11-02');
  add(e.memberId, 'Swim', '2026-11-23');
  add(e.memberId, 'Swim', '2026-02-01');
  const wednesday = at('2026-11-25T20:00:00Z');
  const view = (period: StatsPeriod) => exerciseSummary(scope, g.memberId, period, wednesday);

  // Partner: my ball and theirs. Last: this period and the one before. Sports: mine by sport.
  const numbers = (period: StatsPeriod) => [view(period).me.now.length, view(period).others[0]!.now.length, view(period).me.before.length];
  assert.deepEqual(numbers('W'), [2, 1, 1]);
  assert.deepEqual(numbers('M'), [5, 2, 1]);
  assert.deepEqual(numbers('Y'), [7, 3, 1]);
  assert.deepEqual(bySport(view('W').me.now), [['Pilates', 2]]);
  assert.deepEqual(bySport(view('M').me.now), [['Pilates', 4], ['Yoga', 1]]);
  assert.deepEqual(bySport(view('Y').me.now), [['Pilates', 4], ['Yoga', 3]]);
  // A ball's list is exactly what it counts, oldest first.
  assert.deepEqual(view('M').me.before.map((w) => [w.date, w.title]), [['2026-10-20', 'Yoga']]);
  assert.deepEqual(view('M').others[0]!.now.map((w) => w.date), ['2026-11-02', '2026-11-23']);
});

test('unassigned workouts count for no person: not in any ball, view or period', () => {
  const { db, g, e, scope, add } = couple();
  ensureStudio(scope, 'Beat81');
  // The only calendar link is G's. That does not make its workouts G's.
  db.prepare("INSERT INTO calendar_links (id, home_id, member_id, kind, url_encrypted) VALUES ('link', ?, ?, 'sport', 'x')").run(g.homeId, g.memberId);
  const pooled = [
    add(null, 'Beat81', '2026-12-01', '07:00', 'Wellhub: Beat81 Mitte'),
    add(null, 'Beat81', '2026-11-24', '07:00', 'Beat81 Mitte'), // last week
    add(null, 'Beat81', '2026-11-05', '07:00', 'Beat81 Park'), // earlier this year
    add(null, 'Beat81', '2025-12-01', '07:00', 'Beat81 Old'), // last year
  ];
  db.prepare("UPDATE workouts SET link_id = 'link'").run();
  add(g.memberId, 'Beat81', '2026-12-02', '07:00', 'Beat81 Mitte am Mittwoch');

  for (const viewer of [g.memberId, e.memberId]) {
    for (const period of ['W', 'M', 'Y'] as const) {
      const seen = exerciseSummary(scope, viewer, period, THURSDAY);
      const balls = [seen.me.now, seen.me.before, ...seen.others.map((other) => other.now)];
      // No ball holds a workout without an owner, and none of the pooled ones.
      assert.ok(balls.flat().every((entry) => entry.ownerId !== null && !pooled.includes(entry.id)), `${period}`);
      // G has exactly the one that was given to G; E has none: in every period.
      const [gs, es] = viewer === g.memberId ? [seen.me.now, seen.others[0]!.now] : [seen.others[0]!.now, seen.me.now];
      assert.deepEqual([gs.map((entry) => entry.title), es.length, seen.me.before.length], [['Beat81 Mitte am Mittwoch'], 0, 0]);
      assert.deepEqual(bySport(seen.me.now), viewer === g.memberId ? [['Beat81', 1]] : []);
      // The pool is the same for both, whatever the period, and says "nobody's".
      assert.deepEqual(seen.pool.map((entry) => [entry.id, entry.owner, entry.ownerId]).sort(), pooled.map((id) => [id, null, null]).sort());
    }
  }
  // Nor do they count for a person in the calendar's target dots or the planning rules.
  assert.deepEqual(calendar(scope, {}, THURSDAY).targets.map((t) => [t.initial, t.planned]), [['G', 1], ['E', 0]]);
  assert.deepEqual(exerciseInput(scope, THURSDAY), {
    daysLeft: 4,
    members: [{ target: 2, done: 1, booked: 0 }, { target: 2, done: 0, booked: 0 }],
    pool: { done: 1, booked: 0 },
  });
});

test('workouts imported before the pool existed lose the owner they were given by default', () => {
  const { db, g, e, scope } = couple();
  const sql = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'migrations', '014_unassign_legacy_imports.sql'), 'utf8');
  db.prepare("INSERT INTO calendar_links (id, home_id, member_id, kind, url_encrypted, etag) VALUES ('link', ?, ?, 'sport', 'x', 'tag')").run(g.homeId, g.memberId);
  const insert = db.prepare("INSERT INTO workouts (id, home_id, member_id, label, title, date, source, created_at) VALUES (?, ?, ?, 'Beat81', ?, '2026-11-30', ?, ?)");
  const LONG_AGO = '2026-01-01T00:00:00.000Z';
  const SINCE = '2099-01-01T00:00:00.000Z';
  insert.run('old-default', g.homeId, g.memberId, null, 'calendar', LONG_AGO); // given to the link's owner by the old import
  insert.run('old-other-title', g.homeId, g.memberId, 'Wellhub: Beat81', 'calendar', LONG_AGO);
  insert.run('old-confirmed', g.homeId, g.memberId, 'Beat81 Mitte', 'calendar', LONG_AGO); // the home has said these are G's
  insert.run('old-by-hand', g.homeId, g.memberId, null, 'manual', LONG_AGO);
  insert.run('new-assigned', g.homeId, e.memberId, 'Beat81 Park', 'calendar', SINCE);
  db.prepare("INSERT INTO workout_titles (home_id, title, member_id) VALUES (?, 'beat81 mitte', ?)").run(g.homeId, g.memberId);

  db.exec(sql);
  const owner = (id: string) => db.prepare('SELECT member_id FROM workouts WHERE id = ?').pluck().get(id);
  assert.deepEqual(['old-default', 'old-other-title', 'old-confirmed', 'old-by-hand', 'new-assigned'].map(owner), [null, null, g.memberId, g.memberId, e.memberId]);
  assert.equal(exerciseSummary(scope, g.memberId, 'W', MONDAY).me.now.length, 2);
  assert.equal(exerciseSummary(scope, g.memberId, 'W', MONDAY).pool.length, 2);
  // The calendar is read again in full next time.
  assert.equal(db.prepare('SELECT etag FROM calendar_links').pluck().get(), null);
});

test('the home screen tracks the current week, and the coming week on Sunday; the pool counts for the home', () => {
  assert.deepEqual(trackedWeek('Europe/Berlin', MONDAY), { weekStart: '2026-11-30', daysLeft: 7 });
  assert.deepEqual(trackedWeek('Europe/Berlin', THURSDAY), { weekStart: '2026-11-30', daysLeft: 4 });
  assert.deepEqual(trackedWeek('Europe/Berlin', SATURDAY), { weekStart: '2026-11-30', daysLeft: 2 });
  assert.deepEqual(trackedWeek('Europe/Berlin', SUNDAY), { weekStart: '2026-12-07', daysLeft: 7 });

  const { g, e, scope, add } = couple();
  const circle = (date: Date) => homeState(homeInput(scope, date))[2]!;
  assert.equal(exerciseInput(scope, MONDAY), null); // no sports, no workouts: empty ring
  assert.equal(circle(MONDAY).state, 'empty');

  ensureStudio(scope, 'Run');
  // Sports exist but nothing is done yet: red.
  assert.deepEqual(exerciseInput(scope, MONDAY), {
    daysLeft: 7,
    members: [{ target: 2, done: 0, booked: 0 }, { target: 2, done: 0, booked: 0 }],
    pool: { done: 0, booked: 0 },
  });
  assert.equal(circle(MONDAY).state, 'sinking');

  // A workout nobody has been given yet already counts for the home: one of four.
  const first = add(null, 'Run', '2026-11-30');
  assert.deepEqual(exerciseInput(scope, TUESDAY)!.pool, { done: 1, booked: 0 });
  assert.deepEqual([circle(TUESDAY).state, circle(TUESDAY).size], ['normal', 0.25]);
  // Giving it to G changes nothing for the home, only for G.
  assignWorkout(scope, first, g.memberId);
  assert.deepEqual(exerciseInput(scope, TUESDAY)!.members[0], { target: 2, done: 1, booked: 0 });
  assert.deepEqual([circle(TUESDAY).state, circle(TUESDAY).size], ['normal', 0.25]);
  // By Saturday three are still missing with two days left: red.
  assert.equal(circle(SATURDAY).state, 'sinking');

  // The pool cannot make it jump: that takes each person reaching their own target.
  add(g.memberId, 'Run', '2026-12-01');
  add(e.memberId, 'Swim', '2026-12-01');
  const last = add(null, 'Swim', '2026-12-03');
  assert.equal(circle(THURSDAY).state, 'pressing');
  assignWorkout(scope, last, e.memberId);
  assert.deepEqual([circle(THURSDAY).state, circle(THURSDAY).lift], ['jumping', 34]);
  add(e.memberId, 'Swim', '2026-12-05');
  assert.equal(circle(SATURDAY).lift, 34 + 28);
  // On Sunday the circle is about the coming week, where nothing is planned yet.
  assert.equal(circle(SUNDAY).state, 'sinking');
});

test('studios are detected from the event: Wellhub and Urban Sports Club titles, known names, location', () => {
  const { scope } = couple();
  const [USC, WELLHUB_APP] = SPORT_BOOKING_APPS as [string, string];
  const studio = (title: string, creator: string | null = null, location: string | null = null) =>
    detectStudio(scope, { title, creator, location })?.studio.name ?? null;

  // Tidy casing: a shouted word gets one capital, an abbreviation stays, mixed case stays.
  assert.deepEqual(['BEAT81', 'YTTP', 'yoga', 'CrossFit Mitte', 'HOT YOGA  berlin'].map(tidyName), ['Beat81', 'YTTP', 'Yoga', 'CrossFit Mitte', 'Hot Yoga Berlin']);

  // Nothing is known yet, and no list was typed in: the booking apps' titles are enough.
  assert.deepEqual(listStudios(scope), []);
  assert.equal(studio('Dentist'), null);
  // Wellhub: "Wellhub - <STUDIO> - <branch> - <class>…".
  assert.equal(studio('Wellhub - BEAT81 - Kudamm HYBRID - BUILD: Control (3 Sets) with Melina [EN] - BEAT81', WELLHUB_APP), 'Beat81');
  // Urban Sports Club: "<class> - <category> - <venue>"; the venue may contain " - ".
  assert.equal(studio('BUILD: Control (3 Sets) 🇬🇧 - BEAT81 - BEAT81 - Kudamm HYBRID', USC), 'Beat81');
  assert.equal(studio('YTTP MODERN REFORMER - Strength - YTTP Reformer Charlottenburg', USC), 'YTTP');
  // The same studio from both apps is one studio, whatever the case.
  assert.deepEqual(listStudios(scope).map((entry) => entry.name).sort(), ['Beat81', 'YTTP']);

  // Other events: a known studio name in the title makes it a workout there...
  assert.equal(studio('beat81 outdoor with friends'), 'Beat81');
  assert.equal(studio('Lunch', 'com.apple.mobilecal'), null);
  // ...a booking app's event in an unknown format takes the venue from its location...
  assert.equal(studio('Vinyasa Flow', 'com.classpass.classpass', 'LOTUS LOFT\nTorstraße 1, 10119 Berlin'), 'Lotus Loft');
  assert.equal(studio('Open Gym', USC, 'Boulderklub Kreuzberg, Ohlauer Str. 38'), 'Boulderklub Kreuzberg');
  // ...and without one, its whole title.
  assert.equal(studio('Bouldering Basement', USC), 'Bouldering Basement');
  // A Wellhub title is recognised by its form, also when the calendar names no creator.
  assert.equal(studio('Wellhub - Holmes Place - Gendarmenmarkt - Pilates'), 'Holmes Place');
  // Looking at an event without writing anything (the debug command) creates no studio.
  assert.equal(detectStudio(scope, { title: 'Wellhub - URBAN HEROES - Mitte - Ride', creator: WELLHUB_APP }, { create: false })?.studio.name, 'Urban Heroes');
  assert.ok(!listStudios(scope).some((entry) => entry.name === 'Urban Heroes'));
});

test('correcting studios: rename, merge and one event\'s studio are remembered for future events', () => {
  const { db, g, scope, add } = couple();
  const [USC, WELLHUB_APP] = SPORT_BOOKING_APPS as [string, string];
  const detect = (title: string, creator: string | null = null) => detectStudio(scope, { title, creator })!.studio;
  const beat = detect('Wellhub - BEAT81 - Kudamm HYBRID - BUILD', WELLHUB_APP);
  const yttp = detect('YTTP MODERN REFORMER - Strength - YTTP Reformer Charlottenburg', USC);
  const first = add(g.memberId, 'Beat81', '2026-11-30', '07:35', 'Wellhub - BEAT81 - Kudamm HYBRID - BUILD');
  const reformer = add(g.memberId, 'YTTP', '2026-12-01', '18:00', 'YTTP MODERN REFORMER - Strength - YTTP Reformer Charlottenburg');
  const names = () => listStudios(scope).map((entry) => [entry.name, entry.count]);
  const mine = () => bySport(exerciseSummary(scope, g.memberId, 'W', THURSDAY).me.now);
  assert.deepEqual(names(), [['Beat81', 1], ['YTTP', 1]]);

  // Rename: the workouts follow, and the next event detected as "BEAT81" still finds it.
  assert.equal(renameStudio(scope, beat.id, 'Beat 81 Kudamm'), beat.id);
  assert.deepEqual(mine(), [['Beat 81 Kudamm', 1], ['YTTP', 1]]);
  assert.deepEqual(detect('Wellhub - BEAT81 - Mitte - BURN', WELLHUB_APP), { id: beat.id, name: 'Beat 81 Kudamm' });
  assert.deepEqual(detect('BURN 🇬🇧 - HIIT - BEAT81 - Mitte', USC), { id: beat.id, name: 'Beat 81 Kudamm' });

  // Merge: a second name for the same place. Everything of it moves, and it stays merged.
  const other = detect('Wellhub - Beat81 Studio Berlin - Mitte - BURN', WELLHUB_APP);
  const second = add(g.memberId, other.name, '2026-12-02', '07:35', 'Wellhub - Beat81 Studio Berlin - Mitte - BURN');
  assert.notEqual(other.id, beat.id);
  assert.equal(mergeStudios(scope, other.id, beat.id), true);
  assert.deepEqual(names(), [['Beat 81 Kudamm', 2], ['YTTP', 1]]);
  assert.equal(detect('Wellhub - BEAT81 STUDIO BERLIN - Mitte - BUILD', WELLHUB_APP).id, beat.id);
  // Renaming a studio to the name of another one is a merge too.
  const typo = detect('Wellhub - Y.T.T.P - Charlottenburg - Reformer', WELLHUB_APP);
  assert.equal(renameStudio(scope, typo.id, 'yttp'), yttp.id);
  assert.deepEqual(names(), [['Beat 81 Kudamm', 2], ['YTTP', 1]]);
  assert.equal(detect('Wellhub - Y.T.T.P - Mitte - Mat', WELLHUB_APP).id, yttp.id);

  // One event's studio: remembered for exactly that title, now and later.
  assert.equal(setWorkoutStudio(scope, second, { name: 'beat81 mitte' }), true);
  assert.deepEqual(mine(), [['Beat 81 Kudamm', 1], ['Beat81 Mitte', 1], ['YTTP', 1]]);
  assert.equal(detect('wellhub - beat81 studio berlin - mitte - burn', WELLHUB_APP).name, 'Beat81 Mitte');
  assert.equal(detect('Wellhub - Beat81 Studio Berlin - Mitte - BUILD', WELLHUB_APP).id, beat.id); // another title: as detected
  // To an existing studio, and back.
  assert.equal(setWorkoutStudio(scope, reformer, { studioId: beat.id }), true);
  assert.deepEqual(mine(), [['Beat 81 Kudamm', 2], ['Beat81 Mitte', 1]]);
  setWorkoutStudio(scope, reformer, { studioId: yttp.id });
  assert.equal(setWorkoutStudio(scope, 'nothing', { studioId: beat.id }), false);
  assert.throws(() => setWorkoutStudio(scope, first, { studioId: 'nothing' }), /No such studio/);

  // A studio with workouts cannot be removed, an empty one can; nothing crosses homes.
  assert.throws(() => deleteStudio(scope, beat.id), /merge/);
  const empty = ensureStudio(scope, 'Typed in long ago').id;
  assert.equal(deleteStudio(scope, empty), true);
  const stranger = homeScope(db, newHome(db, 'X').homeId);
  assert.deepEqual(listStudios(stranger), []);
  assert.equal(renameStudio(stranger, beat.id, 'Theirs'), null);
  assert.equal(mergeStudios(stranger, beat.id, yttp.id), false);
  assert.equal(detectStudio(stranger, { title: 'beat81 outdoor', creator: null }), null); // our studios are not known there
});

test('the pool: assigning teaches the title; the same title at the same time is one each', () => {
  const { g, e, scope, add } = couple();
  const [first, second, third] = [add(null, 'Reformer Mitte', '2026-12-01', '18:00'), add(null, 'Reformer Mitte', '2026-12-03', '18:00'), add(null, 'Beat81 Park', '2026-12-02', '07:00')];
  const pool = () => exerciseSummary(scope, g.memberId, 'W', MONDAY).pool.map((w) => w.id);
  const owner = (id: string) => scope.get<{ member: string | null }>('SELECT member_id AS member FROM workouts WHERE home_id = :home_id AND id = :id', { id })!.member;
  // Nothing is known yet: everything waits, oldest first, for both of them to see.
  assert.equal(autoAssign(scope), false);
  assert.deepEqual(pool(), [first, third, second]);
  assert.deepEqual(exerciseSummary(scope, e.memberId, 'W', MONDAY).pool.map((w) => [w.sport, w.date, w.time, w.done])[0], ['Reformer Mitte', '2026-12-01', '18:00', false]);

  // G takes one "Reformer Mitte": the other one with exactly that title follows.
  assert.equal(assignWorkout(scope, first, g.memberId), true);
  assert.deepEqual([owner(first), owner(second), owner(third)], [g.memberId, g.memberId, null]);
  assert.deepEqual(pool(), [third]);
  // And so does every later one, without passing through the pool. Case does not matter.
  const later = add(null, 'reformer mitte', '2026-12-10', '18:00');
  assert.equal(autoAssign(scope), true);
  assert.equal(owner(later), g.memberId);
  // A different title is not "the same".
  const near = add(null, 'Reformer Mitte 2', '2026-12-10', '19:00');
  autoAssign(scope);
  assert.equal(owner(near), null);

  // The same title at the same time, one per person: one each, whatever was learned.
  const [a, b] = [add(null, 'Reformer Mitte', '2026-12-12', '10:00'), add(null, 'Reformer Mitte', '2026-12-12', '10:00')];
  autoAssign(scope);
  assert.deepEqual([owner(a), owner(b)].sort(), [g.memberId, e.memberId].sort());
  // Three of them for two people is uncertain: they stay in the pool.
  const three = [1, 2, 3].map(() => add(null, 'Reformer Mitte', '2026-12-13', '10:00'));
  autoAssign(scope);
  assert.deepEqual(three.map(owner), [null, null, null]);
  // The second of a pair arrives later: the first went to G by title, so this one is E's.
  const early = add(null, 'Reformer Mitte', '2026-12-14', '10:00');
  autoAssign(scope);
  const late = add(null, 'Reformer Mitte', '2026-12-14', '10:00');
  autoAssign(scope);
  assert.deepEqual([owner(early), owner(late)], [g.memberId, e.memberId]);

  // A correction moves the workout and what was learned, not the past.
  assert.equal(assignWorkout(scope, second, e.memberId), true);
  assert.deepEqual([owner(first), owner(second)], [g.memberId, e.memberId]);
  const next = add(null, 'Reformer Mitte', '2026-12-17', '18:00');
  autoAssign(scope);
  assert.equal(owner(next), e.memberId);
  // Back into the pool: the title is forgotten too.
  assignWorkout(scope, next, null);
  autoAssign(scope);
  assert.equal(owner(next), null);
  assert.equal(assignWorkout(scope, 'nothing', g.memberId), false);
});

test('the full title is shown and learned: two titles with the same sport go to different people', () => {
  const { g, e, scope, add: addWorkout } = couple();
  ensureStudio(scope, 'Beat81');
  const add = (title: string, date: string, time: string) => addWorkout(null, 'Beat81', date, time, title);
  const [hers, his] = [add('Beat81 Mitte', '2026-12-01', '07:00'), add('Wellhub: Beat81 Mitte', '2026-12-01', '18:00')];
  // Both are "Beat81" for counting, but the pool shows the calendar's own titles.
  assert.deepEqual(exerciseSummary(scope, g.memberId, 'W', MONDAY).pool.map((w) => [w.sport, w.title]), [
    ['Beat81', 'Beat81 Mitte'],
    ['Beat81', 'Wellhub: Beat81 Mitte'],
  ]);
  assignWorkout(scope, hers, g.memberId);
  // Learning is by the exact full title: the Wellhub one is not G's because of "Beat81".
  assert.deepEqual(exerciseSummary(scope, g.memberId, 'W', MONDAY).pool.map((w) => w.id), [his]);
  assignWorkout(scope, his, e.memberId);

  // From now on each title finds its person, also when both are at the same time.
  add('Beat81 Mitte', '2026-12-03', '07:00');
  add('Wellhub: Beat81 Mitte', '2026-12-03', '07:00');
  add('wellhub: beat81 mitte', '2026-12-04', '18:00');
  add('Beat81 Mitte', '2026-12-05', '09:00');
  assert.equal(autoAssign(scope), true);
  const week = (memberId: string) => exerciseSummary(scope, memberId, 'W', SATURDAY).me.now.map((w) => [w.date, w.title, w.sport]);
  assert.deepEqual(week(g.memberId), [
    ['2026-12-01', 'Beat81 Mitte', 'Beat81'],
    ['2026-12-03', 'Beat81 Mitte', 'Beat81'],
    ['2026-12-05', 'Beat81 Mitte', 'Beat81'],
  ]);
  assert.deepEqual(week(e.memberId), [
    ['2026-12-01', 'Wellhub: Beat81 Mitte', 'Beat81'],
    ['2026-12-03', 'Wellhub: Beat81 Mitte', 'Beat81'],
    ['2026-12-04', 'wellhub: beat81 mitte', 'Beat81'],
  ]);
  assert.deepEqual(exerciseSummary(scope, g.memberId, 'W', MONDAY).pool, []);
  // The shared calendar shows the titles too; the Sports view counts by sport.
  assert.deepEqual(calendar(scope, {}, MONDAY).workouts.slice(0, 2).map((w) => [w.initial, w.title, w.sport]), [
    ['G', 'Beat81 Mitte', 'Beat81'],
    ['E', 'Wellhub: Beat81 Mitte', 'Beat81'],
  ]);
  assert.deepEqual(bySport(exerciseSummary(scope, e.memberId, 'W', SATURDAY).me.now), [['Beat81', 3]]);
});

test('not a workout: it leaves the pool and every count, with all of its title, and stays away', () => {
  const { g, scope, add } = couple();
  ensureStudio(scope, 'Run');
  const [brunch, , run] = [add(null, 'Brunch with Mia', '2026-12-01', '11:00'), add(null, 'brunch with mia', '2026-12-03', '11:00'), add(null, 'Run', '2026-12-02')];
  const pool = (date = MONDAY) => exerciseSummary(scope, g.memberId, 'W', date).pool.map((w) => w.id);
  const mine = () => exerciseSummary(scope, g.memberId, 'W', THURSDAY).me.now.length;
  assert.deepEqual(exerciseInput(scope, MONDAY)!.pool, { done: 0, booked: 3 });

  assert.equal(ignoreWorkout(scope, brunch), true);
  // The other one with that title goes with it; the real workout stays.
  assert.deepEqual(pool(), [run]);
  assert.deepEqual(exerciseInput(scope, MONDAY)!.pool, { done: 0, booked: 1 });
  assert.deepEqual(calendar(scope, {}, MONDAY).workouts.map((w) => w.sport), ['Run']);
  // "Not a workout" only means that: on the calendar page they are ordinary events now,
  // like anything else in the calendar that is not a workout.
  const page = () => calendar(scope, {}, MONDAY);
  assert.deepEqual(page().events.map((ev) => [ev.title, ev.date, ev.time, ev.fromCalendar]), [
    ['Brunch with Mia', '2026-12-01', '11:00', true],
    ['brunch with mia', '2026-12-03', '11:00', true],
  ]);
  // ...and they stay out of everything that counts workouts.
  assert.deepEqual([exerciseSummary(scope, g.memberId, 'Y', SATURDAY).me.now, exerciseSummary(scope, g.memberId, 'Y', SATURDAY).pool.map((w) => w.title)], [[], ['Run']]);
  assert.deepEqual(calendar(scope, {}, SATURDAY).targets.map((t) => t.planned), [0, 0]);
  assert.deepEqual(homeState(homeInput(scope, SATURDAY))[2]!.size, 0.25); // only "Run" counts for the home: one of four
  // The rows are kept, so the next reading of the calendar cannot bring them back,
  // and a later event with that title never reaches the pool.
  assert.equal(scope.get<{ n: number }>('SELECT count(*) AS n FROM workouts WHERE home_id = :home_id AND ignored = 1')!.n, 2);
  add(null, 'Brunch with Mia', '2026-12-05', '11:00');
  assert.equal(autoAssign(scope), true);
  assert.deepEqual(pool(), [run]);

  // A workout that was someone's can be called "not a workout" too.
  assignWorkout(scope, run, g.memberId);
  assert.equal(mine(), 1);
  ignoreWorkout(scope, run);
  assert.deepEqual([mine(), pool()], [0, []]);
  const next = add(null, 'Run', '2026-12-04');
  autoAssign(scope);
  assert.deepEqual(pool(), []);
  // Giving one to a person after all takes the verdict back for that title.
  assignWorkout(scope, next, g.memberId);
  const later = add(null, 'Run', '2026-12-05');
  autoAssign(scope);
  assert.equal(scope.get<{ member: string }>('SELECT member_id AS member FROM workouts WHERE home_id = :home_id AND id = :id', { id: later })!.member, g.memberId);
  assert.equal(ignoreWorkout(scope, 'nothing'), false);

  // The list of what was put aside: one entry per title. Putting one back brings back
  // every event with that title, into the pool, and later ones are workouts again.
  const ignored = () => exerciseSummary(scope, g.memberId, 'W', MONDAY).ignored;
  assert.deepEqual(ignored().map((entry) => [entry.sport.toLowerCase(), entry.count]), [['brunch with mia', 3]]);
  assert.equal(page().events.length, 3); // all three are events while they are put aside
  assert.equal(assignWorkout(scope, ignored()[0]!.id, null), true);
  assert.deepEqual(ignored(), []);
  // Workouts again: back in the pool, and no longer events.
  assert.deepEqual([page().events, page().workouts.filter((w) => /brunch/i.test(w.title)).length], [[], 3]);
  assert.equal(pool().length, 3);
  add(null, 'Brunch with Mia', '2026-12-06', '11:00');
  autoAssign(scope);
  assert.equal(pool().length, 4);
});

test('exercise API: homes stay apart, nothing is logged by hand, anyone in the home may assign', async () => {
  const { db, g, e, add } = couple();
  const other = newHome(db, 'X');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const call = (memberId: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: as(db, memberId), payload });
  const summary = async (memberId: string, period = '') => (await call(memberId, 'GET', `/api/exercise${period}`)).json<ExerciseSummary>();
  const today = (await summary(g.memberId)).today;

  const sport = ensureStudio(homeScope(db, g.homeId), 'Yoga').id;
  // There is no way to log or remove a workout by hand any more.
  assert.equal((await call(g.memberId, 'POST', '/api/workouts', { sportId: sport })).statusCode, 404);
  const waiting = add(null, 'Yoga', today, '08:00');
  assert.equal((await call(g.memberId, 'DELETE', `/api/workouts/${waiting}`)).statusCode, 404);

  // Both see the pool; either may say whose it is.
  const row = { id: waiting, date: today, time: '08:00', sport: 'Yoga', studioId: sport, title: 'Yoga', done: true, fromCalendar: true };
  assert.deepEqual((await summary(e.memberId)).pool, [{ ...row, ownerId: null, owner: null }]);
  assert.deepEqual([(await summary(g.memberId)).me.now, (await summary(e.memberId)).others[0]!.now], [[], []]);
  assert.equal((await call(e.memberId, 'POST', `/api/workouts/${waiting}/assign`, { memberId: g.memberId })).statusCode, 200);
  assert.deepEqual([(await summary(g.memberId)).me.now, (await summary(g.memberId)).pool], [[{ ...row, ownerId: g.memberId, owner: 'G' }], []]);
  // The period is a parameter: week by default, month and year on request.
  assert.deepEqual([(await summary(g.memberId)).period, (await summary(g.memberId, '?period=M')).period, (await summary(g.memberId, '?period=Y')).me.now.length], ['W', 'M', 1]);
  assert.equal((await call(g.memberId, 'GET', '/api/exercise?period=D')).statusCode, 400);

  // The partner sees G's ball as a list, but not G's sports, and cannot remove G's sport.
  const partner = await summary(e.memberId);
  assert.deepEqual(partner.others, [{ id: g.memberId, initial: 'G', target: 2, now: [{ ...row, ownerId: g.memberId, owner: 'G' }] }]);
  assert.deepEqual([partner.me.now, partner.me.recurring], [[], []]);
  // Studios are the home's: the partner may correct one, another home cannot touch it.
  const patch = (memberId: string, payload: object) => app.inject({ method: 'PATCH', url: `/api/studios/${sport}`, headers: as(db, memberId), payload });
  assert.equal((await patch(other.memberId, { name: 'Mine' })).statusCode, 404);
  assert.equal((await call(other.memberId, 'POST', `/api/workouts/${waiting}/studio`, { name: 'Mine' })).statusCode, 404);
  assert.equal((await call(other.memberId, 'DELETE', `/api/studios/${sport}`)).statusCode, 404);
  assert.equal((await patch(e.memberId, { name: '' })).statusCode, 400);
  assert.equal((await patch(e.memberId, { name: 'Yoga' })).statusCode, 200);
  assert.equal((await call(e.memberId, 'POST', `/api/workouts/${waiting}/studio`, {})).statusCode, 400);
  assert.equal((await call(e.memberId, 'DELETE', `/api/studios/${sport}`)).statusCode, 409); // it has a workout
  assert.deepEqual((await call(e.memberId, 'GET', '/api/studios')).json(), { studios: [{ id: sport, name: 'Yoga', count: 1 }] });
  assert.deepEqual((await call(other.memberId, 'GET', '/api/studios')).json(), { studios: [] });

  // Another home sees nothing at all, cannot take the workout and cannot be given it.
  const stranger = await summary(other.memberId, '?period=Y');
  assert.deepEqual([stranger.others, stranger.me.now, stranger.pool], [[], [], []]);
  assert.equal((await call(other.memberId, 'POST', `/api/workouts/${waiting}/assign`, { memberId: other.memberId })).statusCode, 404);
  assert.equal((await call(g.memberId, 'POST', `/api/workouts/${waiting}/assign`, { memberId: other.memberId })).statusCode, 404);
  assert.equal((await summary(g.memberId)).me.now.length, 1);

  // "Not a workout" is for the home it belongs to only.
  assert.equal((await call(other.memberId, 'POST', `/api/workouts/${waiting}/ignore`)).statusCode, 404);
  assert.equal((await call(e.memberId, 'POST', `/api/workouts/${waiting}/ignore`)).statusCode, 200);
  assert.deepEqual([(await summary(g.memberId)).me.now, (await summary(g.memberId)).pool], [[], []]);
  assert.deepEqual([(await summary(g.memberId)).ignored, (await summary(other.memberId)).ignored], [[{ id: waiting, sport: 'Yoga', count: 1 }], []]);
  assert.equal((await call(g.memberId, 'POST', `/api/workouts/${waiting}/assign`, { memberId: g.memberId })).statusCode, 200);
  assert.equal((await call(g.memberId, 'POST', `/api/workouts/${waiting}/assign`, {})).statusCode, 400);
  assert.equal((await app.inject({ url: '/api/exercise' })).statusCode, 401);
  await app.close();
});
