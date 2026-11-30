import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Me } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { as, freshDb, join, newHome, ORIGIN } from './helpers.ts';

test('birthdays: every member can always set their own, and their partner’s; nobody else’s', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  const stranger = newHome(db, 'X');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  // As the browser sends it: with the session cookie and the page's own origin.
  const patch = (memberId: string, url: string, payload: object) =>
    app.inject({ method: 'PATCH', url, headers: { ...as(db, memberId), origin: ORIGIN }, payload });
  const me = async (memberId: string) => (await app.inject({ url: '/api/me', headers: as(db, memberId) })).json() as Me;
  const birthdays = async (memberId: string) => Object.fromEntries((await me(memberId)).members.map((member) => [member.initial, member.birthday]));

  // What the settings row does for "Your birthday": the owner, and the person who joined.
  assert.equal((await patch(g.memberId, `/api/members/${g.memberId}`, { birthday: '1993-07-08' })).statusCode, 200);
  assert.equal((await patch(e.memberId, `/api/members/${e.memberId}`, { birthday: '1991-03-14' })).statusCode, 200);
  assert.equal((await me(g.memberId)).member.birthday, '1993-07-08');
  assert.equal((await me(e.memberId)).member.birthday, '1991-03-14');
  // Again and again: it is never locked after the first time.
  assert.equal((await patch(g.memberId, `/api/members/${g.memberId}`, { birthday: '1993-07-09' })).statusCode, 200);
  assert.equal((await me(g.memberId)).member.birthday, '1993-07-09');
  // The older way, through one's own profile, stores the same value.
  assert.equal((await patch(g.memberId, '/api/me', { birthday: '1993-07-08' })).statusCode, 200);
  assert.deepEqual(await birthdays(e.memberId), { G: '1993-07-08', E: '1991-03-14' });

  // Date night settings: the partner's birthday ("E’s birthday") can be set by the other.
  assert.equal((await patch(g.memberId, `/api/members/${e.memberId}`, { birthday: '1991-03-15' })).statusCode, 200);
  assert.deepEqual(await birthdays(g.memberId), { G: '1993-07-08', E: '1991-03-15' });

  // Not a date, a day that does not exist, a day still to come, or nothing: refused, nothing changes.
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  for (const birthday of ['', '8.7.1993', '1993-02-30', tomorrow, null]) {
    assert.equal((await patch(g.memberId, `/api/members/${g.memberId}`, { birthday })).statusCode, 400, String(birthday));
  }
  // Today is allowed (a date field offers it).
  assert.equal((await patch(e.memberId, `/api/members/${e.memberId}`, { birthday: new Date().toISOString().slice(0, 10) })).statusCode, 200);
  assert.equal((await patch(e.memberId, `/api/members/${e.memberId}`, { birthday: '1991-03-15' })).statusCode, 200);

  // Another home's people are out of reach, and signing in is required.
  assert.equal((await patch(stranger.memberId, `/api/members/${g.memberId}`, { birthday: '2000-01-01' })).statusCode, 404);
  assert.equal((await patch(g.memberId, `/api/members/${stranger.memberId}`, { birthday: '2000-01-01' })).statusCode, 404);
  assert.equal((await app.inject({ method: 'PATCH', url: `/api/members/${g.memberId}`, payload: { birthday: '2000-01-01' } })).statusCode, 401);
  assert.deepEqual(await birthdays(g.memberId), { G: '1993-07-08', E: '1991-03-15' });
  assert.equal((await me(stranger.memberId)).member.birthday, '1990-01-01');
  await app.close();
});

test('birthdays: a demo visitor starts without one and can add it', async () => {
  const db = freshDb();
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const started = await app.inject({ method: 'POST', url: '/api/demo', payload: { initial: 'M', partnerInitial: 'J' } });
  const headers = { cookie: String(started.headers['set-cookie']).split(';')[0]!, origin: ORIGIN };
  const me = async () => (await app.inject({ url: '/api/me', headers })).json() as Me;

  // Nothing was asked at the start, so "Your birthday" says "Add".
  assert.equal((await me()).member.birthday, null);
  const { member } = await me();
  assert.equal((await app.inject({ method: 'PATCH', url: `/api/members/${member.id}`, headers, payload: { birthday: '1990-05-06' } })).statusCode, 200);
  assert.equal((await me()).member.birthday, '1990-05-06');
  // Resetting the demo's sample data keeps who the visitor is.
  await app.inject({ method: 'POST', url: '/api/demo/reset', headers });
  assert.equal((await me()).member.birthday, '1990-05-06');
  await app.close();
});
