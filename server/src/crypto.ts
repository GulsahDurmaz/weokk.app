import { createHash, randomBytes } from 'node:crypto';

/** A 256-bit random token, safe to put in a URL or cookie. */
export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Hex SHA-256. Enough for high-entropy secrets (tokens, recovery codes); not for passwords. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
