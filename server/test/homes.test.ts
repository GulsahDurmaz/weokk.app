import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { HomeExport, Me } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import type { Db } from '../src/db.ts';
import { exerciseSummary } from '../src/exercise.ts';
import { deleteHome, leaveHome } from '../src/homes.ts';
import { createInvite } from '../src/invites.ts';
import { homeScope } from '../src/scope.ts';
import { SESSION_COOKIE } from '../src/sessions.ts';
import { as, event, freshDb, join, newHome, ORIGIN, register, workout } from './helpers.ts';

/** Every table that holds something of a home, with how to count that home's rows. */
const HOME_TABLES = [
  'members', 'foods', 'planned_meals', 'items', 'studios', 'studio_aliases', 'workouts', 'workout_titles',
  'recurring_sports', 'events', 'calendar_links', 'activity', 'nudges', 'push_subscriptions', 'invites',
];
const rows = (db: Db, table: string, homeId: string) => db.prepare(`SELECT count(*) FROM ${table} WHERE home_id = ?`).pluck().get(homeId) as number;
const ofMembers = (db: Db, table: string, memberIds: string[]) =>
  db.prepare(`SELECT count(*) FROM ${table} WHERE member_id IN (${memberIds.map(() => '?').join(',')})`).pluck().get(...memberIds) as number;

/** A home of two with something in every section, a calendar link and a notification subscription. */
async function fullHome(db: Db, app: ReturnType<typeof buildApp>, initials: [string, string]) {
  const owner = newHome(db, initials[0]);
  const partner = join(db, owner, initials[1]);
  const post = (memberId: string, url: string, payload: object) => app.inject({ method: 'POST', url, headers: as(db, memberId), payload });
  const food = (await post(owner.memberId, '/api/foods', { name: `${initials[0]} curry` })).json<{ id: string }>().id;
  await post(owner.memberId, '/api/meals', { foodId: food });
  await post(partner.memberId, '/api/items', { name: `${initials[0]} milk`, kind: 'staple' });
  await post(owner.memberId, '/api/items', { name: `${initials[0]} soap`, kind: 'oneoff' });
  const scope = homeScope(db, owner.homeId);
  scope.run("INSERT INTO studios (id, home_id, name, key) VALUES ('studio-' || :home_id, :home_id, 'Yoga', 'yoga')");
  scope.run("INSERT INTO studio_aliases (home_id, alias, studio_id) VALUES (:home_id, 'yoga', 'studio-' || :home_id)");
  workout(db, owner.homeId, owner.memberId, 'Yoga', '2026-11-02', '18:00');
  workout(db, owner.homeId, partner.memberId, 'Yoga', '2026-11-03', '07:00', 'Morning yoga');
  workout(db, owner.homeId, null, 'Yoga', '2026-11-04');
  scope.run("INSERT INTO workout_titles (home_id, title, member_id) VALUES (:home_id, 'morning yoga', :member)", { member: partner.memberId });
  scope.run("INSERT INTO recurring_sports (id, home_id, member_id, studio_id, weekday, time) VALUES ('rec-' || :home_id, :home_id, :member, 'studio-' || :home_id, 2, '07:00')", { member: partner.memberId });
  event(db, owner.homeId, 'Date night – Lucia', '2026-11-14', '20:00');
  scope.run("INSERT INTO calendar_links (id, home_id, kind, url_encrypted) VALUES ('link-' || :home_id, :home_id, 'us', 'secret-address')");
  scope.run("INSERT INTO push_subscriptions (id, home_id, member_id, endpoint_hash, subscription_encrypted) VALUES ('push-' || :home_id, :home_id, :member, 'hash-' || :home_id, 'secret-subscription')", { member: partner.memberId });
  await post(partner.memberId, '/api/nudges', { kind: 'book_sport' });
  await post(owner.memberId, '/api/invites', {});
  return { owner, partner, homeId: owner.homeId, members: [owner.memberId, partner.memberId] };
}

