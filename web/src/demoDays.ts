// The days offered by the demo's two "add by hand" sheets. Pure (plain YYYY-MM-DD dates in
// the home's zone, as everywhere in the web app), so it can be tested without a browser.
import { addDays, dayOfMonth, WEEKDAYS, weekdayOf } from './time.ts';

export interface DayChoice {
  date: string;
  label: string;
}

/**
 * The seven days of the week the home's exercise circle is about: this week, and on a
 * Sunday already the coming one (the server's `trackedWeek`). A workout added on one of
 * them moves the circle, which is the point of the demo.
 */
export function workoutDays(today: string): DayChoice[] {
  const weekday = weekdayOf(today);
  const monday = addDays(today, 1 - weekday + (weekday === 7 ? 7 : 0));
  return WEEKDAYS.map((label, index) => ({ date: addDays(monday, index), label }));
}

/** The day preselected in the "add a workout" sheet: today, or the Monday of the coming week. */
export function defaultWorkoutDay(today: string): string {
  return weekdayOf(today) === 7 ? addDays(today, 1) : today;
}

/**
 * The days offered for a date night: the Fridays and Saturdays left in this month, today
 * included (a date night counts for its calendar month). When fewer than two are left,
 * every remaining day of the month is offered instead, so there is always a choice.
 */
export function dateNightDays(today: string, limit = 6): DayChoice[] {
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const rest = Array.from({ length: lastDay - dayOfMonth(today) + 1 }, (_, index) => addDays(today, index));
  const weekend = rest.filter((date) => weekdayOf(date) === 5 || weekdayOf(date) === 6);
  return (weekend.length >= 2 ? weekend : rest).slice(0, limit).map((date) => ({ date, label: `${WEEKDAYS[weekdayOf(date) - 1]} ${dayOfMonth(date)}` }));
}
