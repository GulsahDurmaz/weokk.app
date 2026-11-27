import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homeState, SPORT_BOOKING_APPS } from '@weok/shared';
import type { ExerciseSummary, SportStat } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import {
  addSport,
  assignWorkout,
  autoAssign,
  deleteSport,
  exerciseInput,
  ignoreWorkout,
  exerciseSummary,
  sportNames,
  sportStats,
  trackedWeek,
  workoutLabel,
} from '../src/exercise.ts';
import { calendar } from '../src/events.ts';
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
  const add = (memberId: string | null, sport: string, date: string, time: string | null = null) =>
    workout(db, g.homeId, memberId, sport, date, time);
  return { db, g, e, scope, add };
}

test('sports are personal; a workout is done on its day; the partner sees only the count', () => {
  const { g, e, scope, add } = couple();
  const pilates = addSport(scope, g.memberId, 'Pilates');
  assert.equal(addSport(scope, g.memberId, 'pilates'), pilates);
  const beat = addSport(scope, e.memberId, 'Beat81');

  add(g.memberId, 'Pilates', '2026-11-27'); // last week
  add(g.memberId, 'Pilates', '2026-11-30');
  add(g.memberId, 'Pilates', '2026-12-03', '18:30'); // Thursday
  add(g.memberId, 'Pilates', '2026-12-05'); // Saturday: still ahead
  add(e.memberId, 'Beat81', '2026-12-01');

  const mine = exerciseSummary(scope, g.memberId, THURSDAY);
  // Today's workout counts as done; Saturday's is only booked.
  assert.deepEqual([mine.me.initial, mine.me.target, mine.me.thisWeek, mine.me.lastWeek], ['G', 2, 2, 1]);
  assert.deepEqual(mine.me.sports, [{ id: pilates, name: 'Pilates' }]);
  assert.deepEqual(mine.me.workouts.map((w) => [w.date, w.time, w.sport, w.done, w.fromCalendar]), [
    ['2026-11-30', null, 'Pilates', true, true],
    ['2026-12-03', '18:30', 'Pilates', true, true],
    ['2026-12-05', null, 'Pilates', false, true],
  ]);
  assert.equal(exerciseSummary(scope, g.memberId, at('2026-12-02T18:00:00Z')).me.thisWeek, 1);
  // Of the partner: the count and this week's workouts with their titles, but no sports.
  assert.deepEqual(mine.others.map(({ workouts, ...rest }) => rest), [{ id: e.memberId, initial: 'E', target: 2, thisWeek: 1 }]);
  assert.deepEqual(mine.others[0]!.workouts.map((w) => [w.date, w.title, w.done, w.fromCalendar]), [['2026-12-01', 'Beat81', true, true]]);
  assert.deepEqual(exerciseSummary(scope, e.memberId, THURSDAY).others[0]!.workouts.map((w) => w.date), ['2026-11-30', '2026-12-03', '2026-12-05']);
  assert.deepEqual(exerciseSummary(scope, e.memberId, THURSDAY).me.sports, [{ id: beat, name: 'Beat81' }]);

  // Only its owner can delete a sport; what was done with it keeps its name.
  assert.equal(deleteSport(scope, e.memberId, pilates), false);
  assert.equal(deleteSport(scope, g.memberId, pilates), true);
  assert.deepEqual(sportStats(scope, g.memberId, 'W', THURSDAY), [{ name: 'Pilates', count: 2 }]);
});

