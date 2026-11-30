import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { SUNDAY } from '@weok/shared';
import type { ExerciseSummary, HomeInput, RecurringSport, StatsPeriod, Workout } from '@weok/shared';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import type { Publish } from './live.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Session } from './sessions.ts';
import { listStudios, titleKey } from './studios.ts';
import { addDays, localDate, weekStartDate, zonedTime } from './time.ts';

export const timeZone = (scope: HomeScope) =>
  scope.get<{ timezone: string }>('SELECT timezone FROM homes WHERE id = :home_id')?.timezone ?? 'UTC';

/**
 * A workout is done on its day: today or earlier. Booked means a later day. Both need
 * `:today`. Workouts come from calendars, so there is nothing else to tell them apart by.
 */
export const DONE = '(w.date <= :today)';
export const BOOKED = '(w.date > :today)';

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

/** First day of the week, month or year a day is in, and of the one before it. */
export function periodStarts(period: StatsPeriod, zone: string, now: Date): { start: string; before: string } {
  const today = localDate(zone, now);
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  if (period === 'W') {
    const start = weekStartDate(zone, now);
    return { start, before: addDays(start, -7) };
  }
  if (period === 'Y') return { start: `${year}-01-01`, before: `${year - 1}-01-01` };
  const previous = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
  return { start: `${today.slice(0, 7)}-01`, before: `${previous}-01` };
}

/**
 * What the exercise page shows to one person, for this week, month or year: their own
 * repeating slots; the home's studios; for themselves and everyone else in the home the done
 * workouts of the period (each ball is the length of such a list); and the pool.
 *
 * A workout is in a person's list only if it is theirs (`member_id` is that person).
 * Pool workouts have no owner and are in nobody's list, whatever the period or view.
 */
export function exerciseSummary(scope: HomeScope, memberId: string, period: StatsPeriod = 'W', now = new Date()): ExerciseSummary {
  const zone = timeZone(scope);
  const today = localDate(zone, now);
  const { start, before } = periodStarts(period, zone, now);
  const list = (where: string, params: Record<string, unknown> = {}) =>
    scope
      .all<Omit<Workout, 'done' | 'fromCalendar'> & { done: number; fromCalendar: number }>(
        `SELECT w.id, w.date, w.time, w.label AS sport, w.studio_id AS studioId, coalesce(w.title, w.label) AS title, ${DONE} AS done,
                w.source = 'calendar' AS fromCalendar, w.member_id AS ownerId, m.initial AS owner
         FROM workouts w LEFT JOIN members m ON m.id = w.member_id
         WHERE w.home_id = :home_id AND w.ignored = 0 AND ${where}
         ORDER BY w.date, w.time IS NULL, w.time, w.rowid`,
        { today, ...params },
      )
      .map((workout): Workout => ({ ...workout, done: workout.done === 1, fromCalendar: workout.fromCalendar === 1 }));
  /** One person's done workouts from a day up to (not including) another, or up to today. */
  const done = (member: string, from: string, until?: string) =>
    list(`w.member_id = :member AND ${DONE} AND w.date >= :from${until ? ' AND w.date < :until' : ''}`, { member, from, ...(until ? { until } : {}) });

  const members = scope.all<{ id: string; initial: string; target: number | null }>(
    'SELECT id, initial, weekly_target AS target FROM members WHERE home_id = :home_id ORDER BY rowid',
  );
  const me = members.find((member) => member.id === memberId);
  if (!me) throw new HttpError(401, 'Not signed in');
  return {
    today,
    period,
    me: {
      ...me,
      recurring: scope.all<RecurringSport>(
        `SELECT r.id, r.studio_id AS sportId, s.name AS sport, r.weekday, r.time
         FROM recurring_sports r JOIN studios s ON s.id = r.studio_id
         WHERE r.home_id = :home_id AND r.member_id = :member
         ORDER BY r.weekday, r.time`,
        { member: memberId },
      ),
      now: done(memberId, start),
      before: done(memberId, before, start),
    },
    others: members.filter((member) => member.id !== memberId).map((member) => ({ ...member, now: done(member.id, start) })),
    studios: listStudios(scope),
    pool: list('w.member_id IS NULL'),
    ignored: scope.all<{ id: string; sport: string; count: number }>(
      `SELECT min(id) AS id, min(coalesce(title, label)) AS sport, count(*) AS count FROM workouts
       WHERE home_id = :home_id AND ignored = 1
       GROUP BY lower(coalesce(title, label)) ORDER BY max(date) DESC, sport`,
    ),
  };
}

