import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { CalendarData, EventItem } from '@weok/shared';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { DONE, timeZone, trackedWeek, weekProgress } from './exercise.ts';
import { listMeals } from './meals.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Session } from './sessions.ts';
import { addDays, daysBetween, localDate } from './time.ts';

/** The calendar answers for at most this many days at once. */
const MAX_RANGE_DAYS = 62;

const EVENT_COLUMNS = "id, title, date, time, note, together, source = 'calendar' AS fromCalendar";
type EventRow = Omit<EventItem, 'together' | 'fromCalendar'> & { together: number; fromCalendar: number };
const toEvent = (row: EventRow): EventItem => ({
  ...row,
  together: row.together === 1,
  fromCalendar: row.fromCalendar === 1,
});

/**
 * The events of a span of days, in order of time. "Not a workout" only means that: a
 * calendar event the home has put aside as a workout is still an event of the calendar,
 * so it is listed here like any other (and counted nowhere as a workout).
 */
function eventsBetween(scope: HomeScope, from: string, to: string, limit = 500): EventItem[] {
  const events = scope
    .all<EventRow>(
      `SELECT ${EVENT_COLUMNS} FROM events
       WHERE home_id = :home_id AND date >= :from AND date <= :to
       ORDER BY date, time IS NULL, time, rowid LIMIT :limit`,
      { from, to, limit },
    )
    .map(toEvent);
  const notWorkouts = scope
    .all<{ id: string; title: string; date: string; time: string | null }>(
      `SELECT id, coalesce(title, label) AS title, date, time FROM workouts
       WHERE home_id = :home_id AND ignored = 1 AND date >= :from AND date <= :to
       ORDER BY date, time IS NULL, time, rowid LIMIT :limit`,
      { from, to, limit },
    )
    .map((row): EventItem => ({ ...row, note: '', together: false, fromCalendar: true }));
  if (notWorkouts.length === 0) return events;
  // All-day entries last within a day, as in the queries above.
  const key = (event: EventItem) => `${event.date} ${event.time === null ? '1' : '0'} ${event.time ?? ''}`;
  return [...events, ...notWorkouts].sort((a, b) => key(a).localeCompare(key(b)));
}

/**
 * Everything the calendar shows for a range of days (by default the tracked week).
 * The calendar is shared: it includes every home member's booked and done workouts with
 * sport, day, time and initial, and everyone's repeating sports, because planning the
 * week together depends on seeing them.
 */
export function calendar(scope: HomeScope, range: { from?: string; to?: string } = {}, now = new Date()): CalendarData {
  const zone = timeZone(scope);
  const today = localDate(zone, now);
  const { weekStart } = trackedWeek(zone, now);
  const from = range.from ?? weekStart;
  const to = range.to ?? addDays(from, 6);
  if (to < from || daysBetween(from, to) > MAX_RANGE_DAYS) throw new HttpError(400, 'Range too long');

  const meals = listMeals(scope, now);
  const home = scope.get<{ shoppingTime: string | null; cookingTime: string | null }>(
    'SELECT shopping_time AS shoppingTime, cooking_time AS cookingTime FROM homes WHERE id = :home_id',
  );
  return {
    today,
    weekStart,
    from,
    to,
    events: eventsBetween(scope, from, to),
    workouts: scope
      .all<Omit<CalendarData['workouts'][number], 'done'> & { done: number }>(
        `SELECT w.id, w.member_id AS memberId, m.initial, w.date, w.time, w.label AS sport, coalesce(w.title, w.label) AS title, ${DONE} AS done
         FROM workouts w LEFT JOIN members m ON m.id = w.member_id
         WHERE w.home_id = :home_id AND w.ignored = 0 AND w.date >= :from AND w.date <= :to
         ORDER BY w.date, w.time IS NULL, w.time, w.rowid`,
        { today, from, to },
      )
      .map((workout) => ({ ...workout, done: workout.done === 1 })),
    recurring: scope.all<CalendarData['recurring'][number]>(
      `SELECT r.id, r.member_id AS memberId, m.initial, r.studio_id AS sportId, s.name AS sport, r.weekday, r.time
       FROM recurring_sports r JOIN members m ON m.id = r.member_id JOIN studios s ON s.id = r.studio_id
       WHERE r.home_id = :home_id
       ORDER BY r.weekday, r.time`,
    ),
    targets: weekProgress(scope, weekStart, today).map(({ memberId, initial, target, done, booked }) => ({
      memberId,
      initial,
      target,
      planned: done + booked,
    })),
    shoppingTime: home?.shoppingTime ?? null,
    cookingTime: home?.cookingTime ?? null,
    meals: meals.meals.map((meal) => meal.name),
  };
}

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)));

/** The calendar is read-only: events come from the linked calendars. */
export function registerEventRoutes(app: FastifyInstance, db: Db, auth: (req: FastifyRequest) => Session): void {
  app.get('/api/calendar', (req): CalendarData => {
    const session = auth(req);
    const range = z.object({ from: dateSchema.optional(), to: dateSchema.optional() }).parse(req.query);
    return calendar(homeScope(db, session.homeId), range);
  });
}
