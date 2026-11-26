// Builds the VTIMEZONE block for an IANA time zone, so our feed can give its times with a
// TZID. There is no time zone database to read rules from, so the rules are observed: the
// zone's UTC offset is sampled through one year (with Intl) and each change of offset is
// written as a yearly rule ("last Sunday of March at 02:00").
import { zonedTime } from './time.ts';

const HOUR = 3_600_000;
const BYDAY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const pad = (value: number, length = 2) => String(value).padStart(length, '0');

/** Minutes the zone is ahead of UTC at an instant. */
function offsetAt(zone: string, instant: number): number {
  const local = zonedTime(zone, new Date(instant));
  const asUtc = Date.UTC(local.year, local.month - 1, local.day, 0, local.minutes);
  return Math.round((asUtc - Math.floor(instant / 60_000) * 60_000) / 60_000);
}

/** +0100, -0530 */
function formatOffset(minutes: number): string {
  const absolute = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${pad(Math.floor(absolute / 60))}${pad(absolute % 60)}`;
}

/** The lines of a VTIMEZONE component for `zone`, with rules as observed in `year`. */
export function vtimezone(zone: string, year: number): string[] {
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  const blocks: string[] = [];

  let before = offsetAt(zone, start);
  for (let day = start; day < end; day += 24 * HOUR) {
    const after = offsetAt(zone, day + 24 * HOUR);
    if (after === before) continue;
    // The offset changes somewhere in this day: find the minute.
    let low = day;
    let high = day + 24 * HOUR;
    while (high - low > 60_000) {
      const middle = low + Math.floor((high - low) / 120_000) * 60_000;
      if (offsetAt(zone, middle) === before) low = middle;
      else high = middle;
    }
    // The wall-clock time at which the change happens, on the old offset.
    const wall = new Date(high + before * 60_000);
    const dayOfMonth = wall.getUTCDate();
    const daysInMonth = new Date(Date.UTC(year, wall.getUTCMonth() + 1, 0)).getUTCDate();
    const nth = dayOfMonth + 7 > daysInMonth ? -1 : Math.ceil(dayOfMonth / 7);
    const weekday = BYDAY[(wall.getUTCDay() + 6) % 7];
    const kind = after > before ? 'DAYLIGHT' : 'STANDARD';
    blocks.push(
      `BEGIN:${kind}`,
      `DTSTART:${year}${pad(wall.getUTCMonth() + 1)}${pad(dayOfMonth)}T${pad(wall.getUTCHours())}${pad(wall.getUTCMinutes())}00`,
      `RRULE:FREQ=YEARLY;BYMONTH=${wall.getUTCMonth() + 1};BYDAY=${nth}${weekday}`,
      `TZOFFSETFROM:${formatOffset(before)}`,
      `TZOFFSETTO:${formatOffset(after)}`,
      `END:${kind}`,
    );
    before = after;
  }

  if (blocks.length === 0) {
    // No daylight saving time: one fixed offset.
    blocks.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${formatOffset(before)}`, `TZOFFSETTO:${formatOffset(before)}`, 'END:STANDARD');
  }
  return ['BEGIN:VTIMEZONE', `TZID:${zone}`, ...blocks, 'END:VTIMEZONE'];
}
