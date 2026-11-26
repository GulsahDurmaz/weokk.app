// Web Push with our own VAPID keys, written against the standards with node:crypto only:
//   RFC 8292  VAPID: a signed JWT that tells the push service who is sending
//   RFC 8291  message encryption for Web Push (ECDH + HKDF)
//   RFC 8188  the "aes128gcm" content encoding that carries the result
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { sha256 } from './crypto.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Cipher } from './secrets.ts';

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url');
/** How long a push service may hold a message for a phone that is offline. */
const TTL_SECONDS = 24 * 60 * 60;
const JWT_LIFETIME_SECONDS = 12 * 60 * 60;
const RECORD_SIZE = 4096;

/**
 * The push services of the browsers we support. A subscription's endpoint is an address
 * the server will POST to, so nothing outside this list is accepted.
 */
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

export interface Vapid {
  /** Uncompressed P-256 point, base64url: what the browser subscribes with. */
  publicKey: string;
  key: KeyObject;
}

/** Derives the public key and a signing key from the 32-byte private key. */
export function vapidKeys(privateKey: Buffer): Vapid {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(privateKey);
  const point = ecdh.getPublicKey();
  const key = createPrivateKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', d: b64(privateKey), x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) },
  });
  return { publicKey: b64(point), key };
}

/** The Authorization header for one push service (RFC 8292). */
export function vapidAuthorization(endpoint: string, vapid: Vapid, subject: string, now = new Date()): string {
  const header = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64(
    JSON.stringify({
      aud: new URL(endpoint).origin,
      exp: Math.floor(now.getTime() / 1000) + JWT_LIFETIME_SECONDS,
      sub: subject,
    }),
  );
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), { key: vapid.key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64(signature)}, k=${vapid.publicKey}`;
}

/**
 * Encrypts a message so that only the subscribed browser can read it (RFC 8291).
 * `p256dh` is the browser's public key, `auth` its authentication secret.
 */
export function encryptPayload(payload: Buffer, p256dh: Buffer, auth: Buffer): Buffer {
  const sender = createECDH('prime256v1');
  const senderPublic = sender.generateKeys();
  const shared = sender.computeSecret(p256dh);
  const salt = randomBytes(16);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), p256dh, senderPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, auth, keyInfo, 32));
  const contentKey = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  // A single record; 0x02 marks it as the last one.
  const cipher = createCipheriv('aes-128-gcm', contentKey, nonce);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);

  // Header (RFC 8188): salt, record size, length of the key id, key id (our public key).
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([salt, recordSize, Buffer.from([senderPublic.length]), senderPublic, encrypted]);
}

export interface PushMessage {
  title: string;
  body: string;
  /** Where tapping the notification leads, e.g. '/shopping'. */
  url?: string;
  /** Messages with the same tag replace each other on the device. */
  tag?: string;
}

interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface Pusher {
  publicKey: string;
  /** Remembers a device for a person. Subscribing the same device again moves it to them. */
  subscribe(scope: HomeScope, memberId: string, subscription: Subscription): void;
  unsubscribe(scope: HomeScope, memberId: string, endpoint: string): void;
  /** Whether this person has any device with notifications on. */
  devices(scope: HomeScope, memberId: string): number;
  /** Sends a message to every device of these members. Returns how many were delivered. */
  notify(homeId: string, memberIds: string[], message: PushMessage): Promise<number>;
}

export function createPusher(
  db: Db,
  cipher: Cipher,
  options: { privateKey: Buffer; subject: string; fetcher?: typeof fetch },
): Pusher {
  const vapid = vapidKeys(options.privateKey);
  const fetcher = options.fetcher ?? fetch;

  return {
    publicKey: vapid.publicKey,

    subscribe(scope, memberId, subscription) {
      const url = new URL(subscription.endpoint);
      if (url.protocol !== 'https:' || !PUSH_HOSTS.test(url.hostname)) {
        throw new HttpError(400, 'Unknown push service');
      }
      if (Buffer.from(subscription.keys.p256dh, 'base64url').length !== 65 || Buffer.from(subscription.keys.auth, 'base64url').length !== 16) {
        throw new HttpError(400, 'Invalid subscription');
      }
      const hash = sha256(subscription.endpoint);
      // A device belongs to whoever is signed in on it now.
      db.prepare('DELETE FROM push_subscriptions WHERE endpoint_hash = ?').run(hash);
      scope.run(
        `INSERT INTO push_subscriptions (id, home_id, member_id, endpoint_hash, subscription_encrypted)
         VALUES (:id, :home_id, :member, :hash, :subscription)`,
        { id: randomUUID(), member: memberId, hash, subscription: cipher.encrypt(JSON.stringify(subscription)) },
      );
    },

    unsubscribe(scope, memberId, endpoint) {
      scope.run('DELETE FROM push_subscriptions WHERE home_id = :home_id AND member_id = :member AND endpoint_hash = :hash', {
        member: memberId,
        hash: sha256(endpoint),
      });
    },

    devices(scope, memberId) {
      return scope.get<{ n: number }>(
        'SELECT count(*) AS n FROM push_subscriptions WHERE home_id = :home_id AND member_id = :member',
        { member: memberId },
      )!.n;
    },

    async notify(homeId, memberIds, message) {
      const scope = homeScope(db, homeId);
      const payload = Buffer.from(JSON.stringify(message));
      let delivered = 0;
      for (const memberId of new Set(memberIds)) {
        const rows = scope.all<{ id: string; subscription: string }>(
          `SELECT id, subscription_encrypted AS subscription FROM push_subscriptions
           WHERE home_id = :home_id AND member_id = :member`,
          { member: memberId },
        );
        for (const row of rows) {
          const subscription = JSON.parse(cipher.decrypt(row.subscription)) as Subscription;
          let status = 0;
          try {
            const response = await fetcher(subscription.endpoint, {
              method: 'POST',
              headers: {
                authorization: vapidAuthorization(subscription.endpoint, vapid, options.subject),
                'content-encoding': 'aes128gcm',
                'content-type': 'application/octet-stream',
                ttl: String(TTL_SECONDS),
                urgency: 'normal',
              },
              body: new Uint8Array(encryptPayload(
                payload,
                Buffer.from(subscription.keys.p256dh, 'base64url'),
                Buffer.from(subscription.keys.auth, 'base64url'),
              )),
              signal: AbortSignal.timeout(10_000),
            });
            status = response.status;
          } catch {
            // Network trouble: counted below, tried again with the next message.
          }
          if (status >= 200 && status < 300) {
            delivered += 1;
            scope.run('UPDATE push_subscriptions SET failures = 0 WHERE home_id = :home_id AND id = :id', { id: row.id });
          } else if (status === 404 || status === 410) {
            // The browser no longer has this subscription.
            scope.run('DELETE FROM push_subscriptions WHERE home_id = :home_id AND id = :id', { id: row.id });
          } else {
            scope.run('UPDATE push_subscriptions SET failures = failures + 1 WHERE home_id = :home_id AND id = :id', { id: row.id });
          }
        }
      }
      return delivered;
    },
  };
}
