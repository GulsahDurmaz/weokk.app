import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Updates } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import type { Db } from '../src/db.ts';
import { } from '../src/exercise.ts';
import { ensureStudio } from '../src/studios.ts';
import { addItem, listItems, setItemState } from '../src/items.ts';
import { BACKUPS_KEPT, createJobs, lastOccurrence } from '../src/jobs.ts';
import { createBridge } from '../src/links.ts';
import { createPusher, encryptPayload, vapidAuthorization, vapidKeys } from '../src/push.ts';
import type { PushMessage } from '../src/push.ts';
import { homeScope } from '../src/scope.ts';
import { createCipher, newVapidKey } from '../src/secrets.ts';
import { as, event, freshDb, join, newHome, ORIGIN, workout } from './helpers.ts';

/** A browser's side of a push subscription. */
function browser() {
  const ecdh = createECDH('prime256v1');
  const p256dh = ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    subscription: (endpoint: string) => ({ endpoint, keys: { p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url') } }),
    /** Decrypts a message the way the browser does (RFC 8291). */
    decrypt(body: Buffer): string {
      const salt = body.subarray(0, 16);
      const keyLength = body[20]!;
      const senderPublic = body.subarray(21, 21 + keyLength);
      const encrypted = body.subarray(21 + keyLength);
      const shared = ecdh.computeSecret(senderPublic);
      const ikm = Buffer.from(hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), p256dh, senderPublic]), 32));
      const key = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
      const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
      const decipher = createDecipheriv('aes-128-gcm', key, nonce);
      decipher.setAuthTag(encrypted.subarray(encrypted.length - 16));
      const plain = Buffer.concat([decipher.update(encrypted.subarray(0, encrypted.length - 16)), decipher.final()]);
      assert.equal(plain[plain.length - 1], 2); // the "last record" delimiter
      return plain.subarray(0, plain.length - 1).toString('utf8');
    },
    p256dh,
    auth,
  };
}

/** A fake push service: records what is sent and answers with `status`. */
function pushService() {
  const state = { status: 201, sent: [] as { url: string; headers: Record<string, string>; body: Buffer }[] };
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    state.sent.push({ url: String(url), headers: init!.headers as Record<string, string>, body: Buffer.from(init!.body as Uint8Array) });
    return new Response(null, { status: state.status });
  }) as typeof fetch;
  return { state, fetcher };
}

test('push: the message is encrypted for the browser and signed with our VAPID key', () => {
  const device = browser();
  const body = encryptPayload(Buffer.from('{"title":"weok","body":"Günaydın ☀"}'), device.p256dh, device.auth);
  assert.equal(body.readUInt32BE(16), 4096);
  assert.equal(body[20], 65);
  assert.equal(device.decrypt(body), '{"title":"weok","body":"Günaydın ☀"}');
  // Every message uses a fresh salt and key pair.
  assert.notDeepEqual(encryptPayload(Buffer.from('x'), device.p256dh, device.auth), encryptPayload(Buffer.from('x'), device.p256dh, device.auth));
  // Another browser cannot read it.
  assert.throws(() => browser().decrypt(body));

  const vapid = vapidKeys(newVapidKey());
  assert.equal(Buffer.from(vapid.publicKey, 'base64url').length, 65);
  const now = new Date('2026-12-01T10:00:00Z');
  const header = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', vapid, 'https://weok.app', now);
  const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(header)!;
  assert.equal(key, vapid.publicKey);
  const [head, claims, signature] = token!.split('.') as [string, string, string];
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url').toString()), { typ: 'JWT', alg: 'ES256' });
  assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url').toString()), {
    aud: 'https://fcm.googleapis.com',
    exp: Math.floor(now.getTime() / 1000) + 12 * 3600,
    sub: 'https://weok.app',
  });
  // The signature verifies with the public key the browser subscribed with.
  const point = Buffer.from(vapid.publicKey, 'base64url');
  const publicKey = createPublicKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') },
  });
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
});

