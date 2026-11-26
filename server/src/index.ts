import { buildApp } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { migrate } from './migrate.ts';

const db = openDb(config.dbFile);
const applied = migrate(db, config.migrationsDir);

const app = buildApp(db, {
  origin: config.origin,
  secretKey: config.secretKey(),
  vapidKey: config.vapidKey(),
  vapidSubject: config.vapidSubject,
  backupDir: config.backupDir,
  jobs: true,
});
if (applied.length > 0) app.log.info({ applied }, 'migrations applied');

await app.listen({ port: config.port, host: config.host });
