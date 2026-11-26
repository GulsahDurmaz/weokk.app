import fs from 'node:fs';
import path from 'node:path';
import type { Db } from './db.ts';

const FILE_PATTERN = /^(\d+)_.+\.sql$/;

/** Applies every not-yet-applied `NNN_name.sql` in `dir`, in numeric order. Returns the names applied. */
export function migrate(db: Db, dir: string): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);

  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').pluck().all() as number[],
  );

  const pending = fs
    .readdirSync(dir)
    .flatMap((name) => {
      const match = FILE_PATTERN.exec(name);
      return match ? [{ name, version: Number(match[1]) }] : [];
    })
    .filter((file) => !applied.has(file.version))
    .sort((a, b) => a.version - b.version);

  const record = db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)');
  for (const file of pending) {
    const sql = fs.readFileSync(path.join(dir, file.name), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      record.run(file.version, file.name);
    })();
  }
  return pending.map((file) => file.name);
}
