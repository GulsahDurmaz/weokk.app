export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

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
