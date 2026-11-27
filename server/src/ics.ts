// Reading other calendars (with ical.js) and writing our own feed (by hand).
import ICAL from 'ical.js';
import { zonedTime } from './time.ts';
import { vtimezone } from './vtimezone.ts';

/** One occurrence of a calendar event, in the home's wall-clock time. */
export interface Occurrence {
  /** Stable id: the event's UID, plus the original start for one occurrence of a series. */
  uid: string;
  title: string;
  date: string; // YYYY-MM-DD
  time: string | null; // HH:MM, null for all-day events
  /** The app that created the event (X-APPLE-CREATOR-IDENTITY, a bundle id), if it says so. */
  creator: string | null;
  /** LOCATION, if the event has one. */
  location: string | null;
}

/**
 * A repeating event is followed at most this many occurrences (a daily one for over a
 * century); a guard against rules that never end.
 */
const MAX_OCCURRENCES = 50_000;
const pad = (value: number) => String(value).padStart(2, '0');

/** An ical.js time as date and time in the home's zone. */
function inZone(time: ICAL.Time, zone: string): { date: string; time: string | null } {
  if (time.isDate) return { date: `${time.year}-${pad(time.month)}-${pad(time.day)}`, time: null };
  // No usable zone on the event (floating time): take the clock reading as it is.
  if (time.zone.tzid === 'floating') {
    return { date: `${time.year}-${pad(time.month)}-${pad(time.day)}`, time: `${pad(time.hour)}:${pad(time.minute)}` };
  }
  const local = zonedTime(zone, time.toJSDate());
  return {
    date: `${local.year}-${pad(local.month)}-${pad(local.day)}`,
    time: `${pad(Math.floor(local.minutes / 60))}:${pad(local.minutes % 60)}`,
  };
}

/**
 * Turns the bytes of an ICS file into text. Long lines are folded (continued on the next
 * line after a space or tab), and folding counts bytes, so it may cut a character such
 * as an emoji in two. Unfolding first and decoding afterwards keeps long titles whole.
 */
export function decodeIcs(bytes: Uint8Array): string {
  const out = Buffer.alloc(bytes.length);
  let length = 0;
  for (let index = 0; index < bytes.length; index++) {
    const [byte, next, after] = [bytes[index]!, bytes[index + 1], bytes[index + 2]];
    if (byte === 13 && next === 10 && (after === 32 || after === 9)) index += 2;
    else if (byte === 10 && (next === 32 || next === 9)) index += 1;
    else out[length++] = byte;
  }
  return out.subarray(0, length).toString('utf8');
}

/**
 * Parses an ICS file and returns every occurrence that starts between `from` and `to`
 * (YYYY-MM-DD, inclusive, home time). Repeating events are expanded, honouring EXDATE
 * and moved or changed single occurrences (RECURRENCE-ID); times are converted from the
 * event's own time zone (VTIMEZONE) into the home's.
 */
