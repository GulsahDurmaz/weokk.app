// Dates here are plain 'YYYY-MM-DD' strings in the home's time zone, as the server sends
// them. They are only ever compared, shifted by whole days and formatted, never converted
// through the phone's own time zone.

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WEEKDAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A weekly time is stored as 'D HH:MM' (D = ISO weekday, 1 = Monday). */
export function parseWeeklyTime(value: string | null): { weekday: number; time: string } {
  const [day, time] = (value ?? '').split(' ');
  return { weekday: Number(day) || 6, time: time ?? '10:00' };
}

/** '6 10:00' → 'Sat 10:00' */
export function formatWeeklyTime(value: string): string {
  const { weekday, time } = parseWeeklyTime(value);
  return `${WEEKDAYS[weekday - 1]} ${time}`;
}

const utc = (day: string) => new Date(`${day}T00:00:00Z`);

export function addDays(day: string, days: number): string {
  const date = utc(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to).getTime() - utc(from).getTime()) / 86_400_000);
}

/** ISO weekday of a date: 1 = Monday … 7 = Sunday. */
export function weekdayOf(day: string): number {
  return ((utc(day).getUTCDay() + 6) % 7) + 1;
}

export const dayOfMonth = (day: string) => Number(day.slice(8));

/** 'Sat 28 Nov' */
export function formatDate(day: string): string {
  return `${WEEKDAYS[weekdayOf(day) - 1]} ${dayOfMonth(day)} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
}

/** How far away a day is, the way the events page says it: Today, Tomorrow, Sat, 18 Dec. */
export function formatWhen(day: string, today: string): string {
  const days = daysBetween(today, day);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1 && days < 7) return WEEKDAYS[weekdayOf(day) - 1]!;
  return `${dayOfMonth(day)} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
}

/** A day with its year, for a date someone picked: "8 Jul 1993". */
export const fullDate = (day: string) => `${dayOfMonth(day)} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

/**
 * What a birthday row is called: "Your birthday" for the person looking at it, and for
 * anyone else in the home their initial, "E’s birthday".
 */
export function birthdayLabel(member: { id: string; initial: string }, myId: string): string {
  return member.id === myId ? 'Your birthday' : `${member.initial}’s birthday`;
}

/** A day without its year: "26 Nov". */
export const shortDate = (day: string) => `${dayOfMonth(day)} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

/** First and last day of the month a date is in, or of a month some months away from it. */
export function monthRange(day: string, monthsAway = 0): { from: string; to: string } {
  const first = utc(`${day.slice(0, 8)}01`);
  first.setUTCMonth(first.getUTCMonth() + monthsAway);
  const next = new Date(first);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { from: first.toISOString().slice(0, 10), to: addDays(next.toISOString().slice(0, 10), -1) };
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 'December 2026' */
export const monthName = (day: string) => `${MONTH_NAMES[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
