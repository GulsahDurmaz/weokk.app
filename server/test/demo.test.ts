import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DEMO_DAYS, DEMO_MAX_HOMES, DEMO_PER_IP_PER_HOUR, homeState, TIP_IDS } from '@weok/shared';
import type { DateNights, ExerciseSummary, Me, MealPlan, ShoppingList } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { dateNights } from '../src/dateNight.ts';
import { openDb } from '../src/db.ts';
import type { Db } from '../src/db.ts';
import { activeDemoHomes, addDemoWorkout, blockedInDemo, createDemoHome, deleteDemoHome, deleteExpiredDemoHomes, demoDateNightTitle } from '../src/demo.ts';
import { exerciseSummary, trackedWeek } from '../src/exercise.ts';
import { homeInput } from '../src/home.ts';
import { createInvite } from '../src/invites.ts';
import { listItems } from '../src/items.ts';
import { createJobs } from '../src/jobs.ts';
import { listMeals } from '../src/meals.ts';
import { migrate } from '../src/migrate.ts';
import { homeScope } from '../src/scope.ts';
import { findSession, SESSION_COOKIE } from '../src/sessions.ts';
import { localDate } from '../src/time.ts';
import { listUpdates } from '../src/updates.ts';
import { as, freshDb, join, newHome, ORIGIN, register, workout } from './helpers.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** The cookie a response set, as a request header. */
const cookieOf = (response: { headers: Record<string, unknown> }) => ({ cookie: String(response.headers['set-cookie']).split(';')[0]! });
const post = (app: ReturnType<typeof buildApp>, url: string, payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url, payload: payload as object, headers });
const states = (db: Db, homeId: string, now: Date) => homeState(homeInput(homeScope(db, homeId), now)).map((circle) => circle.state);

test('a demo home starts filled, with exactly one circle red and sinking: exercise, on any day', () => {
  // Monday 30 November (also the last day of a month) to Sunday 6 December, at noon and
  // on Saturday morning shortly before the shopping time.
  const moments = [...Array.from({ length: 7 }, (_, day) => new Date(Date.UTC(2026, 10, 30 + day, 11, 0))), new Date('2026-12-05T07:30:00Z')];
  for (const now of moments) {
    for (const partnerInitial of ['J', null]) {
      const db = freshDb();
      const { homeId, memberId } = createDemoHome(db, { initial: 'm', partnerInitial }, now);
      const scope = homeScope(db, homeId);
      const label = `${now.toISOString()} ${partnerInitial ? 'with a partner' : 'alone'}`;

      const [meals, shopping, exercise, events] = states(db, homeId, now);
      assert.equal(exercise, 'sinking', label);
      for (const state of [meals, shopping, events]) assert.ok(state === 'normal' || state === 'pressing', `${label}: ${state}`);

      // Meals: this week's three and a collection. Shopping: staples in all three states.
      const plan = listMeals(scope, now);
      assert.deepEqual(plan.meals.map((meal) => meal.name), ['Chili', 'Lentil soup', 'Chicken curry'], label);
      assert.equal(plan.foods.length, 6);
      const list = listItems(scope, now);
      assert.deepEqual([...new Set(list.staples.map((item) => item.state))].sort(), ['home', 'needed', 'unknown']);
      assert.equal(list.needed.length, 5);
      assert.ok(list.bought.some((item) => item.name === 'Batteries'));

      // Exercise: three wait in the pool, the studios are Beat81 and YTTP, some are assigned.
      const summary = exerciseSummary(scope, memberId, 'Y', now);
      assert.equal(summary.pool.length, 3, label);
      assert.deepEqual(summary.studios.map((studio) => studio.name).sort(), ['Beat81', 'YTTP']);
      assert.equal(summary.me.initial, 'M');
      assert.equal(summary.others.length, partnerInitial ? 1 : 0);
      assert.ok(exerciseSummary(scope, memberId, 'M', now).me.now.length + exerciseSummary(scope, memberId, 'M', now).me.before.length > 0, label);

      // Date night: one planned for this month, not yet over.
      const nights = dateNights(scope, now);
      assert.ok(nights.night && nights.night.date >= localDate('Europe/Berlin', now), label);
      assert.equal(nights.months[nights.month - 1], 'planned', label);

      // The partner's initial has something behind it, already read.
      assert.equal(listUpdates(scope, memberId, now).unread, 0);
      assert.equal(listUpdates(scope, memberId, now).items.length, partnerInitial ? 3 : 0);

      // One more booking in the week the circle is about (on Sunday: the coming one), and
      // it comes back up.
      const today = localDate('Europe/Berlin', now);
      const { weekStart } = trackedWeek('Europe/Berlin', now);
      addDemoWorkout(scope, { studio: 'Beat81', date: weekStart > today ? weekStart : today, time: '18:00' });
      assert.notEqual(states(db, homeId, now)[2], 'sinking', `${label}: after one more workout`);
    }
  }
});

