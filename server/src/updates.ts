// The updates card (designs 09–10): what the others in the home did lately, and the
// one-tap nudges between them.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { APP_NAME, NUDGES } from '@weok/shared';
import type { NudgeKind, SectionId, Updates } from '@weok/shared';
import type { Db } from './db.ts';
import type { Publish } from './live.ts';
import type { Pusher } from './push.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Session } from './sessions.ts';

/** The card shows what happened in the last few days, not a history. */
const RECENT_DAYS = 7;
const MAX_ITEMS = 12;

/** Notes something a person did, for the others' updates card. Keep the text short. */
export function recordActivity(scope: HomeScope, memberId: string, section: SectionId, text: string): void {
  scope.run(
    'INSERT INTO activity (id, home_id, member_id, section, text) VALUES (:id, :home_id, :member, :section, :text)',
    { id: randomUUID(), member: memberId, section, text },
  );
}

const NUDGE_SECTION: Record<NudgeKind, SectionId> = {
  book_sport: 'exercise',
  booked_mine: 'exercise',
  what_eating: 'meals',
  going_shopping: 'shopping',
};

/** What the others did and sent, newest first, and how much of it this person has not seen. */
export function listUpdates(scope: HomeScope, memberId: string, now = new Date()): Updates {
  const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000).toISOString();
  const seen = scope.get<{ at: string | null }>(
    'SELECT updates_seen_at AS at FROM members WHERE home_id = :home_id AND id = :member',
    { member: memberId },
  )?.at;
  const activity = scope.all<{ id: string; initial: string; section: SectionId; text: string; at: string }>(
    `SELECT a.id, m.initial, a.section, a.text, a.created_at AS at
     FROM activity a JOIN members m ON m.id = a.member_id
     WHERE a.home_id = :home_id AND a.member_id <> :member AND a.created_at >= :since`,
    { member: memberId, since },
  );
  const nudges = scope.all<{ id: string; initial: string; kind: NudgeKind; at: string; readAt: string | null }>(
    `SELECT n.id, m.initial, n.kind, n.created_at AS at, n.read_at AS readAt
     FROM nudges n JOIN members m ON m.id = n.from_member
     WHERE n.home_id = :home_id AND n.to_member = :member AND n.created_at >= :since`,
    { member: memberId, since },
  );
  const items = [
    // Activity is unread while it is newer than the last look at the card. A nudge knows
    // itself whether it was read (`read_at`), which also holds when it arrives in the very
    // millisecond the card was closed.
    ...activity.map((entry) => ({ ...entry, nudge: false, unread: !seen || entry.at > seen })),
    ...nudges.map(({ kind, readAt, ...entry }) => ({ ...entry, section: NUDGE_SECTION[kind], text: NUDGES[kind], nudge: true, unread: readAt === null })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const unread = items.filter((item) => item.unread);
  return {
    unread: unread.length,
    from: unread[0]?.initial ?? null,
    items: items.slice(0, MAX_ITEMS).map(({ unread: _unread, ...item }) => item),
  };
}

export function markUpdatesSeen(scope: HomeScope, memberId: string, now = new Date()): void {
  const at = now.toISOString();
  // Everything that exists at this moment is seen. The database stamps rows with its own
  // clock, which rounds to the millisecond where ours cuts off, so the newest entry can
  // carry a time a millisecond after `now`: then that time is what was seen.
  const newest = scope.get<{ at: string | null }>('SELECT max(created_at) AS at FROM activity WHERE home_id = :home_id')?.at;
  scope.run('UPDATE members SET updates_seen_at = :at WHERE home_id = :home_id AND id = :member', { member: memberId, at: newest && newest > at ? newest : at });
  scope.run('UPDATE nudges SET read_at = :at WHERE home_id = :home_id AND to_member = :member AND read_at IS NULL', {
    member: memberId,
    at,
  });
}

/** Sends a nudge to everyone else in the home. Returns who it went to. */
export function sendNudge(scope: HomeScope, memberId: string, kind: NudgeKind): { from: string; to: string[] } {
  const members = scope.all<{ id: string; initial: string }>('SELECT id, initial FROM members WHERE home_id = :home_id');
  const to = members.filter((member) => member.id !== memberId).map((member) => member.id);
  for (const recipient of to) {
    scope.run(
      'INSERT INTO nudges (id, home_id, from_member, to_member, kind) VALUES (:id, :home_id, :from, :to, :kind)',
      { id: randomUUID(), from: memberId, to: recipient, kind },
    );
  }
  return { from: members.find((member) => member.id === memberId)?.initial ?? '', to };
}

const NUDGE_URL: Record<NudgeKind, string> = {
  book_sport: '/exercise',
  booked_mine: '/calendar',
  what_eating: '/meals',
  going_shopping: '/shopping',
};

export function registerUpdateRoutes(
  app: FastifyInstance,
  db: Db,
  auth: (req: FastifyRequest) => Session,
  deps: { publish: Publish; pusher: Pusher },
): void {
  const { publish, pusher } = deps;

  app.get('/api/updates', (req): Updates => {
    const session = auth(req);
    return listUpdates(homeScope(db, session.homeId), session.memberId);
  });

  app.post('/api/updates/seen', (req) => {
    const session = auth(req);
    markUpdatesSeen(homeScope(db, session.homeId), session.memberId);
    return { ok: true };
  });

  // A nudge is the one ordinary action that sends a push: it is a message to the partner.
  app.post('/api/nudges', async (req) => {
    const session = auth(req);
    const { kind } = z.object({ kind: z.enum(['book_sport', 'booked_mine', 'what_eating', 'going_shopping']) }).parse(req.body);
    const { from, to } = sendNudge(homeScope(db, session.homeId), session.memberId, kind);
    publish(session.homeId, 'nudge.created', session.memberId, { kind });
    await pusher.notify(session.homeId, to, { title: from, body: NUDGES[kind], url: NUDGE_URL[kind], tag: `nudge-${kind}` });
    return { ok: true };
  });

  app.get('/api/push', (req) => {
    const session = auth(req);
    return { publicKey: pusher.publicKey, devices: pusher.devices(homeScope(db, session.homeId), session.memberId) };
  });

  const subscription = z.object({
    endpoint: z.string().url().max(2000),
    keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  });

  app.post('/api/push/subscribe', (req) => {
    const session = auth(req);
    pusher.subscribe(homeScope(db, session.homeId), session.memberId, subscription.parse(req.body));
    return { ok: true };
  });

  app.delete('/api/push/subscribe', (req) => {
    const session = auth(req);
    const { endpoint } = z.object({ endpoint: z.string().max(2000) }).parse(req.body);
    pusher.unsubscribe(homeScope(db, session.homeId), session.memberId, endpoint);
    return { ok: true };
  });

  // "Send a test": to this person's own devices only.
  app.post('/api/push/test', async (req) => {
    const session = auth(req);
    const delivered = await pusher.notify(session.homeId, [session.memberId], {
      title: APP_NAME,
      body: 'Notifications are on.',
      url: '/',
      tag: 'test',
    });
    return { delivered };
  });
}
