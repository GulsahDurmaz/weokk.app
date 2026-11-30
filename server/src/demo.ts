// The public demo ("Try weokk" on the landing page). A demo home is an ordinary home
// with sample data and one visitor in it: no account, no passkey, only a session cookie.
// A partner, if the visitor wants one, is a simulated member. Demo homes are capped,
// limited per address, deleted after DEMO_DAYS, and never count as real homes.
//
// Only here can workouts and date nights be added by hand: in a real home they come from
// the linked calendar and nowhere else. What is added here is stored exactly like an
// imported calendar event, so every other rule (the pool, the circles) applies unchanged.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DEMO_DAYS, DEMO_MAX_HOMES, DEMO_PER_IP_PER_HOUR, IMPORT_FUTURE_DAYS, IMPORT_PAST_DAYS, SUNDAY } from '@weok/shared';
import { isDateNight } from './dateNight.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { trackedWeek } from './exercise.ts';
import type { Publish } from './live.ts';
import { mealWeek } from './meals.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import { clearedSessionCookie, createSession, deleteSession, findSession, sessionCookie } from './sessions.ts';
import type { Session } from './sessions.ts';
import { ensureStudio } from './studios.ts';
import { addDays, localDate, minutesUntil, weekStartDate, zonedTime } from './time.ts';

export const DEMO_TTL_S = DEMO_DAYS * 24 * 60 * 60;
/** Every demo home lives in this zone: the visitor's own is not asked for. */
const ZONE = 'Europe/Berlin';
/** A demo home accepts this many changes in its three days; then it only reads. */
export const DEMO_MAX_WRITES = 2000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * What a demo home may not do, enforced here and shown greyed in the app: invites,
 * the calendar link and our calendar feed, notifications, recovery codes, anything for
 * system admins.
 */
const BLOCKED: { method?: string; path: RegExp }[] = [
  { method: 'POST', path: /^\/api\/invites$/ },
  { path: /^\/api\/calendar-links(\/|$)/ },
  { path: /^\/api\/push(\/|$)/ },
  { path: /^\/api\/members\/[^/]+\/recovery-code$/ },
  { path: /^\/api\/admin(\/|$)/ },
];

export function blockedInDemo(method: string, url: string): boolean {
  const path = url.split('?')[0]!;
  return BLOCKED.some((rule) => (rule.method === undefined || rule.method === method) && rule.path.test(path));
}

/** How many demo homes exist right now. */
export function activeDemoHomes(db: Db): number {
  return db.prepare('SELECT count(*) FROM homes WHERE demo = 1').pluck().get() as number;
}

/** Deletes one demo home with everything in it. Never touches a real home. */
export function deleteDemoHome(db: Db, homeId: string): boolean {
  return db.transaction(() => {
    // Everything a home owns goes with it (ON DELETE CASCADE), its member's session too.
    const gone = db.prepare('DELETE FROM homes WHERE id = ? AND demo = 1').run(homeId).changes === 1;
    if (gone) {
      db.prepare('DELETE FROM job_runs WHERE scope = ?').run(homeId);
      db.prepare('DELETE FROM job_failures WHERE scope = ?').run(homeId);
    }
    return gone;
  })();
}

/** Deletes the demo homes whose time is up. Returns how many. */
export function deleteExpiredDemoHomes(db: Db, now = new Date()): number {
  const expired = db.prepare('SELECT id FROM homes WHERE demo = 1 AND demo_expires_at <= ?').pluck().all(now.toISOString()) as string[];
  for (const id of expired) deleteDemoHome(db, id);
  return expired.length;
}

// ---------- Sample data ----------

/** A workout as the calendar would have brought it in: at a studio, on a day, in the pool unless someone's. */
export function addDemoWorkout(scope: HomeScope, input: { memberId?: string | null; studio: string; date: string; time: string | null }): string {
  const studio = ensureStudio(scope, input.studio);
  const id = randomUUID();
  scope.run(
    `INSERT INTO workouts (id, home_id, member_id, label, studio_id, title, date, time, source, external_uid)
     VALUES (:id, :home_id, :member, :label, :studio, :title, :date, :time, 'calendar', :uid)`,
    { id, member: input.memberId ?? null, label: studio.name, studio: studio.id, title: studio.name, date: input.date, time: input.time, uid: `demo-${id}` },
  );
  return id;
}

/** The title a date night gets: the visitor's own words, always with "Date night" in it. */
export function demoDateNightTitle(raw: string | undefined): string {
  const title = raw?.trim() ?? '';
  if (!title) return 'Date night';
  return isDateNight(title) ? title : `Date night – ${title}`;
}