test('push subscriptions: known push services only, encrypted at rest, dropped when the browser forgets them', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  const scope = homeScope(db, g.homeId);
  const { state, fetcher } = pushService();
  const pusher = createPusher(db, createCipher(randomBytes(32)), { privateKey: newVapidKey(), subject: 'https://weok.app', fetcher });
  const phone = browser();
  const laptop = browser();
  const PHONE = 'https://web.push.apple.com/QGk-device-token';
  const LAPTOP = 'https://fcm.googleapis.com/fcm/send/laptop-token';

  for (const bad of ['https://evil.example/push', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://localhost/push']) {
    assert.throws(() => pusher.subscribe(scope, g.memberId, phone.subscription(bad)), /push service/, bad);
  }
  assert.throws(() => pusher.subscribe(scope, g.memberId, { endpoint: PHONE, keys: { p256dh: 'short', auth: 'short' } }), /Invalid/);

  pusher.subscribe(scope, g.memberId, phone.subscription(PHONE));
  pusher.subscribe(scope, g.memberId, laptop.subscription(LAPTOP));
  pusher.subscribe(scope, g.memberId, laptop.subscription(LAPTOP)); // again: still one row
  assert.equal(pusher.devices(scope, g.memberId), 2);
  const stored = JSON.stringify(db.prepare('SELECT * FROM push_subscriptions').all());
  assert.ok(!stored.includes('device-token') && !stored.includes('laptop-token') && !stored.includes(phone.auth.toString('base64url')));

  const message: PushMessage = { title: 'weok', body: 'Shopping in 2 hours', url: '/shopping' };
  assert.equal(await pusher.notify(g.homeId, [g.memberId, e.memberId], message), 2);
  assert.deepEqual(state.sent.map((s) => s.url).sort(), [LAPTOP, PHONE].sort());
  const toPhone = state.sent.find((s) => s.url === PHONE)!;
  assert.deepEqual(JSON.parse(phone.decrypt(toPhone.body)), message);
  assert.equal(toPhone.headers['content-encoding'], 'aes128gcm');
  assert.equal(toPhone.headers.ttl, '86400');
  assert.match(toPhone.headers.authorization!, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);

  // 410 Gone: the browser unsubscribed; the row goes. Other errors are only counted.
  state.status = 410;
  assert.equal(await pusher.notify(g.homeId, [g.memberId], message), 0);
  assert.equal(pusher.devices(scope, g.memberId), 0);
  pusher.subscribe(scope, g.memberId, phone.subscription(PHONE));
  state.status = 500;
  await pusher.notify(g.homeId, [g.memberId], message);
  assert.deepEqual(db.prepare('SELECT failures FROM push_subscriptions').pluck().all(), [1]);

  // A device belongs to whoever signed in on it last.
  pusher.subscribe(scope, e.memberId, phone.subscription(PHONE));
  assert.deepEqual([pusher.devices(scope, g.memberId), pusher.devices(scope, e.memberId)], [0, 1]);
  pusher.unsubscribe(scope, g.memberId, PHONE); // not G's any more: nothing happens
  assert.equal(pusher.devices(scope, e.memberId), 1);
  pusher.unsubscribe(scope, e.memberId, PHONE);
  assert.equal(pusher.devices(scope, e.memberId), 0);
});