test('by sport: this week, this month, this year; only what is done, never the pool', () => {
  const { g, scope, add } = couple();
  add(g.memberId, 'Yoga', '2026-03-10');
  add(g.memberId, 'Yoga', '2026-11-03');
  add(g.memberId, 'Pilates', '2026-11-10');
  add(g.memberId, 'Pilates', '2026-11-24');
  add(g.memberId, 'Pilates', '2026-11-25'); // today
  add(g.memberId, 'Pilates', '2026-11-27'); // booked for Friday: not in any count yet
  add(g.memberId, 'Yoga', '2026-12-20');
  add(null, 'Pilates', '2026-11-24'); // nobody's yet
  const wednesday = at('2026-11-25T20:00:00Z');
  const counts = (period: 'W' | 'M' | 'Y') => sportStats(scope, g.memberId, period, wednesday).map((s) => [s.name, s.count]);
  assert.deepEqual(counts('W'), [['Pilates', 2]]);
  assert.deepEqual(counts('M'), [['Pilates', 3], ['Yoga', 1]]);
  assert.deepEqual(counts('Y'), [['Pilates', 3], ['Yoga', 2]]);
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

  addSport(scope, g.memberId, 'Run');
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

test('what is a workout: a booking app made it, or its title names one of the home\'s sports', () => {
  const { g, e, scope } = couple();
  addSport(scope, g.memberId, 'Yoga');
  addSport(scope, e.memberId, 'Hot Yoga');
  addSport(scope, e.memberId, 'yoga'); // the same name once more, from the partner
  const names = sportNames(scope);
  const label = (title: string, creator: string | null = null) => workoutLabel({ title, creator }, names);
  // The sport of the ball is the name found in the title, the longest one first.
  assert.equal(label('Morning yoga flow')?.toLowerCase(), 'yoga');
  assert.equal(label('HOT YOGA 60'), 'Hot Yoga');
  assert.equal(label('Dentist'), null);
  // A booking app's event is a workout whatever it is called: then the title is the name.
  assert.equal(label('Bouldering Basement', 'com.urbansportclub.UrbanSportsClub'), 'Bouldering Basement');
  assert.equal(label('Yoga Vinyasa', 'com.gympass.gympass')?.toLowerCase(), 'yoga');
  assert.equal(label('Lunch', 'com.apple.mobilecal'), null);
  assert.deepEqual([...SPORT_BOOKING_APPS], ['com.urbansportclub.UrbanSportsClub', 'com.gympass.gympass', 'com.classpass.classpass']);
});

test('the pool: assigning teaches the title; the same title at the same time is one each', () => {
  const { g, e, scope, add } = couple();
  const [first, second, third] = [add(null, 'Reformer Mitte', '2026-12-01', '18:00'), add(null, 'Reformer Mitte', '2026-12-03', '18:00'), add(null, 'Beat81 Park', '2026-12-02', '07:00')];
  const pool = () => exerciseSummary(scope, g.memberId, MONDAY).pool.map((w) => w.id);
  const owner = (id: string) => scope.get<{ member: string | null }>('SELECT member_id AS member FROM workouts WHERE home_id = :home_id AND id = :id', { id })!.member;
  // Nothing is known yet: everything waits, oldest first, for both of them to see.
  assert.equal(autoAssign(scope), false);
  assert.deepEqual(pool(), [first, third, second]);
  assert.deepEqual(exerciseSummary(scope, e.memberId, MONDAY).pool.map((w) => [w.sport, w.date, w.time])[0], ['Reformer Mitte', '2026-12-01', '18:00']);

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
  const { db, g, e, scope } = couple();
  addSport(scope, g.memberId, 'Beat81');
  const add = (title: string, date: string, time: string) => workout(db, g.homeId, null, 'Beat81', date, time, title);
  const [hers, his] = [add('Beat81 Mitte', '2026-12-01', '07:00'), add('Wellhub: Beat81 Mitte', '2026-12-01', '18:00')];
  // Both are "Beat81" for counting, but the pool shows the calendar's own titles.
  assert.deepEqual(exerciseSummary(scope, g.memberId, MONDAY).pool.map((w) => [w.sport, w.title]), [
    ['Beat81', 'Beat81 Mitte'],
    ['Beat81', 'Wellhub: Beat81 Mitte'],
  ]);
  assignWorkout(scope, hers, g.memberId);
  // Learning is by the exact full title: the Wellhub one is not G's because of "Beat81".
  assert.deepEqual(exerciseSummary(scope, g.memberId, MONDAY).pool.map((w) => w.id), [his]);
  assignWorkout(scope, his, e.memberId);

  // From now on each title finds its person, also when both are at the same time.
  add('Beat81 Mitte', '2026-12-03', '07:00');
  add('Wellhub: Beat81 Mitte', '2026-12-03', '07:00');
  add('wellhub: beat81 mitte', '2026-12-04', '18:00');
  add('Beat81 Mitte', '2026-12-05', '09:00');
  assert.equal(autoAssign(scope), true);
  const week = (memberId: string) => exerciseSummary(scope, memberId, MONDAY).me.workouts.map((w) => [w.date, w.title, w.sport]);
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
  assert.deepEqual(exerciseSummary(scope, g.memberId, MONDAY).pool, []);
  // The shared calendar shows the titles too; the Sports view counts by sport.
  assert.deepEqual(calendar(scope, {}, MONDAY).workouts.slice(0, 2).map((w) => [w.initial, w.title, w.sport]), [
    ['G', 'Beat81 Mitte', 'Beat81'],
    ['E', 'Wellhub: Beat81 Mitte', 'Beat81'],
  ]);
  assert.deepEqual(sportStats(scope, e.memberId, 'W', SATURDAY), [{ name: 'Beat81', count: 3 }]);
});

test('not a workout: it leaves the pool and every count, with all of its title, and stays away', () => {
  const { g, scope, add } = couple();
  addSport(scope, g.memberId, 'Run');
  const [brunch, again, run] = [add(null, 'Brunch with Mia', '2026-12-01', '11:00'), add(null, 'brunch with mia', '2026-12-03', '11:00'), add(null, 'Run', '2026-12-02')];
  const pool = (date = MONDAY) => exerciseSummary(scope, g.memberId, date).pool.map((w) => w.id);
  assert.deepEqual(exerciseInput(scope, MONDAY)!.pool, { done: 0, booked: 3 });

  assert.equal(ignoreWorkout(scope, brunch), true);
  // The other one with that title goes with it; the real workout stays.
  assert.deepEqual(pool(), [run]);
  assert.deepEqual(exerciseInput(scope, MONDAY)!.pool, { done: 0, booked: 1 });
  assert.deepEqual(calendar(scope, {}, MONDAY).workouts.map((w) => w.sport), ['Run']);
  // The rows are kept, so the next reading of the calendar cannot bring them back,
  // and a later event with that title never reaches the pool.
  assert.equal(scope.get<{ n: number }>('SELECT count(*) AS n FROM workouts WHERE home_id = :home_id AND ignored = 1')!.n, 2);
  add(null, 'Brunch with Mia', '2026-12-05', '11:00');
  assert.equal(autoAssign(scope), true);
  assert.deepEqual(pool(), [run]);

  // A workout that was someone's can be called "not a workout" too.
  assignWorkout(scope, run, g.memberId);
  assert.equal(exerciseSummary(scope, g.memberId, THURSDAY).me.thisWeek, 1);
  ignoreWorkout(scope, run);
  assert.deepEqual([exerciseSummary(scope, g.memberId, THURSDAY).me.thisWeek, pool()], [0, []]);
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
  const ignored = () => exerciseSummary(scope, g.memberId, MONDAY).ignored;
  assert.deepEqual(ignored().map((entry) => [entry.sport.toLowerCase(), entry.count]), [['brunch with mia', 3]]);
  assert.equal(assignWorkout(scope, ignored()[0]!.id, null), true);
  assert.deepEqual(ignored(), []);
  assert.equal(pool().length, 3);
  add(null, 'Brunch with Mia', '2026-12-06', '11:00');
  autoAssign(scope);
  assert.equal(pool().length, 4);
});

test('exercise API: personal data stays personal, homes stay apart, nothing is logged by hand', async () => {
  const { db, g, e, add } = couple();
  const other = newHome(db, 'X');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const call = (memberId: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: as(db, memberId), payload });
  const summary = async (memberId: string) => (await call(memberId, 'GET', '/api/exercise')).json<ExerciseSummary>();
  const today = (await summary(g.memberId)).today;

  const sport = (await call(g.memberId, 'POST', '/api/sports', { name: ' Yoga ' })).json<{ id: string }>().id;
  // There is no way to log or remove a workout by hand any more.
  assert.equal((await call(g.memberId, 'POST', '/api/workouts', { sportId: sport })).statusCode, 404);
  const waiting = add(null, 'Yoga', today, '08:00');
  assert.equal((await call(g.memberId, 'DELETE', `/api/workouts/${waiting}`)).statusCode, 404);

  // Both see the pool; either may say whose it is.
  assert.deepEqual((await summary(e.memberId)).pool, [{ id: waiting, sport: 'Yoga', title: 'Yoga', date: today, time: '08:00' }]);
  assert.equal((await call(e.memberId, 'POST', `/api/workouts/${waiting}/assign`, { memberId: g.memberId })).statusCode, 200);
  assert.deepEqual([(await summary(g.memberId)).me.thisWeek, (await summary(g.memberId)).pool], [1, []]);
  assert.deepEqual((await call(g.memberId, 'GET', '/api/exercise/stats?period=W')).json<{ sports: SportStat[] }>().sports, [{ name: 'Yoga', count: 1 }]);

  // The partner sees the count and the week's workouts, not G's sports or breakdown,
  // and cannot remove G's sport.
  const partner = await summary(e.memberId);
  assert.deepEqual(partner.others, [
    { id: g.memberId, initial: 'G', target: 2, thisWeek: 1, workouts: [{ id: waiting, date: today, time: '08:00', sport: 'Yoga', title: 'Yoga', done: true, fromCalendar: true }] },
  ]);
  assert.deepEqual([partner.me.sports, partner.me.workouts, partner.me.recurring], [[], [], []]);
  assert.deepEqual((await call(e.memberId, 'GET', '/api/exercise/stats?period=Y')).json(), { sports: [] });
  assert.equal((await call(e.memberId, 'DELETE', `/api/sports/${sport}`)).statusCode, 404);

  // Another home sees nothing at all, cannot take the workout and cannot be given it.
  const stranger = await summary(other.memberId);
  assert.deepEqual([stranger.others, stranger.me.thisWeek, stranger.pool], [[], 0, []]);
  assert.equal((await call(other.memberId, 'POST', `/api/workouts/${waiting}/assign`, { memberId: other.memberId })).statusCode, 404);
  assert.equal((await call(g.memberId, 'POST', `/api/workouts/${waiting}/assign`, { memberId: other.memberId })).statusCode, 404);
  assert.equal((await summary(g.memberId)).me.thisWeek, 1);

  // "Not a workout" is for the home it belongs to only.
  assert.equal((await call(other.memberId, 'POST', `/api/workouts/${waiting}/ignore`)).statusCode, 404);
  assert.equal((await call(e.memberId, 'POST', `/api/workouts/${waiting}/ignore`)).statusCode, 200);
  assert.deepEqual([(await summary(g.memberId)).me.thisWeek, (await summary(g.memberId)).pool], [0, []]);
  assert.deepEqual([(await summary(g.memberId)).ignored, (await summary(other.memberId)).ignored], [[{ id: waiting, sport: 'Yoga', count: 1 }], []]);
  assert.equal((await call(g.memberId, 'POST', `/api/workouts/${waiting}/assign`, { memberId: g.memberId })).statusCode, 200);
  assert.equal((await call(g.memberId, 'POST', `/api/workouts/${waiting}/assign`, {})).statusCode, 400);
  assert.equal((await call(g.memberId, 'POST', '/api/sports', { name: '' })).statusCode, 400);
  assert.equal((await call(g.memberId, 'GET', '/api/exercise/stats?period=D')).statusCode, 400);
  assert.equal((await app.inject({ url: '/api/exercise' })).statusCode, 401);
  await app.close();
});
