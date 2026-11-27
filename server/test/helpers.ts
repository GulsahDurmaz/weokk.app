import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { registerFromInvite } from '../src/accounts.ts';
import { openDb } from '../src/db.ts';
import type { Db } from '../src/db.ts';
import { createInvite } from '../src/invites.ts';
import { migrate } from '../src/migrate.ts';
import { createSession, findSession, SESSION_COOKIE } from '../src/sessions.ts';

export const ORIGIN = 'http://localhost:5173';
let credentials = 0;

export function freshDb(): Db {
  const db = openDb(':memory:');
  migrate(db, path.resolve(import.meta.dirname, '..', 'migrations'));
  return db;
}

export function register(db: Db, token: string, initial: string, now?: Date) {
  credentials += 1;
  return registerFromInvite(db, {
    token,
    profile: { initial, birthday: '1990-01-01' },
    userHandle: `helper-handle-${credentials}`,
    passkey: { id: `helper-credential-${credentials}`, publicKey: new Uint8Array([1, 2, 3]), counter: 0 },
    now,
  });
}

/** A home with its owner, created through a new_home invite. */
export function newHome(db: Db, initial: string) {
  const member = register(db, createInvite(db, { kind: 'new_home' }).token, initial);
  const { homeId } = findSession(db, createSession(db, member.memberId))!;
  return { ...member, homeId };
}

/** Adds a partner to a home through a join_home invite. */
export function join(db: Db, home: { homeId: string; memberId: string }, initial: string) {
  const { token } = createInvite(db, { kind: 'join_home', homeId: home.homeId, createdBy: home.memberId });
  return register(db, token, initial);
}

/**
 * Puts a workout into a home the way its sport calendar would have, at the studio of
 * that name (if the home has one). The event's title is the studio unless another is given. Without a member it is in the pool.
 */
export function workout(db: Db, homeId: string, memberId: string | null, sport: string, date: string, time: string | null = null, title = sport): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO workouts (id, home_id, member_id, label, studio_id, title, date, time, source)
     VALUES (?, ?, ?, ?, (SELECT id FROM studios WHERE home_id = ? AND key = lower(?)), ?, ?, ?, 'calendar')`,
  ).run(id, homeId, memberId, sport, homeId, sport, title, date, time);
  return id;
}

/**
 * Puts an event into a home: as a linked calendar would have brought it in, or
 * ('manual') as one that was added in the app when that was still possible.
 */
export function event(db: Db, homeId: string, title: string, date: string, time: string | null = null, source: 'calendar' | 'manual' = 'calendar', note = ''): string {
  const id = randomUUID();
  db.prepare('INSERT INTO events (id, home_id, title, date, time, note, together, source) VALUES (?, ?, ?, ?, ?, ?, 1, ?)').run(id, homeId, title, date, time, note, source);
  return id;
}

/** Request headers that sign a member in. */
export function as(db: Db, memberId: string) {
  return { cookie: `${SESSION_COOKIE}=${createSession(db, memberId)}` };
}
