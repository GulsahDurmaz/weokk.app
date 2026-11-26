import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { SUNDAY } from '@weok/shared';
import type { ExerciseSummary, HomeInput, RecurringSport, Sport, SportStat, StatsPeriod, Workout } from '@weok/shared';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import type { Publish } from './live.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Session } from './sessions.ts';
import { addDays, localDate, weekStartDate, zonedTime } from './time.ts';
import { recordActivity } from './updates.ts';

export const timeZone = (scope: HomeScope) =>
  scope.get<{ timezone: string }>('SELECT timezone FROM homes WHERE id = :home_id')?.timezone ?? 'UTC';

/**
 * A workout counts as done once it was logged as done, or once the day it was booked for
 * has passed. Booked means: still ahead, today included. Both need `:today`.
 */
export const DONE = "(w.state = 'done' OR w.date < :today)";
export const BOOKED = "(w.state = 'booked' AND w.date >= :today)";

/** How far a workout may be logged back or booked ahead, in days. */
const LOG_BACK_DAYS = 7;
const BOOK_AHEAD_DAYS = 60;

/**
 * The week the home screen's exercise circle and the calendar's target dots are about,
 * and how many of its days are still available (today included). On Sunday it is
 * already the coming week.
 */
export function trackedWeek(zone: string, date = new Date()): { weekStart: string; daysLeft: number } {
  const monday = weekStartDate(zone, date);
  const { weekday } = zonedTime(zone, date);
  return weekday === SUNDAY ? { weekStart: addDays(monday, 7), daysLeft: 7 } : { weekStart: monday, daysLeft: 8 - weekday };
}

/**
 * What the exercise page shows to one person: their own sports, repeating sports and
 * this week's workouts, and of everyone else in the home only the counts.
 */
export function exerciseSummary(scope: HomeScope, memberId: string, now = new Date()): ExerciseSummary {
  const zone = timeZone(scope);
  const today = localDate(zone, now);
  const thisWeek = weekStartDate(zone, now);
  const range = { today, last: addDays(thisWeek, -7), start: thisWeek, end: addDays(thisWeek, 7) };
  const members = scope.all<{ id: string; initial: string; target: number | null; thisWeek: number; lastWeek: number }>(
    `SELECT m.id, m.initial, m.weekly_target AS target,
            (SELECT count(*) FROM workouts w WHERE w.home_id = :home_id AND w.member_id = m.id
               AND ${DONE} AND w.date >= :start AND w.date < :end) AS thisWeek,
            (SELECT count(*) FROM workouts w WHERE w.home_id = :home_id AND w.member_id = m.id
               AND ${DONE} AND w.date >= :last AND w.date < :start) AS lastWeek
     FROM members m WHERE m.home_id = :home_id ORDER BY m.rowid`,
    range,
  );
  const me = members.find((member) => member.id === memberId);
  if (!me) throw new HttpError(401, 'Not signed in');
  return {
    today,
    me: {
      ...me,
      sports: scope.all<Sport>(
        'SELECT id, name FROM sports WHERE home_id = :home_id AND member_id = :member ORDER BY rowid',
        { member: memberId },
      ),
      recurring: scope.all<RecurringSport>(
        `SELECT r.id, r.sport_id AS sportId, s.name AS sport, r.weekday, r.time
         FROM recurring_sports r JOIN sports s ON s.id = r.sport_id
         WHERE r.home_id = :home_id AND r.member_id = :member
         ORDER BY r.weekday, r.time`,
        { member: memberId },
      ),
      workouts: scope
        .all<Omit<Workout, 'done'> & { done: number }>(
          `SELECT w.id, w.date, w.time, s.name AS sport, ${DONE} AS done
           FROM workouts w LEFT JOIN sports s ON s.id = w.sport_id
           WHERE w.home_id = :home_id AND w.member_id = :member AND w.date >= :start AND w.date < :end
           ORDER BY w.date, w.time, w.rowid`,
          { member: memberId, today, start: range.start, end: range.end },
        )
        .map((workout): Workout => ({ ...workout, done: workout.done === 1 })),
    },
    others: members
      .filter((member) => member.id !== memberId)
      .map(({ id, initial, target, thisWeek: count }) => ({ id, initial, target, thisWeek: count })),
  };
}

function ownSport(scope: HomeScope, memberId: string, sportId: string): void {
  const sport = scope.get('SELECT 1 FROM sports WHERE home_id = :home_id AND member_id = :member AND id = :id', {
    member: memberId,
    id: sportId,
  });
  if (!sport) throw new HttpError(404, 'No such sport');
}

