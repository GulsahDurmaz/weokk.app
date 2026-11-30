import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTH_PER_IP_PER_10_MIN, INVITES_PER_IP_PER_HOUR } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { createRateLimiter } from '../src/rateLimit.ts';
import { as, freshDb, newHome, ORIGIN } from './helpers.ts';

test('the limiter counts per key inside a moving window', () => {
  const limit = createRateLimiter(3, 1000);
  assert.deepEqual([limit.allow('a', 0), limit.allow('a', 100), limit.allow('a', 200)], [true, true, true]);
  assert.equal(limit.allow('a', 300), false);
  assert.equal(limit.allow('b', 300), true); // someone else is not affected
  assert.equal(limit.allow('a', 1001), true); // the first hit has left the window
  assert.equal(limit.allow('a', 1002), false); // a refused hit was not counted, but two are still inside
});

test('sign-in and invite checks are limited per address', async () => {
  const app = buildApp(freshDb(), { origin: ORIGIN, logger: false });
  const from = (ip: string) => ({ 'x-forwarded-for': ip });
  const login = (ip: string) => app.inject({ method: 'POST', url: '/api/login/options', headers: from(ip) });
  const check = (ip: string) => app.inject({ method: 'POST', url: '/api/invites/check', headers: from(ip), payload: { token: 'nope' } });

  // The sign-in routes share one allowance.
  for (let index = 0; index < AUTH_PER_IP_PER_10_MIN - 1; index += 1) assert.equal((await login('203.0.113.7')).statusCode, 200);
  assert.notEqual((await check('203.0.113.7')).statusCode, 429);
  const refused = await login('203.0.113.7');
  assert.equal(refused.statusCode, 429);
  assert.match(refused.json().error, /Too many/);
  assert.equal((await check('203.0.113.7')).statusCode, 429);

  // Another address signs in as usual, and other routes are not limited.
  assert.equal((await login('203.0.113.8')).statusCode, 200);
  assert.equal((await app.inject({ url: '/health', headers: from('203.0.113.7') })).statusCode, 200);
});

test('creating invites is limited per address', async () => {
  const db = freshDb();
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const owner = newHome(db, 'G');
  const session = as(db, owner.memberId);
  const invite = (ip: string) => app.inject({ method: 'POST', url: '/api/invites', headers: { ...session, 'x-forwarded-for': ip } });

  for (let index = 0; index < INVITES_PER_IP_PER_HOUR; index += 1) assert.equal((await invite('203.0.113.7')).statusCode, 200);
  assert.equal((await invite('203.0.113.7')).statusCode, 429);
  // Signing in still works for that address: the two allowances are separate.
  assert.equal((await app.inject({ method: 'POST', url: '/api/login/options', headers: { 'x-forwarded-for': '203.0.113.7' } })).statusCode, 200);
});
