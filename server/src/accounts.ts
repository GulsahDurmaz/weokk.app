import { randomUUID } from 'node:crypto';
import type { Db } from './db.ts';
import { sha256 } from './crypto.ts';
import { findValidInvite } from './invites.ts';
import { newRecoveryCode, normalizeRecoveryCode } from './words.ts';

export interface NewPasskey {
  id: string;
  publicKey: Uint8Array;
  counter: number;
  transports?: string[];
}

export interface Profile {
  initial: string;
  birthday: string;
}

export class InviteError extends Error {}

function insertPasskey(db: Db, memberId: string, passkey: NewPasskey): void {
  db.prepare(
    'INSERT INTO passkeys (id, member_id, credential_id, public_key, counter, transports) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    randomUUID(),
    memberId,
    passkey.id,
    Buffer.from(passkey.publicKey),
    passkey.counter,
    passkey.transports ? JSON.stringify(passkey.transports) : null,
  );
}

/**
 * Consumes an invite and creates the member with their first passkey — all or nothing.
 * A new_home invite also creates the home and makes the member its owner. Owning a home
 * grants nothing outside it: only the owner of the very first home on an empty database
 * becomes a system admin (everyone else needs `npm run make-admin`), or the owner of a
 * home created from an admin invite (`weokk invite --admin`, command line only).
 * Returns the recovery code, which exists in plain text only in this return value.
 */
export function registerFromInvite(
  db: Db,
  input: {
    token: string;
    profile: Profile;
    /** Only used by a new_home invite. */
    homeName?: string;
    userHandle: string;
    passkey: NewPasskey;
    now?: Date;
  },
): { memberId: string; recoveryCode: string } {
  const now = input.now ?? new Date();
  return db.transaction(() => {
    const invite = findValidInvite(db, input.token, now);
    if (!invite) throw new InviteError('Invite is invalid, expired or already used');
    db.prepare('UPDATE invites SET used_at = ? WHERE id = ?').run(now.toISOString(), invite.id);

    const isFirstHome =
      invite.kind === 'new_home' && db.prepare('SELECT 1 FROM homes WHERE demo = 0 LIMIT 1').get() === undefined; // a demo home is not a home
    let homeId = invite.home_id;
    if (invite.kind === 'new_home') {
      homeId = randomUUID();
      db.prepare('INSERT INTO homes (id, name) VALUES (?, ?)').run(homeId, input.homeName ?? '');
    }

    const recoveryCode = newRecoveryCode();
    const memberId = randomUUID();
    db.prepare(
      `INSERT INTO members (id, home_id, role, is_system_admin, initial, birthday, user_handle, recovery_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      memberId,
      homeId,
      invite.kind === 'new_home' ? 'owner' : 'member',
      // The first home's owner, or the owner from an invite made with `weokk invite --admin`.
      isFirstHome || (invite.kind === 'new_home' && invite.grants_admin === 1) ? 1 : 0,
      input.profile.initial,
      input.profile.birthday,
      input.userHandle,
      sha256(recoveryCode),
    );
    insertPasskey(db, memberId, input.passkey);
    return { memberId, recoveryCode };
  })();
}

/** Grants system admin rights. Only the CLI calls this. Returns false if there is no such member. */
export function makeSystemAdmin(db: Db, memberId: string): boolean {
  return db.prepare('UPDATE members SET is_system_admin = 1 WHERE id = ?').run(memberId).changes === 1;
}

export function findMemberByRecoveryCode(
  db: Db,
  code: string,
): { id: string; initial: string; user_handle: string } | undefined {
  return db
    .prepare('SELECT id, initial, user_handle FROM members WHERE recovery_hash = ?')
    .get(sha256(normalizeRecoveryCode(code))) as
    | { id: string; initial: string; user_handle: string }
    | undefined;
}

/**
 * A new recovery code for a member of a home, for someone who can no longer sign in and
 * has lost the code. The old code stops working; passkeys and sessions stay as they are
 * until the new code is used. Returns undefined when the member is not in that home.
 */
export function issueRecoveryCode(db: Db, homeId: string, memberId: string): { recoveryCode: string } | undefined {
  const recoveryCode = newRecoveryCode();
  const changed = db.prepare('UPDATE members SET recovery_hash = ? WHERE id = ? AND home_id = ?').run(sha256(recoveryCode), memberId, homeId);
  return changed.changes === 1 ? { recoveryCode } : undefined;
}

/**
 * Finishes a recovery: the new passkey replaces all old ones, every session is signed
 * out and the recovery code is rotated (the used one stops working).
 */
export function recoverMember(db: Db, memberId: string, passkey: NewPasskey): { recoveryCode: string } {
  return db.transaction(() => {
    db.prepare('DELETE FROM passkeys WHERE member_id = ?').run(memberId);
    db.prepare('DELETE FROM sessions WHERE member_id = ?').run(memberId);
    insertPasskey(db, memberId, passkey);
    const recoveryCode = newRecoveryCode();
    db.prepare('UPDATE members SET recovery_hash = ? WHERE id = ?').run(sha256(recoveryCode), memberId);
    return { recoveryCode };
  })();
}
