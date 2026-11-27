// Date night: the heart section. One evening for the two of us per calendar month, read
// from the linked calendars. Nothing is added or edited here.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DATE_NIGHT_TITLE } from '@weok/shared';
import type { DateNight, DateNights, HomeInput, MonthState } from '@weok/shared';
import type { Db } from './db.ts';
import { timeZone } from './exercise.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Session } from './sessions.ts';
import { daysBetween, localDate } from './time.ts';

/** A date night is an event whose title contains "date night", whatever the case. */
export const isDateNight = (title: string) => title.toLowerCase().includes(DATE_NIGHT_TITLE);

/**
 * The date nights of a span of days, oldest first: events imported from a linked
 * calendar with "date night" in the title. (Filtered here rather than in SQL, whose
 * lower() only knows ASCII; the titles are few.)
 */
export function dateNightsBetween(scope: HomeScope, from: string, to: string): DateNight[] {
  return scope
    .all<DateNight>(
      `SELECT id, title, date, time FROM events
       WHERE home_id = :home_id AND source = 'calendar' AND date >= :from AND date <= :to
       ORDER BY date, time IS NULL, time, rowid`,
      { from, to },
    )
    .filter((event) => isDateNight(event.title));
}

/** Of a month's date nights the one to show: the next one coming, otherwise the last one that was. */
function shown(nights: DateNight[], today: string): DateNight | null {
  return nights.find((night) => night.date >= today) ?? nights.at(-1) ?? null;
}

/** Everything the date night page shows: this month's date night and the year in twelve circles. */
export function dateNights(scope: HomeScope, now = new Date()): DateNights {
  const home = scope.get<{ timezone: string; created: string }>('SELECT timezone, created_at AS created FROM homes WHERE id = :home_id')!;
  const today = localDate(home.timezone, now);
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const startedIn = localDate(home.timezone, new Date(home.created)).slice(0, 7);
  const all = dateNightsBetween(scope, `${year}-01-01`, `${year}-12-31`);
  const inMonth = (index: number) => all.filter((night) => Number(night.date.slice(5, 7)) === index);

  const mine = inMonth(month);
  const done = mine.some((night) => night.date < today);
  const months = Array.from({ length: 12 }, (_, index): MonthState => {
    const number = index + 1;
    const key = `${year}-${String(number).padStart(2, '0')}`;
    if (number > month) return 'future';
    if (number === month) return done ? 'done' : mine.length > 0 ? 'planned' : 'open';
    if (inMonth(number).length > 0) return 'done';
    // A month before the home used the app was not missed: there is nothing to say about it.
    return key < startedIn ? 'before' : 'missed';
  });
  return { today, year, month, night: shown(mine, today), done, months };
}

/**
 * The heart circle's part of the home screen input. Null (an empty ring) only while the
 * home has no linked calendar and has never had a date night: then there is nothing to
 * read one from yet.
 */
export function eventsInput(scope: HomeScope, date = new Date()): HomeInput['events'] {
  const today = localDate(timeZone(scope), date);
  const mine = dateNightsBetween(scope, `${today.slice(0, 7)}-01`, `${today.slice(0, 7)}-31`);
  if (mine.length === 0) {
    const linked = scope.get('SELECT 1 FROM calendar_links WHERE home_id = :home_id LIMIT 1');
    if (!linked && dateNightsBetween(scope, '0000-01-01', '9999-12-31').length === 0) return null;
  }
  const next = mine.find((night) => night.date >= today);
  return { done: mine.some((night) => night.date < today), daysToNext: next ? daysBetween(today, next.date) : null };
}

export function registerDateNightRoutes(app: FastifyInstance, db: Db, auth: (req: FastifyRequest) => Session): void {
  app.get('/api/date-nights', (req): DateNights => dateNights(homeScope(db, auth(req).homeId)));
}