test('updates and nudges: the others\' activity is unread until seen; only a nudge sends a push', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  const other = newHome(db, 'X');
  const { state, fetcher } = pushService();
  const app = buildApp(db, { origin: ORIGIN, logger: false, fetch: fetcher });
  const call = (memberId: string, method: 'GET' | 'POST' | 'DELETE' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url, headers: as(db, memberId), payload });
  const updates = async (memberId: string) => (await call(memberId, 'GET', '/api/updates')).json<Updates>();

  // G turns notifications on for a phone.
  const phone = browser();
  const key = (await call(g.memberId, 'GET', '/api/push')).json<{ publicKey: string; devices: number }>();
  assert.equal(Buffer.from(key.publicKey, 'base64url').length, 65);
  assert.equal((await call(g.memberId, 'POST', '/api/push/subscribe', phone.subscription('https://web.push.apple.com/g-phone'))).statusCode, 200);
  assert.equal((await call(g.memberId, 'POST', '/api/push/subscribe', phone.subscription('https://evil.example/x'))).statusCode, 400);
  assert.equal((await call(g.memberId, 'GET', '/api/push')).json<{ devices: number }>().devices, 1);
  assert.deepEqual((await call(g.memberId, 'POST', '/api/push/test')).json(), { delivered: 1 });
  assert.equal(JSON.parse(phone.decrypt(state.sent[0]!.body)).body, 'Notifications are on.');
  state.sent.length = 0;

  // E does things; ordinary additions never push.
  await call(e.memberId, 'POST', '/api/items', { name: 'Tomatoes', kind: 'oneoff' });
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  for (const name of ['Chili', 'Curry', 'Soup']) {
    const food = (await call(e.memberId, 'POST', '/api/foods', { name })).json<{ id: string }>().id;
    await call(e.memberId, 'POST', '/api/meals', { foodId: food });
  }
  assert.equal(state.sent.length, 0);

  const mine = await updates(g.memberId);
  assert.deepEqual([mine.unread, mine.from], [2, 'E']);
  const texts = mine.items.map((item) => [item.section, item.text.replace(/ · \w{3}/, ' · day')]);
  assert.deepEqual(texts.sort(), [
    ['meals', mine.items.find((item) => item.section === 'meals')!.text], // "this" or "next" week, by the day
    ['shopping', 'Added Tomatoes'],
  ].sort());
  assert.match(mine.items.find((item) => item.section === 'meals')!.text, /^Chose (this|next) week’s meals$/);
  // Your own activity is not an update for you, and nothing leaves the home.
  assert.deepEqual([(await updates(e.memberId)).unread, (await updates(other.memberId)).items], [0, []]);

  // Opening the card marks everything as seen.
  assert.equal((await call(g.memberId, 'POST', '/api/updates/seen')).statusCode, 200);
  assert.deepEqual([(await updates(g.memberId)).unread, (await updates(g.memberId)).from, (await updates(g.memberId)).items.length], [0, null, 2]);

  // A nudge reaches the partner as a push and as an unread update.
  assert.equal((await call(e.memberId, 'POST', '/api/nudges', { kind: 'going_shopping' })).statusCode, 200);
  assert.equal(state.sent.length, 1);
  assert.deepEqual(JSON.parse(phone.decrypt(state.sent[0]!.body)), {
    title: 'E',
    body: 'Going shopping – add anything?',
    url: '/shopping',
    tag: 'nudge-going_shopping',
  });
  const nudged = await updates(g.memberId);
  assert.deepEqual([nudged.unread, nudged.items[0]!.text, nudged.items[0]!.nudge], [1, 'Going shopping – add anything?', true]);
  assert.equal((await updates(e.memberId)).unread, 0); // not for the sender
  assert.equal((await call(e.memberId, 'POST', '/api/nudges', { kind: 'poke' })).statusCode, 400);
  // A nudge from another home goes nowhere near this one.
  await call(other.memberId, 'POST', '/api/nudges', { kind: 'book_sport' });
  assert.equal(state.sent.length, 1);
  assert.equal((await updates(g.memberId)).unread, 1);

  assert.equal((await call(g.memberId, 'DELETE', '/api/push/subscribe', { endpoint: 'https://web.push.apple.com/g-phone' })).statusCode, 200);
  assert.equal((await call(g.memberId, 'GET', '/api/push')).json<{ devices: number }>().devices, 0);
  assert.equal((await app.inject({ url: '/api/updates' })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/nudges', payload: { kind: 'book_sport' } })).statusCode, 401);
  await app.close();
});

// ---------- Jobs ----------