test('the demo over the API: no account, a cookie, everything interactive, some things switched off', async () => {
  const db = freshDb();
  const app = buildApp(db, { origin: ORIGIN, logger: false });

  assert.equal((await post(app, '/api/demo', { initial: '7' })).statusCode, 400);
  const started = await post(app, '/api/demo', { initial: 'M', partnerInitial: 'J' });
  assert.equal(started.statusCode, 200);
  const setCookie = String(started.headers['set-cookie']);
  assert.match(setCookie, new RegExp(`Max-Age=${DEMO_DAYS * 24 * 60 * 60}`));
  assert.match(setCookie, /HttpOnly/);
  const headers = cookieOf(started);
  // No passkey, no recovery code, no invite: only the session.
  assert.equal(db.prepare('SELECT count(*) FROM passkeys').pluck().get(), 0);
  assert.equal(db.prepare('SELECT count(*) FROM invites').pluck().get(), 0);
  assert.equal(db.prepare('SELECT count(*) FROM members WHERE recovery_hash IS NOT NULL OR user_handle IS NOT NULL').pluck().get(), 0);

  const me = (await app.inject({ url: '/api/me', headers })).json() as Me;
  assert.equal(me.home.demo, true);
  assert.deepEqual(me.members.map((member) => member.initial), ['M', 'J']);
  assert.deepEqual(me.member.tipsSeen, []);
  assert.equal(me.member.isSystemAdmin, false);

  // Greyed in the app, refused by the server.
  for (const [method, url] of [
    ['POST', '/api/invites'],
    ['GET', '/api/calendar-links'],
    ['PUT', '/api/calendar-links'],
    ['POST', '/api/calendar-links/refresh'],
    ['POST', '/api/calendar-links/feed'],
    ['GET', '/api/push'],
    ['POST', '/api/push/subscribe'],
    ['POST', '/api/push/test'],
    ['POST', `/api/members/${me.member.id}/recovery-code`],
    ['POST', '/api/admin/invites'],
    ['GET', '/api/admin/stats'],
  ] as const) {
    const refused = await app.inject({ method, url, headers, payload: {} });
    assert.equal(refused.statusCode, 403, `${method} ${url}`);
    assert.deepEqual(refused.json(), { error: 'Not in the demo' });
    assert.ok(blockedInDemo(method, url));
  }
  assert.ok(!blockedInDemo('POST', '/api/invites/check'));
  assert.ok(!blockedInDemo('POST', '/api/items'));

  // The + on the exercise page: into the pool, then to whoever the visitor swipes it to.
  const before = (await app.inject({ url: '/api/exercise', headers })).json() as ExerciseSummary;
  assert.equal((await post(app, '/api/demo/workouts', { studio: 'Beat81', date: '1999-01-01' }, headers)).statusCode, 400);
  const added = await post(app, '/api/demo/workouts', { studio: 'beat81', date: before.today, time: '07:00' }, headers);
  assert.equal(added.statusCode, 200);
  let exercise = (await app.inject({ url: '/api/exercise', headers })).json() as ExerciseSummary;
  assert.equal(exercise.pool.length, before.pool.length + 1);
  const fresh = exercise.pool.find((entry) => entry.id === added.json().id)!;
  assert.deepEqual([fresh.sport, fresh.title, fresh.time, fresh.fromCalendar], ['Beat81', 'Beat81', '07:00', true]);
  assert.equal((await post(app, `/api/workouts/${fresh.id}/assign`, { memberId: me.member.id }, headers)).statusCode, 200);
  exercise = (await app.inject({ url: '/api/exercise', headers })).json() as ExerciseSummary;
  assert.ok(exercise.me.now.some((entry) => entry.id === fresh.id));
  // A demo home does not learn whose a title is: the other Beat81 bookings, and the next
  // one added, still wait in the pool.
  assert.equal(exercise.pool.length, before.pool.length);
  await post(app, '/api/demo/workouts', { studio: 'Beat81', date: before.today, time: '19:00' }, headers);
  exercise = (await app.inject({ url: '/api/exercise', headers })).json() as ExerciseSummary;
  assert.equal(exercise.pool.length, before.pool.length + 1);
  // "Not a workout" puts only that one aside.
  await post(app, `/api/workouts/${exercise.pool[0]!.id}/ignore`, {}, headers);
  exercise = (await app.inject({ url: '/api/exercise', headers })).json() as ExerciseSummary;
  assert.equal(exercise.pool.length, before.pool.length);

  // The + on the date night page.
  const nights = (await app.inject({ url: '/api/date-nights', headers })).json() as DateNights;
  assert.equal((await post(app, '/api/demo/date-nights', { date: '1999-01-01' }, headers)).statusCode, 400);
  assert.equal((await post(app, '/api/demo/date-nights', { date: nights.today, time: '19:30', title: 'Ramen' }, headers)).statusCode, 200);
  assert.equal(((await app.inject({ url: '/api/date-nights', headers })).json() as DateNights).night?.title, 'Date night – Ramen');
  assert.equal(demoDateNightTitle(undefined), 'Date night');
  assert.equal(demoDateNightTitle('  DATE NIGHT at home '), 'DATE NIGHT at home');

  // Everything else is the ordinary app.
  assert.equal((await post(app, '/api/items', { name: 'Flowers', kind: 'oneoff' }, headers)).statusCode, 200);
  assert.equal((await post(app, '/api/nudges', { kind: 'book_sport' }, headers)).statusCode, 200);

  // Reset: the sample data again, in the same home, with the same three days.
  const homeId = findSession(db, headers.cookie.split('=')[1]!)!.homeId;
  const expires = db.prepare('SELECT demo_expires_at FROM homes WHERE id = ?').pluck().get(homeId);
  assert.equal((await post(app, '/api/demo/reset', {}, headers)).statusCode, 200);
  const list = (await app.inject({ url: '/api/items', headers })).json() as ShoppingList;
  assert.ok(!list.needed.some((item) => item.name === 'Flowers'));
  assert.equal(list.needed.length, 5);
  assert.equal(((await app.inject({ url: '/api/exercise', headers })).json() as ExerciseSummary).pool.length, 3);
  assert.equal(((await app.inject({ url: '/api/meals', headers })).json() as MealPlan).meals.length, 3);
  assert.equal(db.prepare('SELECT demo_expires_at FROM homes WHERE id = ?').pluck().get(homeId), expires);
  assert.equal(activeDemoHomes(db), 1);

  // Starting again replaces the visitor's home instead of adding one.
  const again = await post(app, '/api/demo', { initial: 'A' }, headers);
  assert.equal(activeDemoHomes(db), 1);
  assert.equal((await app.inject({ url: '/api/me', headers })).statusCode, 401);
  const alone = cookieOf(again);
  assert.deepEqual(((await app.inject({ url: '/api/me', headers: alone })).json() as Me).members.map((member) => member.initial), ['A']);

  // Leaving deletes the home at once.
  const left = await post(app, '/api/demo/leave', {}, alone);
  assert.equal(left.statusCode, 200);
  assert.match(String(left.headers['set-cookie']), /Max-Age=0/);
  assert.equal((await app.inject({ url: '/api/me', headers: alone })).statusCode, 401);
  assert.equal(activeDemoHomes(db), 0);
  for (const table of ['homes', 'members', 'sessions', 'items', 'foods', 'workouts', 'studios', 'events', 'activity', 'nudges']) {
    assert.equal(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get(), 0, table);
  }
  await app.close();
});

