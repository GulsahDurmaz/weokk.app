import Fastify from 'fastify';
import type { Db } from './db.ts';

export function buildApp(db: Db) {
  const app = Fastify({ logger: true });

  app.get('/health', () => {
    db.prepare('SELECT 1').get();
    return { ok: true };
  });

  return app;
}
