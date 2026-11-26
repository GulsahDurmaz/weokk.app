// Admin commands, run on the server itself:
//   npm run invite                     single-use invite for a new home
//   npm run make-admin -- <member id>  grant system admin rights
import { makeSystemAdmin } from './accounts.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { createInvite, inviteUrl } from './invites.ts';
import { migrate } from './migrate.ts';

const command = process.argv[2];

if (command === 'invite') {
  const db = openDb(config.dbFile);
  migrate(db, config.migrationsDir);
  const { token, expiresAt } = createInvite(db, { kind: 'new_home' });
  db.close();
  console.log('Single-use invite for a new home:\n');
  console.log(`  ${inviteUrl(config.origin, token)}\n`);
  console.log(`Expires ${expiresAt}. The link cannot be shown again.`);
} else if (command === 'make-admin' && /^\d+$/.test(process.argv[3] ?? '')) {
  const db = openDb(config.dbFile);
  migrate(db, config.migrationsDir);
  const memberId = Number(process.argv[3]);
  const found = makeSystemAdmin(db, memberId);
  db.close();
  if (found) {
    console.log(`Member ${memberId} is now a system admin.`);
  } else {
    console.error(`No member with id ${memberId}.`);
    process.exitCode = 1;
  }
} else {
  console.error('Usage: npm run invite | npm run make-admin -- <member id>');
  process.exitCode = 1;
}
