import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { SUNDAY } from '@weok/shared';
import type { ExerciseSummary, HomeInput, Sport, SportStat, StatsPeriod, Workout } from '@weok/shared';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import type { Publish } from './live.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Session } from './sessions.ts';
import { addDays, localDate, weekStartDate, zonedTime } from './time.ts';

const timeZone = (scope: HomeScope) =>
  scope.get<{ timezone: string }>('SELECT timezone FROM homes WHERE id = :home_id')?.timezone ?? 'UTC';

/**
 * The week the home screen's exercise circle is about, and how many of its days are
 * still available (today included). On Sunday it is already the coming week.
 */
export function trackedWeek(zone: string, date = new Date()): { weekStart: string; daysLeft: number } {
  const monday = weekStartDate(zone, date);
  const { weekday } = zonedTime(zone, date);
  return weekday === SUNDAY ? { weekStart: addDays(monday, 7), daysLeft: 7 } : { weekStart: monday, daysLeft: 8 - weekday };
}

/**
 * What the exercise page shows to one person: their own sports and workouts in full,
 * and of everyone else in the home only the counts.
 */
export function exerciseSummary(scope: HomeScope, memberId: string, now = new Date()): ExerciseSummary {
  const thisWeek = weekStartDate(timeZone(scope), now);
  const range = { last: addDays(thisWeek, -7), start: thisWeek, end: addDays(thisWeek, 7) };
  const members = scope.all<{ id: string; initial: string; target: number | null; thisWeek: number; lastWeek: number }>(
    `SELECT m.id, m.initial, m.weekly_target AS target,
            (SELECT count(*) FROM workouts w WHERE w.home_id = :home_id AND w.member_id = m.id
               AND w.state = 'done' AND w.date >= :start AND w.date < :end) AS thisWeek,
            (SELECT count(*) FROM workouts w WHERE w.home_id = :home_id AND w.member_id = m.id
               AND w.state = 'done' AND w.date >= :last AND w.date < :start) AS lastWeek
     FROM members m WHERE m.home_id = :home_id ORDER BY m.rowid`,
    range,
  );
  const me = members.find((member) => member.id === memberId);
  if (!me) throw new HttpError(401, 'Not signed in');
  return {
    me: {
      ...me,
      sports: scope.all<Sport>(
        'SELECT id, name FROM sports WHERE home_id = :home_id AND member_id = :member ORDER BY rowid',
        { member: memberId },
      ),
      workouts: scope.all<Workout>(
        `SELECT w.id, w.date, s.name AS sport
         FROM workouts w LEFT JOIN sports s ON s.id = w.sport_id
         WHERE w.home_id = :home_id AND w.member_id = :member AND w.state = 'done'
           AND w.date >= :start AND w.date < :end
         ORDER BY w.date, w.rowid`,
        { member: memberId, start: range.start, end: range.end },
      ),
    },
    others: members
      .filter((member) => member.id !== memberId)
      .map(({ id, initial, target, thisWeek: count }) => ({ id, initial, target, thisWeek: count })),
  };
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

/** Logs a workout done today with one of the person's own sports. No duration. */
export function logWorkout(scope: HomeScope, memberId: string, sportId: string, now = new Date()): string {
  const sport = scope.get('SELECT 1 FROM sports WHERE home_id = :home_id AND member_id = :member AND id = :id', {
    member: memberId,
    id: sportId,
  });
  if (!sport) throw new HttpError(404, 'No such sport');
  const id = randomUUID();
  scope.run(
    `INSERT INTO workouts (id, home_id, member_id, sport_id, date, state, source)
     VALUES (:id, :home_id, :member, :sport, :date, 'done', 'manual')`,
    { id, member: memberId, sport: sportId, date: localDate(timeZone(scope), now) },
  );
  return id;
}

/** Only the person who did the workout can remove it. */
export function deleteWorkout(scope: HomeScope, memberId: string, id: string): boolean {
  return (
    scope.run('DELETE FROM workouts WHERE home_id = :home_id AND member_id = :member AND id = :id', {
      member: memberId,
      id,
    }).changes === 1
  );
}

/** A person's own workouts by sport: this week, this month or this year. */
export function sportStats(scope: HomeScope, memberId: string, period: StatsPeriod, now = new Date()): SportStat[] {
  const zone = timeZone(scope);
  const today = localDate(zone, now);
  const from = { W: weekStartDate(zone, now), M: `${today.slice(0, 7)}-01`, Y: `${today.slice(0, 4)}-01-01` }[period];
  return scope.all<SportStat>(
    `SELECT coalesce(s.name, 'Other') AS name, count(*) AS count
     FROM workouts w LEFT JOIN sports s ON s.id = w.sport_id
     WHERE w.home_id = :home_id AND w.member_id = :member AND w.state = 'done' AND w.date >= :from AND w.date <= :today
     GROUP BY coalesce(s.name, 'Other')
     ORDER BY count DESC, name`,
    { member: memberId, from, today },
  );
}

/** The exercise part of the home screen input; null while nobody has a sport or a workout. */
export function exerciseInput(scope: HomeScope, date = new Date()): HomeInput['exercise'] {
  const any = scope.get<{ n: number }>(
    `SELECT (SELECT count(*) FROM sports WHERE home_id = :home_id)
          + (SELECT count(*) FROM workouts WHERE home_id = :home_id) AS n`,
  );
  if (!any || any.n === 0) return null;
  const { weekStart, daysLeft } = trackedWeek(timeZone(scope), date);
  const count = (state: string) =>
    `(SELECT count(*) FROM workouts w WHERE w.home_id = :home_id AND w.member_id = m.id
        AND w.state = '${state}' AND w.date >= :start AND w.date < :end)`;
  const members = scope.all<{ target: number; done: number; booked: number }>(
    `SELECT coalesce(m.weekly_target, 0) AS target, ${count('done')} AS done, ${count('booked')} AS booked
     FROM members m WHERE m.home_id = :home_id ORDER BY m.rowid`,
    { start: weekStart, end: addDays(weekStart, 7) },
  );
  return { daysLeft, members };
}

const idSchema = z.object({ id: z.string().min(1).max(64) });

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
    const { sportId } = z.object({ sportId: z.string().min(1).max(64) }).parse(req.body);
    const id = logWorkout(scope, session.memberId, sportId);
    // Others in the home learn that it happened, not which sport it was.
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
}
