import { randomBytes } from 'node:crypto';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import type { Db } from './db.ts';
import type { Fetcher } from './links.ts';
import { registerRoutes } from './routes.ts';
import { createCipher, newVapidKey } from './secrets.ts';

export interface AppOptions {
  origin: string;
  logger?: boolean;
  /** Key for secrets stored in the database. Without one (tests) a throwaway key is used. */
  secretKey?: Buffer;
  /** Signs Web Push messages. Without one (tests) a throwaway key is used. */
  vapidKey?: Buffer;
  vapidSubject?: string;
  /** Where nightly backups go. */
  backupDir?: string;
  /** Start the scheduled jobs (calendar polling, reminders, backup). Off in tests. */
  jobs?: boolean;
  /** How calendars are fetched and pushes are sent; replaced in tests. */
  fetch?: Fetcher;
}

export function buildApp(db: Db, options: AppOptions) {
  // In production Caddy sits in front on the same machine: trust its X-Forwarded-For, and
  // only its, so that `req.ip` is the visitor's address (starting a demo is limited by it).
  const app = Fastify({ logger: options.logger ?? true, trustProxy: 'loopback' });

  app.get('/health', () => {
    db.prepare('SELECT 1').get();
    return { ok: true };
  });

  app.register(websocket);
  registerRoutes(app, db, options.origin, {
    cipher: createCipher(options.secretKey ?? randomBytes(32)),
    fetcher: options.fetch ?? fetch,
    jobs: options.jobs ?? false,
    vapidKey: options.vapidKey ?? newVapidKey(),
    vapidSubject: options.vapidSubject ?? 'https://weok.app',
    backupDir: options.backupDir ?? '',
  });

  return app;
}