function jobSetup(backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'weok-test-'))) {
  const db = freshDb();
  const g = newHome(db, 'G');
  const e = join(db, g, 'E');
  db.prepare('UPDATE members SET weekly_target = 2').run();
  const sent: { homeId: string; to: string[]; message: PushMessage }[] = [];
  const published: string[] = [];
  const jobs = createJobs({
    db,
    backupDir,
    publish: (_home, type) => published.push(type),
    notify: async (homeId, to, message) => {
      sent.push({ homeId, to, message });
    },
  });
  return { db, g, e, scope: homeScope(db, g.homeId), sent, published, jobs, backupDir };
}
const bodies = (sent: { message: PushMessage }[]) => sent.map((entry) => entry.message.body);
const ran = (db: Db, job: string) => db.prepare('SELECT count(*) FROM job_runs WHERE job = ?').pluck().get(job);

test('the latest occurrence of a daily or weekly time', () => {
  const thursdayNoon = { date: '2026-12-03', weekday: 4, minutes: 12 * 60 };
  assert.deepEqual(lastOccurrence(thursdayNoon, { minutes: 9 * 60 }), { key: '2026-12-03', late: 180 });
  assert.deepEqual(lastOccurrence(thursdayNoon, { minutes: 15 * 60 }), { key: '2026-12-02', late: 21 * 60 });
  assert.deepEqual(lastOccurrence(thursdayNoon, { weekday: 7, minutes: 5 }), { key: '2026-11-29', late: 4 * 1440 + 12 * 60 - 5 });
  assert.deepEqual(lastOccurrence(thursdayNoon, { weekday: 4, minutes: 12 * 60 }), { key: '2026-12-03', late: 0 });
  assert.deepEqual(lastOccurrence(thursdayNoon, { weekday: 4, minutes: 13 * 60 }), { key: '2026-11-26', late: 7 * 1440 - 60 });
});

test('planning reminder: Sunday at the reminder time, only to those who still have planning to do', async () => {
  const { db, g, e, scope, sent, jobs } = jobSetup();
  ensureStudio(scope, 'Swim');
  // E has next week planned; G has not.
  workout(db, g.homeId, e.memberId, 'Swim', '2026-12-08');
  workout(db, g.homeId, e.memberId, 'Swim', '2026-12-10');

  await jobs.tick(new Date('2026-12-06T16:59:00Z')); // Sunday 17:59 in Berlin: not yet
  assert.equal(sent.length, 0);
  await jobs.tick(new Date('2026-12-06T17:00:00Z')); // 18:00
  assert.deepEqual(sent.map((entry) => [entry.to, entry.message.body]), [
    [[g.memberId], 'Next week: choose the meals and plan your sport.'],
    [[e.memberId], 'Next week’s meals are not chosen yet.'],
  ]);
  // Once per Sunday.
  await jobs.tick(new Date('2026-12-06T17:01:00Z'));
  await jobs.tick(new Date('2026-12-06T19:00:00Z'));
  assert.equal(sent.length, 2);

  // The time is a home setting.
  db.prepare("UPDATE homes SET reminder_time = '20:30'").run();
  await jobs.tick(new Date('2026-12-13T17:00:00Z'));
  assert.equal(sent.length, 2);
  await jobs.tick(new Date('2026-12-13T19:30:00Z'));
  assert.equal(sent.length, 4);
});

test('shopping reminder: two hours before shopping time, only if something is needed', async () => {
  const { g, e, scope, sent, jobs } = jobSetup();
  // Shopping is Saturday 10:00, so the reminder is due at 08:00 (07:00 UTC).
  await jobs.tick(new Date('2026-12-05T07:00:00Z'));
  assert.equal(sent.length, 0); // nothing on the list

  setItemState(scope, g.memberId, addItem(scope, g.memberId, { name: 'Milk', kind: 'staple' }), 'needed'); // out at home
  addItem(scope, g.memberId, { name: 'Butter', kind: 'staple' }); // nobody has looked: it does not count
  addItem(scope, g.memberId, { name: 'Lemons', kind: 'oneoff' });
  await jobs.tick(new Date('2026-12-12T06:59:00Z'));
  assert.equal(sent.length, 0);
  await jobs.tick(new Date('2026-12-12T07:00:00Z'));
  assert.deepEqual(sent.map((entry) => [entry.to.sort(), entry.message.body, entry.message.url]), [
    [[g.memberId, e.memberId].sort(), 'Shopping in 2 hours: 2 things on the list.', '/shopping'],
  ]);
  await jobs.tick(new Date('2026-12-12T07:30:00Z'));
  assert.equal(sent.length, 1);
});

