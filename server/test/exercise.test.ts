import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homeState } from '@weok/shared';
import type { ExerciseSummary, SportStat } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import {
  addSport,
  deleteSport,
  deleteWorkout,
  exerciseInput,
  exerciseSummary,
  logWorkout,
  sportStats,
  trackedWeek,
} from '../src/exercise.ts';
import { homeInput } from '../src/home.ts';
import { homeScope } from '../src/scope.ts';
import { as, freshDb, join, newHome, ORIGIN } from './helpers.ts';

// Berlin time. 2026-11-30 is a Monday.
const at = (iso: string) => new Date(iso);
const LAST_FRIDAY = at('2026-11-27T18:00:00Z');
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
  return { db, g, e, scope };
}

test('sports are personal; logging is a tap: today, done, no duration', () => {
  const { g, e, scope } = couple();
  const pilates = addSport(scope, g.memberId, 'Pilates');
  assert.equal(addSport(scope, g.memberId, 'pilates'), pilates);
  const beat = addSport(scope, e.memberId, 'Beat81');

  logWorkout(scope, g.memberId, pilates, LAST_FRIDAY);
  const monday = logWorkout(scope, g.memberId, pilates, MONDAY);
  logWorkout(scope, g.memberId, pilates, TUESDAY);
  logWorkout(scope, e.memberId, beat, TUESDAY);
  // Nobody can log with someone else's sport.
  assert.throws(() => logWorkout(scope, e.memberId, pilates, TUESDAY), /No such sport/);

  const mine = exerciseSummary(scope, g.memberId, THURSDAY);
  assert.deepEqual([mine.me.initial, mine.me.target, mine.me.thisWeek, mine.me.lastWeek], ['G', 2, 2, 1]);
  assert.deepEqual(mine.me.sports, [{ id: pilates, name: 'Pilates' }]);
  assert.deepEqual(mine.me.workouts.map((w) => [w.date, w.sport, w.done]), [
    ['2026-11-30', 'Pilates', true],
    ['2026-12-01', 'Pilates', true],
  ]);
  // Of the partner only the count is visible: no sports, no workouts.
  assert.deepEqual(mine.others, [{ id: e.memberId, initial: 'E', target: 2, thisWeek: 1 }]);
  assert.deepEqual(exerciseSummary(scope, e.memberId, THURSDAY).me.sports, [{ id: beat, name: 'Beat81' }]);

  // Only its owner can undo a workout or delete a sport.
  assert.equal(deleteWorkout(scope, e.memberId, monday), false);
  assert.equal(deleteSport(scope, e.memberId, pilates), false);
  assert.equal(deleteWorkout(scope, g.memberId, monday), true);
  assert.equal(exerciseSummary(scope, g.memberId, THURSDAY).me.thisWeek, 1);
  // Deleting a sport keeps what was done with it.
  assert.equal(deleteSport(scope, g.memberId, pilates), true);
  assert.deepEqual(sportStats(scope, g.memberId, 'W', THURSDAY), [{ sportId: null, name: 'Other', count: 1 }]);
});

test('by sport: this week, this month, this year', () => {
  const { g, scope } = couple();
  const [pilates, yoga] = [addSport(scope, g.memberId, 'Pilates'), addSport(scope, g.memberId, 'Yoga')];
  logWorkout(scope, g.memberId, yoga, at('2026-03-10T10:00:00Z'));
  logWorkout(scope, g.memberId, yoga, at('2026-11-03T10:00:00Z'));
  logWorkout(scope, g.memberId, pilates, at('2026-11-10T10:00:00Z'));
  logWorkout(scope, g.memberId, pilates, at('2026-11-24T10:00:00Z'));
  logWorkout(scope, g.memberId, pilates, at('2026-11-25T10:00:00Z'));
  const wednesday = at('2026-11-25T20:00:00Z');
  const counts = (period: 'W' | 'M' | 'Y') => sportStats(scope, g.memberId, period, wednesday).map((s) => [s.name, s.count]);
  assert.deepEqual(counts('W'), [['Pilates', 2]]);
  assert.deepEqual(counts('M'), [['Pilates', 3], ['Yoga', 1]]);
  assert.deepEqual(counts('Y'), [['Pilates', 3], ['Yoga', 2]]);
  assert.equal(sportStats(scope, g.memberId, 'W', wednesday)[0]!.sportId, pilates);
});

