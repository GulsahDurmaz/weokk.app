import path from 'node:path';
import { loadSecretKey, loadVapidKey } from './secrets.ts';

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
  /** Signs Web Push messages. From WEOK_VAPID_PRIVATE_KEY; a generated file in development. */
  vapidKey: () => loadVapidKey(path.join(serverDir, 'data')),
  /** Who push services may contact about our messages: an https or mailto address. */
  vapidSubject: process.env.WEOK_VAPID_SUBJECT ?? 'https://weok.app',
  /** Where the nightly database copies go. */
  backupDir: process.env.WEOK_BACKUP_DIR ?? path.join(serverDir, 'data', 'backups'),
};
