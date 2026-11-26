import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { EVENTS_HORIZON_DAYS } from '@weok/shared';
import type { CalendarData, EventItem, EventList, HomeInput } from '@weok/shared';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { BOOKED, DONE, timeZone, trackedWeek, weekProgress } from './exercise.ts';
import type { Publish } from './live.ts';
import { listMeals } from './meals.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Session } from './sessions.ts';
import { addDays, daysBetween, localDate } from './time.ts';
import { recordActivity } from './updates.ts';

/** How many upcoming events the events page gets. */
const UPCOMING = 12;
/** The calendar answers for at most this many days at once. */
const MAX_RANGE_DAYS = 62;

const EVENT_COLUMNS = "id, title, date, time, note, together, source = 'calendar' AS fromCalendar";
type EventRow = Omit<EventItem, 'together' | 'fromCalendar'> & { together: number; fromCalendar: number };
const toEvent = (row: EventRow): EventItem => ({
  ...row,
  together: row.together === 1,
  fromCalendar: row.fromCalendar === 1,
});

function eventsBetween(scope: HomeScope, from: string, to: string, limit = 500): EventItem[] {
  return scope
    .all<EventRow>(
      `SELECT ${EVENT_COLUMNS} FROM events
       WHERE home_id = :home_id AND date >= :from AND date <= :to
       ORDER BY date, time IS NULL, time, rowid LIMIT :limit`,
      { from, to, limit },
    )
    .map(toEvent);
}

/** Days until the next thing planned together (0 = today), or null if there is none ahead. */
function daysToNextTogether(scope: HomeScope, today: string): number | null {
  const next = scope.get<{ date: string }>(
    'SELECT min(date) AS date FROM events WHERE home_id = :home_id AND together = 1 AND date >= :today',
    { today },
  );
  return next?.date ? daysBetween(today, next.date) : null;
}

/** The events page: what is coming up, and whether there is time for two within 14 days. */
export function listEvents(scope: HomeScope, now = new Date()): EventList {
  const today = localDate(timeZone(scope), now);
  const days = daysToNextTogether(scope, today);
  return {
    today,
    events: eventsBetween(scope, today, '9999-12-31', UPCOMING),
    togetherSoon: days !== null && days <= EVENTS_HORIZON_DAYS,
  };
}

export function addEvent(
  scope: HomeScope,
  memberId: string,
  input: { title: string; date: string; time?: string | null; note?: string; together?: boolean },
): string {
  const id = randomUUID();
  scope.run(
    `INSERT INTO events (id, home_id, title, date, time, note, together, created_by)
     VALUES (:id, :home_id, :title, :date, :time, :note, :together, :member)`,
    {
      id,
      title: input.title,
      date: input.date,
      time: input.time ?? null,
      note: input.note ?? '',
      together: input.together ? 1 : 0,
      member: memberId,
    },
  );
  return id;
}

/** Changes an event. Returns false if it does not exist in this home. */
export function updateEvent(
  scope: HomeScope,
  id: string,
  changes: { title?: string; date?: string; time?: string | null; note?: string; together?: boolean },
): boolean {
  const columns = {
    title: changes.title,
    date: changes.date,
    time: changes.time,
    note: changes.note,
    together: changes.together === undefined ? undefined : Number(changes.together),
  };
  let found = scope.get('SELECT 1 FROM events WHERE home_id = :home_id AND id = :id', { id }) !== undefined;
  for (const [column, value] of Object.entries(columns)) {
    if (value === undefined || !found) continue;
    found = scope.run(`UPDATE events SET ${column} = :value WHERE home_id = :home_id AND id = :id`, { id, value }).changes === 1;
  }
  return found;
}

export function deleteEvent(scope: HomeScope, id: string): boolean {
  return scope.run('DELETE FROM events WHERE home_id = :home_id AND id = :id', { id }).changes === 1;
}

/** The events part of the home screen input; null while the home has never had an event. */
export function eventsInput(scope: HomeScope, date = new Date()): HomeInput['events'] {
  const any = scope.get<{ n: number }>('SELECT count(*) AS n FROM events WHERE home_id = :home_id');
  if (!any || any.n === 0) return null;
  return { daysToNextTogether: daysToNextTogether(scope, localDate(timeZone(scope), date)) };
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
        `SELECT w.id, w.member_id AS memberId, m.initial, w.date, w.time, s.name AS sport, s.id AS sportId, ${DONE} AS done
         FROM workouts w JOIN members m ON m.id = w.member_id LEFT JOIN sports s ON s.id = w.sport_id
         WHERE w.home_id = :home_id AND w.date >= :from AND w.date <= :to AND (${DONE} OR ${BOOKED})
         ORDER BY w.date, w.time IS NULL, w.time, w.rowid`,
        { today, from, to },
      )
      .map((workout) => ({ ...workout, done: workout.done === 1 })),
    recurring: scope.all<CalendarData['recurring'][number]>(
      `SELECT r.id, r.member_id AS memberId, m.initial, r.sport_id AS sportId, s.name AS sport, r.weekday, r.time
       FROM recurring_sports r JOIN members m ON m.id = r.member_id JOIN sports s ON s.id = r.sport_id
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
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export function registerEventRoutes(
  app: FastifyInstance,
  db: Db,
  auth: (req: FastifyRequest) => Session,
  publish: Publish,
): void {
  const eventSchema = z.object({
    title: z.string().trim().min(1).max(60),
    date: dateSchema,
    time: timeSchema.nullish(),
    note: z.string().trim().max(500).optional(),
    together: z.boolean().optional(),
  });

  app.get('/api/events', (req): EventList => listEvents(homeScope(db, auth(req).homeId)));

  app.patch('/api/events/:id', (req) => {
    const session = auth(req);
    const { id } = z.object({ id: z.string().min(1).max(64) }).parse(req.params);
    const changes = eventSchema.partial().parse(req.body);
    if (!updateEvent(homeScope(db, session.homeId), id, changes)) throw new HttpError(404, 'No such event');
    publish(session.homeId, 'event.updated', id, changes);
    return { ok: true };
  });

  app.post('/api/events', (req) => {
    const session = auth(req);
    const input = eventSchema.parse(req.body);
    const scope = homeScope(db, session.homeId);
    const id = addEvent(scope, session.memberId, input);
    recordActivity(scope, session.memberId, 'events', `Added ${input.title}`);
    publish(session.homeId, 'event.created', id, input);
    return { id };
  });

  app.delete('/api/events/:id', (req) => {
    const session = auth(req);
    const { id } = z.object({ id: z.string().min(1).max(64) }).parse(req.params);
    if (!deleteEvent(homeScope(db, session.homeId), id)) throw new HttpError(404, 'No such event');
    publish(session.homeId, 'event.deleted', id);
    return { ok: true };
  });

  app.get('/api/calendar', (req): CalendarData => {
    const session = auth(req);
    const range = z.object({ from: dateSchema.optional(), to: dateSchema.optional() }).parse(req.query);
    return calendar(homeScope(db, session.homeId), range);
  });
}
