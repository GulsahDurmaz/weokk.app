// Studios: where a workout took place. They are detected from the calendar event itself
// and belong to the home; people only correct the list (rename, merge, change one event).
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { SPORT_BOOKING_APPS, URBAN_SPORTS_CLUB } from '@weok/shared';
import type { Studio } from '@weok/shared';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import type { Publish } from './live.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Session } from './sessions.ts';

/**
 * How names and titles are compared: exactly, but ignoring case. Done here and not with
 * SQLite's lower(), which only knows ASCII: "KÖRPER" and "körper" must be the same.
 */
export const titleKey = (text: string) => text.normalize('NFC').toLowerCase();

/** A known name must be at least this long to be looked for inside a title. */
const MIN_KNOWN_LENGTH = 3;

/**
 * A detected name with tidy casing: a word shouted in capitals or written all in lower
 * case gets one capital letter (BEAT81 → Beat81, yoga → Yoga). A capital word without a
 * vowel is an abbreviation and stays (YTTP); a word in mixed case is left as written.
 */
export function tidyName(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word) => {
      const letters = word.replace(/[^\p{L}]/gu, '');
      if (!letters) return word;
      const shouted = word === word.toUpperCase();
      if (shouted && !/[AEIOUÄÖÜ]/.test(letters)) return word;
      if (!shouted && word !== word.toLowerCase()) return word;
      const lower = word.toLowerCase();
      const first = lower.search(/\p{L}/u);
      return lower.slice(0, first) + lower.charAt(first).toUpperCase() + lower.slice(first + 1);
    })
    .join(' ');
}

export interface CalendarEvent {
  title: string;
  creator: string | null;
  location?: string | null;
}

const segments = (title: string) => title.split(' - ').map((part) => part.trim());

/**
 * The studio a booking app wrote into the title, or null if the title is not in a format
 * we know:
 *  - Wellhub: "Wellhub - <STUDIO> - <branch> - <class>…" → the segment after "Wellhub".
 *  - Urban Sports Club: "<class> - <category> - <venue>", where the venue may itself
 *    contain " - " → the first word of the venue.
 */
export function studioFromTitle(event: CalendarEvent): string | null {
  const parts = segments(event.title);
  if (parts.length >= 2 && titleKey(parts[0]!) === 'wellhub' && parts[1]) return parts[1];
  if (event.creator === URBAN_SPORTS_CLUB && parts.length >= 3) {
    const word = parts.slice(2).join(' - ').split(/\s+/)[0]?.replace(/[,;:]+$/, '');
    if (word) return word;
  }
  return null;
}

/** The venue's name from a LOCATION: its first line, before the address. */
const venueName = (location: string | null | undefined) => location?.split(/\r?\n|,/)[0]?.trim() || null;

interface StudioRow {
  id: string;
  name: string;
}

function studioById(scope: HomeScope, id: string): StudioRow | undefined {
  return scope.get<StudioRow>('SELECT id, name FROM studios WHERE home_id = :home_id AND id = :id', { id });
}

function studioByAlias(scope: HomeScope, key: string): StudioRow | undefined {
  return scope.get<StudioRow>(
    `SELECT s.id, s.name FROM studio_aliases a JOIN studios s ON s.id = a.studio_id
     WHERE a.home_id = :home_id AND a.alias = :key`,
    { key },
  );
}

/**
 * The studio with this name: the one the home already has under it (also under a name it
 * was once detected or called by), or a new one. The name is tidied.
 */
export function ensureStudio(scope: HomeScope, raw: string): StudioRow {
  const name = tidyName(raw).slice(0, 60);
  const key = titleKey(name);
  const known = studioByAlias(scope, key) ?? scope.get<StudioRow>('SELECT id, name FROM studios WHERE home_id = :home_id AND key = :key', { key });
  if (known) return known;
  const id = randomUUID();
  scope.run('INSERT INTO studios (id, home_id, name, key) VALUES (:id, :home_id, :name, :key)', { id, name, key });
  scope.run('INSERT INTO studio_aliases (home_id, alias, studio_id) VALUES (:home_id, :key, :id)', { id, key });
  return { id, name };
}

/** Every name the home knows a studio by, longest first, with its studio. For looking inside titles. */
function knownNames(scope: HomeScope): { key: string; id: string; name: string }[] {
  return scope
    .all<{ key: string; id: string; name: string }>(
      `SELECT a.alias AS key, s.id, s.name FROM studio_aliases a JOIN studios s ON s.id = a.studio_id WHERE a.home_id = :home_id
       UNION SELECT key, id, name FROM studios WHERE home_id = :home_id`,
    )
    .filter((entry) => entry.key.length >= MIN_KNOWN_LENGTH)
    .sort((a, b) => b.key.length - a.key.length);
}

