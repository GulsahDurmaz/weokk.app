import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LiveEvent } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { as, freshDb, join, newHome, ORIGIN } from './helpers.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

test('an event from one home never reaches another home\'s socket', async () => {
  const db = freshDb();
  const a = newHome(db, 'A');
  const partner = join(db, a, 'P');
  const b = newHome(db, 'B');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  await app.ready();

  const listen = async (memberId: string) => {
    const socket = await app.injectWS('/api/ws', { headers: as(db, memberId) });
    const events: LiveEvent[] = [];
    socket.on('message', (data: unknown) => events.push(JSON.parse(String(data))));
    return { socket, events };
  };
  const [ofA, ofPartner, ofB] = [await listen(a.memberId), await listen(partner.memberId), await listen(b.memberId)];
  const types = (events: LiveEvent[]) => events.map((event) => event.type);

  // A writes: both people in home A hear it, home B hears nothing.
  const created = await app.inject({
    method: 'POST',
    url: '/api/items',
    headers: as(db, a.memberId),
    payload: { name: 'Milk', kind: 'staple' },
  });
  const { id } = created.json<{ id: string }>();
  await settle();
  assert.deepEqual(types(ofA.events), ['item.created', 'home.state']);
  assert.deepEqual(ofPartner.events, ofA.events);
  assert.deepEqual(ofB.events, []);
  assert.deepEqual(ofA.events[0], { type: 'item.created', id, data: { name: 'Milk', kind: 'staple' } });
  // The home screen state travels with every write, so the home screen needs no refetch.
  const state = ofA.events[1]!;
  assert.ok(state.type === 'home.state' && state.data.circles.length === 4);
  assert.equal(state.type === 'home.state' && state.data.circles[1]!.state, 'normal');

  // Every kind of write is announced, still only inside its own home.
  const call = (method: 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: as(db, partner.memberId), payload });
  await call('PATCH', `/api/items/${id}`, { state: 'home' });
  await call('DELETE', `/api/items/${id}`);
  await call('PATCH', '/api/home', { shoppingTime: '5 18:00' });
  await call('PATCH', '/api/me', { weeklyTarget: 3 });
  await settle();
  assert.deepEqual(
    types(ofA.events).filter((type) => type !== 'home.state'),
    ['item.created', 'item.updated', 'item.deleted', 'home.updated', 'member.updated'],
  );
  assert.deepEqual(ofB.events, []);

  // And the other way round.
  await app.inject({ method: 'PATCH', url: '/api/me', headers: as(db, b.memberId), payload: { weeklyTarget: 2 } });
  await settle();
  assert.deepEqual(types(ofB.events), ['member.updated', 'home.state']);
  assert.equal(ofA.events.length, 10);

  // A closed socket leaves its channel; the rest keep working.
  ofPartner.socket.terminate();
  await settle();
  await app.inject({ method: 'PATCH', url: '/api/me', headers: as(db, a.memberId), payload: { weeklyTarget: 5 } });
  await settle();
  assert.equal(ofA.events.length, 12);
  assert.equal(ofPartner.events.length, 10);

  for (const { socket } of [ofA, ofB]) socket.terminate();
  await app.close();
});

test('the socket needs a valid session and the app\'s own origin', async () => {
  const db = freshDb();
  const a = newHome(db, 'A');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  await app.ready();

  const closeCode = async (headers: Record<string, string>) => {
    const socket = await app.injectWS('/api/ws', { headers });
    if (socket.readyState === socket.CLOSED) return 'closed';
    return new Promise((resolve) => {
      socket.on('close', (code: number) => resolve(code));
      setTimeout(() => resolve('still open'), 500);
    });
  };
  assert.equal(await closeCode({}), 1008);
  assert.equal(await closeCode({ cookie: 'weok_session=made-up' }), 1008);
  assert.equal(await closeCode({ ...as(db, a.memberId), origin: 'https://evil.example' }), 1008);

  const socket = await app.injectWS('/api/ws', { headers: { ...as(db, a.memberId), origin: ORIGIN } });
  await settle();
  assert.equal(socket.readyState, socket.OPEN);
  socket.terminate();
  await app.close();
});