/** A person's own sport. The same name twice returns the existing one. */
export function addSport(scope: HomeScope, memberId: string, name: string): string {
  const existing = scope.get<{ id: string }>(
    'SELECT id FROM sports WHERE home_id = :home_id AND member_id = :member AND lower(name) = lower(:name)',
    { member: memberId, name },
  );
  if (existing) return existing.id;
  const id = randomUUID();
  scope.run('INSERT INTO sports (id, home_id, member_id, name) VALUES (:id, :home_id, :member, :name)', {
    id,
    member: memberId,
    name,
  });
  return id;
}

/** Only its owner can delete a sport. Workouts already logged with it are kept. */
export function deleteSport(scope: HomeScope, memberId: string, id: string): boolean {
  return (
    scope.run('DELETE FROM sports WHERE home_id = :home_id AND member_id = :member AND id = :id', {
      member: memberId,
      id,
    }).changes === 1
  );
}

/**
 * Logs a workout with one of the person's own sports. No duration. Without a date it is
 * done today; a future date books it (optionally with a time); a recent past date logs
 * it after the fact.
 */
export function logWorkout(
  scope: HomeScope,
  memberId: string,
  sportId: string,
  now = new Date(),
  when: { date?: string; time?: string | null } = {},
): string {
  ownSport(scope, memberId, sportId);
  const today = localDate(timeZone(scope), now);
  const date = when.date ?? today;
  if (date < addDays(today, -LOG_BACK_DAYS) || date > addDays(today, BOOK_AHEAD_DAYS)) {
    throw new HttpError(400, 'That day is too far away');
  }
  const id = randomUUID();
  scope.run(
    `INSERT INTO workouts (id, home_id, member_id, sport_id, date, time, state, source)
     VALUES (:id, :home_id, :member, :sport, :date, :time, :state, 'manual')`,
    { id, member: memberId, sport: sportId, date, time: when.time ?? null, state: date > today ? 'booked' : 'done' },
  );
  return id;
}

/** Only the person whose workout it is can remove it. */
export function deleteWorkout(scope: HomeScope, memberId: string, id: string): boolean {
  return (
    scope.run('DELETE FROM workouts WHERE home_id = :home_id AND member_id = :member AND id = :id', {
      member: memberId,
      id,
    }).changes === 1
  );
}

/** "Every week I do this sport on this day": an expectation the calendar checks bookings against. */
export function addRecurring(
  scope: HomeScope,
  memberId: string,
  input: { sportId: string; weekday: number; time?: string | null },
): string {
  ownSport(scope, memberId, input.sportId);
  const id = randomUUID();
  scope.run(
    `INSERT INTO recurring_sports (id, home_id, member_id, sport_id, weekday, time)
     VALUES (:id, :home_id, :member, :sport, :weekday, :time)`,
    { id, member: memberId, sport: input.sportId, weekday: input.weekday, time: input.time ?? null },
  );
  return id;
}

export function deleteRecurring(scope: HomeScope, memberId: string, id: string): boolean {
  return (
    scope.run('DELETE FROM recurring_sports WHERE home_id = :home_id AND member_id = :member AND id = :id', {
      member: memberId,
      id,
    }).changes === 1
  );
}

/**
 * A person's own workouts by sport: this week, this month or this year. This breakdown
 * is private; it is never computed for anyone but the person asking.
 */
export function sportStats(scope: HomeScope, memberId: string, period: StatsPeriod, now = new Date()): SportStat[] {
  const zone = timeZone(scope);
  const today = localDate(zone, now);
  const from = { W: weekStartDate(zone, now), M: `${today.slice(0, 7)}-01`, Y: `${today.slice(0, 4)}-01-01` }[period];
  return scope.all<SportStat>(
    `SELECT s.id AS sportId, coalesce(s.name, 'Other') AS name, count(*) AS count
     FROM workouts w LEFT JOIN sports s ON s.id = w.sport_id
     WHERE w.home_id = :home_id AND w.member_id = :member AND ${DONE} AND w.date >= :from AND w.date <= :today
     GROUP BY s.id
     ORDER BY count DESC, name`,
    { member: memberId, from, today },
  );
}

