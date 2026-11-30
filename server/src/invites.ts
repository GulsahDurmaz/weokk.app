import { randomUUID } from 'node:crypto';
import type { Db } from './db.ts';
import { randomToken, sha256 } from './crypto.ts';

export type InviteKind = 'new_home' | 'join_home';

export const NEW_HOME_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const JOIN_HOME_TTL_MS = 48 * 60 * 60 * 1000;

export interface Invite {
  id: string;
  kind: InviteKind;
  home_id: string | null;
  /** The owner of the home this invite creates becomes a system admin. Command line only. */
  grants_admin: number;
}

type NewInvite =
  | { kind: 'new_home'; ttlMs?: number; now?: Date; /** Only the server's command line sets this. */ admin?: boolean }
  | { kind: 'join_home'; homeId: string; createdBy: string; now?: Date };

/** Creates an invite and returns the token. The token is not recoverable afterwards. */
export function createInvite(db: Db, invite: NewInvite): { token: string; expiresAt: string } {
  const now = invite.now ?? new Date();
  const ttlMs = invite.kind === 'new_home' ? (invite.ttlMs ?? NEW_HOME_TTL_MS) : JOIN_HOME_TTL_MS;
  const token = randomToken();
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
  db.prepare(
    'INSERT INTO invites (id, token_hash, kind, home_id, created_by, expires_at, grants_admin) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    randomUUID(),
    sha256(token),
    invite.kind,
    invite.kind === 'join_home' ? invite.homeId : null,
    invite.kind === 'join_home' ? invite.createdBy : null,
    expiresAt,
    invite.kind === 'new_home' && invite.admin ? 1 : 0,
  );
  return { token, expiresAt };
}

/** The invite for this token if it exists, is unused and has not expired. */
export function findValidInvite(db: Db, token: string, now = new Date()): Invite | undefined {
  return db
    .prepare(
      'SELECT id, kind, home_id, grants_admin FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?',
    )
    .get(sha256(token), now.toISOString()) as Invite | undefined;
}

/** The token goes in the URL fragment so it never reaches server or proxy logs. */
export function inviteUrl(origin: string, token: string): string {
  return `${origin}/invite#${token}`;
}
