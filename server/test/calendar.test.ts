import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homeState } from '@weok/shared';
import type { CalendarData, EventList, ExerciseSummary } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { addEvent, calendar, deleteEvent, eventsInput, listEvents } from '../src/events.ts';
import { addRecurring, deleteRecurring, exerciseInput, exerciseSummary } from '../src/exercise.ts';
import { ensureStudio } from '../src/studios.ts';
import { homeInput } from '../src/home.ts';
import { homeScope } from '../src/scope.ts';
import { as, freshDb, join, newHome, ORIGIN, workout } from './helpers.ts';

// Berlin time. 2026-11-30 is a Monday.
const MONDAY = new Date('2026-11-30T09:00:00Z');
const WEDNESDAY = new Date('2026-12-02T09:00:00Z');
const SATURDAY = new Date('2026-12-05T09:00:00Z');
const SUNDAY = new Date('2026-12-06T09:00:00Z');

function couple() {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  db.prepare('UPDATE members SET weekly_target = 2').run();
  return { db, g, e, scope: homeScope(db, g.homeId) };
}

test('events: upcoming, soonest first; the home circle follows time together', () => {
  const { g, scope } = couple();
  const circle = (date: Date) => homeState(homeInput(scope, date))[3]!;
  assert.equal(eventsInput(scope, MONDAY), null); // never had an event: empty ring
  assert.equal(circle(MONDAY).state, 'empty');

  addEvent(scope, g.memberId, { title: 'Lisbon', date: '2026-12-18', together: true });
  const party = addEvent(scope, g.memberId, { title: 'Housewarming', date: '2026-12-05', time: '19:00', note: 'Bring wine.' });
  addEvent(scope, g.memberId, { title: 'Dentist', date: '2026-12-05', time: '09:00' });
  addEvent(scope, g.memberId, { title: 'Long ago', date: '2026-11-01', together: true });

  const list = listEvents(scope, MONDAY);
  assert.deepEqual(list.events.map((event) => event.title), ['Dentist', 'Housewarming', 'Lisbon']);
  assert.deepEqual(list.events[1], {
    id: party,
    title: 'Housewarming',
    date: '2026-12-05',
    time: '19:00',
    note: 'Bring wine.',
    together: false,
    fromCalendar: false,
  });
  // The next thing together is 18 days away: nothing within 14 days.
  assert.equal(list.togetherSoon, false);
  assert.deepEqual(eventsInput(scope, MONDAY), { daysToNextTogether: 18 });
  assert.equal(circle(MONDAY).state, 'sinking');
  // By Saturday it is 13 days away: black, and it grows as the day comes closer.
  assert.equal(listEvents(scope, SATURDAY).togetherSoon, true);
  assert.equal(circle(SATURDAY).state, 'normal');
  assert.ok(circle(new Date('2026-12-17T09:00:00Z')).size > circle(SATURDAY).size);
  assert.equal(circle(new Date('2026-12-18T09:00:00Z')).size, 1);
  // Once it has passed there is nothing ahead again.
  assert.deepEqual(eventsInput(scope, new Date('2026-12-19T09:00:00Z')), { daysToNextTogether: null });

  assert.equal(deleteEvent(scope, party), true);
  assert.equal(deleteEvent(scope, party), false);
});

test('a later day is booked; a booking counts as done from its own day on', () => {
  const { db, g, scope } = couple();
  workout(db, g.homeId, g.memberId, 'Pilates', '2026-11-30');
  workout(db, g.homeId, g.memberId, 'Pilates', '2026-12-03', '18:30');

  const progress = (date: Date) => exerciseInput(scope, date)!.members[0];
  assert.deepEqual(progress(MONDAY), { target: 2, done: 1, booked: 1 });
  // The exercise page's ball holds only what is done; the booking is in the calendar.
  assert.deepEqual(exerciseSummary(scope, g.memberId, 'W', MONDAY).me.now.map((w) => [w.date, w.time, w.done]), [['2026-11-30', null, true]]);
  assert.deepEqual(calendar(scope, {}, MONDAY).workouts.map((w) => [w.date, w.time, w.done]), [
    ['2026-11-30', null, true],
    ['2026-12-03', '18:30', false],
  ]);
  // The exercise page counts what is done; the booking is not done yet.
  assert.equal(exerciseSummary(scope, g.memberId, 'W', WEDNESDAY).me.now.length, 1);
  // On Thursday itself it is done.
  assert.deepEqual(progress(new Date('2026-12-03T20:00:00Z')), { target: 2, done: 2, booked: 0 });
  assert.deepEqual(progress(SATURDAY), { target: 2, done: 2, booked: 0 });
  assert.equal(exerciseSummary(scope, g.memberId, 'W', SATURDAY).me.now.length, 2);
});