export function parseIcs(text: string, options: { zone: string; from: string; to: string }): Occurrence[] {
  const calendar = new ICAL.Component(ICAL.parse(text));
  for (const timezone of calendar.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(timezone);

  const vevents = calendar.getAllSubcomponents('vevent');
  const events = new Map<string, ICAL.Event>();
  for (const vevent of vevents) {
    if (!vevent.hasProperty('recurrence-id')) {
      const event = new ICAL.Event(vevent, { strictExceptions: false });
      if (event.uid && event.startDate) events.set(event.uid, event);
    }
  }
  // A changed occurrence belongs to its series; if the file does not carry the series
  // (it happens in published calendars), the occurrence is an event of its own.
  const orphans: ICAL.Event[] = [];
  for (const vevent of vevents) {
    if (!vevent.hasProperty('recurrence-id')) continue;
    const series = events.get(String(vevent.getFirstPropertyValue('uid')));
    if (series) series.relateException(vevent);
    else orphans.push(new ICAL.Event(vevent));
  }

  const { zone, from, to } = options;
  const found: Occurrence[] = [];
  const keep = (uid: string, item: ICAL.Event, start: ICAL.Time): void => {
    const when = inZone(start, zone);
    if (when.date > to || when.date < from) return;
    const creator = item.component.getFirstPropertyValue('x-apple-creator-identity');
    found.push({ uid, title: item.summary || 'Untitled', ...when, creator: typeof creator === 'string' && creator ? creator : null, location: item.location || null });
  };

  for (const orphan of orphans) {
    if (orphan.uid && orphan.startDate) keep(`${orphan.uid}:${String(orphan.component.getFirstPropertyValue('recurrence-id'))}`, orphan, orphan.startDate);
  }
  for (const event of events.values()) {
    if (!event.isRecurring()) {
      keep(event.uid, event, event.startDate);
      continue;
    }
    const iterator = event.iterator();
    for (let count = 0; count < MAX_OCCURRENCES; count++) {
      const next = iterator.next();
      if (!next) break;
      // Skip quickly through the years before the window; stop once the series itself
      // (not a moved occurrence) is past it.
      const scheduled = inZone(next, zone).date;
      if (scheduled > to) break;
      if (scheduled < from) continue;
      const details = event.getOccurrenceDetails(next);
      keep(`${event.uid}:${details.recurrenceId.toString()}`, details.item, details.startDate);
    }
  }
  return found.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
}

// ---------- Our own feed ----------

const BYDAY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

/** Escapes text for an ICS property value (RFC 5545, 3.3.11). */
const escapeText = (value: string) => value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');

/** Lines longer than 75 octets are folded: continued on the next line after a space. */
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let start = 0;
  while (start < bytes.length) {
    let end = Math.min(bytes.length, start + (start === 0 ? 75 : 74));
    while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end--; // never split a UTF-8 character
    parts.push(bytes.subarray(start, end).toString('utf8'));
    start = end;
  }
  return parts.join('\r\n ');
}

const compactDate = (date: string) => date.replaceAll('-', '');
const compactTime = (time: string) => `${time.replace(':', '')}00`;

export interface FeedInput {
  name: string;
  /** The home's time zone: every time in the feed is given in it. */
  zone: string;
  /** For DTSTAMP; the moment the feed is generated. */
  now: Date;
  events: { id: string; title: string; date: string; time: string | null; note: string }[];
  /** Weekly slots such as shopping and cooking: 'D HH:MM'; `from` is a date to start the series on. */
  weekly: { id: string; title: string; weekday: number; time: string; from: string }[];
}

/**
 * Builds the home's ICS feed. Times carry the home's TZID, and the feed brings the matching
 * VTIMEZONE, so they stay at the right moment when the phone travels to another zone.
 */
export function buildFeed(input: FeedInput): string {
  const stamp = `${input.now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//weokk//weokk//EN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeText(input.name)}`,
    `X-WR-TIMEZONE:${input.zone}`,
    // Rules as of last year, so that they also cover the past weeks the feed still carries.
    ...vtimezone(input.zone, input.now.getUTCFullYear() - 1),
  ];
  const start = (date: string, time: string | null) =>
    time ? `DTSTART;TZID=${input.zone}:${compactDate(date)}T${compactTime(time)}` : `DTSTART;VALUE=DATE:${compactDate(date)}`;

  for (const event of input.events) {
    lines.push('BEGIN:VEVENT', `UID:${event.id}@weok`, `DTSTAMP:${stamp}`, start(event.date, event.time));
    if (event.time) lines.push('DURATION:PT1H');
    lines.push(`SUMMARY:${escapeText(event.title)}`);
    if (event.note) lines.push(`DESCRIPTION:${escapeText(event.note)}`);
    lines.push('END:VEVENT');
  }
  for (const slot of input.weekly) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${slot.id}@weok`,
      `DTSTAMP:${stamp}`,
      start(slot.from, slot.time),
      'DURATION:PT1H',
      `RRULE:FREQ=WEEKLY;BYDAY=${BYDAY[slot.weekday - 1]}`,
      `SUMMARY:${escapeText(slot.title)}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
