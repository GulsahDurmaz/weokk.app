// Calendar bridges: reading the home's iCloud calendars (one-way, by polling) and
// publishing our own feed. See system-design.md, "Calendar bridges".
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import cron from 'node-cron';
import { z } from 'zod';
import { APP_NAME, SUNDAY } from '@weok/shared';
import type { CalendarLinks, LinkStatus } from '@weok/shared';
import { randomToken, sha256 } from './crypto.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { buildFeed, parseIcs } from './ics.ts';
import type { Occurrence } from './ics.ts';
import type { Publish } from './live.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Cipher } from './secrets.ts';
import type { Session } from './sessions.ts';
import { addDays, localDate, parseWeekly, zonedTime } from './time.ts';

/** Only events from this far back to this far ahead are kept. */
const PAST_DAYS = 60;
const FUTURE_DAYS = 90;
/** How often a link is read: normally, and on Sunday evening when the week is planned. */
const POLL_MINUTES = 30;
const SUNDAY_POLL_MINUTES = 10;
const SUNDAY_FROM = 16 * 60;
const SUNDAY_UNTIL = 22 * 60;
/** Opening the app re-reads a link unless it was read this recently. */
const MIN_REFRESH_MS = 60_000;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_ICS_BYTES = 5_000_000;
/** How far ahead our own feed's events reach back. */
const FEED_PAST_DAYS = 60;

export type Fetcher = typeof fetch;

interface Link {
  id: string;
  home_id: string;
  member_id: string | null;
  kind: 'sport' | 'us';
  url_encrypted: string;
  etag: string | null;
  last_modified: string | null;
  last_checked: string | null;
}

/**
 * Turns what a person pasted into a URL the server may fetch: webcal:// becomes https://,
 * and only public https addresses are accepted, so a link can never point the server at
 * itself or at the network it runs in.
 */
export function normalizeCalendarUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim().replace(/^webcals?:\/\//i, 'https://'));
  } catch {
    throw new HttpError(400, 'That is not a calendar link');
  }
  const host = url.hostname.toLowerCase();
  const literalAddress = /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[');
  if (url.protocol !== 'https:' || literalAddress || host === 'localhost' || !host.includes('.') || /\.(local|internal|lan)$/.test(host)) {
    throw new HttpError(400, 'Only public https or webcal links are accepted');
  }
  return url.toString();
}

/** Whether a link should be read now: every 30 minutes, every 10 on Sunday evening (home time). */
export function isDue(lastChecked: string | null, home: { weekday: number; minutes: number }, now: Date): boolean {
  if (!lastChecked) return true;
  const sundayEvening = home.weekday === SUNDAY && home.minutes >= SUNDAY_FROM && home.minutes < SUNDAY_UNTIL;
  const interval = (sundayEvening ? SUNDAY_POLL_MINUTES : POLL_MINUTES) * 60_000;
  // A little slack, so a job that runs every 10 minutes does not skip a turn by a second.
  return now.getTime() - Date.parse(lastChecked) >= interval - 30_000;
}

/**
 * Sport calendar: an event whose title contains one of the person's sport names becomes a
 * booked workout; other events are ignored. Matching rows are updated, vanished ones removed.
 */
function syncSport(scope: HomeScope, memberId: string, found: Occurrence[], from: string, to: string): boolean {
  const sports = scope
    .all<{ id: string; name: string }>('SELECT id, name FROM sports WHERE home_id = :home_id AND member_id = :member', {
      member: memberId,
    })
    .sort((a, b) => b.name.length - a.name.length); // "Hot yoga" before "Yoga"
  const wanted = new Map<string, { sport: string; date: string; time: string | null }>();
  for (const occurrence of found) {
    const title = occurrence.title.toLowerCase();
    const sport = sports.find((candidate) => title.includes(candidate.name.toLowerCase()));
    if (sport) wanted.set(occurrence.uid, { sport: sport.id, date: occurrence.date, time: occurrence.time });
  }

  const existing = scope.all<{ id: string; uid: string; sport: string | null; date: string; time: string | null }>(
    `SELECT id, external_uid AS uid, sport_id AS sport, date, time FROM workouts
     WHERE home_id = :home_id AND member_id = :member AND source = 'calendar' AND date >= :from AND date <= :to`,
    { member: memberId, from, to },
  );
  let changed = false;
  for (const row of existing) {
    const next = wanted.get(row.uid);
    wanted.delete(row.uid);
    if (!next) {
      scope.run('DELETE FROM workouts WHERE home_id = :home_id AND id = :id', { id: row.id });
      changed = true;
    } else if (next.sport !== row.sport || next.date !== row.date || next.time !== row.time) {
      scope.run('UPDATE workouts SET sport_id = :sport, date = :date, time = :time WHERE home_id = :home_id AND id = :id', {
        id: row.id,
        ...next,
      });
      changed = true;
    }
  }
  for (const [uid, next] of wanted) {
    scope.run(
      `INSERT INTO workouts (id, home_id, member_id, sport_id, date, time, state, source, external_uid)
       VALUES (:id, :home_id, :member, :sport, :date, :time, 'booked', 'calendar', :uid)`,
      { id: randomUUID(), member: memberId, uid, ...next },
    );
    changed = true;
  }
  return changed;
}

