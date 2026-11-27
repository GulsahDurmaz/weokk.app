import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { Circle, ShoppingList } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { addItem, listItems, setItemState, shoppingInput } from '../src/items.ts';
import { homeScope } from '../src/scope.ts';
import { minutesUntil, weekStart, zonedTime } from '../src/time.ts';
import { as, freshDb, join, newHome, ORIGIN } from './helpers.ts';

const names = (items: { name: string }[]) => items.map((item) => item.name);

test('staples are unknown, out or at home; one-offs go from needed to bought', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  const scope = homeScope(db, g.homeId);

  const milk = addItem(scope, g.memberId, { name: 'Milk', kind: 'staple' });
  const lemons = addItem(scope, e.memberId, { name: 'Lemons', kind: 'oneoff' });
  let list = listItems(scope);
  assert.deepEqual(list.staples, [
    { id: milk, name: 'Milk', kind: 'staple', state: 'unknown', forMeal: false, addedBy: 'G', boughtBy: null }, // nobody has looked yet
  ]);
  // Looked: it is out.
  setItemState(scope, g.memberId, milk, 'needed');
  assert.equal(listItems(scope).staples[0]!.state, 'needed');
  assert.deepEqual(list.needed, [
    { id: lemons, name: 'Lemons', kind: 'oneoff', state: 'needed', forMeal: false, addedBy: 'E', boughtBy: null },
  ]);
  assert.deepEqual(list.bought, []);

  // E buys both: the staple is at home again, the one-off leaves the list.
  setItemState(scope, e.memberId, milk, 'home');
  setItemState(scope, e.memberId, lemons, 'bought');
  list = listItems(scope);
  assert.equal(list.staples[0]!.state, 'home');
  assert.deepEqual(list.needed, []);
  assert.deepEqual(list.bought.map((item) => [item.name, item.boughtBy]), [['Milk', 'E'], ['Lemons', 'E']]);

  // Milk runs out again: needed, and no longer "bought this week".
  setItemState(scope, g.memberId, milk, 'needed');
  list = listItems(scope);
  assert.equal(list.staples[0]!.state, 'needed');
  assert.deepEqual(names(list.bought), ['Lemons']);

  // "Unknown" again: it is neither bought nor to buy, and no meal is waiting for it.
  setItemState(scope, e.memberId, milk, 'home');
  db.prepare('UPDATE items SET for_meal = 1 WHERE id = ?').run(milk);
  setItemState(scope, g.memberId, milk, 'unknown');
  list = listItems(scope);
  assert.deepEqual([list.staples[0]!.state, list.staples[0]!.forMeal, list.staples[0]!.boughtBy], ['unknown', false, null]);
  assert.deepEqual(names(list.bought), ['Lemons']);
  assert.throws(() => setItemState(scope, g.memberId, lemons, 'unknown'), /cannot be/); // only a staple can be unknown

  // A state that makes no sense for the kind is refused.
  assert.throws(() => setItemState(scope, g.memberId, milk, 'bought'), /cannot be/);
  assert.throws(() => setItemState(scope, g.memberId, lemons, 'home'), /cannot be/);
  assert.equal(setItemState(scope, g.memberId, 'no-such-item', 'needed'), false);
});

test('adding something already on the list does not duplicate it', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId);

  const milk = addItem(scope, g.memberId, { name: 'Milk', kind: 'staple' });
  setItemState(scope, g.memberId, milk, 'home');
  assert.equal(addItem(scope, g.memberId, { name: 'milk', kind: 'staple' }), milk);
  assert.equal(listItems(scope).staples[0]!.state, 'needed'); // asked for again: it is out
  // A staple a recipe asks for is needed from the start, for that meal.
  addItem(scope, g.memberId, { name: 'Rice', kind: 'staple', forFoodId: 'some-food' });
  const rice = listItems(scope).staples.find((item) => item.name === 'Rice')!;
  assert.deepEqual([rice.state, rice.forMeal], ['needed', true]);
  setItemState(scope, g.memberId, rice.id, 'unknown');

  const soap = addItem(scope, g.memberId, { name: 'Dish soap', kind: 'oneoff' });
  assert.equal(addItem(scope, g.memberId, { name: 'dish soap', kind: 'oneoff' }), soap);
  // Once bought, the same thing can be put on the list again.
  setItemState(scope, g.memberId, soap, 'bought');
  assert.notEqual(addItem(scope, g.memberId, { name: 'Dish soap', kind: 'oneoff' }), soap);
  assert.deepEqual(names(listItems(scope).needed), ['Dish soap']);
});

