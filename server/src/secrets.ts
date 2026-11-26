import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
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