/** Us calendar: every event becomes an event together. */
function syncUs(scope: HomeScope, found: Occurrence[], from: string, to: string): boolean {
  const wanted = new Map(found.map((occurrence) => [occurrence.uid, occurrence]));
  const existing = scope.all<{ id: string; uid: string; title: string; date: string; time: string | null }>(
    `SELECT id, external_uid AS uid, title, date, time FROM events
     WHERE home_id = :home_id AND source = 'calendar' AND date >= :from AND date <= :to`,
    { from, to },
  );
  let changed = false;
  for (const row of existing) {
    const next = wanted.get(row.uid);
    wanted.delete(row.uid);
    if (!next) {
      scope.run('DELETE FROM events WHERE home_id = :home_id AND id = :id', { id: row.id });
      changed = true;
    } else if (next.title !== row.title || next.date !== row.date || next.time !== row.time) {
      scope.run('UPDATE events SET title = :title, date = :date, time = :time WHERE home_id = :home_id AND id = :id', {
        id: row.id,
        title: next.title,
        date: next.date,
        time: next.time,
      });
      changed = true;
    }
  }
  for (const next of wanted.values()) {
    scope.run(
      `INSERT INTO events (id, home_id, title, date, time, together, source, external_uid)
       VALUES (:id, :home_id, :title, :date, :time, 1, 'calendar', :uid)`,
      { id: randomUUID(), title: next.title, date: next.date, time: next.time, uid: next.uid },
    );
    changed = true;
  }
  return changed;
}

export interface Bridge {
  /** Reads one home's links (all of them when forced, otherwise only those that are due). */
  refreshHome(homeId: string, options?: { force?: boolean; now?: Date }): Promise<void>;
  /** Reads every link that is due, in every home. The scheduled job. */
  refreshDue(now?: Date): Promise<void>;
}

