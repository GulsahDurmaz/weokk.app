import path from 'node:path';
import { buildApp } from './app.ts';
import { openDb } from './db.ts';
import { migrate } from './migrate.ts';

const serverDir = path.resolve(import.meta.dirname, '..');
const dbFile = process.env.WEOK_DB ?? path.join(serverDir, 'data', 'weok.db');
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';

const db = openDb(dbFile);
const applied = migrate(db, path.join(serverDir, 'migrations'));

const app = buildApp(db);
if (applied.length > 0) app.log.info({ applied }, 'migrations applied');

await app.listen({ port, host });
