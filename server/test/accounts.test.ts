import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { Me } from '@weok/shared';
import {
  findMemberByRecoveryCode,
  InviteError,
  makeSystemAdmin,
  recoverMember,
  registerFromInvite,
} from '../src/accounts.ts';
import { buildApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import type { Db } from '../src/db.ts';
import { localNow } from '../src/home.ts';
import { createInvite, findValidInvite, JOIN_HOME_TTL_MS } from '../src/invites.ts';
import { migrate } from '../src/migrate.ts';
import { homeScope } from '../src/scope.ts';
import { createSession, findSession, SESSION_COOKIE, sessionCookie } from '../src/sessions.ts';
import { RECOVERY_WORD_COUNT, WORDS } from '../src/words.ts';

const ORIGIN = 'http://localhost:5173';
let credentials = 0;

function freshDb(): Db {
  const db = openDb(':memory:');
  migrate(db, path.resolve(import.meta.dirname, '..', 'migrations'));
  return db;
}

function register(db: Db, token: string, initial: string, now?: Date) {
  credentials += 1;
  return registerFromInvite(db, {
    token,
    profile: { initial, birthday: '1990-01-01' },
    userHandle: `handle-${credentials}`,
    passkey: { id: `credential-${credentials}`, publicKey: new Uint8Array([1, 2, 3]), counter: 0 },
    now,
  });
}

/** A home with its owner, created through a new_home invite. */
function newHome(db: Db, initial: string) {
  const member = register(db, createInvite(db, { kind: 'new_home' }).token, initial);
  const { homeId } = findSession(db, createSession(db, member.memberId))!;
  return { ...member, homeId };
}

test('a new_home invite creates a home and its owner, exactly once', () => {
  const db = freshDb();
  const { token } = createInvite(db, { kind: 'new_home' });

  const { memberId } = register(db, token, 'G');
  const member = db.prepare('SELECT role, initial FROM members WHERE id = ?').get(memberId);
  assert.deepEqual(member, { role: 'owner', initial: 'G' });

  assert.equal(findValidInvite(db, token), undefined);
  assert.throws(() => register(db, token, 'X'), InviteError);
  assert.equal(db.prepare('SELECT count(*) FROM homes').pluck().get(), 1);
  assert.equal(db.prepare('SELECT count(*) FROM members').pluck().get(), 1);
});

test('invite tokens and recovery codes are stored only as hashes', () => {
  const db = freshDb();
  const { token } = createInvite(db, { kind: 'new_home' });
  const { recoveryCode } = register(db, token, 'G');

  const stored = JSON.stringify([
    db.prepare('SELECT * FROM invites').all(),
    db.prepare('SELECT * FROM members').all(),
  ]);
  assert.ok(!stored.includes(token));
  assert.ok(!stored.includes(recoveryCode));
});

test('a join_home invite adds a member to the inviter\'s home and lasts 48 hours', () => {
  const db = freshDb();
  const home = newHome(db, 'G');
  const now = new Date('2026-01-01T00:00:00Z');
  const invite = () => createInvite(db, { kind: 'join_home', homeId: home.homeId, createdBy: home.memberId, now });

  const { memberId } = register(db, invite().token, 'E', new Date(now.getTime() + JOIN_HOME_TTL_MS - 1000));
  assert.deepEqual(db.prepare('SELECT home_id, role FROM members WHERE id = ?').get(memberId), {
    home_id: home.homeId,
    role: 'member',
  });

  const late = new Date(now.getTime() + JOIN_HOME_TTL_MS + 1000);
  assert.throws(() => register(db, invite().token, 'X', late), InviteError);
});

test('a recovery code is 12 words from a 256-word list', () => {
  assert.equal(new Set(WORDS).size, 256);
  assert.equal(WORDS.length, 256);
  const db = freshDb();
  const { recoveryCode } = newHome(db, 'G');
  const words = recoveryCode.split(' ');
  assert.equal(words.length, RECOVERY_WORD_COUNT);
  assert.ok(words.every((word) => WORDS.includes(word)));
});

test('recovery replaces passkeys and sessions and rotates the code', () => {
  const db = freshDb();
  const { memberId, recoveryCode } = newHome(db, 'G');
  const oldSession = createSession(db, memberId);

  // Typed back sloppily: upper case, extra spaces and line breaks.
  const typed = `  ${recoveryCode.toUpperCase().replaceAll(' ', ' \n ')} `;
  assert.equal(findMemberByRecoveryCode(db, typed)?.id, memberId);

  const next = recoverMember(db, memberId, { id: 'replacement', publicKey: new Uint8Array([9]), counter: 0 });
  assert.deepEqual(
    db.prepare('SELECT credential_id FROM passkeys WHERE member_id = ?').pluck().all(memberId),
    ['replacement'],
  );
  assert.equal(findSession(db, oldSession), undefined);
  assert.equal(findMemberByRecoveryCode(db, recoveryCode), undefined);
  assert.equal(findMemberByRecoveryCode(db, next.recoveryCode)?.id, memberId);
});

test('the owner can give someone in the home a new recovery code; nobody else can', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = register(db, createInvite(db, { kind: 'join_home', homeId: g.homeId, createdBy: g.memberId }).token, 'E');
  const other = newHome(db, 'F');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const ask = (as: string | null, memberId: string) =>
    app.inject({
      method: 'POST',
      url: `/api/members/${memberId}/recovery-code`,
      headers: as ? { cookie: `${SESSION_COOKIE}=${createSession(db, as)}`, origin: ORIGIN } : { origin: ORIGIN },
    });
  const hash = () => db.prepare('SELECT recovery_hash FROM members WHERE id = ?').pluck().get(e.memberId);
  const before = hash();

  // Not signed in, a plain member, or the owner of another home: refused, nothing changes.
  assert.equal((await ask(null, e.memberId)).statusCode, 401);
  assert.equal((await ask(e.memberId, g.memberId)).statusCode, 403);
  assert.equal((await ask(e.memberId, e.memberId)).statusCode, 403);
  assert.equal((await ask(other.memberId, e.memberId)).statusCode, 404);
  assert.equal(hash(), before);
  assert.equal(findMemberByRecoveryCode(db, e.recoveryCode)?.id, e.memberId);

  // The owner: E gets a new code. It is 12 words, stored only as a hash, and E's passkey
  // and sessions stay until it is used.
  const session = createSession(db, e.memberId);
  const made = await ask(g.memberId, e.memberId);
  assert.equal(made.statusCode, 200);
  const { recoveryCode } = made.json() as { recoveryCode: string };
  assert.equal(recoveryCode.split(' ').length, RECOVERY_WORD_COUNT);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM members').all()).includes(recoveryCode));
  assert.equal(findMemberByRecoveryCode(db, e.recoveryCode), undefined); // the lost one is dead
  assert.equal(findMemberByRecoveryCode(db, recoveryCode)?.id, e.memberId); // still the same person
  assert.ok(findSession(db, session));
  assert.equal(db.prepare('SELECT count(*) FROM passkeys WHERE member_id = ?').pluck().get(e.memberId), 1);
  assert.equal(db.prepare('SELECT count(*) FROM members WHERE home_id = ?').pluck().get(g.homeId), 2); // no second E
  assert.equal(findMemberByRecoveryCode(db, g.recoveryCode)?.id, g.memberId); // the owner's own code is untouched
  await app.close();
});