/** Per person: target, done and booked in a week. Used by the home screen and the calendar. */
export function weekProgress(scope: HomeScope, weekStart: string, today: string) {
  const count = (which: string) =>
    `(SELECT count(*) FROM workouts w WHERE w.home_id = :home_id AND w.member_id = m.id
        AND ${which} AND w.date >= :start AND w.date < :end)`;
  return scope.all<{ memberId: string; initial: string; target: number; done: number; booked: number }>(
    `SELECT m.id AS memberId, m.initial, coalesce(m.weekly_target, 0) AS target,
            ${count(DONE)} AS done, ${count(BOOKED)} AS booked
     FROM members m WHERE m.home_id = :home_id ORDER BY m.rowid`,
    { today, start: weekStart, end: addDays(weekStart, 7) },
  );
}

/** The exercise part of the home screen input; null while nobody has a sport or a workout. */
export function exerciseInput(scope: HomeScope, date = new Date()): HomeInput['exercise'] {
  const any = scope.get<{ n: number }>(
    `SELECT (SELECT count(*) FROM sports WHERE home_id = :home_id)
          + (SELECT count(*) FROM workouts WHERE home_id = :home_id) AS n`,
  );
  if (!any || any.n === 0) return null;
  const zone = timeZone(scope);
  const { weekStart, daysLeft } = trackedWeek(zone, date);
  const members = weekProgress(scope, weekStart, localDate(zone, date)).map(({ target, done, booked }) => ({
    target,
    done,
    booked,
  }));
  return { daysLeft, members };
}

const idSchema = z.object({ id: z.string().min(1).max(64) });
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export function registerExerciseRoutes(
  app: FastifyInstance,
  db: Db,
  auth: (req: FastifyRequest) => Session,
  publish: Publish,
): void {
  const context = (req: FastifyRequest) => {
    const session = auth(req);
    return { session, scope: homeScope(db, session.homeId) };
  };

  app.get('/api/exercise', (req): ExerciseSummary => {
    const { session, scope } = context(req);
    return exerciseSummary(scope, session.memberId);
  });

  app.get('/api/exercise/stats', (req): { sports: SportStat[] } => {
    const { session, scope } = context(req);
    const { period } = z.object({ period: z.enum(['W', 'M', 'Y']) }).parse(req.query);
    return { sports: sportStats(scope, session.memberId, period) };
  });

  app.post('/api/sports', (req) => {
    const { session, scope } = context(req);
    const { name } = z.object({ name: z.string().trim().min(1).max(24) }).parse(req.body);
    const id = addSport(scope, session.memberId, name);
    publish(session.homeId, 'sport.created', id);
    return { id };
  });

  app.delete('/api/sports/:id', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    if (!deleteSport(scope, session.memberId, id)) throw new HttpError(404, 'No such sport');
    publish(session.homeId, 'sport.deleted', id);
    return { ok: true };
  });

  app.post('/api/workouts', (req) => {
    const { session, scope } = context(req);
    const { sportId, date, time } = z
      .object({ sportId: z.string().min(1).max(64), date: dateSchema.optional(), time: timeSchema.nullish() })
      .parse(req.body);
    const id = logWorkout(scope, session.memberId, sportId, new Date(), { date, time });
    const sport = scope.get<{ name: string }>('SELECT name FROM sports WHERE home_id = :home_id AND id = :sportId', { sportId })?.name ?? 'a workout';
    const booked = date !== undefined && date > localDate(timeZone(scope));
    const day = date ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${date}T00:00:00Z`).getUTCDay()] : '';
    recordActivity(scope, session.memberId, 'exercise', booked ? `Booked ${sport} · ${day}${time ? ` ${time}` : ''}` : `Did ${sport}`);
    publish(session.homeId, 'workout.created', id, { memberId: session.memberId });
    return { id };
  });

  app.delete('/api/workouts/:id', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    if (!deleteWorkout(scope, session.memberId, id)) throw new HttpError(404, 'No such workout');
    publish(session.homeId, 'workout.deleted', id, { memberId: session.memberId });
    return { ok: true };
  });

  app.post('/api/recurring', (req) => {
    const { session, scope } = context(req);
    const input = z
      .object({ sportId: z.string().min(1).max(64), weekday: z.number().int().min(1).max(7), time: timeSchema.nullish() })
      .parse(req.body);
    const id = addRecurring(scope, session.memberId, input);
    publish(session.homeId, 'recurring.created', id, { memberId: session.memberId });
    return { id };
  });

  app.delete('/api/recurring/:id', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    if (!deleteRecurring(scope, session.memberId, id)) throw new HttpError(404, 'No such repeating sport');
    publish(session.homeId, 'recurring.deleted', id, { memberId: session.memberId });
    return { ok: true };
  });
}