/**
 * Gives pool workouts to a person where that is certain, and leaves the rest in the pool:
 *  - the home has said before whose this exact title is (`workout_titles`);
 *  - events with the same title at the same time, exactly one per person: one each.
 * Before that, pool workouts whose exact title the home has called "not a workout" are
 * put aside. Nothing here looks at the sport or merges events: two events are two workouts.
 * Returns whether anything changed.
 */
export function autoAssign(scope: HomeScope): boolean {
  const ignoredTitles = new Set(
    scope.all<{ title: string }>('SELECT title FROM ignored_titles WHERE home_id = :home_id').map((entry) => entry.title),
  );
  let changed = false;
  const rows = scope
    .all<{ id: string; member: string | null; title: string; date: string; time: string | null }>(
      `SELECT id, member_id AS member, title, date, time FROM workouts
       WHERE home_id = :home_id AND title IS NOT NULL AND ignored = 0
         AND date >= (SELECT min(date) FROM workouts WHERE home_id = :home_id AND member_id IS NULL AND ignored = 0)
       ORDER BY date, time, rowid`,
    )
    .map((row) => ({ ...row, title: titleKey(row.title) }))
    .filter((row) => {
      if (row.member !== null || !ignoredTitles.has(row.title)) return true;
      scope.run('UPDATE workouts SET ignored = 1 WHERE home_id = :home_id AND id = :id', { id: row.id });
      changed = true;
      return false;
    });
  if (rows.length === 0) return changed;
  const members = scope
    .all<{ id: string }>('SELECT id FROM members WHERE home_id = :home_id ORDER BY rowid')
    .map((member) => member.id);
  const learned = new Map(
    scope
      .all<{ title: string; member: string }>('SELECT title, member_id AS member FROM workout_titles WHERE home_id = :home_id')
      .map((entry) => [entry.title, entry.member]),
  );
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = JSON.stringify([row.title, row.date, row.time]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  const give = (id: string, member: string) => {
    scope.run('UPDATE workouts SET member_id = :member WHERE home_id = :home_id AND id = :id', { id, member });
    changed = true;
  };
  for (const group of groups.values()) {
    const open = group.filter((row) => row.member === null);
    if (open.length === 0) continue;
    if (group.length === 1) {
      const member = learned.get(open[0]!.title);
      if (member) give(open[0]!.id, member);
      continue;
    }
    // The same class booked for several people: one each, but only if it works out exactly.
    const taken = group.flatMap((row) => row.member ?? []);
    if (group.length !== members.length || new Set(taken).size !== taken.length) continue;
    const free = members.filter((member) => !taken.includes(member));
    open.forEach((row, index) => give(row.id, free[index]!));
  }
  return changed;
}

/**
 * Gives a calendar workout to a person (out of the pool, or away from someone else), or
 * with null puts it back into the pool. Anyone in the home may do this: the calendar is
 * shared. The home learns from it: other and future events with exactly this title go to
 * the same person. This is also how "not a workout" is taken back.
 * Returns false if there is no such workout.
 */
export function assignWorkout(scope: HomeScope, id: string, memberId: string | null, options: { learn?: boolean } = {}): boolean {
  const workout = scope.get<{ title: string | null }>(
    "SELECT title FROM workouts WHERE home_id = :home_id AND id = :id AND source = 'calendar'",
    { id },
  );
  if (!workout) return false;
  if (memberId !== null && !scope.get('SELECT 1 FROM members WHERE home_id = :home_id AND id = :member', { member: memberId })) {
    throw new HttpError(404, 'No such person');
  }
  scope.run('UPDATE workouts SET member_id = :member, ignored = 0 WHERE home_id = :home_id AND id = :id', { id, member: memberId });
  // A demo home does not learn from it: there every workout added by hand waits in the pool.
  if (workout.title === null || options.learn === false) return true;
  const title = titleKey(workout.title);
  // Saying whose it is, or putting it back into the pool, also says that it is a workout
  // after all: the others that were put aside with this title come back into the pool.
  scope.run('DELETE FROM ignored_titles WHERE home_id = :home_id AND title = :title', { title });
  for (const aside of scope.all<{ id: string; title: string }>('SELECT id, title FROM workouts WHERE home_id = :home_id AND ignored = 1 AND title IS NOT NULL')) {
    if (titleKey(aside.title) === title) scope.run('UPDATE workouts SET ignored = 0 WHERE home_id = :home_id AND id = :id', { id: aside.id });
  }
  if (memberId === null) {
    scope.run('DELETE FROM workout_titles WHERE home_id = :home_id AND title = :title', { title });
  } else {
    scope.run(
      `INSERT INTO workout_titles (home_id, title, member_id) VALUES (:home_id, :title, :member)
       ON CONFLICT (home_id, title) DO UPDATE SET member_id = excluded.member_id`,
      { title, member: memberId },
    );
    autoAssign(scope);
  }
  return true;
}

/**
 * "Not a workout": a calendar event taken for one by mistake. It leaves the pool (or its
 * owner) and is counted and shown nowhere; the row stays so that the calendar does not
 * bring it back. The home learns this too: other pool workouts and future events with
 * exactly this title (the whole title, ignoring case; never a part of it, never the
 * sport) are put aside as well. Returns false if there is no such workout.
 */
export function ignoreWorkout(scope: HomeScope, id: string, options: { learn?: boolean } = {}): boolean {
  const workout = scope.get<{ title: string | null }>(
    "SELECT title FROM workouts WHERE home_id = :home_id AND id = :id AND source = 'calendar'",
    { id },
  );
  if (!workout) return false;
  scope.run('UPDATE workouts SET member_id = NULL, ignored = 1 WHERE home_id = :home_id AND id = :id', { id });
  if (workout.title === null || options.learn === false) return true;
  const title = titleKey(workout.title);
  scope.run('DELETE FROM workout_titles WHERE home_id = :home_id AND title = :title', { title });
  scope.run('INSERT INTO ignored_titles (home_id, title) VALUES (:home_id, :title) ON CONFLICT DO NOTHING', { title });
  autoAssign(scope);
  return true;
}

/** "Every week I go to this studio on this day": an expectation the calendar checks bookings against. */
export function addRecurring(
  scope: HomeScope,
  memberId: string,
  input: { sportId: string; weekday: number; time?: string | null },
): string {
  if (!scope.get('SELECT 1 FROM studios WHERE home_id = :home_id AND id = :id', { id: input.sportId })) throw new HttpError(404, 'No such studio');
  const id = randomUUID();
  scope.run(
    `INSERT INTO recurring_sports (id, home_id, member_id, studio_id, weekday, time)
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

/** The pool's workouts in a week: they count for the home's circle, not for a person. */
export function poolProgress(scope: HomeScope, weekStart: string, today: string): { done: number; booked: number } {
  return scope.get<{ done: number; booked: number }>(
    `SELECT coalesce(sum(${DONE}), 0) AS done, coalesce(sum(${BOOKED}), 0) AS booked FROM workouts w
     WHERE w.home_id = :home_id AND w.member_id IS NULL AND w.ignored = 0 AND w.date >= :start AND w.date < :end`,
    { today, start: weekStart, end: addDays(weekStart, 7) },
  )!;
}

/** The exercise part of the home screen input; null while the home has no studio and no workout. */
export function exerciseInput(scope: HomeScope, date = new Date()): HomeInput['exercise'] {
  const any = scope.get<{ n: number }>(
    `SELECT (SELECT count(*) FROM studios WHERE home_id = :home_id)
          + (SELECT count(*) FROM workouts WHERE home_id = :home_id AND ignored = 0) AS n`,
  );
  if (!any || any.n === 0) return null;
  const zone = timeZone(scope);
  const { weekStart, daysLeft } = trackedWeek(zone, date);
  const today = localDate(zone, date);
  const members = weekProgress(scope, weekStart, today).map(({ target, done, booked }) => ({ target, done, booked }));
  return { daysLeft, members, pool: poolProgress(scope, weekStart, today) };
}

const idSchema = z.object({ id: z.string().min(1).max(64) });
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
    const { period } = z.object({ period: z.enum(['W', 'M', 'Y']).default('W') }).parse(req.query);
    return exerciseSummary(scope, session.memberId, period);
  });

  // Workouts are never created or removed here: they come from the calendars. The one
  // thing people decide is whose a workout is.
  app.post('/api/workouts/:id/assign', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    const { memberId } = z.object({ memberId: z.string().min(1).max(64).nullable() }).parse(req.body);
    if (!db.transaction(() => assignWorkout(scope, id, memberId, { learn: !session.demo }))()) throw new HttpError(404, 'No such workout');
    publish(session.homeId, 'workout.assigned', id, { memberId });
    return { ok: true };
  });

  // "Not a workout": the event was taken for one by mistake.
  app.post('/api/workouts/:id/ignore', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    if (!db.transaction(() => ignoreWorkout(scope, id, { learn: !session.demo }))()) throw new HttpError(404, 'No such workout');
    publish(session.homeId, 'workout.assigned', id, { memberId: null, ignored: true });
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