test('no reminders for events: nothing is pushed in the morning any more', async () => {
  const { db, g, sent, jobs } = jobSetup();
  event(db, g.homeId, 'Date night', '2026-12-05', '20:00');
  event(db, g.homeId, 'Mia’s Birthday', '2026-12-03');
  await jobs.tick(new Date('2026-12-02T08:00:00Z'));
  await jobs.tick(new Date('2026-12-04T08:00:00Z'));
  assert.deepEqual(bodies(sent), []);
});

test('Sunday reset: the shopping week starts again; Monday cleanup only clears old updates', async () => {
  const { db, g, scope, published, jobs } = jobSetup();
  const old = addItem(scope, g.memberId, { name: 'Batteries', kind: 'oneoff' });
  const fresh = addItem(scope, g.memberId, { name: 'Lemons', kind: 'oneoff' });
  const milk = addItem(scope, g.memberId, { name: 'Milk', kind: 'staple' });
  const eggs = addItem(scope, g.memberId, { name: 'Eggs', kind: 'staple' });
  addItem(scope, g.memberId, { name: 'Still needed', kind: 'oneoff' });
  setItemState(scope, g.memberId, old, 'bought', new Date('2026-12-02T10:00:00Z'));
  setItemState(scope, g.memberId, milk, 'home', new Date('2026-12-02T10:00:00Z'));
  setItemState(scope, g.memberId, eggs, 'needed', new Date('2026-12-02T10:00:00Z'));
  setItemState(scope, g.memberId, fresh, 'bought', new Date('2026-12-05T23:02:00Z')); // Sunday 00:02 in Berlin

  assert.equal(listItems(scope, new Date('2026-12-05T23:04:00Z')).staples[0]!.state, 'home'); // Sunday 00:04: not yet
  await jobs.tick(new Date('2026-12-05T23:05:00Z')); // Sunday 00:05
  // Last week's bought item is gone, what was at home is unknown, what is out stays out.
  assert.deepEqual(db.prepare('SELECT name FROM items ORDER BY name').pluck().all(), ['Eggs', 'Lemons', 'Milk', 'Still needed']);
  const list = listItems(scope, new Date('2026-12-06T09:00:00Z'));
  assert.deepEqual(list.staples.map((item) => [item.name, item.state]), [['Milk', 'unknown'], ['Eggs', 'needed']]);
  assert.deepEqual(list.bought.map((item) => item.name), ['Lemons']);
  // Open screens are told: the list changed and the week has turned.
  assert.ok(published.includes('week.reset') && published.includes('item.updated'));
  assert.equal(ran(db, 'sunday-reset'), 1);

  // Monday 00:05 touches no items any more.
  setItemState(scope, g.memberId, milk, 'home', new Date('2026-12-06T12:00:00Z'));
  await jobs.tick(new Date('2026-12-06T23:05:00Z'));
  assert.equal(ran(db, 'monday-cleanup'), 2); // caught up once for the past week, and now
  assert.deepEqual(listItems(scope, new Date('2026-12-07T09:00:00Z')).bought.map((item) => item.name), ['Lemons', 'Milk']);
  assert.equal(listItems(scope, new Date('2026-12-07T09:00:00Z')).staples[0]!.state, 'home');
});