/** A date night as the calendar would have brought it in. */
export function addDemoDateNight(scope: HomeScope, input: { date: string; time: string | null; title?: string }): string {
  const id = randomUUID();
  scope.run(
    `INSERT INTO events (id, home_id, title, date, time, note, together, source, external_uid)
     VALUES (:id, :home_id, :title, :date, :time, '', 1, 'calendar', :uid)`,
    { id, title: demoDateNightTitle(input.title), date: input.date, time: input.time, uid: `demo-${id}` },
  );
  return id;
}

const FOODS: { name: string; favorite: boolean; ingredients: string[]; note: string }[] = [
  { name: 'Chili', favorite: true, ingredients: ['Minced beef', 'Kidney beans', 'Tomatoes', 'Onion', 'Chili powder'], note: 'Brown the beef with the onion, add the rest and simmer for 40 minutes.' },
  { name: 'Chicken curry', favorite: true, ingredients: ['Chicken thighs', 'Coconut milk', 'Fresh ginger', 'Curry paste', 'Rice'], note: 'Fry the paste with the ginger, add chicken and coconut milk, simmer for 25 minutes.' },
  { name: 'Pasta bake', favorite: true, ingredients: ['Pasta', 'Tomato sauce', 'Mozzarella'], note: '' },
  { name: 'Lentil soup', favorite: false, ingredients: ['Red lentils', 'Carrots', 'Onion', 'Vegetable stock'], note: '' },
  { name: 'Stuffed peppers', favorite: false, ingredients: ['Peppers', 'Rice', 'Feta'], note: '' },
  { name: 'Roast vegetables', favorite: false, ingredients: [], note: '' },
];
/** This week's meals: food, portions, and how many are left on a weekday. */
const PLANNED: [name: string, total: number, left: number][] = [
  ['Chili', 4, 2],
  ['Lentil soup', 3, 2],
  ['Chicken curry', 4, 4],
];
const STAPLES: [name: string, state: 'home' | 'needed' | 'unknown'][] = [
  ['Milk', 'home'],
  ['Eggs', 'needed'],
  ['Bread', 'needed'],
  ['Coffee', 'home'],
  ['Yogurt', 'unknown'],
  ['Butter', 'home'],
  ['Cheese', 'unknown'],
  ['Olive oil', 'home'],
];
const MY_TARGET = 4;
const PARTNER_TARGET = 3;

/**
 * Fills a demo home with a believable week. Everything is placed relative to `now`, so
 * the home looks the same on any day: meals chosen, a shopping list in every state,
 * workouts done and three waiting in the pool, this month's date night planned, and
 * exactly one circle red and sinking on the home screen: exercise.
 */
