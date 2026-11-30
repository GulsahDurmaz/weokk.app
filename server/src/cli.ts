// Admin commands, run on the server itself:
//   npm run invite                     single-use invite for a new home
//   npm run invite -- --admin          the same, and its owner becomes a system admin
//   npm run make-admin -- <member id>  grant system admin rights
//   npm run vapid-key                  print a new key for Web Push
//   npm run calendar-debug             what the sync makes of every linked calendar, and why
//   node server/src/cli.ts backup <database> <copy>   a consistent copy (used by deploy.sh)
import { makeSystemAdmin } from './accounts.ts';
import { calendarDebug } from './calendarDebug.ts';
import { createCipher, newVapidKey } from './secrets.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { createInvite, inviteUrl } from './invites.ts';
import { migrate } from './migrate.ts';

const command = process.argv[2];

if (command === 'invite') {
  const db = openDb(config.dbFile);
  migrate(db, config.migrationsDir);
  // --admin: for when nobody is system admin any more (the admin's home was deleted).
  const admin = process.argv.includes('--admin');
  const { token, expiresAt } = createInvite(db, { kind: 'new_home', admin });
  db.close();
  console.log(admin ? 'Single-use invite for a new home whose owner becomes a system admin:\n' : 'Single-use invite for a new home:\n');
  console.log(`  ${inviteUrl(config.origin, token)}\n`);
  console.log(`Expires ${expiresAt}. The link cannot be shown again.`);
} else if (command === 'make-admin' && process.argv[3]) {
  const db = openDb(config.dbFile);
  migrate(db, config.migrationsDir);
  const memberId = process.argv[3];
  const found = makeSystemAdmin(db, memberId);
  db.close();
  if (found) {
    console.log(`Member ${memberId} is now a system admin.`);
  } else {
    console.error(`No member with id ${memberId}.`);
    process.exitCode = 1;
  }
} else if (command === 'backup' && process.argv[3] && process.argv[4]) {
  // A consistent copy of a database file, safe while the server is running. Used by deploy.sh.
  const db = openDb(process.argv[3]);
  await db.backup(process.argv[4]);
  db.close();
  console.log(`Backed up ${process.argv[3]} to ${process.argv[4]}`);
} else if (command === 'calendar-debug') {
  // Reads the calendars now, without the "unchanged since last time" shortcut, and
  // changes nothing. The output holds event titles, but no link and no secret.
  const db = openDb(config.dbFile);
  migrate(db, config.migrationsDir);
  console.log(await calendarDebug(db, createCipher(config.secretKey())));
  db.close();
} else if (command === 'vapid-key') {
  console.log('Set this in the server\'s environment (and keep a copy in your password manager):\n');
  console.log(`  WEOK_VAPID_PRIVATE_KEY=${newVapidKey().toString('base64url')}`);
} else {
  console.error('Usage: npm run invite [-- --admin] | npm run make-admin -- <member id> | npm run vapid-key | npm run calendar-debug');
  process.exitCode = 1;
}