test('the shared calendar shows everyone\'s workouts and repeating sports', () => {
  const { db, g, e, scope } = couple();
  const pilates = ensureStudio(scope, 'Pilates').id;
  const beat = ensureStudio(scope, 'Beat81').id;
  workout(db, g.homeId, g.memberId, 'Pilates', '2026-11-30');
  workout(db, g.homeId, e.memberId, 'Beat81', '2026-12-04', '07:00');
  workout(db, g.homeId, null, 'Bouldering', '2026-12-05', '11:00'); // nobody's yet
  const thursdays = addRecurring(scope, g.memberId, { sportId: pilates, weekday: 4, time: '18:30' });
  addRecurring(scope, e.memberId, { sportId: beat, weekday: 5, time: '07:00' });
  // A repeating slot needs one of the home's studios, and is only removed by its owner.
  assert.throws(() => addRecurring(scope, e.memberId, { sportId: 'nothing', weekday: 1 }), /No such studio/);
  assert.equal(deleteRecurring(scope, e.memberId, thursdays), false);
  addEvent(scope, g.memberId, { title: 'Housewarming', date: '2026-12-05', time: '19:00' });
  addEvent(scope, g.memberId, { title: 'Next week', date: '2026-12-08' });

  const week = calendar(scope, {}, WEDNESDAY);
  assert.deepEqual([week.today, week.weekStart, week.from, week.to], ['2026-12-02', '2026-11-30', '2026-11-30', '2026-12-06']);
  assert.deepEqual(week.events.map((event) => event.title), ['Housewarming']);
  // Both people's workouts, with sport, time and initial; a pool workout has no initial.
  assert.deepEqual(week.workouts.map((w) => [w.initial, w.date, w.time, w.sport, w.done]), [
    ['G', '2026-11-30', null, 'Pilates', true],
    ['E', '2026-12-04', '07:00', 'Beat81', false],
    [null, '2026-12-05', '11:00', 'Bouldering', false],
  ]);
  assert.deepEqual(week.recurring.map((r) => [r.initial, r.sport, r.weekday, r.time]), [
    ['G', 'Pilates', 4, '18:30'],
    ['E', 'Beat81', 5, '07:00'],
  ]);
  // Target dots: planned = done + booked.
  assert.deepEqual(week.targets.map((t) => [t.initial, t.target, t.planned]), [['G', 2, 1], ['E', 2, 1]]);
  assert.deepEqual([week.shoppingTime, week.cookingTime], ['6 10:00', '7 15:00']);

  // On Sunday the calendar and its target dots are about the coming week.
  const sunday = calendar(scope, {}, SUNDAY);
  assert.deepEqual([sunday.weekStart, sunday.from, sunday.to], ['2026-12-07', '2026-12-07', '2026-12-13']);
  assert.deepEqual(sunday.targets.map((t) => t.planned), [0, 0]);
  assert.deepEqual(sunday.events.map((event) => event.title), ['Next week']);

  // Any range, for the month view; but not an endless one.
  const month = calendar(scope, { from: '2026-12-01', to: '2026-12-31' }, WEDNESDAY);
  assert.deepEqual(month.events.map((event) => event.title), ['Housewarming', 'Next week']);
  assert.equal(month.workouts.length, 2);
  assert.throws(() => calendar(scope, { from: '2026-01-01', to: '2026-12-31' }, WEDNESDAY), /Range/);
});

