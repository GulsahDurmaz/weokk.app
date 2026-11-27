import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { CalendarData, EventItem } from '@weok/shared';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { dateNightsBetween } from './dateNight.ts';
import { DONE, timeZone, trackedWeek, weekProgress } from './exercise.ts';
import { listMeals } from './meals.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Session } from './sessions.ts';
import { addDays, daysBetween, localDate } from './time.ts';

/** The calendar answers for at most this many days at once. */
const MAX_RANGE_DAYS = 62;

/** The date nights of a span of days, as the calendar's events. */
function eventsBetween(scope: HomeScope, from: string, to: string): EventItem[] {
  return dateNightsBetween(scope, from, to).map((night) => ({ ...night, note: '', together: true, fromCalendar: true }));
}

/** Every return of a day (a birthday, an anniversary) inside a span of days, with how many years it has been. */
export function yearly(day: string, from: string, to: string): { date: string; years: number }[] {
  const [year, monthDay] = [Number(day.slice(0, 4)), day.slice(5)];
  const found: { date: string; years: number }[] = [];
  for (let current = Number(from.slice(0, 4)); current <= Number(to.slice(0, 4)); current++) {
    const leap = (current % 4 === 0 && current % 100 !== 0) || current % 400 === 0;
    // Someone born on 29 February has their day on the 28th in other years.
    const date = `${current}-${monthDay === '02-29' && !leap ? '02-28' : monthDay}`;
    if (current > year && date >= from && date <= to) found.push({ date, years: current - year });
  }
  return found;
}

/** The home members' birthdays and the anniversary of the day the two met, inside a span of days. */
function occasionsBetween(scope: HomeScope, from: string, to: string): CalendarData['occasions'] {
  const birthdays = scope
    .all<{ initial: string; birthday: string }>('SELECT initial, birthday FROM members WHERE home_id = :home_id AND birthday IS NOT NULL ORDER BY rowid')
    .flatMap((member) => yearly(member.birthday, from, to).map((day) => ({ ...day, kind: 'birthday' as const, initial: member.initial })));
  const metOn = scope.get<{ day: string | null }>('SELECT met_on AS day FROM homes WHERE id = :home_id')?.day;
  const met = metOn ? yearly(metOn, from, to).map((day) => ({ ...day, kind: 'met' as const, initial: null })) : [];
  return [...birthdays, ...met].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Everything the calendar shows for a range of days (by default the tracked week): only
 * weokk's own things. Workouts (everyone's and the pool's, with their titles), repeating
 * sports, the shopping and cooking times with the week's meals, date nights, the home
 * members' birthdays and the anniversary of the day they met. Other events of the linked
 * calendar, and events the home called "not a workout", are not shown (nor stored).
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
    occasions: occasionsBetween(scope, from, to),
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