export interface Detection {
  studio: StudioRow;
  /** Why this studio, for `npm run calendar-debug`. */
  reason: string;
}

/**
 * Decides whether a calendar event is a workout and at which studio. It is a workout
 * when a booking app made it (its creator, or a Wellhub title) or when its title contains
 * a studio name the home already knows. In order:
 *  1. the home has said which studio this exact title is (a per-event correction);
 *  2. the booking app's title format names the studio;
 *  3. the title contains a known studio name (the longest one wins);
 *  4. a booking app's event in an unknown format: its LOCATION, otherwise its whole title.
 * With `create: false` nothing is written: a studio that does not exist yet comes back
 * with an empty id.
 */
export function detectStudio(scope: HomeScope, event: CalendarEvent, options: { create?: boolean } = {}): Detection | null {
  const create = options.create ?? true;
  const named = (raw: string, reason: string): Detection => {
    if (create) return { studio: ensureStudio(scope, raw), reason };
    const name = tidyName(raw);
    return { studio: studioByAlias(scope, titleKey(name)) ?? { id: '', name }, reason };
  };
  const key = titleKey(event.title);

  const corrected = scope.get<StudioRow>(
    `SELECT s.id, s.name FROM studio_titles t JOIN studios s ON s.id = t.studio_id
     WHERE t.home_id = :home_id AND t.title = :key`,
    { key },
  );
  if (corrected) return { studio: corrected, reason: 'this exact title was given this studio by hand' };

  const fromApp = studioFromTitle(event);
  if (fromApp) return named(fromApp, 'named in the booking app\'s title');

  const known = knownNames(scope).find((entry) => key.includes(entry.key));
  if (known) return { studio: { id: known.id, name: known.name }, reason: `the title contains the known studio "${known.key}"` };

  if (event.creator !== null && SPORT_BOOKING_APPS.includes(event.creator)) {
    const venue = venueName(event.location);
    return venue ? named(venue, 'made by a booking app; studio from its location') : named(event.title, 'made by a booking app; no studio found, so its title is used');
  }
  return null;
}

/** The home's studios with how many workouts each has (anyone's or unassigned), busiest first. */
export function listStudios(scope: HomeScope): Studio[] {
  return scope.all<Studio>(
    `SELECT s.id, s.name,
            (SELECT count(*) FROM workouts w WHERE w.home_id = :home_id AND w.studio_id = s.id AND w.ignored = 0) AS count
     FROM studios s WHERE s.home_id = :home_id
     ORDER BY count DESC, s.name COLLATE NOCASE`,
  );
}

/** Moves everything of one studio to another and removes the first. Its names keep leading to the other. */
export function mergeStudios(scope: HomeScope, fromId: string, intoId: string): boolean {
  const [from, into] = [studioById(scope, fromId), studioById(scope, intoId)];
  if (!from || !into) return false;
  if (from.id === into.id) return true;
  scope.run('UPDATE studio_aliases SET studio_id = :into WHERE home_id = :home_id AND studio_id = :from', { from: from.id, into: into.id });
  scope.run('UPDATE studio_titles SET studio_id = :into WHERE home_id = :home_id AND studio_id = :from', { from: from.id, into: into.id });
  scope.run('UPDATE workouts SET studio_id = :into, label = :name WHERE home_id = :home_id AND studio_id = :from', {
    from: from.id,
    into: into.id,
    name: into.name,
  });
  // A repeating slot at the merged studio moves along.
  scope.run('UPDATE recurring_sports SET studio_id = :into WHERE home_id = :home_id AND studio_id = :from', { from: from.id, into: into.id });
  scope.run('DELETE FROM studios WHERE home_id = :home_id AND id = :from', { from: from.id });
  return true;
}

/**
 * Renames a studio. Events detected under its old names keep finding it. Renaming it to
 * the name of another studio merges the two. Returns the id of the studio that remains,
 * or null if there is no such studio.
 */
