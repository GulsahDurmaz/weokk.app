import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homeState } from '@weok/shared';
import type { CalendarData, DateNights, ExerciseSummary, Me } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { dateNights, eventsInput, isDateNight } from '../src/dateNight.ts';
import { calendar, yearly } from '../src/events.ts';
import { addRecurring, deleteRecurring, exerciseInput, exerciseSummary } from '../src/exercise.ts';
import { ensureStudio } from '../src/studios.ts';
import { homeInput } from '../src/home.ts';
import { homeScope } from '../src/scope.ts';
import { as, event, freshDb, join, newHome, ORIGIN, workout } from './helpers.ts';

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

test('date night: one a month, read from the calendars by its title; the heart follows it', () => {
  const { db, g, scope } = couple();
  const heart = (date: Date) => homeState(homeInput(scope, date))[3]!;
  const page = (date: Date) => dateNights(scope, date);
  const at = (iso: string) => new Date(iso);
  assert.deepEqual(['Date night', 'DATE NIGHT – Lucia', 'Our date night 🍷', 'Dinner', 'Date', 'Night shift'].map(isDateNight), [true, true, true, false, false, false]);

  // No calendar and never a date night: nothing to read one from, so an empty ring.
  assert.equal(eventsInput(scope, MONDAY), null);
  assert.equal(heart(MONDAY).state, 'empty');
  // With a calendar linked the goal applies. Other events are not date nights.
  db.prepare("INSERT INTO calendar_links (id, home_id, kind, url_encrypted) VALUES ('us', ?, 'us', 'x')").run(g.homeId);
  event(db, g.homeId, 'Mia’s birthday', '2026-12-04');
  event(db, g.homeId, 'Lisbon', '2026-12-18');
  event(db, g.homeId, 'Date night', '2026-12-11', '20:00', 'manual'); // added in the app long ago: not from a calendar
  assert.deepEqual(eventsInput(scope, MONDAY), { done: false, daysToNext: null }); // Monday 30 November
  assert.equal(heart(MONDAY).state, 'sinking');
  assert.equal(page(MONDAY).night, null);

  // December: one is planned for Saturday the 19th.
  const lucia = event(db, g.homeId, 'Date Night – Restaurant Lucia', '2026-12-19', '20:00');
  assert.deepEqual(eventsInput(scope, MONDAY), { done: false, daysToNext: null }); // still November, where there is none
  assert.deepEqual(eventsInput(scope, at('2026-12-02T09:00:00Z')), { done: false, daysToNext: 17 });
  assert.equal(heart(at('2026-12-02T09:00:00Z')).state, 'normal');
  // Black, and growing slightly as the evening comes closer; tonight it is still to come.
  assert.ok(heart(at('2026-12-18T09:00:00Z')).size > heart(at('2026-12-02T09:00:00Z')).size);
  assert.deepEqual(eventsInput(scope, at('2026-12-19T09:00:00Z')), { done: false, daysToNext: 0 });
  assert.equal(heart(at('2026-12-19T09:00:00Z')).state, 'normal');
  // The day after, it has been: "done" (an empty ring with a solid red heart) for the rest of the month.
  assert.deepEqual(eventsInput(scope, at('2026-12-20T09:00:00Z')), { done: true, daysToNext: null });
  assert.deepEqual([heart(at('2026-12-20T09:00:00Z')).state, heart(at('2026-12-31T09:00:00Z')).state], ['done', 'done']);
  // A new month starts again.
  assert.deepEqual(eventsInput(scope, at('2027-01-02T09:00:00Z')), { done: false, daysToNext: null });
  assert.equal(heart(at('2027-01-02T09:00:00Z')).state, 'sinking');

  // The page: this month's date night with its full title, and the year in twelve circles.
  db.prepare("UPDATE homes SET created_at = '2026-03-10T10:00:00.000Z' WHERE id = ?").run(g.homeId);
  event(db, g.homeId, 'date night at home', '2026-05-02');
  event(db, g.homeId, 'Date night', '2026-11-07', '19:00');
  const planned = page(at('2026-12-02T09:00:00Z'));
  assert.deepEqual([planned.today, planned.year, planned.month, planned.done], ['2026-12-02', 2026, 12, false]);
  assert.deepEqual(planned.night, { id: lucia, title: 'Date Night – Restaurant Lucia', date: '2026-12-19', time: '20:00' });
  assert.deepEqual(planned.months, [
    'before', 'before', // the home did not exist yet
    'missed', 'missed', 'done', 'missed', 'missed', 'missed', 'missed', 'missed', 'done',
    'planned',
  ]);
  assert.deepEqual([page(at('2026-12-20T09:00:00Z')).months[11], page(at('2026-12-20T09:00:00Z')).night?.id], ['done', lucia]);
  // Seen from October: November and December are still ahead, October has none yet.
  assert.deepEqual(page(at('2026-10-15T09:00:00Z')).months.slice(8), ['missed', 'open', 'future', 'future']);
  // Two in one month: the next one coming is shown; once one has been, the month is done.
  const second = event(db, g.homeId, 'Date night: cinema', '2026-12-27', '18:00');
  assert.equal(page(at('2026-12-02T09:00:00Z')).night?.id, lucia);
  assert.deepEqual([page(at('2026-12-22T09:00:00Z')).night?.id, page(at('2026-12-22T09:00:00Z')).done], [second, true]);
  assert.deepEqual(eventsInput(scope, at('2026-12-22T09:00:00Z')), { done: true, daysToNext: 5 });
  // Nothing from another home.
  const other = homeScope(db, newHome(db, 'X').homeId);
  assert.deepEqual([dateNights(other, at('2026-12-02T09:00:00Z')).night, eventsInput(other, at('2026-12-02T09:00:00Z'))], [null, null]);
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

test('the calendar shows weokk\'s own things: workouts, date nights, birthdays, the anniversary; nothing else', () => {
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
  event(db, g.homeId, 'Date night – Lucia', '2026-12-05', '19:00');
  event(db, g.homeId, 'Date night at home', '2026-12-08');
  // Other things in the linked calendar are not weokk's: they are not shown.
  event(db, g.homeId, 'Housewarming', '2026-12-05', '15:00');
  event(db, g.homeId, 'Dentist', '2026-12-02', '09:00');
  event(db, g.homeId, 'Date night', '2026-12-03', '20:00', 'manual'); // added by hand long ago: not from the calendar
  const ignored = workout(db, g.homeId, null, 'Brunch', '2026-12-01', '11:00');
  db.prepare('UPDATE workouts SET ignored = 1 WHERE id = ?').run(ignored); // "not a workout": not shown either
  db.prepare("UPDATE members SET birthday = '1993-12-03' WHERE id = ?").run(g.memberId);
  db.prepare("UPDATE members SET birthday = '1991-03-14' WHERE id = ?").run(e.memberId);
  db.prepare("UPDATE homes SET met_on = '2020-12-06' WHERE id = ?").run(g.homeId);

  const week = calendar(scope, {}, WEDNESDAY);
  assert.deepEqual([week.today, week.weekStart, week.from, week.to], ['2026-12-02', '2026-11-30', '2026-11-30', '2026-12-06']);
  assert.deepEqual(week.events.map((event) => [event.title, event.date, event.time]), [['Date night – Lucia', '2026-12-05', '19:00']]);
  // Yearly days: a birthday of someone in the home, and the anniversary of the day they met.
  assert.deepEqual(week.occasions, [
    { date: '2026-12-03', kind: 'birthday', initial: 'G', years: 33 },
    { date: '2026-12-06', kind: 'met', initial: null, years: 6 },
  ]);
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
  assert.deepEqual(sunday.events.map((event) => event.title), ['Date night at home']);
  assert.deepEqual(sunday.occasions, []);
  // E's birthday is in March, every year; not in the year of birth itself.
  assert.deepEqual(calendar(scope, { from: '2027-03-01', to: '2027-03-31' }, WEDNESDAY).occasions, [{ date: '2027-03-14', kind: 'birthday', initial: 'E', years: 36 }]);
  assert.deepEqual(yearly('2020-12-06', '2020-12-01', '2020-12-31'), []);
  assert.deepEqual(yearly('2020-12-06', '2026-11-20', '2028-01-10').map((day) => [day.date, day.years]), [['2026-12-06', 6], ['2027-12-06', 7]]);
  // Born on 29 February: the 28th in other years, the 29th in leap years.
  assert.deepEqual(yearly('1992-02-29', '2027-02-01', '2028-03-01').map((day) => day.date), ['2027-02-28', '2028-02-29']);

  // Any range, for the month view; but not an endless one.
  const month = calendar(scope, { from: '2026-12-01', to: '2026-12-31' }, WEDNESDAY);
  assert.deepEqual(month.events.map((event) => event.title), ['Date night – Lucia', 'Date night at home']);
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
  const today = (await json<ExerciseSummary>(g.memberId, '/api/exercise')).today;
  event(db, g.homeId, 'Date night out', tomorrow, '20:00');
  event(db, g.homeId, 'Dentist', tomorrow, '09:00');
  event(db, g.homeId, 'Date Night at home', today, '19:30');
  const range = `?from=${tomorrow}&to=${tomorrow}`;

  // The partner sees the booking with its sport in the calendar, and the repeating sport.
  const shared = await json<CalendarData>(e.memberId, `/api/calendar${range}`);
  assert.deepEqual(shared.workouts.map((w) => [w.initial, w.sport, w.time, w.done]), [['G', 'Yoga', '18:30', false]]);
  assert.deepEqual(shared.recurring.map((r) => [r.initial, r.sport]), [['G', 'Yoga']]);
  assert.deepEqual(shared.events.map((ev) => [ev.title, ev.together]), [['Date night out', true]]); // the dentist is not weokk's
  // The date night page: both see tonight's, read-only.
  const nights = await json<DateNights>(e.memberId, '/api/date-nights');
  assert.deepEqual([nights.night?.title, nights.night?.time, nights.done, nights.months[nights.month - 1]], ['Date Night at home', '19:30', false, 'planned']);
  // But G's repeating slot is not handed to the partner as theirs.
  const partner = await json<ExerciseSummary>(e.memberId, '/api/exercise');
  assert.deepEqual([partner.me.recurring, partner.me.now], [[], []]);
  // And the partner still cannot change G's things.
  assert.equal((await call(e.memberId, 'DELETE', `/api/recurring/${recurring}`)).statusCode, 404);
  assert.equal((await call(e.memberId, 'POST', '/api/recurring', { sportId: elsewhere, weekday: 1 })).statusCode, 404); // another home's studio

  // Another home sees none of it.
  const outside = await json<CalendarData>(other.memberId, `/api/calendar${range}`);
  assert.deepEqual([outside.workouts, outside.recurring, outside.events], [[], [], []]);
  assert.equal((await json<DateNights>(other.memberId, '/api/date-nights')).night, null);

  // Validation and auth.
  assert.equal((await call(g.memberId, 'POST', '/api/recurring', { sportId: sport, weekday: 1, time: '25:00' })).statusCode, 400);
  assert.equal((await call(g.memberId, 'GET', '/api/calendar?from=2026-01-01&to=2026-12-31')).statusCode, 400);
  assert.equal((await app.inject({ url: '/api/calendar' })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/date-nights' })).statusCode, 401);

  // Nothing is added, changed or removed in the app: events come from the calendars.
  assert.equal((await call(g.memberId, 'POST', '/api/events', { title: 'Dinner', date: tomorrow })).statusCode, 404);
  assert.equal((await call(g.memberId, 'GET', '/api/events')).statusCode, 404);
  assert.equal((await call(g.memberId, 'DELETE', '/api/events/anything')).statusCode, 404);
  assert.equal((await call(g.memberId, 'DELETE', `/api/recurring/${recurring}`)).statusCode, 200);
  await app.close();
});

test('birthdays: either person can set either one, for Weeks of my life; nobody from another home can', async () => {
  const { db, g, e } = couple();
  const other = newHome(db, 'X');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const patch = (memberId: string, id: string, payload: object) =>
    app.inject({ method: 'PATCH', url: `/api/members/${id}`, headers: as(db, memberId), payload });
  const me = async (memberId: string) => (await app.inject({ url: '/api/me', headers: as(db, memberId) })).json<Me>();

  // G sets the partner's birthday from the date night settings: it is E's own birthday.
  assert.equal((await patch(g.memberId, e.memberId, { birthday: '1991-03-14' })).statusCode, 200);
  assert.equal((await me(e.memberId)).member.birthday, '1991-03-14');
  assert.deepEqual((await me(g.memberId)).members.map((member) => [member.initial, member.birthday]), [['G', '1990-01-01'], ['E', '1991-03-14']]);
  // And E can set G's, or their own, the same way.
  assert.equal((await patch(e.memberId, g.memberId, { birthday: '1993-07-08' })).statusCode, 200);
  assert.equal((await me(g.memberId)).member.birthday, '1993-07-08');
  // Only the birthday, only a real date, and only inside the home.
  assert.equal((await patch(g.memberId, e.memberId, { birthday: 'someday' })).statusCode, 400);
  assert.equal((await patch(g.memberId, e.memberId, { weeklyTarget: 7 })).statusCode, 400);
  assert.equal((await patch(other.memberId, e.memberId, { birthday: '2000-01-01' })).statusCode, 404);
  assert.equal((await patch(g.memberId, other.memberId, { birthday: '2000-01-01' })).statusCode, 404);
  assert.equal((await me(e.memberId)).member.birthday, '1991-03-14');
  assert.equal((await app.inject({ method: 'PATCH', url: `/api/members/${e.memberId}`, payload: { birthday: '2000-01-01' } })).statusCode, 401);
  await app.close();
});
