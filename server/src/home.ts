import type { HomeInput } from '@weok/shared';
import type { HomeScope } from './scope.ts';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Wall-clock time in a time zone, in the shape homeState wants (weekday 1 = Monday). */
export function localNow(timeZone: string, date = new Date()): HomeInput['now'] {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return {
    weekday: WEEKDAYS.indexOf(part('weekday')) + 1,
    minutes: Number(part('hour')) * 60 + Number(part('minute')),
  };
}

/**
 * Gathers what homeState needs for one home. Each section is null ("no data at all",
 * drawn as an empty ring) until its milestone adds the tables: shopping (4), meals (5),
 * exercise (6), events (7). Each of them fills in its own field here.
 */
export function homeInput(scope: HomeScope, date = new Date()): HomeInput {
  const home = scope.get<{ timezone: string }>('SELECT timezone FROM homes WHERE id = :home_id');
  return {
    now: localNow(home?.timezone ?? 'UTC', date),
    meals: null,
    shopping: null,
    exercise: null,
    events: null,
  };
}