test('delete home: only the owner, only after typing DELETE; everything of that home goes, nothing of another', async () => {
  const db = freshDb();
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const ours = await fullHome(db, app, ['G', 'E']);
  const theirs = await fullHome(db, app, ['X', 'Y']);
  for (const table of HOME_TABLES) assert.ok(rows(db, table, ours.homeId) > 0, `${table} has something to delete`);
  const before = Object.fromEntries(HOME_TABLES.map((table) => [table, rows(db, table, theirs.homeId)]));
  const remove = (headers: Record<string, string>, payload: object) => app.inject({ method: 'DELETE', url: '/api/home', headers, payload });
  const ownerPhone = as(db, ours.owner.memberId);
  const partnerPhone = as(db, ours.partner.memberId);

  // Not signed in; not the owner (a member sees "Leave home" instead); not confirmed.
  assert.equal((await remove({}, { confirm: 'DELETE' })).statusCode, 401);
  const refused = await remove(partnerPhone, { confirm: 'DELETE' });
  assert.equal(refused.statusCode, 403);
  for (const confirm of ['', 'delete', 'DELETE ', 'yes']) assert.equal((await remove(ownerPhone, { confirm })).statusCode, 400, `"${confirm}"`);
  assert.equal((await remove(ownerPhone, {})).statusCode, 400);
  // The owner of another home cannot delete this one: the request is always about one's own.
  assert.equal(rows(db, 'members', ours.homeId), 2);

  const deleted = await remove(ownerPhone, { confirm: 'DELETE' });
  assert.equal(deleted.statusCode, 200);
  assert.match(String(deleted.headers['set-cookie']), new RegExp(`${SESSION_COOKIE}=;.*Max-Age=0`));

  // Everything of the home is gone: its data, its members, their sessions and passkeys.
  assert.equal(db.prepare('SELECT count(*) FROM homes WHERE id = ?').pluck().get(ours.homeId), 0);
  for (const table of HOME_TABLES) assert.equal(rows(db, table, ours.homeId), 0, table);
  assert.equal(ofMembers(db, 'sessions', ours.members), 0);
  assert.equal(ofMembers(db, 'passkeys', ours.members), 0);
  assert.equal(db.prepare('SELECT count(*) FROM job_runs WHERE scope = ?').pluck().get(ours.homeId), 0);
  // Nobody of that home is signed in any more, on any phone.
  assert.equal((await app.inject({ url: '/api/me', headers: ownerPhone })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/me', headers: partnerPhone })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/items', headers: partnerPhone })).statusCode, 401);

  // The other home has not lost a row, and its people are still signed in.
  assert.deepEqual(Object.fromEntries(HOME_TABLES.map((table) => [table, rows(db, table, theirs.homeId)])), before);
  assert.equal(ofMembers(db, 'passkeys', theirs.members), 2);
  const me = (await app.inject({ url: '/api/me', headers: as(db, theirs.owner.memberId) })).json() as Me;
  assert.deepEqual(me.members.map((member) => member.initial), ['X', 'Y']);
  assert.equal(exerciseSummary(homeScope(db, theirs.homeId), theirs.owner.memberId, 'Y', new Date('2026-11-30T12:00:00Z')).me.now.length, 1);

  // Deleting again, or a home that does not exist, changes nothing.
  assert.equal(deleteHome(db, ours.homeId), false);
  assert.equal(db.prepare('SELECT count(*) FROM homes').pluck().get(), 1);
  await app.close();
});

