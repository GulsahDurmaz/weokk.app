import type { HomeInput } from '@weok/shared';
import { eventsInput } from './dateNight.ts';
import { exerciseInput } from './exercise.ts';
import { shoppingInput } from './items.ts';
import { mealsInput } from './meals.ts';
import type { HomeScope } from './scope.ts';
import { zonedTime } from './time.ts';

/** Wall-clock time in a time zone, in the shape homeState wants (weekday 1 = Monday). */
export function localNow(timeZone: string, date = new Date()): HomeInput['now'] {
  const { weekday, minutes } = zonedTime(timeZone, date);
  return { weekday, minutes };
}

/**
 * Gathers what homeState needs for one home. A section is null ("no data at all", drawn
 * as an empty ring) while the home has never had any data for it.
 */
export function homeInput(scope: HomeScope, date = new Date()): HomeInput {
  const home = scope.get<{ timezone: string }>('SELECT timezone FROM homes WHERE id = :home_id');
  const now = localNow(home?.timezone ?? 'UTC', date);
  return {
    now,
    meals: mealsInput(scope, date),
    shopping: shoppingInput(scope, now),
    exercise: exerciseInput(scope, date),
    events: eventsInput(scope, date),
  };
}
