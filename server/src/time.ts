// Wall-clock time in a home's time zone. Weeks start on Monday; weekday 1 = Monday … 7 = Sunday.

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MINUTES_PER_WEEK = 7 * 24 * 60;

export interface ZonedTime {
  year: number;
  month: number; // 1–12
  day: number;
  weekday: number;
  minutes: number; // since local midnight
}

export function zonedTime(timeZone: string, date = new Date()): ZonedTime {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return {
    year: Number(part('year')),
    month: Number(part('month')),
    day: Number(part('day')),
    weekday: WEEKDAYS.indexOf(part('weekday')) + 1,
    minutes: Number(part('hour')) * 60 + Number(part('minute')),
  };
}

/** The instant at which the zone's clock shows local midnight of the given date. */
function zonedMidnight(timeZone: string, year: number, month: number, day: number): Date {
  const guess = Date.UTC(year, month - 1, day);
  const shown = zonedTime(timeZone, new Date(guess));
  const offset = Date.UTC(shown.year, shown.month - 1, shown.day, 0, shown.minutes) - guess;
  return new Date(guess - offset);
}

/** Monday 00:00 of the current week in the zone, as an instant. */
export function weekStart(timeZone: string, date = new Date()): Date {
  const now = zonedTime(timeZone, date);
  // Date.UTC normalises day numbers below 1 into the previous month.
  const monday = new Date(Date.UTC(now.year, now.month - 1, now.day - (now.weekday - 1)));
  return zonedMidnight(timeZone, monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate());
}

/**
 * Sunday 00:00 of the current shopping week in the zone, as an instant. The shopping week
 * turns with the Sunday reset: on a Sunday it started today, otherwise last Sunday.
 */
export function shoppingWeekStart(timeZone: string, date = new Date()): Date {
  const now = zonedTime(timeZone, date);
  const sunday = new Date(Date.UTC(now.year, now.month - 1, now.day - (now.weekday % 7)));
  return zonedMidnight(timeZone, sunday.getUTCFullYear(), sunday.getUTCMonth() + 1, sunday.getUTCDate());
}

/** A weekly time such as the shopping time: 'D HH:MM', D = ISO weekday. */
export const WEEKLY_TIME = /^([1-7]) ([01]\d|2[0-3]):([0-5]\d)$/;

/** 'D HH:MM' as its parts, or null if it is not a weekly time. */
export function parseWeekly(weeklyTime: string): { weekday: number; time: string } | null {
  const match = WEEKLY_TIME.exec(weeklyTime);
  return match ? { weekday: Number(match[1]), time: `${match[2]}:${match[3]}` } : null;
}

/** Minutes of wall-clock time from `now` until the next occurrence of a weekly time. */
export function minutesUntil(weeklyTime: string, now: { weekday: number; minutes: number }): number | null {
  const match = WEEKLY_TIME.exec(weeklyTime);
  if (!match) return null;
  const target = (Number(match[1]) - 1) * 24 * 60 + Number(match[2]) * 60 + Number(match[3]);
  const current = (now.weekday - 1) * 24 * 60 + now.minutes;
  return (target - current + MINUTES_PER_WEEK) % MINUTES_PER_WEEK;
}

/** Today's date in the zone, YYYY-MM-DD. */
export function localDate(timeZone: string, date = new Date()): string {
  const now = zonedTime(timeZone, date);
  return new Date(Date.UTC(now.year, now.month - 1, now.day)).toISOString().slice(0, 10);
}

/** A YYYY-MM-DD date some days later (or earlier). */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The Monday of the current week in the zone, YYYY-MM-DD. */
export function weekStartDate(timeZone: string, date = new Date()): string {
  return addDays(localDate(timeZone, date), 1 - zonedTime(timeZone, date).weekday);
}

/** Whole days from one YYYY-MM-DD date to another (negative if `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