test('sessions last 30 days and the cookie is HttpOnly, Lax and Secure off localhost', () => {
  const db = freshDb();
  const { memberId } = newHome(db, 'G');
  const now = new Date('2026-01-01T00:00:00Z');
  const token = createSession(db, memberId, now);
  const days = (n: number) => new Date(now.getTime() + n * 24 * 60 * 60 * 1000);
  assert.ok(findSession(db, token, days(29)));
  assert.equal(findSession(db, token, days(31)), undefined);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM sessions').all()).includes(token));

  const local = sessionCookie('t', false);
  assert.match(local, /HttpOnly/);
  assert.match(local, /SameSite=Lax/);
  assert.match(local, /Max-Age=2592000/);
  assert.doesNotMatch(local, /Secure/);
  assert.match(sessionCookie('t', true), /; Secure/);
});

test('one home cannot read another home\'s data', async () => {
  const db = freshDb();
  const a = newHome(db, 'A');
  const b = newHome(db, 'B');
  const partner = register(
    db,
    createInvite(db, { kind: 'join_home', homeId: a.homeId, createdBy: a.memberId }).token,
    'P',
  );

  // Through the scope helper: B's rows are invisible and untouchable from A's scope.
  const scopeA = homeScope(db, a.homeId);
  const members = 'SELECT id FROM members WHERE home_id = :home_id ORDER BY rowid';
  assert.deepEqual(scopeA.all<{ id: string }>(members).map((m) => m.id), [a.memberId, partner.memberId]);
  assert.equal(
    scopeA.get('SELECT id FROM members WHERE home_id = :home_id AND id = :id', { id: b.memberId }),
    undefined,
  );
  assert.equal(
    scopeA.run("UPDATE members SET initial = 'X' WHERE home_id = :home_id AND id = :id", { id: b.memberId }).changes,
    0,
  );
  // A caller cannot point the scope at another home...
  assert.deepEqual(
    scopeA.all<{ id: string }>(members, { home_id: b.homeId }).map((m) => m.id),
    [a.memberId, partner.memberId],
  );
  // ...and cannot run a query that is not scoped at all.
  assert.throws(() => scopeA.all('SELECT id FROM members'), /:home_id/);

  // Through the API: each session only ever sees its own home.
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const as = (memberId: string) => ({ cookie: `${SESSION_COOKIE}=${createSession(db, memberId)}` });
  const meA = (await app.inject({ url: '/api/me', headers: as(a.memberId) })).json<Me>();
  const meB = (await app.inject({ url: '/api/me', headers: as(b.memberId) })).json<Me>();
  assert.deepEqual(meA.members.map((m) => [m.id, m.initial]), [
    [a.memberId, 'A'],
    [partner.memberId, 'P'],
  ]);
  assert.deepEqual(meB.members.map((m) => [m.id, m.initial]), [[b.memberId, 'B']]);

  // Settings changed in one home never touch another home or another member.
  const patch = (url: string, memberId: string, payload: object) =>
    app.inject({ method: 'PATCH', url, headers: as(memberId), payload });
  assert.equal((await patch('/api/home', a.memberId, { name: 'Ours', metOn: '2020-06-01' })).statusCode, 200);
  assert.equal((await patch('/api/me', a.memberId, { weeklyTarget: 4, birthday: '1991-02-03' })).statusCode, 200);
  assert.equal((await patch('/api/me', a.memberId, { weeklyTarget: 99 })).statusCode, 400);
  assert.deepEqual(db.prepare('SELECT name, met_on FROM homes ORDER BY rowid').all(), [
    { name: 'Ours', met_on: '2020-06-01' },
    { name: '', met_on: null },
  ]);
  assert.deepEqual(db.prepare('SELECT weekly_target FROM members ORDER BY rowid').pluck().all(), [4, null, null]);

  // An invite made by B leads into B's home, never A's.
  const made = await app.inject({ method: 'POST', url: '/api/invites', headers: as(b.memberId) });
  const token = made.json<{ url: string }>().url.split('#')[1]!;
  assert.equal(findValidInvite(db, token)?.home_id, b.homeId);

  assert.equal((await app.inject({ url: '/api/me' })).statusCode, 401);
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/invites', headers: { ...as(a.memberId), origin: 'https://evil.example' } }))
      .statusCode,
    403,
  );
  await app.close();
});