test('demo homes and real homes stay apart, and a demo home never counts as a home', async () => {
  const db = freshDb();
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  // A demo home exists before any real one.
  const visitor = cookieOf(await post(app, '/api/demo', { initial: 'V', partnerInitial: 'W' }));

  // The first real home is still the first home: its owner becomes the system admin.
  const real = newHome(db, 'G');
  const owner = as(db, real.memberId);
  const me = (await app.inject({ url: '/api/me', headers: owner })).json() as Me;
  assert.equal(me.member.isSystemAdmin, true);
  assert.equal(me.home.demo, false);
  assert.deepEqual((await app.inject({ url: '/api/admin/stats', headers: owner })).json(), { homes: 1 });

  // Neither side sees the other's data.
  await post(app, '/api/items', { name: 'Real secret', kind: 'oneoff' }, owner);
  workout(db, real.homeId, real.memberId, 'Climbing', '2026-11-02');
  const demoList = (await app.inject({ url: '/api/items', headers: visitor })).json() as ShoppingList;
  assert.ok(![...demoList.needed, ...demoList.staples, ...demoList.bought].some((item) => item.name === 'Real secret'));
  const demoExercise = (await app.inject({ url: '/api/exercise?period=Y', headers: visitor })).json() as ExerciseSummary;
  assert.ok(!demoExercise.studios.some((studio) => studio.name === 'Climbing'));
  const realList = (await app.inject({ url: '/api/items', headers: owner })).json() as ShoppingList;
  assert.deepEqual(realList.needed.map((item) => item.name), ['Real secret']);
  assert.deepEqual(realList.staples, []);
  const realExercise = (await app.inject({ url: '/api/exercise?period=Y', headers: owner })).json() as ExerciseSummary;
  assert.equal(realExercise.pool.length, 0);
  assert.deepEqual((await app.inject({ url: '/api/date-nights', headers: owner })).json().night, null);
  // A workout id of the other home is nobody's here.
  const foreign = demoExercise.pool[0]!.id;
  assert.equal((await post(app, `/api/workouts/${foreign}/assign`, { memberId: real.memberId }, owner)).statusCode, 404);

  // A real home has no hand-made workouts or date nights, no reset, no leaving; and the
  // demo does not take over a signed-in person's session.
  for (const url of ['/api/demo/workouts', '/api/demo/date-nights', '/api/demo/reset', '/api/demo/leave']) {
    const refused = await post(app, url, { studio: 'Beat81', date: '2026-11-30' }, owner);
    assert.equal(refused.statusCode, 403, url);
  }
  assert.equal((await post(app, '/api/demo', { initial: 'G' }, owner)).statusCode, 409);
  assert.equal(db.prepare('SELECT count(*) FROM workouts WHERE home_id = ?').pluck().get(real.homeId), 1);

  // Real homes keep invites and passkeys exactly as they were.
  const invite = await post(app, '/api/invites', {}, owner);
  assert.equal(invite.statusCode, 200);
  assert.match(invite.json().url, /\/invite#/);
  assert.equal((await app.inject({ url: '/api/calendar-links', headers: owner })).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/push', headers: owner })).statusCode, 200);
  // Nobody can sign in to a demo member with a passkey or a recovery code.
  assert.equal((await post(app, '/api/recover/options', { code: '' })).statusCode, 400);
  assert.equal(db.prepare('SELECT count(*) FROM passkeys p JOIN members m ON m.id = p.member_id JOIN homes h ON h.id = m.home_id WHERE h.demo = 1').pluck().get(), 0);

  // Deleting demo homes never touches a real one.
  assert.equal(deleteDemoHome(db, real.homeId), false);
  assert.equal(deleteExpiredDemoHomes(db, new Date(Date.now() + 365 * DAY_MS)), 1);
  assert.equal((await app.inject({ url: '/api/me', headers: visitor })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/me', headers: owner })).statusCode, 200);
  assert.deepEqual(((await app.inject({ url: '/api/items', headers: owner })).json() as ShoppingList).needed.map((item) => item.name), ['Real secret']);
  await app.close();
});

test('demo homes are deleted after three days, with everything in them', async () => {
  const db = freshDb();
  const start = new Date('2026-11-30T11:00:00Z');
  const real = newHome(db, 'G');
  const old = createDemoHome(db, { initial: 'A', partnerInitial: 'B' }, start);
  const young = createDemoHome(db, { initial: 'C' }, new Date(start.getTime() + 2 * DAY_MS));
  const count = (table: string, homeId: string) => db.prepare(`SELECT count(*) FROM ${table} WHERE home_id = ?`).pluck().get(homeId) as number;
  assert.ok(count('workouts', old.homeId) > 0 && count('items', old.homeId) > 0 && count('events', old.homeId) > 0);

  // Just before the three days are over: still there.
  assert.equal(deleteExpiredDemoHomes(db, new Date(start.getTime() + DEMO_DAYS * DAY_MS - 1000)), 0);
  assert.equal(activeDemoHomes(db), 2);

  // The job ticker removes what is due, and only that.
  const jobs = createJobs({ db, publish: () => {}, notify: async () => {}, backupDir: fs.mkdtempSync(path.join(os.tmpdir(), 'weok-demo-')) });
  await jobs.tick(new Date(start.getTime() + DEMO_DAYS * DAY_MS + 60_000));
  assert.equal(activeDemoHomes(db), 1);
  assert.equal(db.prepare('SELECT count(*) FROM homes WHERE id = ?').pluck().get(old.homeId), 0);
  for (const table of ['members', 'foods', 'planned_meals', 'items', 'workouts', 'studios', 'studio_aliases', 'events', 'activity']) {
    assert.equal(count(table, old.homeId), 0, table);
  }
  assert.equal(db.prepare('SELECT count(*) FROM job_runs WHERE scope = ?').pluck().get(old.homeId), 0);
  assert.ok(count('items', young.homeId) > 0);
  assert.equal(db.prepare('SELECT count(*) FROM members WHERE home_id = ?').pluck().get(real.homeId), 1);

  // Starting a new demo also clears the expired ones first.
  createDemoHome(db, { initial: 'D' }, new Date(start.getTime() + 6 * DAY_MS));
  assert.equal(db.prepare('SELECT count(*) FROM homes WHERE id = ?').pluck().get(young.homeId), 0);
  assert.equal(activeDemoHomes(db), 1);
});

test('demo homes are capped, and one address can only start a few per hour', async () => {
  const db = freshDb();
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const from = (ip: string) => ({ 'x-forwarded-for': ip });

  // Per address: the sixth within an hour is refused; someone else is not affected.
  for (let index = 0; index < DEMO_PER_IP_PER_HOUR; index += 1) {
    assert.equal((await post(app, '/api/demo', { initial: 'A' }, from('203.0.113.7'))).statusCode, 200);
  }
  const limited = await post(app, '/api/demo', { initial: 'A' }, from('203.0.113.7'));
  assert.equal(limited.statusCode, 429);
  assert.equal((await post(app, '/api/demo', { initial: 'B' }, from('203.0.113.8'))).statusCode, 200);
  assert.equal(activeDemoHomes(db), DEMO_PER_IP_PER_HOUR + 1);

  // The cap: with DEMO_MAX_HOMES demo homes alive, nobody can start another.
  const now = new Date();
  while (activeDemoHomes(db) < DEMO_MAX_HOMES) createDemoHome(db, { initial: 'X' }, now);
  const full = await post(app, '/api/demo', { initial: 'C' }, from('203.0.113.9'));
  assert.equal(full.statusCode, 429);
  assert.match(full.json().error, /full/);
  assert.equal(activeDemoHomes(db), DEMO_MAX_HOMES);
  // Real homes are not part of that count and can still be created.
  const real = register(db, createInvite(db, { kind: 'new_home' }).token, 'R');
  assert.ok(real.memberId);
  assert.equal(activeDemoHomes(db), DEMO_MAX_HOMES);
  // Once the old ones have expired there is room again.
  assert.equal(deleteExpiredDemoHomes(db, new Date(now.getTime() + DEMO_DAYS * DAY_MS + 1000)), DEMO_MAX_HOMES);
  assert.equal((await post(app, '/api/demo', { initial: 'C' }, from('203.0.113.9'))).statusCode, 200);
  await app.close();
});

test('a home of one: no partner anywhere, my own target, sideways is mine; a partner joining brings the rest', async () => {
  const db = freshDb();
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const home = newHome(db, 'G');
  const headers = as(db, home.memberId);
  const scope = homeScope(db, home.homeId);
  const now = new Date('2026-12-02T11:00:00Z'); // Wednesday
  scope.run('UPDATE members SET weekly_target = 3 WHERE home_id = :home_id');

  let me = (await app.inject({ url: '/api/me', headers })).json() as Me;
  assert.deepEqual(me.members.map((member) => member.initial), ['G']);

  // The pool: with nobody else, giving a workout away is giving it to me.
  const first = workout(db, home.homeId, null, 'Yoga', '2026-12-01');
  workout(db, home.homeId, null, 'Run', '2026-11-30');
  let summary = exerciseSummary(scope, home.memberId, 'W', now);
  assert.deepEqual(summary.others, []);
  assert.equal(summary.pool.length, 2);
  // Alone, the home circle is about my target only: 3, of which 2 are in the pool.
  let input = homeInput(scope, now).exercise!;
  assert.deepEqual(input.members, [{ target: 3, done: 0, booked: 0 }]);
  assert.equal(homeState(homeInput(scope, now))[2]!.state, 'normal');
  assert.equal((await post(app, `/api/workouts/${first}/assign`, { memberId: home.memberId }, headers)).statusCode, 200);
  summary = exerciseSummary(scope, home.memberId, 'W', now);
  assert.deepEqual(summary.me.now.map((entry) => entry.sport), ['Yoga']);
  // Compare: only "Last" and "Sports" have anything to show (no other person).
  assert.equal(summary.me.before.length, 0);
  // Up is still "not a workout".
  assert.equal((await post(app, `/api/workouts/${summary.pool[0]!.id}/ignore`, {}, headers)).statusCode, 200);
  assert.equal(exerciseSummary(scope, home.memberId, 'W', now).pool.length, 0);

  // Nobody to nudge, nothing to read: both work and do nothing.
  assert.equal((await post(app, '/api/nudges', { kind: 'book_sport' }, headers)).statusCode, 200);
  assert.equal(db.prepare('SELECT count(*) FROM nudges').pluck().get(), 0);
  assert.deepEqual((await app.inject({ url: '/api/updates', headers })).json(), { unread: 0, from: null, items: [] });
  // Date night stays: the home screen still has four circles.
  assert.equal((await app.inject({ url: '/api/home', headers })).json().circles.length, 4);
  assert.equal((await app.inject({ url: '/api/date-nights', headers })).statusCode, 200);

  // A partner joins: the two-person features are there without anything being switched on.
  const partner = join(db, home, 'E');
  scope.run('UPDATE members SET weekly_target = 2 WHERE home_id = :home_id AND id = :id', { id: partner.memberId });
  me = (await app.inject({ url: '/api/me', headers })).json() as Me;
  assert.deepEqual(me.members.map((member) => member.initial), ['G', 'E']);
  summary = exerciseSummary(scope, home.memberId, 'W', now);
  assert.deepEqual(summary.others.map((other) => other.initial), ['E']);
  input = homeInput(scope, now).exercise!;
  assert.deepEqual(input.members.map((member) => member.target), [3, 2]);
  await post(app, '/api/nudges', { kind: 'book_sport' }, headers);
  assert.equal(db.prepare('SELECT count(*) FROM nudges WHERE to_member = ?').pluck().get(partner.memberId), 1);
  await app.close();
});

test('info cards: seen once per member, stored on the server, and each person has their own', async () => {
  const db = freshDb();
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const home = newHome(db, 'G');
  const partner = join(db, home, 'E');
  const phone = as(db, home.memberId);
  const seen = async (headers: Record<string, string>) => ((await app.inject({ url: '/api/me', headers })).json() as Me).member.tipsSeen;

  // A new member has seen nothing: the tour and every section card open by themselves.
  assert.deepEqual(await seen(phone), []);
  assert.equal((await post(app, '/api/tips/seen', { tip: 'home' })).statusCode, 401);
  assert.equal((await post(app, '/api/tips/seen', { tip: 'everything' }, phone)).statusCode, 400);
  assert.equal((await post(app, '/api/tips/seen', { tip: 'home' }, phone)).statusCode, 200);
  assert.equal((await post(app, '/api/tips/seen', { tip: 'exercise' }, phone)).statusCode, 200);
  // Seeing it again (the info button) changes nothing.
  assert.equal((await post(app, '/api/tips/seen', { tip: 'home' }, phone)).statusCode, 200);
  assert.deepEqual(await seen(phone), ['home', 'exercise']);

  // A new phone is a new session of the same member: nothing is repeated.
  const newPhone = as(db, home.memberId);
  assert.notEqual(newPhone.cookie, phone.cookie);
  assert.deepEqual(await seen(newPhone), ['home', 'exercise']);
  // The partner has their own first time.
  assert.deepEqual(await seen(as(db, partner.memberId)), []);

  // The same in a demo home, and a visitor's cards are their own.
  const visitor = cookieOf(await post(app, '/api/demo', { initial: 'V' }));
  assert.deepEqual(await seen(visitor), []);
  await post(app, '/api/tips/seen', { tip: 'meals' }, visitor);
  assert.deepEqual(await seen(visitor), ['meals']);
  assert.deepEqual(await seen(phone), ['home', 'exercise']);
  await app.close();
});

test('migration 023: people who were here before the info cards have seen them all', () => {
  const all = path.resolve(import.meta.dirname, '..', 'migrations');
  const earlier = fs.mkdtempSync(path.join(os.tmpdir(), 'weok-migrations-'));
  for (const name of fs.readdirSync(all)) if (name < '023') fs.copyFileSync(path.join(all, name), path.join(earlier, name));
  const db = openDb(':memory:');
  migrate(db, earlier);
  db.exec("INSERT INTO homes (id) VALUES ('h'); INSERT INTO members (id, home_id, initial) VALUES ('m', 'h', 'G')");
  // (Later migrations run as well; this test is about what 023 does to people who were there.)
  assert.equal(migrate(db, all)[0], '023_demo_and_tips.sql');
  assert.deepEqual(JSON.parse(db.prepare("SELECT tips_seen FROM members WHERE id = 'm'").pluck().get() as string), [...TIP_IDS]);
  assert.deepEqual(db.prepare("SELECT demo, demo_expires_at FROM homes WHERE id = 'h'").get(), { demo: 0, demo_expires_at: null });
  // Whoever joins from now on starts with none.
  db.exec("INSERT INTO members (id, home_id, initial) VALUES ('n', 'h', 'E')");
  assert.equal(db.prepare("SELECT tips_seen FROM members WHERE id = 'n'").pluck().get(), '[]');
});