export function seedDemo(scope: HomeScope, me: string, partner: string | null, now = new Date()): void {
  const at = now.toISOString();
  const today = localDate(ZONE, now);
  const { weekday, minutes } = zonedTime(ZONE, now);
  const monday = weekStartDate(ZONE, now);

  // Shopping on Saturday at 10:00, as in the design: unless that is within the next three
  // hours, when the list would make the shopping circle red as well. Then it is Sunday.
  const saturday = minutesUntil('6 10:00', { weekday, minutes })!;
  scope.run(
    `UPDATE homes SET shopping_time = :shopping, cooking_time = '7 15:00', meals_target = 3, default_portions = 4, met_on = NULL
     WHERE id = :home_id`,
    { shopping: saturday < 180 ? '7 10:00' : '6 10:00' },
  );
  scope.run('UPDATE members SET weekly_target = :target, updates_seen_at = :at WHERE home_id = :home_id AND id = :me', { me, target: MY_TARGET, at });
  if (partner) scope.run('UPDATE members SET weekly_target = :target WHERE home_id = :home_id AND id = :partner', { partner, target: PARTNER_TARGET });

  // Meals: a collection, and the week the meals page shows.
  const foodIds = new Map<string, string>();
  for (const food of FOODS) {
    const id = randomUUID();
    foodIds.set(food.name, id);
    scope.run(
      `INSERT INTO foods (id, home_id, name, favorite, recipe_note, ingredients, created_by)
       VALUES (:id, :home_id, :name, :favorite, :note, :ingredients, :me)`,
      { id, name: food.name, favorite: Number(food.favorite), note: food.note, ingredients: JSON.stringify(food.ingredients), me },
    );
  }
  const week = mealWeek(ZONE, now);
  for (const [name, total, left] of PLANNED) {
    scope.run(
      `INSERT INTO planned_meals (id, home_id, week_start, food_id, portions_total, portions_left)
       VALUES (:id, :home_id, :week, :food, :total, :left)`,
      // From Saturday the page shows the coming week: nothing of it is eaten yet.
      { id: randomUUID(), week: week.weekStart, food: foodIds.get(name)!, total, left: week.planning ? total : left },
    );
  }

  // Shopping: staples in all three states, a few one-off items, one already bought.
  const item = (name: string, kind: 'staple' | 'oneoff', state: string, extra: { forMeal?: boolean; boughtBy?: string } = {}) =>
    scope.run(
      `INSERT INTO items (id, home_id, name, kind, state, for_meal, from_food_id, added_by, bought_by, bought_at)
       VALUES (:id, :home_id, :name, :kind, :state, :forMeal, :food, :me, :boughtBy, :boughtAt)`,
      {
        id: randomUUID(),
        name,
        kind,
        state,
        forMeal: extra.forMeal ? 1 : 0,
        food: extra.forMeal ? foodIds.get('Chicken curry')! : null,
        me,
        boughtBy: extra.boughtBy ?? null,
        boughtAt: extra.boughtBy ? at : null,
      },
    );
  for (const [name, state] of STAPLES) item(name, 'staple', state, state === 'home' ? { boughtBy: me } : {});
  for (const name of ['Chicken thighs', 'Coconut milk', 'Fresh ginger']) item(name, 'oneoff', 'needed', { forMeal: true });
  for (const name of ['Tomatoes', 'Dish soap']) item(name, 'oneoff', 'needed');
  item('Batteries', 'oneoff', 'bought', { boughtBy: partner ?? me });

  // Exercise. Earlier weeks first: what the Last, month and year views show.
  const people = partner ? [me, partner] : [me];
  const workout = (memberId: string | null, studio: string, date: string, time: string) => addDemoWorkout(scope, { memberId, studio, date, time });
  for (const weeksBack of [3, 2, 1]) {
    const start = addDays(monday, -7 * weeksBack);
    workout(me, 'Beat81', start, '07:35');
    workout(me, 'YTTP', addDays(start, 2), '18:30');
    if (weeksBack === 1) workout(me, 'Beat81', addDays(start, 5), '10:00');
    if (partner) {
      workout(partner, 'YTTP', addDays(start, 1), '07:00');
      workout(partner, 'Beat81', addDays(start, 3), '18:30');
    }
  }
  // The week the home circle is about holds as many workouts as it can while staying red:
  // one fewer than would make the weekly targets reachable in the days left. Booking one
  // more with + brings the circle back up. (Early in the week that is none at all.)
  const total = MY_TARGET + (partner ? PARTNER_TARGET : 0);
  const tracked = trackedWeek(ZONE, now);
  const pastDays = weekday - 1;
  const inTrackedWeek = weekday === SUNDAY ? 0 : Math.min(Math.max(0, total - tracked.daysLeft - 1), pastDays * people.length);
  for (let index = 0; index < inTrackedWeek; index += 1) {
    workout(people[index % people.length]!, index % 3 === 1 ? 'YTTP' : 'Beat81', addDays(monday, Math.floor(index / people.length) % pastDays), index % 2 ? '18:30' : '07:35');
  }
  if (weekday === SUNDAY) {
    // On Sunday the circle is already about the coming week; this one is simply over.
    workout(me, 'Beat81', monday, '07:35');
    workout(me, 'YTTP', addDays(monday, 3), '18:30');
    if (partner) for (const [day, studio] of [[1, 'YTTP'], [2, 'Beat81'], [4, 'YTTP']] as const) workout(partner, studio, addDays(monday, day), '07:00');
  }
  // The pool: three bookings from last week that nobody has claimed yet. They are not in
  // the tracked week, so sorting them out does not change the circle; adding new ones does.
  const lastWeek = addDays(monday, -7);
  workout(null, 'Beat81', addDays(lastWeek, 3), '07:35');
  workout(null, 'YTTP', addDays(lastWeek, 4), '08:15');
  workout(null, 'Beat81', addDays(lastWeek, 6), '10:00');

  // Date night: most earlier months of the year, and one planned for this month.
  const [year, month, day] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)), Number(today.slice(8, 10))];
  const pad = (value: number) => String(value).padStart(2, '0');
  for (let earlier = 1; earlier < month; earlier += 1) {
    if (earlier === 4 || earlier === 7) continue; // two months without one, as in a real year
    addDemoDateNight(scope, { date: `${year}-${pad(earlier)}-14`, time: '20:00' });
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // The next Saturday of this month; without one, its last day; on the last day, tonight.
  let planned = day < lastDay ? lastDay : day;
  for (let candidate = day + 1; candidate <= lastDay; candidate += 1) {
    if (new Date(Date.UTC(year, month - 1, candidate)).getUTCDay() === 6) {
      planned = candidate;
      break;
    }
  }
  addDemoDateNight(scope, { date: `${year}-${pad(month)}-${pad(planned)}`, time: '20:00', title: 'Date night – Restaurant Lucia' });

  // What the simulated partner "did" lately: something to read behind their initial.
  if (partner) {
    const activity = (section: string, text: string, hoursAgo: number) =>
      scope.run('INSERT INTO activity (id, home_id, member_id, section, text, created_at) VALUES (:id, :home_id, :partner, :section, :text, :created)', {
        id: randomUUID(),
        partner,
        section,
        text,
        created: new Date(now.getTime() - hoursAgo * HOUR_MS).toISOString(),
      });
    activity('shopping', 'Added Tomatoes', 3);
    activity('shopping', 'Bought Batteries', 5);
    activity('meals', 'Chose this week’s meals', 26);
  }
}