test('the home screen tracks the current week, and the coming week on Sunday', () => {
  assert.deepEqual(trackedWeek('Europe/Berlin', MONDAY), { weekStart: '2026-11-30', daysLeft: 7 });
  assert.deepEqual(trackedWeek('Europe/Berlin', THURSDAY), { weekStart: '2026-11-30', daysLeft: 4 });
  assert.deepEqual(trackedWeek('Europe/Berlin', SATURDAY), { weekStart: '2026-11-30', daysLeft: 2 });
  assert.deepEqual(trackedWeek('Europe/Berlin', SUNDAY), { weekStart: '2026-12-07', daysLeft: 7 });

  const { g, e, scope } = couple();
  const circle = (date: Date) => homeState(homeInput(scope, date))[2]!;
  assert.equal(exerciseInput(scope, MONDAY), null); // no sports, no workouts: empty ring
  assert.equal(circle(MONDAY).state, 'empty');

  const [run, swim] = [addSport(scope, g.memberId, 'Run'), addSport(scope, e.memberId, 'Swim')];
  // Sports exist but nothing is done yet: red.
  assert.deepEqual(exerciseInput(scope, MONDAY), {
    daysLeft: 7,
    members: [{ target: 2, done: 0, booked: 0 }, { target: 2, done: 0, booked: 0 }],
  });
  assert.equal(circle(MONDAY).state, 'sinking');

  // One of four done on Monday: black and growing.
  logWorkout(scope, g.memberId, run, MONDAY);
  assert.deepEqual([circle(TUESDAY).state, circle(TUESDAY).size], ['normal', 0.25]);
  // By Saturday three are still missing with two days left: red.
  assert.equal(circle(SATURDAY).state, 'sinking');

  // Both reach their target: it jumps, higher with an extra workout.
  logWorkout(scope, g.memberId, run, TUESDAY);
  logWorkout(scope, e.memberId, swim, TUESDAY);
  logWorkout(scope, e.memberId, swim, THURSDAY);
  assert.deepEqual([circle(THURSDAY).state, circle(THURSDAY).lift], ['jumping', 34]);
  logWorkout(scope, e.memberId, swim, SATURDAY);
  assert.equal(circle(SATURDAY).lift, 34 + 28);
  // On Sunday the circle is about the coming week, where nothing is planned yet.
  assert.equal(circle(SUNDAY).state, 'sinking');
});

test('exercise API: personal data stays personal, homes stay apart', async () => {
  const { db, g, e } = couple();
  const other = newHome(db, 'X');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const call = (memberId: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: as(db, memberId), payload });
  const summary = async (memberId: string) => (await call(memberId, 'GET', '/api/exercise')).json<ExerciseSummary>();

  const sport = (await call(g.memberId, 'POST', '/api/sports', { name: ' Yoga ' })).json<{ id: string }>().id;
  const workout = (await call(g.memberId, 'POST', '/api/workouts', { sportId: sport })).json<{ id: string }>().id;
  assert.equal((await summary(g.memberId)).me.thisWeek, 1);
  assert.deepEqual(
    (await call(g.memberId, 'GET', '/api/exercise/stats?period=W')).json<{ sports: SportStat[] }>().sports,
    [{ sportId: sport, name: 'Yoga', count: 1 }],
  );

  // The partner sees the count and nothing else, and cannot use or remove G's things.
  const partner = await summary(e.memberId);
  assert.deepEqual(partner.others, [{ id: g.memberId, initial: 'G', target: 2, thisWeek: 1 }]);
  assert.deepEqual([partner.me.sports, partner.me.workouts, partner.me.recurring], [[], [], []]);
  assert.deepEqual((await call(e.memberId, 'GET', '/api/exercise/stats?period=Y')).json(), { sports: [] });
  assert.equal((await call(e.memberId, 'POST', '/api/workouts', { sportId: sport })).statusCode, 404);
  assert.equal((await call(e.memberId, 'DELETE', `/api/workouts/${workout}`)).statusCode, 404);
  assert.equal((await call(e.memberId, 'DELETE', `/api/sports/${sport}`)).statusCode, 404);

  // Another home sees nothing at all and cannot touch anything.
  const stranger = await summary(other.memberId);
  assert.deepEqual([stranger.others, stranger.me.thisWeek], [[], 0]);
  assert.equal((await call(other.memberId, 'POST', '/api/workouts', { sportId: sport })).statusCode, 404);
  assert.equal((await call(other.memberId, 'DELETE', `/api/workouts/${workout}`)).statusCode, 404);
  assert.equal((await summary(g.memberId)).me.thisWeek, 1);

  assert.equal((await call(g.memberId, 'POST', '/api/sports', { name: '' })).statusCode, 400);
  assert.equal((await call(g.memberId, 'GET', '/api/exercise/stats?period=D')).statusCode, 400);
  assert.equal((await app.inject({ url: '/api/exercise' })).statusCode, 401);

  assert.equal((await call(g.memberId, 'DELETE', `/api/workouts/${workout}`)).statusCode, 200);
  assert.equal((await summary(g.memberId)).me.thisWeek, 0);
  await app.close();
});
