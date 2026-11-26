import { randomBytes } from 'node:crypto';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import type { Db } from './db.ts';
import type { Fetcher } from './links.ts';
import { registerRoutes } from './routes.ts';
import { createCipher } from './secrets.ts';

export interface AppOptions {
  origin: string;
  logger?: boolean;
  /** Key for secrets stored in the database. Without one (tests) a throwaway key is used. */
  secretKey?: Buffer;
  /** Start the scheduled jobs (calendar polling). Off in tests. */
  jobs?: boolean;
  /** How calendars are fetched; replaced in tests. */
  fetch?: Fetcher;
}

export function buildApp(db: Db, options: AppOptions) {
  const app = Fastify({ logger: options.logger ?? true });

  app.get('/health', () => {
    db.prepare('SELECT 1').get();
    return { ok: true };
  });

  app.register(websocket);
  registerRoutes(app, db, options.origin, {
    cipher: createCipher(options.secretKey ?? randomBytes(32)),
    fetcher: options.fetch ?? fetch,
    jobs: options.jobs ?? false,
  });

  return app;
}