/** Empties a demo home's data (not its members). */
function clearDemoData(scope: HomeScope): void {
  for (const table of [
    'planned_meals',
    'foods',
    'items',
    'recurring_sports',
    'workouts',
    'workout_titles',
    'ignored_titles',
    'studio_titles',
    'studio_aliases',
    'studios',
    'events',
    'activity',
    'nudges',
  ]) {
    scope.run(`DELETE FROM ${table} WHERE home_id = :home_id`);
  }
}

export class DemoFullError extends Error {}

/**
 * Starts a demo home for a visitor: the home, the visitor as its only real member, a
 * simulated partner if asked for, and the sample data. Homes whose time is up are
 * removed first, so the cap counts only living ones.
 */
export function createDemoHome(db: Db, input: { initial: string; partnerInitial?: string | null }, now = new Date()): { homeId: string; memberId: string } {
  return db.transaction(() => {
    deleteExpiredDemoHomes(db, now);
    if (activeDemoHomes(db) >= DEMO_MAX_HOMES) throw new DemoFullError('The demo is full right now. Please try again later.');
    const homeId = randomUUID();
    const year = localDate(ZONE, now).slice(0, 4);
    // "Created" at the start of the year, so that the date night page shows a whole year.
    db.prepare('INSERT INTO homes (id, name, timezone, created_at, demo, demo_expires_at) VALUES (?, ?, ?, ?, 1, ?)').run(
      homeId,
      'Demo',
      ZONE,
      `${year}-01-01T00:00:00.000Z`,
      new Date(now.getTime() + DEMO_TTL_S * 1000).toISOString(),
    );
    const member = db.prepare('INSERT INTO members (id, home_id, role, initial, simulated) VALUES (?, ?, ?, ?, ?)');
    const memberId = randomUUID();
    member.run(memberId, homeId, 'owner', input.initial.toUpperCase(), 0);
    let partnerId: string | null = null;
    if (input.partnerInitial) {
      partnerId = randomUUID();
      member.run(partnerId, homeId, 'member', input.partnerInitial.toUpperCase(), 1);
    }
    seedDemo(homeScope(db, homeId), memberId, partnerId, now);
    return { homeId, memberId };
  })();
}

/** "Reset demo": the sample data as it was at the start. The home's three days do not start again. */
export function resetDemoHome(db: Db, homeId: string, memberId: string, now = new Date()): void {
  db.transaction(() => {
    const scope = homeScope(db, homeId);
    if (!scope.get('SELECT 1 FROM homes WHERE id = :home_id AND demo = 1')) throw new HttpError(403, 'Only in the demo');
    const partner = scope.get<{ id: string }>('SELECT id FROM members WHERE home_id = :home_id AND simulated = 1');
    clearDemoData(scope);
    seedDemo(scope, memberId, partner?.id ?? null, now);
  })();
}

// ---------- Routes ----------

