import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod';
import { APP_NAME, AUTH_PER_IP_PER_10_MIN, homeState, INVITES_PER_IP_PER_HOUR, MAX_PORTIONS, MEAL_SLOTS, TIP_IDS } from '@weok/shared';
import type { Circle, HomeExport, Me, TipId } from '@weok/shared';
import {
  findMemberByRecoveryCode,
  issueRecoveryCode,
  InviteError,
  recoverMember,
  registerFromInvite,
} from './accounts.ts';
import type { NewPasskey, Profile } from './accounts.ts';
import type { Db } from './db.ts';
import { registerDemoRoutes } from './demo.ts';
import { createRateLimiter } from './rateLimit.ts';
import { HttpError } from './errors.ts';
import { registerDateNightRoutes } from './dateNight.ts';
import { registerEventRoutes } from './events.ts';
import { registerExerciseRoutes } from './exercise.ts';
import { registerStudioRoutes } from './studios.ts';
import { createFlowStore } from './flows.ts';
import { homeInput } from './home.ts';
import { DELETE_WORD, deleteHome, exportHome, leaveHome } from './homes.ts';
import { createInvite, findValidInvite, inviteUrl } from './invites.ts';
import { registerItemRoutes } from './items.ts';
import { alertAdmins, createJobs, startJobs } from './jobs.ts';
import { createBridge, registerLinkRoutes, startPolling } from './links.ts';
import type { Fetcher } from './links.ts';
import { createHub } from './live.ts';
import { registerMealRoutes } from './meals.ts';
import { createPusher } from './push.ts';
import type { Publish } from './live.ts';
import { homeScope } from './scope.ts';
import {
  clearedSessionCookie,
  createSession,
  deleteSession,
  findSession,
  readCookie,
  SESSION_COOKIE,
  sessionCookie,
} from './sessions.ts';
import type { Cipher } from './secrets.ts';
import type { Session } from './sessions.ts';
import { registerUpdateRoutes } from './updates.ts';
import { WEEKLY_TIME } from './time.ts';


type RegistrationFlow =
  | { kind: 'invite'; challenge: string; token: string; profile: Profile; homeName?: string; userHandle: string }
  | { kind: 'recover'; challenge: string; memberId: string };

const dateSchema = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((value) => {
      const date = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) && date <= new Date();
    });
const homeNameSchema = z.string().trim().max(40);
const profileSchema = z.object({ initial: z.string().regex(/^\p{L}$/u), birthday: dateSchema });
const tokenSchema = z.object({ token: z.string().min(1).max(200) });
/** The stored list of seen info cards, whatever is in the column. */
function seenTips(stored: string): TipId[] {
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? TIP_IDS.filter((tip) => parsed.includes(tip)) : [];
  } catch {
    return [];
  }
}

const ceremonySchema = z.object({
  flowId: z.string().min(1).max(200),
  response: z.record(z.string(), z.unknown()),
});

