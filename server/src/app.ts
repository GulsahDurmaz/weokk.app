import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import type { Db } from './db.ts';
import { registerRoutes } from './routes.ts';

export function buildApp(db: Db, options: { origin: string; logger?: boolean }) {
  const app = Fastify({ logger: options.logger ?? true });

  app.get('/health', () => {
    db.prepare('SELECT 1').get();
    return { ok: true };
  });

  app.register(websocket);
  registerRoutes(app, db, options.origin);

  return app;
}