test('missed jobs run once at the next tick; a reminder that is too late is skipped', async () => {
  const { db, g, scope, sent, published, jobs } = jobSetup();
  addItem(scope, g.memberId, { name: 'Lemons', kind: 'oneoff' });
  // The server was down from Friday; it comes back on Saturday at 11:00, after shopping.
  await jobs.tick(new Date('2026-12-05T10:00:00Z'));
  assert.deepEqual(bodies(sent), []); // "shopping in 2 hours" would be nonsense now
  assert.equal(ran(db, 'shopping-reminder'), 1); // but it is settled, not retried
  // The weekly resets are caught up exactly once.
  assert.equal(published.filter((type) => type === 'week.reset').length, 1);
  await jobs.tick(new Date('2026-12-05T10:01:00Z'));
  assert.equal(published.filter((type) => type === 'week.reset').length, 1);
  assert.equal(ran(db, 'monday-cleanup'), 1);
});

test('nightly backup: a consistent copy, the last 14 kept', async () => {
  const { g, scope, jobs, backupDir } = jobSetup();
  addItem(scope, g.memberId, { name: 'In the backup', kind: 'oneoff' });
  for (let day = 1; day <= 15; day++) fs.writeFileSync(path.join(backupDir, `weok-2026-01-${String(day).padStart(2, '0')}.db`), 'old');
  fs.writeFileSync(path.join(backupDir, 'notes.txt'), 'not ours');

  await jobs.tick(new Date());
  const files = fs.readdirSync(backupDir).filter((name) => name.endsWith('.db')).sort();
  assert.equal(files.length, BACKUPS_KEPT);
  assert.equal(files[0], 'weok-2026-01-03.db'); // the two oldest are gone
  assert.ok(fs.existsSync(path.join(backupDir, 'notes.txt')));
  // The newest file is a real database with the data in it.
  const { openDb } = await import('../src/db.ts');
  const copy = openDb(path.join(backupDir, files.at(-1)!));
  assert.deepEqual(copy.prepare('SELECT name FROM items').pluck().all(), ['In the backup']);
  copy.close();
  // Only once a night.
  fs.rmSync(path.join(backupDir, files.at(-1)!));
  await jobs.tick(new Date());
  assert.equal(fs.readdirSync(backupDir).filter((name) => name.endsWith('.db')).length, BACKUPS_KEPT - 1);
  fs.rmSync(backupDir, { recursive: true });
});

test('three failures in a row alert the system admins, once', async () => {
  // A backup directory that cannot exist: a path below a file.
  const blocker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'weok-test-')), 'file');
  fs.writeFileSync(blocker, 'x');
  const { db, g, sent, jobs } = jobSetup(path.join(blocker, 'backups'));
  const friend = newHome(db, 'F'); // owns a home, but is not a system admin
  const alerts = () => sent.filter((entry) => entry.message.tag === 'admin');

  await jobs.tick(new Date());
  await jobs.tick(new Date());
  assert.equal(alerts().length, 0);
  await jobs.tick(new Date());
  assert.deepEqual(alerts().map((entry) => [entry.to, entry.message.body]), [[[g.memberId], 'The job “nightly-backup” failed 3 times in a row.']]);
  assert.ok(!alerts().some((entry) => entry.to.includes(friend.memberId)));
  // After that it gives up for the night instead of alerting every minute.
  await jobs.tick(new Date());
  await jobs.tick(new Date());
  assert.equal(alerts().length, 1);

  // The same for a calendar link that cannot be read.
  let calendarAlerts = 0;
  const cipher = createCipher(randomBytes(32));
  const failing = (async () => {
    throw new Error('down');
  }) as unknown as typeof fetch;
  const bridge = createBridge(db, cipher, () => {}, failing, () => calendarAlerts++);
  db.prepare("INSERT INTO calendar_links (id, home_id, kind, url_encrypted) VALUES ('l', ?, 'us', ?)").run(g.homeId, cipher.encrypt('https://cal.example.com/us.ics'));
  for (let attempt = 1; attempt <= 5; attempt++) {
    await bridge.refreshHome(g.homeId, { force: true, now: new Date(Date.now() + attempt * 120_000) });
  }
  assert.equal(calendarAlerts, 1);
});