export function registerRoutes(
  app: FastifyInstance,
  db: Db,
  origin: string,
  extras: { cipher: Cipher; fetcher: Fetcher; jobs: boolean; vapidKey: Buffer; vapidSubject: string; backupDir: string },
): void {
  const url = new URL(origin);
  const rpID = url.hostname;
  const secure = url.protocol === 'https:';
  const registrations = createFlowStore<RegistrationFlow>();
  const logins = createFlowStore<{ challenge: string }>();

  const hub = createHub();

  const sessionToken = (req: FastifyRequest) => readCookie(req.headers.cookie, SESSION_COOKIE);

  /**
   * Call after every write: tells the home's sockets what changed, then sends the home
   * screen state that results from it.
   */
  const publish: Publish = (homeId, type, id, data = null) => {
    hub.broadcast(homeId, { type, id, data });
    hub.broadcast(homeId, {
      type: 'home.state',
      id: homeId,
      data: { circles: homeState(homeInput(homeScope(db, homeId))) },
    });
  };

  /** The signed-in member, or a 401. */
  function auth(req: FastifyRequest): Session {
    const token = sessionToken(req);
    const session = token ? findSession(db, token) : undefined;
    if (!session) throw new HttpError(401, 'Not signed in');
    return session;
  }

  /** The signed-in member if they are a system admin, or a 403. Owning a home is not enough. */
  function systemAdmin(req: FastifyRequest): Session {
    const session = auth(req);
    if (!session.isSystemAdmin) throw new HttpError(403, 'System admins only');
    return session;
  }

  function signIn(reply: FastifyReply, memberId: string): void {
    reply.header('set-cookie', sessionCookie(createSession(db, memberId), secure));
  }

  function registrationOptions(userName: string, userHandle: Uint8Array<ArrayBuffer>) {
    return generateRegistrationOptions({
      rpName: APP_NAME,
      rpID,
      userName,
      userID: userHandle,
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
  }

  // Real-time sync. The socket is authenticated by the session cookie sent with the
  // upgrade request and joins its own home's channel, nothing else. Browsers do not apply
  // the same-origin policy to WebSockets, so the Origin header is checked here.
  app.register(async (live) => {
    live.get('/api/ws', { websocket: true }, (socket, req) => {
      const token = sessionToken(req);
      const session = token ? findSession(db, token) : undefined;
      const foreign = req.headers.origin !== undefined && req.headers.origin !== origin;
      if (!session || foreign) {
        socket.close(1008, 'Not allowed');
        return;
      }
      hub.join(session.homeId, socket);
    });
  });

  // Cookies are SameSite=Lax; additionally refuse state-changing requests from other origins.
  app.addHook('onRequest', async (req) => {
    if (req.method === 'GET' || req.method === 'HEAD') return;
    if (req.headers.origin && req.headers.origin !== origin) {
      throw new HttpError(403, 'Cross-origin request refused');
    }
  });

  // Rate limits per address, on the routes that take a secret or hand one out: signing in,
  // registering, recovery and invites. (Starting a demo has its own limit in demo.ts.)
  const authLimit = createRateLimiter(AUTH_PER_IP_PER_10_MIN, 10 * 60 * 1000);
  const inviteLimit = createRateLimiter(INVITES_PER_IP_PER_HOUR, 60 * 60 * 1000);
  const AUTH_PATHS = new Set([
    '/api/login/options',
    '/api/login/verify',
    '/api/register/options',
    '/api/register/verify',
    '/api/recover/options',
    '/api/invites/check',
  ]);
  const INVITE_PATHS = /^\/api\/(invites|admin\/invites|members\/[^/]+\/recovery-code)$/;
  app.addHook('onRequest', async (req) => {
    if (req.method !== 'POST') return;
    const path = req.url.split('?')[0] ?? '';
    const limit = AUTH_PATHS.has(path) ? authLimit : INVITE_PATHS.test(path) ? inviteLimit : undefined;
    if (limit && !limit.allow(req.ip)) throw new HttpError(429, 'Too many tries from here. Please wait a few minutes.');
  });

  // The public demo, and the hook that keeps demo homes away from invites, calendar
  // links and notifications. Registered before every other route so that it covers them.
  registerDemoRoutes(app, db, { auth, sessionToken, publish, secure });

  app.post('/api/invites/check', (req) => {
    const { token } = tokenSchema.parse(req.body);
    const invite = findValidInvite(db, token);
    if (!invite) throw new HttpError(404, 'Invite is invalid, expired or already used');
    return { kind: invite.kind };
  });

  app.post('/api/register/options', async (req) => {
    const { token, homeName, ...profile } = tokenSchema
      .extend(profileSchema.shape)
      .extend({ homeName: homeNameSchema.optional() })
      .parse(req.body);
    if (!findValidInvite(db, token)) {
      throw new HttpError(404, 'Invite is invalid, expired or already used');
    }
    const userHandle = new Uint8Array(randomBytes(16));
    const options = await registrationOptions(profile.initial, userHandle);
    const flowId = registrations.put({
      kind: 'invite',
      challenge: options.challenge,
      token,
      profile,
      homeName,
      userHandle: Buffer.from(userHandle).toString('base64url'),
    });
    return { flowId, options };
  });

  app.post('/api/recover/options', async (req) => {
    const { code } = z.object({ code: z.string().min(1).max(500) }).parse(req.body);
    const member = findMemberByRecoveryCode(db, code);
    if (!member) throw new HttpError(404, 'Recovery code not recognised');
    const options = await registrationOptions(
      member.initial,
      new Uint8Array(Buffer.from(member.user_handle, 'base64url')),
    );
    const flowId = registrations.put({ kind: 'recover', challenge: options.challenge, memberId: member.id });
    return { flowId, options };
  });

  // Finishes both kinds of registration: a new member from an invite, or a recovery.
  app.post('/api/register/verify', async (req, reply) => {
    const { flowId, response } = ceremonySchema.parse(req.body);
    const flow = registrations.take(flowId);
    if (!flow) throw new HttpError(400, 'Registration expired, start again');

    const verification = await verifyRegistrationResponse({
      response: response as unknown as RegistrationResponseJSON,
      expectedChallenge: flow.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    }).catch(() => undefined);
    if (!verification?.verified) throw new HttpError(400, 'Passkey could not be verified');
    const passkey: NewPasskey = verification.registrationInfo.credential;

    if (flow.kind === 'recover') {
      const { recoveryCode } = recoverMember(db, flow.memberId, passkey);
      signIn(reply, flow.memberId);
      return { recoveryCode };
    }
    try {
      const { memberId, recoveryCode } = registerFromInvite(db, { ...flow, passkey });
      signIn(reply, memberId);
      return { recoveryCode };
    } catch (error) {
      if (error instanceof InviteError) throw new HttpError(404, error.message);
      throw error;
    }
  });

  app.post('/api/login/options', async () => {
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
    return { flowId: logins.put({ challenge: options.challenge }), options };
  });

  app.post('/api/login/verify', async (req, reply) => {
    const { flowId, response } = ceremonySchema.parse(req.body);
    const flow = logins.take(flowId);
    if (!flow) throw new HttpError(400, 'Sign-in expired, start again');

    const passkey = db
      .prepare('SELECT id, member_id, credential_id, public_key, counter, transports FROM passkeys WHERE credential_id = ?')
      .get(String(response.id)) as
      | { id: string; member_id: string; credential_id: string; public_key: Buffer; counter: number; transports: string | null }
      | undefined;
    if (!passkey) throw new HttpError(401, 'Passkey not recognised');

    const verification = await verifyAuthenticationResponse({
      response: response as unknown as AuthenticationResponseJSON,
      expectedChallenge: flow.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: passkey.credential_id,
        publicKey: new Uint8Array(passkey.public_key),
        counter: passkey.counter,
        transports: passkey.transports ? JSON.parse(passkey.transports) : undefined,
      },
    }).catch(() => undefined);
    if (!verification?.verified) throw new HttpError(401, 'Passkey could not be verified');

    db.prepare('UPDATE passkeys SET counter = ? WHERE id = ?').run(
      verification.authenticationInfo.newCounter,
      passkey.id,
    );
    signIn(reply, passkey.member_id);
    return { ok: true };
  });

  app.post('/api/logout', (req, reply) => {
    const token = sessionToken(req);
    if (token) deleteSession(db, token);
    reply.header('set-cookie', clearedSessionCookie(secure));
    return { ok: true };
  });

  app.get('/api/me', (req): Me => {
    const session = auth(req);
    const scope = homeScope(db, session.homeId);
    const member = scope.get<Omit<Me['member'], 'isSystemAdmin' | 'tipsSeen'> & { tipsSeen: string }>(
      `SELECT id, initial, role, birthday, weekly_target AS weeklyTarget, tips_seen AS tipsSeen
       FROM members WHERE home_id = :home_id AND id = :id`,
      { id: session.memberId },
    );
    if (!member) throw new HttpError(401, 'Not signed in');
    const home = scope.get<Omit<Me['home'], 'demo'>>(
      `SELECT name, met_on AS metOn, shopping_time AS shoppingTime, cooking_time AS cookingTime, reminder_time AS reminderTime,
              meals_target AS mealsTarget, default_portions AS defaultPortions,
              (SELECT count(*) FROM items WHERE home_id = :home_id AND kind = 'staple') AS staples
       FROM homes WHERE id = :home_id`,
    );
    const members = scope.all<Me['members'][number]>(
      'SELECT id, initial, birthday, weekly_target AS weeklyTarget FROM members WHERE home_id = :home_id ORDER BY rowid',
    );
    if (!home) throw new HttpError(401, 'Not signed in');
    return {
      member: { ...member, isSystemAdmin: session.isSystemAdmin, tipsSeen: seenTips(member.tipsSeen) },
      home: { ...home, demo: session.demo },
      members,
    };
  });

  // A first-open info card (or the home screen's tour) has been seen. Stored with the
  // member, so it does not come back on another phone. The info button opens it regardless.
  app.post('/api/tips/seen', (req) => {
    const session = auth(req);
    const { tip } = z.object({ tip: z.enum(TIP_IDS) }).parse(req.body);
    const scope = homeScope(db, session.homeId);
    const stored = scope.get<{ seen: string }>('SELECT tips_seen AS seen FROM members WHERE home_id = :home_id AND id = :id', { id: session.memberId });
    if (!stored) throw new HttpError(401, 'Not signed in');
    const seen = seenTips(stored.seen);
    if (!seen.includes(tip)) {
      scope.run('UPDATE members SET tips_seen = :seen WHERE home_id = :home_id AND id = :id', { id: session.memberId, seen: JSON.stringify([...seen, tip]) });
    }
    return { ok: true };
  });

  // A member edits their own profile (the weekly target only ever here).
  app.patch('/api/me', (req) => {
    const session = auth(req);
    const changes = z
      .object({ birthday: dateSchema, weeklyTarget: z.number().int().min(0).max(14) })
      .partial()
      .parse(req.body);
    const scope = homeScope(db, session.homeId);
    if (changes.birthday !== undefined) {
      scope.run('UPDATE members SET birthday = :value WHERE home_id = :home_id AND id = :id', {
        value: changes.birthday,
        id: session.memberId,
      });
    }
    if (changes.weeklyTarget !== undefined) {
      scope.run('UPDATE members SET weekly_target = :value WHERE home_id = :home_id AND id = :id', {
        value: changes.weeklyTarget,
        id: session.memberId,
      });
    }
    publish(session.homeId, 'member.updated', session.memberId, changes);
    return { ok: true };
  });

  // A birthday of anyone in the home can be set by anyone in the home (the partner's,
  // from the date night settings). Everything else about a person only they change.
  app.patch('/api/members/:id', (req) => {
    const session = auth(req);
    const { id } = z.object({ id: z.string().min(1).max(64) }).parse(req.params);
    const { birthday } = z.object({ birthday: dateSchema }).parse(req.body);
    const changed = homeScope(db, session.homeId).run('UPDATE members SET birthday = :birthday WHERE home_id = :home_id AND id = :id', { id, birthday });
    if (changed.changes !== 1) throw new HttpError(404, 'No such person');
    publish(session.homeId, 'member.updated', id, { birthday });
    return { ok: true };
  });

  // The four home-screen circles. The client only draws and animates them.
  app.get('/api/home', (req): { circles: Circle[] } => {
    const session = auth(req);
    return { circles: homeState(homeInput(homeScope(db, session.homeId))) };
  });

  // Home settings belong to everyone in the home.
  app.patch('/api/home', (req) => {
    const session = auth(req);
    const changes = z
      .object({
        name: homeNameSchema,
        metOn: dateSchema.nullable(),
        shoppingTime: z.string().regex(WEEKLY_TIME),
        cookingTime: z.string().regex(WEEKLY_TIME),
        reminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        mealsTarget: z.number().int().min(1).max(MEAL_SLOTS),
        defaultPortions: z.number().int().min(1).max(MAX_PORTIONS),
      })
      .partial()
      .parse(req.body);
    const scope = homeScope(db, session.homeId);
    if (changes.name !== undefined) {
      scope.run('UPDATE homes SET name = :value WHERE id = :home_id', { value: changes.name });
    }
    if (changes.metOn !== undefined) {
      scope.run('UPDATE homes SET met_on = :value WHERE id = :home_id', { value: changes.metOn });
    }
    if (changes.shoppingTime !== undefined) {
      scope.run('UPDATE homes SET shopping_time = :value WHERE id = :home_id', { value: changes.shoppingTime });
    }
    if (changes.reminderTime !== undefined) {
      scope.run('UPDATE homes SET reminder_time = :value WHERE id = :home_id', { value: changes.reminderTime });
    }
    if (changes.cookingTime !== undefined) {
      scope.run('UPDATE homes SET cooking_time = :value WHERE id = :home_id', { value: changes.cookingTime });
    }
    if (changes.mealsTarget !== undefined) {
      scope.run('UPDATE homes SET meals_target = :value WHERE id = :home_id', { value: changes.mealsTarget });
    }
    if (changes.defaultPortions !== undefined) {
      scope.run('UPDATE homes SET default_portions = :value WHERE id = :home_id', { value: changes.defaultPortions });
    }
    publish(session.homeId, 'home.updated', session.homeId, changes);
    return { ok: true };
  });

  // "Download my data": everything the home holds, for anyone in it.
  app.get('/api/home/export', (req, reply): HomeExport => {
    const session = auth(req);
    reply.header('content-disposition', `attachment; filename="weokk-${new Date().toISOString().slice(0, 10)}.json"`);
    reply.header('cache-control', 'no-store');
    return exportHome(homeScope(db, session.homeId));
  });

  // "Delete home": the owner only, and only after typing DELETE. Everything the home
  // holds goes, with every member's passkeys and sessions. There is no undo.
  app.delete('/api/home', (req, reply) => {
    const session = auth(req);
    const { confirm } = z.object({ confirm: z.string().max(20) }).parse(req.body);
    const role = homeScope(db, session.homeId).get<{ role: string }>('SELECT role FROM members WHERE home_id = :home_id AND id = :id', { id: session.memberId })?.role;
    if (role !== 'owner') throw new HttpError(403, 'Only the owner of the home can delete it');
    if (confirm !== DELETE_WORD) throw new HttpError(400, `Type ${DELETE_WORD} to confirm`);
    deleteHome(db, session.homeId);
    hub.close(session.homeId);
    reply.header('set-cookie', clearedSessionCookie(secure));
    return { ok: true };
  });

  // "Leave home": anyone but the owner removes themselves, and only themselves.
  app.post('/api/home/leave', (req, reply) => {
    const session = auth(req);
    if (!leaveHome(db, session.homeId, session.memberId)) throw new HttpError(403, 'The owner cannot leave the home, only delete it');
    publish(session.homeId, 'member.updated', session.memberId, { left: true });
    reply.header('set-cookie', clearedSessionCookie(secure));
    return { ok: true };
  });

  registerItemRoutes(app, db, auth, publish);
  registerMealRoutes(app, db, auth, publish);
  registerExerciseRoutes(app, db, auth, publish);
  registerStudioRoutes(app, db, auth, publish);
  registerEventRoutes(app, db, auth);
  registerDateNightRoutes(app, db, auth);

  const pusher = createPusher(db, extras.cipher, { privateKey: extras.vapidKey, subject: extras.vapidSubject, fetcher: extras.fetcher });
  registerUpdateRoutes(app, db, auth, { publish, pusher });

  const bridge = createBridge(db, extras.cipher, publish, extras.fetcher, () => {
    void alertAdmins({ db, notify: pusher.notify }, 'A calendar link could not be read 3 times in a row.').catch(() => {});
  });
  registerLinkRoutes(app, db, auth, { cipher: extras.cipher, bridge, origin, publish, fetch: extras.fetcher });
  if (extras.jobs) {
    startPolling(app, bridge);
    startJobs(
      app,
      createJobs({ db, publish, notify: pusher.notify, backupDir: extras.backupDir, log: (message, error) => app.log.error(error, message) }),
    );
  }

  // Any member can invite someone into their own home.
  app.post('/api/invites', (req) => {
    const session = auth(req);
    const { token, expiresAt } = createInvite(db, {
      kind: 'join_home',
      homeId: session.homeId,
      createdBy: session.memberId,
    });
    return { url: inviteUrl(origin, token), expiresAt };
  });

  // Someone in the home cannot sign in any more and has lost their recovery code: the
  // home's owner gets a new code for them, shown once, to hand over in person. Only the
  // owner, and only for people of their own home.
  app.post('/api/members/:id/recovery-code', (req) => {
    const session = auth(req);
    const { id } = z.object({ id: z.string().min(1).max(64) }).parse(req.params);
    const role = db.prepare('SELECT role FROM members WHERE id = ?').pluck().get(session.memberId);
    if (role !== 'owner') throw new HttpError(403, 'Only the owner of the home can do this');
    const issued = issueRecoveryCode(db, session.homeId, id);
    if (!issued) throw new HttpError(404, 'No such person');
    return issued;
  });

  // System-level routes. Deliberately not home-scoped, so they must never return
  // anything about an individual home, only totals.
  app.post('/api/admin/invites', (req) => {
    systemAdmin(req);
    const { token, expiresAt } = createInvite(db, { kind: 'new_home' });
    return { url: inviteUrl(origin, token), expiresAt };
  });

  app.get('/api/admin/stats', (req) => {
    systemAdmin(req);
    // Real homes only: a demo home is a visitor's sandbox, not a home.
    return { homes: db.prepare('SELECT count(*) FROM homes WHERE demo = 0').pluck().get() as number };
  });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof z.ZodError) return reply.status(400).send({ error: 'Invalid input' });
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) {
      req.log.error(error);
      return reply.status(500).send({ error: 'Something went wrong' });
    }
    return reply.status(status).send({ error: (error as Error).message });
  });
}