test('"bought this week" starts on Monday 00:00 in the home\'s time zone', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId); // Europe/Berlin by default
  const old = addItem(scope, g.memberId, { name: 'Last week', kind: 'oneoff' });
  const fresh = addItem(scope, g.memberId, { name: 'This week', kind: 'oneoff' });

  // Monday 30 Nov 2026 00:00 in Berlin is Sunday 23:00 UTC.
  setItemState(scope, g.memberId, old, 'bought', new Date('2026-11-29T22:59:00Z'));
  setItemState(scope, g.memberId, fresh, 'bought', new Date('2026-11-29T23:01:00Z'));
  const wednesday = new Date('2026-12-02T12:00:00Z');
  assert.deepEqual(names(listItems(scope, wednesday).bought), ['This week']);
  // A week later the list is empty again.
  assert.deepEqual(listItems(scope, new Date('2026-12-09T12:00:00Z')).bought, []);

  assert.equal(weekStart('Europe/Berlin', wednesday).toISOString(), '2026-11-29T23:00:00.000Z');
  assert.equal(weekStart('UTC', wednesday).toISOString(), '2026-11-30T00:00:00.000Z');
  // Summer time, and a Monday whose week starts in the previous month.
  assert.equal(weekStart('Europe/Berlin', new Date('2026-07-01T10:00:00Z')).toISOString(), '2026-06-28T22:00:00.000Z');
  assert.deepEqual(zonedTime('Europe/Berlin', new Date('2026-11-29T23:30:00Z')), {
    year: 2026, month: 11, day: 30, weekday: 1, minutes: 30,
  });
});

test('the home screen follows the list: empty ring, growing, red before shopping time', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId);
  const thursday = { weekday: 4, minutes: 12 * 60 };

  assert.equal(shoppingInput(scope, thursday), null); // never had an item: empty ring
  const milk = addItem(scope, g.memberId, { name: 'Milk', kind: 'staple' });
  addItem(scope, g.memberId, { name: 'Butter', kind: 'staple' });
  // Staples nobody has looked at do not count: nothing is known to be missing.
  assert.deepEqual(shoppingInput(scope, thursday), { needed: 0, minutesToShopping: 46 * 60 });
  addItem(scope, g.memberId, { name: 'Lemons', kind: 'oneoff' });
  setItemState(scope, g.memberId, milk, 'needed');
  // What counts: staples that are out and one-off items still to buy. Butter stays unknown.
  // Shopping time defaults to Saturday 10:00: 1 day 22 hours away.
  assert.deepEqual(shoppingInput(scope, thursday), { needed: 2, minutesToShopping: 46 * 60 });
  setItemState(scope, g.memberId, milk, 'home');
  assert.deepEqual(shoppingInput(scope, { weekday: 6, minutes: 9 * 60 }), { needed: 1, minutesToShopping: 60 });

  assert.equal(minutesUntil('6 10:00', { weekday: 6, minutes: 10 * 60 }), 0);
  assert.equal(minutesUntil('6 10:00', { weekday: 6, minutes: 10 * 60 + 1 }), 7 * 24 * 60 - 1);
  assert.equal(minutesUntil('1 08:30', { weekday: 7, minutes: 23 * 60 }), 9 * 60 + 30);
  assert.equal(minutesUntil('nonsense', thursday), null);

  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const home = (await app.inject({ url: '/api/home', headers: as(db, g.memberId) })).json<{ circles: Circle[] }>();
  const shopping = home.circles.find((circle) => circle.section === 'shopping')!;
  assert.notEqual(shopping.state, 'empty');
  assert.ok(shopping.size > 0);
  await app.close();
});

