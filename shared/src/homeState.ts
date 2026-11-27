import {
  DATE_NIGHT_FAR_DAYS,
  DATE_NIGHT_SIZE_FAR,
  DATE_NIGHT_SIZE_NEAR,
  JUMP_BASE_LIFT,
  JUMP_LIFT_PER_EXTRA,
  MEALS_FULL_WEEK,
  MEALS_PLAN_BY_WEEKDAY,
  MEALS_PORTION_SHRINK,
  PRESSING_FROM_SIZE,
  SHOPPING_BURST_ITEMS,
  SHOPPING_FULL_ITEMS,
  SHOPPING_FULL_SIZE,
  SHOPPING_WARN_MINUTES,
} from './constants.ts';

export const SECTIONS = ['meals', 'shopping', 'exercise', 'events'] as const;
export type SectionId = (typeof SECTIONS)[number];

/**
 * empty    – the section has no data at all yet (day one): an empty ring
 * sinking  – needs attention: small, red, half below the line
 * normal   – resting on the line
 * pressing – big enough to press the line into a visible dip
 * jumping  – bouncing; `lift` is the jump height
 * done     – complete for its period (the date night has been): a grey empty ring at the
 *            default size, without a dip, like a circle with no data, but with a solid
 *            red icon inside. The one place red means "done"
 */
export type CircleState = 'empty' | 'sinking' | 'normal' | 'pressing' | 'jumping' | 'done';

export interface Circle {
  section: SectionId;
  /** 0–1. Reflects only this section's own data. */
  size: number;
  state: CircleState;
  /** Jump height in pixels; 0 unless jumping. */
  lift: number;
}

/**
 * Everything homeState needs, already reduced to numbers. A section that has no data
 * at all is `null`. The caller owns the clock and decides which week the numbers are for.
 */
export interface HomeInput {
  /** Local time in the home's time zone. weekday: 1 = Monday … 7 = Sunday. */
  now: { weekday: number; minutes: number };
  /**
   * The week being planned or eaten: the coming week from Saturday on. target: how many
   * meals make a full week in this home (MEALS_FULL_WEEK when it is not given).
   */
  meals: { chosen: number; portionsLeft: number; portionsTotal: number; target?: number } | null;
  /** minutesToShopping: time until the home's next shopping time, null if none is set. */
  shopping: { needed: number; minutesToShopping: number | null } | null;
  /**
   * One entry per person, for the tracked week (it switches to the coming week on Sunday
   * 00:00). daysLeft: days of that week still available for a workout, today included
   * (7 while the week has not started yet). pool: workouts of that week that nobody has
   * been given yet; they count for the home, not for a person.
   */
  exercise: {
    daysLeft: number;
    members: { target: number; done: number; booked: number }[];
    pool?: { done: number; booked: number };
  } | null;
  /**
   * Date night, for the current calendar month. done: one has already been (its date has
   * passed). daysToNext: days until the next one still to come this month (0 = tonight),
   * null if none is planned for the rest of the month.
   */
  events: { done: boolean; daysToNext: number | null } | null;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function settle(section: SectionId, size: number, sinking: boolean): Circle {
  if (sinking) return { section, size: clamp01(size), state: 'sinking', lift: 0 };
  const clamped = clamp01(size);
  return { section, size: clamped, state: clamped >= PRESSING_FROM_SIZE ? 'pressing' : 'normal', lift: 0 };
}

const empty = (section: SectionId): Circle => ({ section, size: 0, state: 'empty', lift: 0 });

function meals(input: HomeInput): Circle {
  const data = input.meals;
  if (!data) return empty('meals');
  const planning = input.now.weekday >= MEALS_PLAN_BY_WEEKDAY;
  // On the weekend the week must be fully planned; on a weekday there must be food left.
  const full = data.target ?? MEALS_FULL_WEEK;
  const sinking = planning ? data.chosen < full : data.portionsLeft <= 0;
  const portions = data.portionsTotal > 0 ? clamp01(data.portionsLeft / data.portionsTotal) : 1;
  const size = (data.chosen / full) * (1 - MEALS_PORTION_SHRINK * (1 - portions));
  return settle('meals', size, sinking);
}

function shopping(input: HomeInput): Circle {
  const data = input.shopping;
  if (!data) return empty('shopping');
  const soon = data.minutesToShopping !== null && data.minutesToShopping < SHOPPING_WARN_MINUTES;
  const size =
    data.needed <= SHOPPING_FULL_ITEMS
      ? (data.needed / SHOPPING_FULL_ITEMS) * SHOPPING_FULL_SIZE
      : SHOPPING_FULL_SIZE +
        ((data.needed - SHOPPING_FULL_ITEMS) / (SHOPPING_BURST_ITEMS - SHOPPING_FULL_ITEMS)) *
          (1 - SHOPPING_FULL_SIZE);
  return settle('shopping', size, soon && data.needed > 0);
}

function exercise(input: HomeInput): Circle {
  const data = input.exercise;
  if (!data) return empty('exercise');
  const target = data.members.reduce((sum, member) => sum + member.target, 0);
  if (target <= 0) return settle('exercise', 0, false);
  const planned =
    data.members.reduce((sum, member) => sum + member.done + member.booked, 0) + (data.pool ? data.pool.done + data.pool.booked : 0);

  if (data.members.every((member) => member.done >= member.target)) {
    const extra = data.members.reduce((sum, member) => sum + (member.done - member.target), 0);
    return { section: 'exercise', size: 1, state: 'jumping', lift: JUMP_BASE_LIFT + JUMP_LIFT_PER_EXTRA * extra };
  }
  // Jumping needs everyone to reach their own target, so the pool cannot cause it.
  // Red when nothing at all is planned or done for the week, or when the target can no
  // longer be reached at one workout a day: fewer days left than workouts still unplanned.
  // Otherwise the circle is black and grows with what is done and booked.
  const missing = target - planned;
  return settle('exercise', planned / target, planned === 0 || data.daysLeft < missing);
}

/**
 * The heart: one date night per calendar month.
 *  - one has been this month: `done` until the end of the month (a grey empty ring at
 *    the default size, no dip, a solid red heart inside);
 *  - one is planned for this month: black, resting, growing slightly as it comes closer;
 *  - neither: small, red, sinking. A new month starts again.
 */
function events(input: HomeInput): Circle {
  const data = input.events;
  if (!data) return empty('events');
  if (data.done) return { section: 'events', size: 1, state: 'done', lift: 0 };
  if (data.daysToNext === null) return settle('events', 0, true);
  const closeness = 1 - Math.min(data.daysToNext, DATE_NIGHT_FAR_DAYS) / DATE_NIGHT_FAR_DAYS;
  return settle('events', DATE_NIGHT_SIZE_FAR + (DATE_NIGHT_SIZE_NEAR - DATE_NIGHT_SIZE_FAR) * closeness, false);
}

/**
 * Computes the four home-screen circles. Pure: no I/O, no clock. Each circle looks only
 * at its own data. Order: meals, shopping, exercise, events.
 */
export function homeState(input: HomeInput): Circle[] {
  return [meals(input), shopping(input), exercise(input), events(input)];
}