test('calendar and events API: shared inside a home, invisible outside; the sport breakdown stays private', async () => {
  const { db, g, e } = couple();
  const other = newHome(db, 'X');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const call = (memberId: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: as(db, memberId), payload });
  const json = async <T>(memberId: string, url: string) => (await call(memberId, 'GET', url)).json<T>();

  const sport = ensureStudio(homeScope(db, g.homeId), 'Yoga').id;
  const elsewhere = ensureStudio(homeScope(db, other.homeId), 'Yoga').id;
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  workout(db, g.homeId, g.memberId, 'Yoga', tomorrow, '18:30');
  const recurring = (await call(g.memberId, 'POST', '/api/recurring', { sportId: sport, weekday: 4, time: '18:30' })).json<{ id: string }>().id;
  const event = (
    await call(g.memberId, 'POST', '/api/events', { title: ' Dinner ', date: tomorrow, time: '20:00', together: true, note: 'At home' })
  ).json<{ id: string }>().id;
  const range = `?from=${tomorrow}&to=${tomorrow}`;

  // The partner sees the booking with its sport in the calendar, and the repeating sport.
  const shared = await json<CalendarData>(e.memberId, `/api/calendar${range}`);
  assert.deepEqual(shared.workouts.map((w) => [w.initial, w.sport, w.time, w.done]), [['G', 'Yoga', '18:30', false]]);
  assert.deepEqual(shared.recurring.map((r) => [r.initial, r.sport]), [['G', 'Yoga']]);
  assert.deepEqual(shared.events.map((ev) => [ev.title, ev.together]), [['Dinner', true]]);
  assert.equal((await json<EventList>(e.memberId, '/api/events')).togetherSoon, true);
  // But G's repeating slot is not handed to the partner as theirs.
  const partner = await json<ExerciseSummary>(e.memberId, '/api/exercise');
  assert.deepEqual([partner.me.recurring, partner.me.now], [[], []]);
  // And the partner still cannot change G's things.
  assert.equal((await call(e.memberId, 'DELETE', `/api/recurring/${recurring}`)).statusCode, 404);
  assert.equal((await call(e.memberId, 'POST', '/api/recurring', { sportId: elsewhere, weekday: 1 })).statusCode, 404); // another home's studio

  // Another home sees none of it and cannot remove the event.
  const outside = await json<CalendarData>(other.memberId, `/api/calendar${range}`);
  assert.deepEqual([outside.workouts, outside.recurring, outside.events], [[], [], []]);
  assert.deepEqual((await json<EventList>(other.memberId, '/api/events')).events, []);
  assert.equal((await call(other.memberId, 'DELETE', `/api/events/${event}`)).statusCode, 404);

  // Validation and auth.
  assert.equal((await call(g.memberId, 'POST', '/api/events', { title: '', date: tomorrow })).statusCode, 400);
  assert.equal((await call(g.memberId, 'POST', '/api/events', { title: 'x', date: 'soon' })).statusCode, 400);
  assert.equal((await call(g.memberId, 'POST', '/api/recurring', { sportId: sport, weekday: 1, time: '25:00' })).statusCode, 400);
  assert.equal((await call(g.memberId, 'GET', '/api/calendar?from=2026-01-01&to=2026-12-31')).statusCode, 400);
  assert.equal((await app.inject({ url: '/api/calendar' })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/events' })).statusCode, 401);

  // Events belong to the home: either partner can change or remove one.
  const patch = (memberId: string, payload: object) =>
    app.inject({ method: 'PATCH', url: `/api/events/${event}`, headers: as(db, memberId), payload });
  assert.equal((await patch(e.memberId, { title: 'Dinner out', time: null, together: false })).statusCode, 200);
  assert.equal((await patch(other.memberId, { title: 'Hijacked' })).statusCode, 404);
  assert.equal((await patch(e.memberId, { date: 'someday' })).statusCode, 400);
  assert.deepEqual(
    (await json<EventList>(g.memberId, '/api/events')).events.map((ev) => [ev.title, ev.time, ev.together, ev.note]),
    [['Dinner out', null, false, 'At home']],
  );
  assert.equal((await call(e.memberId, 'DELETE', `/api/events/${event}`)).statusCode, 200);
  assert.equal((await call(g.memberId, 'DELETE', `/api/recurring/${recurring}`)).statusCode, 200);
  await app.close();
});
