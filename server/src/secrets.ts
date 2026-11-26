import { createCipheriv, createDecipheriv, createECDH, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Encrypts small secrets at rest (calendar links, the feed secret) with AES-256-GCM. */
export interface Cipher {
  encrypt(plain: string): string;
  decrypt(stored: string): string;
}

export function createCipher(key: Buffer): Cipher {
  if (key.length !== 32) throw new Error('The secret key must be 32 bytes');
  return {
    // Stored as base64url(iv | auth tag | ciphertext); a fresh iv every time.
    encrypt(plain) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
    },
    decrypt(stored) {
      const raw = Buffer.from(stored, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}

/**
 * The key comes from WEOK_SECRET_KEY (32 bytes, as 64 hex characters or base64). It must
 * live only in the server's environment, never in the database or the repository.
 * For local development only, a key is generated next to the dev database on first use.
 */
export function loadSecretKey(dataDir: string): Buffer {
  const fromEnv = process.env.WEOK_SECRET_KEY;
  if (fromEnv) {
    const key = /^[0-9a-f]{64}$/i.test(fromEnv) ? Buffer.from(fromEnv, 'hex') : Buffer.from(fromEnv, 'base64');
    if (key.length !== 32) throw new Error('WEOK_SECRET_KEY must be 32 bytes (64 hex characters or base64)');
    return key;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('WEOK_SECRET_KEY is not set. Generate one with: openssl rand -hex 32');
  }
  const file = path.join(dataDir, 'dev-secret.key');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  return Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
}

/** A new VAPID private key: 32 bytes of a P-256 key pair. */
export function newVapidKey(): Buffer {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const key = ecdh.getPrivateKey();
  return Buffer.concat([Buffer.alloc(32 - key.length), key]); // left-padded: the key can start with zero bytes
}

/**
 * The key that signs our push messages, from WEOK_VAPID_PRIVATE_KEY (base64url). Browsers
 * subscribe to its public half, so changing it silences every device until notifications
 * are turned on again. As with the secret key: generated for development, required in production.
 */
export function loadVapidKey(dataDir: string): Buffer {
  const fromEnv = process.env.WEOK_VAPID_PRIVATE_KEY;
  if (fromEnv) {
    const key = Buffer.from(fromEnv, 'base64url');
    if (key.length !== 32) throw new Error('WEOK_VAPID_PRIVATE_KEY must be 32 bytes, base64url');
    return key;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('WEOK_VAPID_PRIVATE_KEY is not set. Generate one with: npm run vapid-key');
  }
  const file = path.join(dataDir, 'dev-vapid.key');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, newVapidKey().toString('base64url'), { mode: 0o600 });
  }
  return Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64url');
}