test('owning a home does not make someone a system admin', async () => {
  const db = freshDb();
  const first = newHome(db, 'G'); // first home on an empty database: system admin
  const friend = newHome(db, 'F'); // a friend couple, also via a new_home invite
  const friendPartner = register(
    db,
    createInvite(db, { kind: 'join_home', homeId: friend.homeId, createdBy: friend.memberId }).token,
    'P',
  );

  const flags = db.prepare('SELECT id, role, is_system_admin AS admin FROM members ORDER BY rowid').all();
  assert.deepEqual(flags, [
    { id: first.memberId, role: 'owner', admin: 1 },
    { id: friend.memberId, role: 'owner', admin: 0 },
    { id: friendPartner.memberId, role: 'member', admin: 0 },
  ]);

  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const as = (memberId: string) => ({ cookie: `${SESSION_COOKIE}=${createSession(db, memberId)}` });
  const newHomeInvite = (memberId?: string) =>
    app.inject({ method: 'POST', url: '/api/admin/invites', headers: memberId ? as(memberId) : {} });
  const stats = (memberId: string) => app.inject({ url: '/api/admin/stats', headers: as(memberId) });
  const invites = () => db.prepare('SELECT count(*) FROM invites').pluck().get();

  // Neither the friend home's owner nor its member can create a new_home invite or see totals.
  const before = invites();
  for (const memberId of [friend.memberId, friendPartner.memberId]) {
    assert.equal((await newHomeInvite(memberId)).statusCode, 403);
    assert.equal((await stats(memberId)).statusCode, 403);
    assert.equal((await app.inject({ url: '/api/me', headers: as(memberId) })).json<Me>().member.isSystemAdmin, false);
  }
  assert.equal((await newHomeInvite()).statusCode, 401);
  assert.equal(invites(), before);

  // The system admin can do both.
  const made = await newHomeInvite(first.memberId);
  assert.equal(made.statusCode, 200);
  const token = made.json<{ url: string }>().url.split('#')[1]!;
  assert.equal(findValidInvite(db, token)?.kind, 'new_home');
  assert.deepEqual((await stats(first.memberId)).json(), { homes: 2 });

  // The flag is granted only explicitly (the CLI's make-admin).
  assert.equal(makeSystemAdmin(db, 'no-such-member'), false);
  assert.equal(makeSystemAdmin(db, friend.memberId), true);
  assert.equal((await newHomeInvite(friend.memberId)).statusCode, 200);
  assert.equal((await newHomeInvite(friendPartner.memberId)).statusCode, 403);
  await app.close();
});