test('shopping API: one home cannot see or change another home\'s items', async () => {
  const db = freshDb();
  const a = newHome(db, 'A');
  const b = newHome(db, 'B');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const call = (memberId: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: as(db, memberId), payload });

  const created = await call(a.memberId, 'POST', '/api/items', { name: '  Olive oil ', kind: 'staple' });
  assert.equal(created.statusCode, 200);
  const { id } = created.json<{ id: string }>();
  await call(a.memberId, 'POST', '/api/items', { name: 'Batteries', kind: 'oneoff' });

  const listA = (await call(a.memberId, 'GET', '/api/items')).json<ShoppingList>();
  assert.deepEqual(names(listA.staples), ['Olive oil']);
  assert.deepEqual(names(listA.needed), ['Batteries']);
  assert.equal(listA.shoppingTime, '6 10:00');

  // B sees nothing of it and cannot touch it, even knowing the id.
  const listB = (await call(b.memberId, 'GET', '/api/items')).json<ShoppingList>();
  assert.deepEqual([listB.staples, listB.needed, listB.bought], [[], [], []]);
  assert.equal((await call(b.memberId, 'PATCH', `/api/items/${id}`, { state: 'home' })).statusCode, 404);
  assert.equal((await call(b.memberId, 'DELETE', `/api/items/${id}`)).statusCode, 404);
  assert.equal((await call(a.memberId, 'GET', '/api/items')).json<ShoppingList>().staples[0]!.state, 'unknown');

  // Validation and auth.
  assert.equal((await call(a.memberId, 'POST', '/api/items', { name: '   ', kind: 'oneoff' })).statusCode, 400);
  assert.equal((await call(a.memberId, 'POST', '/api/items', { name: 'x', kind: 'weekly' })).statusCode, 400);
  assert.equal((await call(a.memberId, 'PATCH', `/api/items/${id}`, { state: 'bought' })).statusCode, 400);
  assert.equal((await app.inject({ url: '/api/items' })).statusCode, 401);

  // The owner can change and remove it: out, at home, unknown again.
  for (const state of ['needed', 'home', 'needed', 'unknown', 'home']) {
    assert.equal((await call(a.memberId, 'PATCH', `/api/items/${id}`, { state })).statusCode, 200, state);
    assert.equal((await call(a.memberId, 'GET', '/api/items')).json<ShoppingList>().staples[0]!.state, state);
  }
  assert.equal((await call(a.memberId, 'PATCH', `/api/items/${id}`, { state: 'gone' })).statusCode, 400);
  assert.equal((await call(a.memberId, 'DELETE', `/api/items/${id}`)).statusCode, 200);
  assert.deepEqual((await call(a.memberId, 'GET', '/api/items')).json<ShoppingList>().staples, []);

  // The shopping time is a home setting.
  assert.equal((await call(a.memberId, 'PATCH', '/api/home', { shoppingTime: '5 18:30' })).statusCode, 200);
  assert.equal((await call(a.memberId, 'PATCH', '/api/home', { shoppingTime: 'Friday' })).statusCode, 400);
  assert.equal((await call(a.memberId, 'GET', '/api/items')).json<ShoppingList>().shoppingTime, '5 18:30');
  assert.equal((await call(b.memberId, 'GET', '/api/items')).json<ShoppingList>().shoppingTime, '6 10:00');
  await app.close();
});

test('migration: staples keep what they said; the table accepts "unknown" only for staples', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const insert = db.prepare('INSERT INTO items (id, home_id, name, kind, state) VALUES (?, ?, ?, ?, ?)');
  insert.run('out', g.homeId, 'Milk', 'staple', 'needed');
  insert.run('in', g.homeId, 'Eggs', 'staple', 'home');
  insert.run('once', g.homeId, 'Lemons', 'oneoff', 'needed');
  // The rebuild is run again over these rows, as it ran over the real ones.
  db.exec(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'migrations', '019_staple_unknown.sql'), 'utf8'));
  assert.deepEqual(db.prepare('SELECT id, state FROM items ORDER BY rowid').all(), [
    { id: 'out', state: 'needed' },
    { id: 'in', state: 'home' },
    { id: 'once', state: 'needed' },
  ]);
  insert.run('new', g.homeId, 'Butter', 'staple', 'unknown');
  assert.throws(() => insert.run('bad', g.homeId, 'Soap', 'oneoff', 'unknown'), /CHECK/);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
});