test('leave home: a member removes only themselves; the owner cannot leave', async () => {
  const db = freshDb();
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const home = await fullHome(db, app, ['G', 'E']);
  const other = await fullHome(db, app, ['X', 'Y']);
  const leave = (memberId: string) => app.inject({ method: 'POST', url: '/api/home/leave', headers: as(db, memberId), payload: {} });
  const partnerPhone = as(db, home.partner.memberId);

  // The owner deletes the home instead.
  assert.equal((await leave(home.owner.memberId)).statusCode, 403);
  assert.equal(rows(db, 'members', home.homeId), 2);
  assert.equal(leaveHome(db, other.homeId, home.partner.memberId), false); // not their home

  const left = await leave(home.partner.memberId);
  assert.equal(left.statusCode, 200);
  assert.match(String(left.headers['set-cookie']), /Max-Age=0/);
  assert.equal((await app.inject({ url: '/api/me', headers: partnerPhone })).statusCode, 401);

  // Only that person is gone, with their sign-in and what was personal.
  assert.deepEqual(db.prepare('SELECT initial FROM members WHERE home_id = ?').pluck().all(home.homeId), ['G']);
  for (const table of ['sessions', 'passkeys', 'push_subscriptions', 'recurring_sports', 'workout_titles']) {
    assert.equal(ofMembers(db, table, [home.partner.memberId]), 0, table);
  }
  // The home keeps everything it shares, and the owner is still signed in.
  const me = (await app.inject({ url: '/api/me', headers: as(db, home.owner.memberId) })).json() as Me;
  assert.deepEqual(me.members.map((member) => member.initial), ['G']);
  for (const table of ['foods', 'planned_meals', 'items', 'studios', 'events', 'calendar_links']) assert.ok(rows(db, table, home.homeId) > 0, table);
  assert.equal(rows(db, 'items', home.homeId), 2); // what E added stays on the list
  // Their workouts are still the home's calendar events: back in the pool, not deleted.
  assert.equal(rows(db, 'workouts', home.homeId), 3);
  const summary = exerciseSummary(homeScope(db, home.homeId), home.owner.memberId, 'Y', new Date('2026-11-30T12:00:00Z'));
  assert.deepEqual(summary.pool.map((entry) => entry.title).sort(), ['Morning yoga', 'Yoga']);
  assert.equal(summary.me.now.length, 1);
  assert.deepEqual(summary.others, []);
  // The other home is as it was.
  assert.equal(rows(db, 'members', other.homeId), 2);
  // Now alone, the owner can still delete the home.
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/home', headers: as(db, home.owner.memberId), payload: { confirm: 'DELETE' } })).statusCode, 200);
  assert.equal(db.prepare('SELECT count(*) FROM homes').pluck().get(), 1);
  await app.close();
});

test('download my data: the whole home as JSON, for anyone in it, without secrets or other homes', async () => {
  const db = freshDb();
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const home = await fullHome(db, app, ['G', 'E']);
  await fullHome(db, app, ['X', 'Y']);

  assert.equal((await app.inject({ url: '/api/home/export' })).statusCode, 401);
  const response = await app.inject({ url: '/api/home/export', headers: as(db, home.partner.memberId) });
  assert.equal(response.statusCode, 200);
  assert.match(String(response.headers['content-disposition']), /^attachment; filename="weokk-\d{4}-\d{2}-\d{2}\.json"$/);
  const data = response.json() as HomeExport;

  assert.equal(data.app, 'weokk');
  assert.deepEqual(data.members.map((member) => [member.initial, member.role, member.birthday]), [['G', 'owner', '1990-01-01'], ['E', 'member', '1990-01-01']]);
  assert.deepEqual(data.foods.map((food) => food.name), ['G curry']);
  assert.deepEqual(data.plannedMeals.map((meal) => meal.food), ['G curry']);
  assert.deepEqual(data.shopping.map((item) => [item.name, item.kind, item.addedBy]), [['G milk', 'staple', 'E'], ['G soap', 'oneoff', 'G']]);
  assert.deepEqual(data.studios, ['Yoga']);
  assert.deepEqual(data.workouts.map((entry) => [entry.date, entry.title, entry.owner]), [['2026-11-02', 'Yoga', 'G'], ['2026-11-03', 'Morning yoga', 'E'], ['2026-11-04', 'Yoga', null]]);
  assert.deepEqual(data.repeatingSports, [{ person: 'E', studio: 'Yoga', weekday: 2, time: '07:00' }]);
  assert.deepEqual(data.dateNights, [{ title: 'Date night – Lucia', date: '2026-11-14', time: '20:00' }]);
  assert.deepEqual(data.nudges.map((nudge) => [nudge.from, nudge.to, nudge.kind]), [['E', 'G', 'book_sport']]);
  assert.equal(data.calendarLinked, true);

  // Nothing secret, no internal ids, and nothing of the other home.
  const text = response.body;
  for (const secret of ['secret-address', 'secret-subscription', 'helper-credential', 'helper-handle', 'token', 'recovery', home.homeId, home.owner.memberId]) {
    assert.ok(!text.includes(secret), secret);
  }
  assert.ok(!text.includes('X curry') && !text.includes('X milk'));
  await app.close();
});