export function createBridge(
  db: Db,
  cipher: Cipher,
  publish: Publish,
  fetcher: Fetcher = fetch,
  /** Called when a link could not be read three times in a row. */
  onRepeatedFailure: () => void = () => {},
): Bridge {
  /** Reads one link. Returns true if anything in the home changed. */
  async function refresh(link: Link, now: Date): Promise<boolean> {
    const scope = homeScope(db, link.home_id);
    const mark = (fields: string, params: Record<string, unknown>) =>
      scope.run(`UPDATE calendar_links SET last_checked = :now, ${fields} WHERE home_id = :home_id AND id = :id`, {
        id: link.id,
        now: now.toISOString(),
        ...params,
      });
    try {
      // Conditional request: an unchanged calendar answers 304 and costs nothing.
      const headers: Record<string, string> = { accept: 'text/calendar' };
      if (link.etag) headers['if-none-match'] = link.etag;
      if (link.last_modified) headers['if-modified-since'] = link.last_modified;
      const response = await fetcher(cipher.decrypt(link.url_encrypted), {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (response.status === 304) {
        mark('failures = 0, last_error = NULL', {});
        return false;
      }
      if (!response.ok) throw new Error(`The calendar answered ${response.status}`);
      const text = await response.text();
      if (text.length > MAX_ICS_BYTES) throw new Error('The calendar is too large');

      const zone = scope.get<{ timezone: string }>('SELECT timezone FROM homes WHERE id = :home_id')?.timezone ?? 'UTC';
      const today = localDate(zone, now);
      const [from, to] = [addDays(today, -PAST_DAYS), addDays(today, FUTURE_DAYS)];
      const found = parseIcs(text, { zone, from, to });
      const changed = db.transaction(() =>
        link.kind === 'sport' ? syncSport(scope, link.member_id!, found, from, to) : syncUs(scope, found, from, to),
      )();
      mark('etag = :etag, last_modified = :modified, failures = 0, last_error = NULL', {
        etag: response.headers.get('etag'),
        modified: response.headers.get('last-modified'),
      });
      return changed;
    } catch (error) {
      mark('failures = failures + 1, last_error = :error', { error: String((error as Error).message).slice(0, 200) });
      const failures = scope.get<{ failures: number }>('SELECT failures FROM calendar_links WHERE home_id = :home_id AND id = :id', { id: link.id });
      if (failures?.failures === 3) onRepeatedFailure();
      return false;
    }
  }

  async function refreshAll(links: Link[], now: Date, force: boolean): Promise<void> {
    const changedHomes = new Set<string>();
    for (const link of links) {
      if (!force) {
        const zone = db.prepare('SELECT timezone FROM homes WHERE id = ?').pluck().get(link.home_id) as string;
        if (!isDue(link.last_checked, zonedTime(zone, now), now)) continue;
      } else if (link.last_checked && now.getTime() - Date.parse(link.last_checked) < MIN_REFRESH_MS) {
        continue;
      }
      if (await refresh(link, now)) changedHomes.add(link.home_id);
    }
    for (const homeId of changedHomes) publish(homeId, 'calendar.synced', homeId);
  }

  return {
    refreshHome: (homeId, options = {}) =>
      refreshAll(
        homeScope(db, homeId).all<Link>('SELECT * FROM calendar_links WHERE home_id = :home_id'),
        options.now ?? new Date(),
        options.force ?? false,
      ),
    // The one place that reads across homes: the scheduler. Each link is then handled
    // strictly inside its own home's scope.
    refreshDue: (now = new Date()) => refreshAll(db.prepare('SELECT * FROM calendar_links').all() as Link[], now, false),
  };
}

/** Starts the polling job (every 10 minutes; each link decides whether it is due). */
export function startPolling(app: FastifyInstance, bridge: Bridge): void {
  const task = cron.schedule('*/10 * * * *', () => {
    bridge.refreshDue().catch((error) => app.log.error(error, 'calendar polling failed'));
  });
  app.addHook('onClose', async () => {
    await task.stop();
  });
  // Read once at startup, so a restart does not leave calendars stale.
  bridge.refreshDue().catch((error) => app.log.error(error, 'calendar polling failed'));
}

/** The address a phone subscribes to. iPhones open webcal:// links in Calendar. */
function feedUrl(origin: string, secret: string): string {
  // (URL objects refuse to change https: into webcal:, so the scheme is swapped as text.)
  return new URL(`/api/ics/${secret}.ics`, origin).toString().replace(/^https:/, 'webcal:');
}

function linkStatus(scope: HomeScope, cipher: Cipher, origin: string, memberId: string): CalendarLinks {
  const status = (where: string, params: Record<string, unknown> = {}): LinkStatus => {
    const link = scope.get<{ last_checked: string | null; failures: number }>(
      `SELECT last_checked, failures FROM calendar_links WHERE home_id = :home_id AND ${where}`,
      params,
    );
    return { linked: Boolean(link), checkedAt: link?.last_checked ?? null, failing: (link?.failures ?? 0) > 0 };
  };
  const home = scope.get<{ secret: string | null }>('SELECT ics_secret_encrypted AS secret FROM homes WHERE id = :home_id');
  return {
    sport: status("kind = 'sport' AND member_id = :member", { member: memberId }),
    us: status("kind = 'us'"),
    feedUrl: home?.secret ? feedUrl(origin, cipher.decrypt(home.secret)) : null,
  };
}

/** Sets, replaces or (with null) removes a link. Removing it removes what it brought in from today on. */
function setLink(scope: HomeScope, cipher: Cipher, today: string, kind: 'sport' | 'us', memberId: string, url: string | null): void {
  const member = kind === 'sport' ? memberId : null;
  const owner = kind === 'sport' ? "kind = 'sport' AND member_id = :member" : "kind = 'us'";
  scope.run(`DELETE FROM calendar_links WHERE home_id = :home_id AND ${owner}`, kind === 'sport' ? { member } : {});
  if (url === null) {
    if (kind === 'sport') {
      scope.run(
        "DELETE FROM workouts WHERE home_id = :home_id AND member_id = :member AND source = 'calendar' AND date >= :today",
        { member, today },
      );
    } else {
      scope.run("DELETE FROM events WHERE home_id = :home_id AND source = 'calendar' AND date >= :today", { today });
    }
    return;
  }
  scope.run(
    `INSERT INTO calendar_links (id, home_id, member_id, kind, url_encrypted)
     VALUES (:id, :home_id, :member, :kind, :url)`,
    { id: randomUUID(), member, kind, url: cipher.encrypt(normalizeCalendarUrl(url)) },
  );
}

/** Our feed: events added in the app (not the ones we imported) plus shopping and cooking times. */
export function homeFeed(scope: HomeScope, now = new Date()): string {
  const home = scope.get<{ name: string; timezone: string; shopping: string | null; cooking: string | null }>(
    'SELECT name, timezone, shopping_time AS shopping, cooking_time AS cooking FROM homes WHERE id = :home_id',
  )!;
  const today = localDate(home.timezone, now);
  const { weekday } = zonedTime(home.timezone, now);
  const weekly = [
    { id: 'shopping', title: 'Shopping', slot: home.shopping },
    { id: 'cooking', title: 'Cooking', slot: home.cooking },
  ].flatMap(({ id, title, slot }) => {
    const parsed = slot ? parseWeekly(slot) : null;
    if (!parsed) return [];
    // Start the series on its next weekday from today.
    const from = addDays(today, (parsed.weekday - weekday + 7) % 7);
    return [{ id: `${id}-${scope.homeId}`, title, weekday: parsed.weekday, time: parsed.time, from }];
  });
  return buildFeed({
    name: home.name || APP_NAME,
    zone: home.timezone,
    now,
    events: scope.all(
      `SELECT id, title, date, time, note FROM events
       WHERE home_id = :home_id AND source = 'manual' AND date >= :from ORDER BY date, time`,
      { from: addDays(today, -FEED_PAST_DAYS) },
    ),
    weekly,
  });
}

export function registerLinkRoutes(
  app: FastifyInstance,
  db: Db,
  auth: (req: FastifyRequest) => Session,
  deps: { cipher: Cipher; bridge: Bridge; origin: string; publish: Publish },
): void {
  const { cipher, bridge, origin } = deps;
  const link = z.string().trim().min(1).max(2000).nullable().optional();

  app.get('/api/calendar-links', (req): CalendarLinks => {
    const session = auth(req);
    return linkStatus(homeScope(db, session.homeId), cipher, origin, session.memberId);
  });

  // The sport link is the person's own; the us link belongs to the home. Empty removes.
  app.put('/api/calendar-links', async (req): Promise<CalendarLinks> => {
    const session = auth(req);
    const input = z.object({ sport: link, us: link }).parse(req.body);
    const scope = homeScope(db, session.homeId);
    const zone = scope.get<{ timezone: string }>('SELECT timezone FROM homes WHERE id = :home_id')?.timezone ?? 'UTC';
    const today = localDate(zone);
    db.transaction(() => {
      if (input.sport !== undefined) setLink(scope, cipher, today, 'sport', session.memberId, input.sport);
      if (input.us !== undefined) setLink(scope, cipher, today, 'us', session.memberId, input.us);
    })();
    deps.publish(session.homeId, 'calendar.synced', session.homeId);
    await bridge.refreshHome(session.homeId, { force: true });
    return linkStatus(scope, cipher, origin, session.memberId);
  });

  // Called when the app opens the calendar: read the home's links now.
  app.post('/api/calendar-links/refresh', async (req) => {
    const session = auth(req);
    await bridge.refreshHome(session.homeId, { force: true });
    return { ok: true };
  });

  // Creates the feed link, or replaces it: the old link stops working at once.
  app.post('/api/calendar-links/feed', (req) => {
    const session = auth(req);
    const secret = randomToken();
    homeScope(db, session.homeId).run(
      'UPDATE homes SET ics_secret_hash = :hash, ics_secret_encrypted = :secret WHERE id = :home_id',
      { hash: sha256(secret), secret: cipher.encrypt(secret) },
    );
    return { feedUrl: feedUrl(origin, secret) };
  });

  // The feed itself: no session, the unguessable secret in the address is the key.
  app.get('/api/ics/:file', (req, reply) => {
    const { file } = z.object({ file: z.string().max(200) }).parse(req.params);
    const secret = file.replace(/\.ics$/, '');
    const home = db.prepare('SELECT id FROM homes WHERE ics_secret_hash = ?').pluck().get(sha256(secret)) as
      | string
      | undefined;
    if (!secret || !home) throw new HttpError(404, 'No such calendar');
    reply.header('content-type', 'text/calendar; charset=utf-8').header('cache-control', 'private, max-age=300');
    return homeFeed(homeScope(db, home));
  });
}