export function renameStudio(scope: HomeScope, id: string, raw: string): string | null {
  const studio = studioById(scope, id);
  if (!studio) return null;
  const name = raw.trim().replace(/\s+/g, ' ');
  const key = titleKey(name);
  const other = studioByAlias(scope, key) ?? scope.get<StudioRow>('SELECT id, name FROM studios WHERE home_id = :home_id AND key = :key', { key });
  if (other && other.id !== studio.id) {
    mergeStudios(scope, studio.id, other.id);
    return other.id;
  }
  scope.run('UPDATE studios SET name = :name, key = :key WHERE home_id = :home_id AND id = :id', { id, name, key });
  scope.run('INSERT INTO studio_aliases (home_id, alias, studio_id) VALUES (:home_id, :key, :id) ON CONFLICT DO NOTHING', { id, key });
  scope.run('UPDATE workouts SET label = :name WHERE home_id = :home_id AND studio_id = :id', { id, name });
  return id;
}

/** A studio nothing was ever done at (a name typed in long ago, say) can be removed. */
export function deleteStudio(scope: HomeScope, id: string): boolean {
  const used = scope.get<{ n: number }>('SELECT count(*) AS n FROM workouts WHERE home_id = :home_id AND studio_id = :id', { id });
  if (used && used.n > 0) throw new HttpError(409, 'This studio has workouts: merge it into another one instead');
  return scope.run('DELETE FROM studios WHERE home_id = :home_id AND id = :id', { id }).changes === 1;
}

/**
 * Changes the studio of one workout (to an existing studio, or to a name: new or known).
 * The home learns it: every workout with exactly this title, now and in future, is at
 * that studio. Returns false if there is no such workout.
 */
export function setWorkoutStudio(scope: HomeScope, workoutId: string, to: { studioId?: string; name?: string }): boolean {
  const workout = scope.get<{ title: string | null }>('SELECT title FROM workouts WHERE home_id = :home_id AND id = :id', { id: workoutId });
  if (!workout) return false;
  const studio = to.studioId ? studioById(scope, to.studioId) : to.name ? ensureStudio(scope, to.name) : undefined;
  if (!studio) throw new HttpError(404, 'No such studio');
  const set = (id: string) =>
    scope.run('UPDATE workouts SET studio_id = :studio, label = :name WHERE home_id = :home_id AND id = :id', { id, studio: studio.id, name: studio.name });
  set(workoutId);
  if (workout.title === null) return true;
  const title = titleKey(workout.title);
  scope.run(
    `INSERT INTO studio_titles (home_id, title, studio_id) VALUES (:home_id, :title, :studio)
     ON CONFLICT (home_id, title) DO UPDATE SET studio_id = excluded.studio_id`,
    { title, studio: studio.id },
  );
  for (const same of scope.all<{ id: string; title: string }>('SELECT id, title FROM workouts WHERE home_id = :home_id AND title IS NOT NULL')) {
    if (titleKey(same.title) === title) set(same.id);
  }
  return true;
}

export function registerStudioRoutes(
  app: FastifyInstance,
  db: Db,
  auth: (req: FastifyRequest) => Session,
  publish: Publish,
): void {
  const idSchema = z.object({ id: z.string().min(1).max(64) });
  const nameSchema = z.string().trim().min(1).max(60);
  const context = (req: FastifyRequest) => {
    const session = auth(req);
    return { session, scope: homeScope(db, session.homeId) };
  };

  app.get('/api/studios', (req): { studios: Studio[] } => ({ studios: listStudios(context(req).scope) }));

  // Rename; a name another studio has merges the two.
  app.patch('/api/studios/:id', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    const { name } = z.object({ name: nameSchema }).parse(req.body);
    const remaining = db.transaction(() => renameStudio(scope, id, name))();
    if (!remaining) throw new HttpError(404, 'No such studio');
    publish(session.homeId, 'studio.updated', remaining);
    return { id: remaining };
  });

  app.post('/api/studios/:id/merge', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    const { into } = z.object({ into: z.string().min(1).max(64) }).parse(req.body);
    if (!db.transaction(() => mergeStudios(scope, id, into))()) throw new HttpError(404, 'No such studio');
    publish(session.homeId, 'studio.updated', into);
    return { id: into };
  });

  app.delete('/api/studios/:id', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    if (!deleteStudio(scope, id)) throw new HttpError(404, 'No such studio');
    publish(session.homeId, 'studio.updated', id);
    return { ok: true };
  });

  // One workout's studio: an existing one, or a name.
  app.post('/api/workouts/:id/studio', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    const to = z
      .object({ studioId: z.string().min(1).max(64).optional(), name: nameSchema.optional() })
      .refine((value) => Boolean(value.studioId) !== Boolean(value.name), 'Give a studio or a name')
      .parse(req.body);
    if (!db.transaction(() => setWorkoutStudio(scope, id, to))()) throw new HttpError(404, 'No such workout');
    publish(session.homeId, 'studio.updated', id);
    return { ok: true };
  });
}