test('an admin invite brings system admin rights back; only the command line can make one', async () => {
  const db = freshDb();
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const first = newHome(db, 'G'); // the first home: its owner is the system admin
  const friends = newHome(db, 'F');
  const admins = () => db.prepare('SELECT count(*) FROM members WHERE is_system_admin = 1').pluck().get();
  assert.equal(admins(), 1);

  // The admin deletes their own home: nobody is system admin any more.
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/home', headers: as(db, first.memberId), payload: { confirm: 'DELETE' } })).statusCode, 200);
  assert.equal(admins(), 0);
  assert.equal((await app.inject({ method: 'POST', url: '/api/admin/invites', headers: as(db, friends.memberId), payload: {} })).statusCode, 403);
  // An ordinary new_home invite does not help: another home exists, so it is not "the first".
  const ordinary = register(db, createInvite(db, { kind: 'new_home' }).token, 'O');
  assert.equal(admins(), 0);

  // `weokk invite --admin` makes an invite whose owner becomes system admin.
  const again = register(db, createInvite(db, { kind: 'new_home', admin: true }).token, 'A');
  assert.equal(admins(), 1);
  const me = (await app.inject({ url: '/api/me', headers: as(db, again.memberId) })).json() as Me;
  assert.deepEqual([me.member.role, me.member.isSystemAdmin], ['owner', true]);
  assert.deepEqual((await app.inject({ url: '/api/admin/stats', headers: as(db, again.memberId) })).json(), { homes: 3 });

  // The invites made in the app never carry that right: not a system admin's, not a member's.
  const fromApp = (await app.inject({ method: 'POST', url: '/api/admin/invites', headers: as(db, again.memberId), payload: { admin: true } })).json<{ url: string }>();
  const viaApp = register(db, fromApp.url.split('#')[1]!, 'B');
  assert.equal(db.prepare('SELECT is_system_admin FROM members WHERE id = ?').pluck().get(viaApp.memberId), 0);
  assert.equal(db.prepare('SELECT is_system_admin FROM members WHERE id = ?').pluck().get(ordinary.memberId), 0);
  assert.equal(db.prepare('SELECT count(*) FROM invites WHERE grants_admin = 1').pluck().get(), 1);
  // Someone joining the admin's home is not an admin either.
  const partner = join(db, { homeId: me.members.length ? db.prepare('SELECT home_id FROM members WHERE id = ?').pluck().get(again.memberId) as string : '', memberId: again.memberId }, 'P');
  assert.equal(db.prepare('SELECT is_system_admin FROM members WHERE id = ?').pluck().get(partner.memberId), 0);
  await app.close();
});

test('the server command: `invite --admin` prints a link for a home whose owner becomes system admin', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weok-cli-'));
  const file = path.join(dir, 'weok.db');
  const cli = path.resolve(import.meta.dirname, '..', 'src', 'cli.ts');
  const run = (...args: string[]) =>
    execFileSync(process.execPath, [cli, ...args], { env: { ...process.env, WEOK_DB: file, WEOK_ORIGIN: 'https://weokk.app' }, encoding: 'utf8' });
  const link = (output: string) => /https:\/\/weokk\.app\/invite#(\S+)/.exec(output)![1]!;

  const plain = run('invite');
  assert.match(plain, /Single-use invite for a new home:/);
  const admin = run('invite', '--admin');
  assert.match(admin, /whose owner becomes a system admin/);

  const db = openDb(file);
  assert.deepEqual(db.prepare('SELECT kind, grants_admin FROM invites ORDER BY rowid').all(), [
    { kind: 'new_home', grants_admin: 0 },
    { kind: 'new_home', grants_admin: 1 },
  ]);
  // Two homes exist before the admin invite is used: it is not "the first home", and its
  // owner is a system admin all the same.
  const one = register(db, link(plain), 'G');
  db.prepare('UPDATE members SET is_system_admin = 0 WHERE id = ?').run(one.memberId);
  register(db, createInvite(db, { kind: 'new_home' }).token, 'F');
  const back = register(db, link(admin), 'A');
  assert.deepEqual(db.prepare('SELECT initial FROM members WHERE is_system_admin = 1').pluck().all(), ['A']);
  assert.ok(back.recoveryCode);
  // Single use, like every invite.
  assert.throws(() => register(db, link(admin), 'Z'), /invalid, expired or already used/);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