const letter = z.string().regex(/^\p{L}$/u);
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export function registerDemoRoutes(
  app: FastifyInstance,
  db: Db,
  deps: { auth: (req: FastifyRequest) => Session; sessionToken: (req: FastifyRequest) => string | undefined; publish: Publish; secure: boolean },
): void {
  const { auth, sessionToken, publish, secure } = deps;
  /** When each address started its demo homes within the last hour. */
  const starts = new Map<string, number[]>();
  /** How many changes each demo home has made. */
  const writes = new Map<string, number>();

  // What a demo home may not do, and how much it may do at all. Real homes pass untouched.
  app.addHook('onRequest', async (req) => {
    const write = req.method !== 'GET' && req.method !== 'HEAD';
    const blocked = blockedInDemo(req.method, req.url);
    if (!write && !blocked) return;
    const token = sessionToken(req);
    const session = token ? findSession(db, token) : undefined;
    if (!session?.demo) return;
    if (blocked) throw new HttpError(403, 'Not in the demo');
    const count = (writes.get(session.homeId) ?? 0) + 1;
    writes.set(session.homeId, count);
    if (count > DEMO_MAX_WRITES && !req.url.startsWith('/api/demo/leave')) throw new HttpError(429, 'This demo home has had enough changes. Start a new one.');
  });

  const demo = (req: FastifyRequest) => {
    const session = auth(req);
    if (!session.demo) throw new HttpError(403, 'Only in the demo');
    return { session, scope: homeScope(db, session.homeId) };
  };
  const signOut = (reply: FastifyReply) => reply.header('set-cookie', clearedSessionCookie(secure));

  // "Start the demo": no account, no email, no passkey. The visitor gets a home with
  // sample data and a session cookie that lasts as long as the home does.
  app.post('/api/demo', (req, reply) => {
    const input = z.object({ initial: letter, partnerInitial: letter.nullish() }).parse(req.body);
    const now = new Date();
    const token = sessionToken(req);
    const existing = token ? findSession(db, token, now) : undefined;
    // Someone who is signed in to a real home keeps that session: the demo is for visitors.
    if (existing && !existing.demo) throw new HttpError(409, 'You are signed in. Sign out to try the demo.');

    const recent = (starts.get(req.ip) ?? []).filter((at) => at > now.getTime() - HOUR_MS);
    if (recent.length >= DEMO_PER_IP_PER_HOUR) throw new HttpError(429, 'Too many demos from here. Please try again in an hour.');
    for (const [ip, times] of starts) if (times.every((at) => at <= now.getTime() - HOUR_MS)) starts.delete(ip);

    // Starting again replaces the visitor's earlier demo home instead of adding to the count.
    if (existing?.demo) {
      deleteDemoHome(db, existing.homeId);
      writes.delete(existing.homeId);
    }
    let created: { homeId: string; memberId: string };
    try {
      created = createDemoHome(db, input, now);
    } catch (error) {
      if (error instanceof DemoFullError) throw new HttpError(429, error.message);
      throw error;
    }
    starts.set(req.ip, [...recent, now.getTime()]);
    reply.header('set-cookie', sessionCookie(createSession(db, created.memberId, now, DEMO_TTL_S), secure, DEMO_TTL_S));
    return { ok: true };
  });

  app.post('/api/demo/reset', (req) => {
    const { session } = demo(req);
    resetDemoHome(db, session.homeId, session.memberId);
    publish(session.homeId, 'home.updated', session.homeId, { reset: true });
    return { ok: true };
  });

  // "Leave the demo": the home is deleted at once, not after three days.
  app.post('/api/demo/leave', (req, reply) => {
    const { session } = demo(req);
    const token = sessionToken(req);
    if (token) deleteSession(db, token);
    deleteDemoHome(db, session.homeId);
    writes.delete(session.homeId);
    signOut(reply);
    return { ok: true };
  });

  // The "+" on the demo's exercise page: a workout by hand. It falls into the pool like
  // one from a calendar; whose it is, the visitor says by swiping it.
  app.post('/api/demo/workouts', (req) => {
    const { session, scope } = demo(req);
    const input = z.object({ studio: z.string().trim().min(1).max(60), date: dateSchema, time: timeSchema.nullish() }).parse(req.body);
    const today = localDate(ZONE);
    if (input.date < addDays(today, -IMPORT_PAST_DAYS) || input.date > addDays(today, IMPORT_FUTURE_DAYS)) throw new HttpError(400, 'Choose a day nearer to today');
    const id = db.transaction(() => addDemoWorkout(scope, { studio: input.studio, date: input.date, time: input.time ?? null }))();
    publish(session.homeId, 'workout.created', id, { memberId: null });
    return { id };
  });

  // The "+" on the demo's date night page.
  app.post('/api/demo/date-nights', (req) => {
    const { session, scope } = demo(req);
    const input = z.object({ date: dateSchema, time: timeSchema.nullish(), title: z.string().trim().max(60).optional() }).parse(req.body);
    const today = localDate(ZONE);
    if (input.date < today || input.date > addDays(today, IMPORT_FUTURE_DAYS)) throw new HttpError(400, 'Choose a day from today on');
    const id = addDemoDateNight(scope, { date: input.date, time: input.time ?? null, title: input.title });
    publish(session.homeId, 'event.created', id);
    return { id };
  });
}
