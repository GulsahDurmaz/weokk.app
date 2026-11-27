// `npm run calendar-debug`: reads every linked calendar the way the sync does and says,
// event by event, what the sync makes of it and why. It changes nothing, and prints no
// link address and no secret.
import { SPORT_BOOKING_APPS } from '@weok/shared';
import type { Db } from './db.ts';
import { isDateNight } from './dateNight.ts';
import { detectStudio, listStudios, titleKey } from './studios.ts';
import { decodeIcs, parseIcs } from './ics.ts';
import type { Occurrence } from './ics.ts';
import { importWindow } from './links.ts';
import type { Fetcher } from './links.ts';
import { homeScope } from './scope.ts';
import type { Cipher } from './secrets.ts';
import { addDays } from './time.ts';

/** Events from this many days before the import window are still listed (as skipped). */
const LIST_BEFORE_WINDOW_DAYS = 60;

/** Anything that looks like an address is cut out of error texts before they are printed. */
const withoutLinks = (text: string) => text.replace(/\b(?:https?|webcals?):\/\/\S+/gi, '<link>');

export async function calendarDebug(db: Db, cipher: Cipher, fetcher: Fetcher = fetch, now = new Date()): Promise<string> {
  const out: string[] = [];
  const homes = db.prepare('SELECT id, timezone FROM homes ORDER BY rowid').all() as { id: string; timezone: string }[];
  let links = 0;

  for (const home of homes) {
    const scope = homeScope(db, home.id);
    const homeLinks = scope.all<{ id: string; kind: 'sport' | 'us'; member_id: string | null; url_encrypted: string; last_checked: string | null; failures: number; last_error: string | null }>(
      'SELECT id, kind, member_id, url_encrypted, last_checked, failures, last_error FROM calendar_links WHERE home_id = :home_id ORDER BY kind, rowid',
    );
    if (homeLinks.length === 0) continue;
    const members = new Map(
      scope.all<{ id: string; initial: string }>('SELECT id, initial FROM members WHERE home_id = :home_id ORDER BY rowid').map((member) => [member.id, member.initial]),
    );
    const studios = listStudios(scope);
    const { from, to } = importWindow(home.timezone, now);
    const ignoredTitles = new Set(scope.all<{ title: string }>('SELECT title FROM ignored_titles WHERE home_id = :home_id').map((entry) => entry.title));
    const learned = new Map(
      scope.all<{ title: string; member: string }>('SELECT title, member_id AS member FROM workout_titles WHERE home_id = :home_id').map((entry) => [entry.title, entry.member]),
    );

    out.push(`Home of ${[...members.values()].join(' and ')} · ${home.timezone}`);
    out.push(`  studios: ${studios.length ? studios.map((studio) => `${studio.name} (${studio.count})`).join(', ') : '(none yet: only events made by a booking app are workouts)'}`);
    out.push(`  booking apps: ${SPORT_BOOKING_APPS.join(', ')}`);
    out.push(`  import window: ${from} to ${to}`);
    out.push(`  "not a workout" titles: ${ignoredTitles.size}, learned titles: ${learned.size}`);

    for (const link of homeLinks) {
      links += 1;
      const what = link.kind === 'sport' ? `Sport calendar linked by ${members.get(link.member_id ?? '') ?? '?'}` : 'Us calendar';
      const state = link.failures > 0 ? `the last ${link.failures} reading(s) failed: ${withoutLinks(link.last_error ?? '')}` : 'last reading ok';
      out.push('', `${what} · last read ${link.last_checked ?? 'never'} · ${state}`);

      let text: string;
      try {
        const response = await fetcher(cipher.decrypt(link.url_encrypted), {
          headers: { accept: 'text/calendar' },
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
        });
        const bytes = new Uint8Array(await response.arrayBuffer());
        out.push(`  read now: HTTP ${response.status}, ${bytes.length} bytes`);
        if (!response.ok) continue;
        text = decodeIcs(bytes);
      } catch (error) {
        out.push(`  could not be read: ${withoutLinks(String((error as Error).message))}`);
        continue;
      }

      let found: Occurrence[];
      const listFrom = addDays(from, -LIST_BEFORE_WINDOW_DAYS);
      try {
        found = parseIcs(text, { zone: home.timezone, from: listFrom, to });
      } catch (error) {
        out.push(`  could not be parsed: ${withoutLinks(String((error as Error).message))}`);
        continue;
      }
      out.push(`  ${(text.match(/^BEGIN:VEVENT/gm) ?? []).length} events in the file; ${found.length} between ${listFrom} and ${to}:`);

      const seen = new Set<string>();
      const counts = new Map<string, number>();
      for (const event of found) {
        const decision = decide(event);
        counts.set(decision.split(/[:→·(]/)[0]!.trim(), (counts.get(decision.split(/[:→·(]/)[0]!.trim()) ?? 0) + 1);
        const creator = event.creator ? `[${event.creator}]` : '[no creator]';
        out.push(`  ${event.date} ${event.time ?? '--:--'}  ${event.title}  ${creator}`);
        out.push(`      ${decision}`);
      }
      out.push(`  summary: ${[...counts].map(([key, count]) => `${count} ${key}`).join(', ') || 'nothing'}`);

      function decide(event: Occurrence): string {
        if (seen.has(event.uid)) return 'skipped: duplicate UID in this file (the same event twice)';
        seen.add(event.uid);
        if (event.date < from) {
          const kept = scope.get(`SELECT 1 FROM ${link.kind === 'sport' ? 'workouts' : 'events'} WHERE home_id = :home_id AND external_uid = :uid`, { uid: event.uid });
          return `skipped: outside the import window (before ${from})${kept ? ' · kept in the app from an earlier reading' : ''}`;
        }
        if (link.kind === 'us' || isDateNight(event.title)) {
          const what = isDateNight(event.title) ? 'date night' : 'calendar event';
          const row = scope.get('SELECT 1 FROM events WHERE home_id = :home_id AND external_uid = :uid', { uid: event.uid });
          return row ? `imported → ${what}` : `not imported yet → ${what} at the next reading`;
        }

        const detected = detectStudio(scope, event, { create: false });
        if (!detected) {
          const why = event.creator ? `creator ${event.creator} is not a booking app` : 'no creator app';
          return `skipped: not detected as a workout (no known studio in the title; ${why})`;
        }
        const key = titleKey(event.title);
        const row = scope.get<{ member: string | null; ignored: number; link: string | null }>(
          'SELECT member_id AS member, ignored, link_id AS link FROM workouts WHERE home_id = :home_id AND external_uid = :uid',
          { uid: event.uid },
        );
        const sport = ` · studio: ${detected.studio.name} (${detected.reason})`;
        if (!row) {
          if (ignoredTitles.has(key)) return `not imported yet: will be put aside, its exact title is on the "not a workout" list${sport}`;
          const owner = learned.get(key);
          return `not imported yet → ${owner ? `${members.get(owner) ?? '?'} (learned title)` : 'pool'} at the next reading${sport}`;
        }
        const other = row.link !== null && row.link !== link.id ? ' · duplicate UID: already imported through another link of this home, kept once' : '';
        if (row.ignored) {
          return `ignored: "not a workout" (${ignoredTitles.has(key) ? 'its exact title is on the list' : 'this event only'}); see Settings → Not workouts${sport}${other}`;
        }
        return `imported → ${row.member ? `${members.get(row.member) ?? '?'}` : 'pool (unassigned)'}${sport}${other}`;
      }
    }
    out.push('');
  }
  if (links === 0) out.push('No calendar is linked.');
  return out.join('\n');
}
