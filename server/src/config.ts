import path from 'node:path';
import { loadSecretKey } from './secrets.ts';

const serverDir = path.resolve(import.meta.dirname, '..');

export const config = {
  dbFile: process.env.WEOK_DB ?? path.join(serverDir, 'data', 'weok.db'),
  migrationsDir: path.join(serverDir, 'migrations'),
  port: Number(process.env.PORT ?? 3100),
  host: process.env.HOST ?? '127.0.0.1',
  /** The origin the browser sees. Passkeys are bound to its hostname. */
  origin: process.env.WEOK_ORIGIN ?? 'http://localhost:5173',
  /** Encrypts calendar links at rest. From WEOK_SECRET_KEY; a generated file in development. */
  secretKey: () => loadSecretKey(path.join(serverDir, 'data')),
};