test('migration 003 turns home admins into owners and flags only the first home', () => {
  const db = openDb(':memory:');
  const dir = path.resolve(import.meta.dirname, '..', 'migrations');
  // Apply 001 and 002 only, as on a database created before 003 existed.
  db.exec(fs.readFileSync(path.join(dir, '001_init.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(dir, '002_accounts.sql'), 'utf8'));
  db.exec("INSERT INTO homes (name) VALUES (''), ('')");
  db.exec(`INSERT INTO members (home_id, role, initial) VALUES
    (1, 'admin', 'A'), (1, 'member', 'B'), (2, 'admin', 'C')`);
  db.exec(fs.readFileSync(path.join(dir, '003_system_admin.sql'), 'utf8'));

  assert.deepEqual(db.prepare('SELECT initial, role, is_system_admin AS admin FROM members ORDER BY id').all(), [
    { initial: 'A', role: 'owner', admin: 1 },
    { initial: 'B', role: 'member', admin: 0 },
    { initial: 'C', role: 'owner', admin: 0 },
  ]);
  assert.throws(() => db.exec("UPDATE members SET role = 'admin'"), /CHECK/);
});

test('GET /api/home returns the four circles, empty on day one', async () => {
  const db = freshDb();
  const { memberId } = newHome(db, 'G');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  assert.equal((await app.inject({ url: '/api/home' })).statusCode, 401);
  const response = await app.inject({
    url: '/api/home',
    headers: { cookie: `${SESSION_COOKIE}=${createSession(db, memberId)}` },
  });
  assert.deepEqual(response.json(), {
    circles: ['meals', 'shopping', 'exercise', 'events'].map((section) => ({
      section,
      size: 0,
      state: 'empty',
      lift: 0,
    })),
  });
  await app.close();
});

test('local time is computed in the home\'s time zone, Monday = 1', () => {
  // Sunday 23:30 UTC is already Monday 00:30 in Berlin (winter time).
  const date = new Date('2026-11-29T23:30:00Z');
  assert.deepEqual(localNow('UTC', date), { weekday: 7, minutes: 23 * 60 + 30 });
  assert.deepEqual(localNow('Europe/Berlin', date), { weekday: 1, minutes: 30 });
});

test('migration 005 gives every row a UUID and keeps all relations', () => {
  const db = openDb(':memory:');
  const dir = path.resolve(import.meta.dirname, '..', 'migrations');
  const apply = (name: string) => db.exec(fs.readFileSync(path.join(dir, name), 'utf8'));
  // A database from before 005, with integer ids.
  for (const name of ['001_init.sql', '002_accounts.sql', '003_system_admin.sql', '004_home_settings.sql']) apply(name);
  db.exec(`
    INSERT INTO homes (name, met_on) VALUES ('First', '2020-06-01'), ('Second', NULL);
    INSERT INTO members (home_id, role, is_system_admin, initial, user_handle, recovery_hash) VALUES
      (1, 'owner', 1, 'A', 'ha', 'ra'), (1, 'member', 0, 'B', 'hb', 'rb'), (2, 'owner', 0, 'C', 'hc', 'rc');
    INSERT INTO passkeys (member_id, credential_id, public_key, counter) VALUES (1, 'cred-a', x'0102', 7), (3, 'cred-c', x'03', 0);
    INSERT INTO invites (token_hash, kind, home_id, created_by, expires_at) VALUES
      ('t1', 'new_home', NULL, NULL, '2999-01-01'), ('t2', 'join_home', 2, 3, '2999-01-01');
    INSERT INTO sessions (token_hash, member_id, expires_at) VALUES ('s1', 2, '2999-01-01');
  `);
  apply('005_uuid_ids.sql');

  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const ids = ['homes', 'members', 'passkeys', 'invites', 'sessions'].flatMap(
    (table) => db.prepare(`SELECT id FROM ${table}`).pluck().all() as string[],
  );
  assert.equal(ids.length, 10);
  assert.ok(ids.every((id) => uuid.test(id)), ids.join(' '));
  assert.equal(new Set(ids).size, ids.length);

  assert.deepEqual(
    db.prepare(`SELECT m.initial, m.role, m.is_system_admin AS admin, h.name AS home
                FROM members m JOIN homes h ON h.id = m.home_id ORDER BY m.rowid`).all(),
    [
      { initial: 'A', role: 'owner', admin: 1, home: 'First' },
      { initial: 'B', role: 'member', admin: 0, home: 'First' },
      { initial: 'C', role: 'owner', admin: 0, home: 'Second' },
    ],
  );
  assert.deepEqual(
    db.prepare(`SELECT p.credential_id, p.counter, m.initial FROM passkeys p JOIN members m ON m.id = p.member_id ORDER BY p.rowid`).all(),
    [
      { credential_id: 'cred-a', counter: 7, initial: 'A' },
      { credential_id: 'cred-c', counter: 0, initial: 'C' },
    ],
  );
  assert.deepEqual(
    db.prepare(`SELECT i.token_hash, h.name AS home, m.initial AS by FROM invites i
                LEFT JOIN homes h ON h.id = i.home_id LEFT JOIN members m ON m.id = i.created_by ORDER BY i.rowid`).all(),
    [
      { token_hash: 't1', home: null, by: null },
      { token_hash: 't2', home: 'Second', by: 'C' },
    ],
  );
  assert.equal(
    db.prepare(`SELECT m.initial FROM sessions s JOIN members m ON m.id = s.member_id`).pluck().get(),
    'B',
  );
  assert.equal(db.prepare("SELECT met_on FROM homes WHERE name = 'First'").pluck().get(), '2020-06-01');
  // Deleting a home still deletes everything that belongs to it.
  db.exec("DELETE FROM homes WHERE name = 'First'");
  assert.deepEqual(db.prepare('SELECT initial FROM members').pluck().all(), ['C']);
  assert.equal(db.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
});
