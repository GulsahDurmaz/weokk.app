import { randomUUID } from 'node:crypto';
import type { Db } from './db.ts';
import { randomToken, sha256 } from './crypto.ts';

export const SESSION_COOKIE = 'weok_session';
export const SESSION_TTL_S = 30 * 24 * 60 * 60;

export interface Session {
  memberId: string;
  homeId: string;
  isSystemAdmin: boolean;
}

export function createSession(db: Db, memberId: string, now = new Date()): string {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
  const token = randomToken();
  db.prepare('INSERT INTO sessions (id, token_hash, member_id, expires_at) VALUES (?, ?, ?, ?)').run(
    randomUUID(),
    sha256(token),
    memberId,
    new Date(now.getTime() + SESSION_TTL_S * 1000).toISOString(),
  );
  return token;
}

export function findSession(db: Db, token: string, now = new Date()): Session | undefined {
  const row = db
    .prepare(
      `SELECT m.id AS memberId, m.home_id AS homeId, m.is_system_admin AS isSystemAdmin
       FROM sessions s JOIN members m ON m.id = s.member_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(sha256(token), now.toISOString()) as
    | { memberId: string; homeId: string; isSystemAdmin: number }
    | undefined;
  return row && { ...row, isSystemAdmin: row.isSystemAdmin === 1 };
}

export function deleteSession(db: Db, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return undefined;
}

/** `secure` is false only when the app is served from http://localhost. */
export function sessionCookie(token: string, secure: boolean): string {
  return cookie(token, SESSION_TTL_S, secure);
}

export function clearedSessionCookie(secure: boolean): string {
  return cookie('', 0, secure);
}

function cookie(value: string, maxAge: number, secure: boolean): string {
  const attributes = [`${SESSION_COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (secure) attributes.push('Secure');
  return attributes.join('; ');
}
