// Scheduled jobs. A ticker runs every minute; for every home it works out, in that home's
// time zone, the latest occurrence of each job and runs it unless `job_runs` says it was
// handled. A job missed while the server was down therefore runs once at the next tick
// (reminders only while they are still timely).
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import cron from 'node-cron';
import { MEALS_FULL_WEEK, SHOPPING_WARN_MINUTES, SUNDAY } from '@weok/shared';
import type { Db } from './db.ts';
import { timeZone, trackedWeek, weekProgress } from './exercise.ts';
import type { Publish } from './live.ts';
import { listMeals } from './meals.ts';
import type { PushMessage } from './push.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import { addDays, localDate, parseWeekly, weekStart, zonedTime } from './time.ts';

const DAY = 24 * 60;
const WEEK = 7 * DAY;
/** How many nightly backups are kept. */
export const BACKUPS_KEPT = 14;
/** This many failures in a row alert the system admins. */
export const FAILURES_BEFORE_ALERT = 3;
const ACTIVITY_KEPT_DAYS = 30;
/** Event reminders go out in the morning. */
const EVENT_REMINDER_AT = 9 * 60;
const BACKUP_AT = 3 * 60;

export interface JobDeps {
  db: Db;
  publish: Publish;
  /** Sends a push to members of one home. */
  notify: (homeId: string, memberIds: string[], message: PushMessage) => Promise<unknown>;
  backupDir: string;
  log?: (message: string, error?: unknown) => void;
}

interface Clock {
  date: string;
  weekday: number;
  minutes: number;
}

/**
 * The latest moment at or before `now` at which something scheduled daily (or weekly, with
 * a weekday) was due: the date it fell on, and how many minutes ago that was.
 */
export function lastOccurrence(now: Clock, at: { weekday?: number; minutes: number }): { key: string; late: number } {
  let daysBack = at.weekday === undefined ? 0 : (now.weekday - at.weekday + 7) % 7;
  if (daysBack === 0 && now.minutes < at.minutes) daysBack = at.weekday === undefined ? 1 : 7;
  return { key: addDays(now.date, -daysBack), late: daysBack * DAY + now.minutes - at.minutes };
}

/** Sends the system admins a message. They learn that something failed, nothing about any home. */
export async function alertAdmins(deps: Pick<JobDeps, 'db' | 'notify'>, body: string): Promise<void> {
  const admins = deps.db.prepare('SELECT id, home_id AS homeId FROM members WHERE is_system_admin = 1').all() as {
    id: string;
    homeId: string;
  }[];
  for (const admin of admins) await deps.notify(admin.homeId, [admin.id], { title: 'weok', body, tag: 'admin' });
}

export function createJobs(deps: JobDeps) {
  const { db, publish, notify } = deps;
  const log = deps.log ?? (() => {});

  /** Sunday 00:05: the tracked week has turned. Everything is derived from the date, so
   *  nothing is stored; open screens are told to redraw. */
  function sundayReset(homeId: string): void {
    publish(homeId, 'week.reset', homeId);
  }

  /** Monday 00:05: last week's bought one-off items go, and old feed entries with them. */
  function mondayCleanup(scope: HomeScope, now: Date): void {
    const monday = weekStart(timeZone(scope), now).toISOString();
    scope.run("DELETE FROM items WHERE home_id = :home_id AND kind = 'oneoff' AND state = 'bought' AND bought_at < :monday", { monday });
    const old = new Date(now.getTime() - ACTIVITY_KEPT_DAYS * DAY * 60_000).toISOString();
    scope.run('DELETE FROM activity WHERE home_id = :home_id AND created_at < :old', { old });
    scope.run('DELETE FROM nudges WHERE home_id = :home_id AND created_at < :old', { old });
    publish(scope.homeId, 'item.deleted', scope.homeId);
  }

  /** Sunday at the home's reminder time: whoever still has planning to do is told what. */
  async function planningReminder(scope: HomeScope, now: Date): Promise<void> {
    const zone = timeZone(scope);
    const mealsMissing = listMeals(scope, now).meals.length < MEALS_FULL_WEEK;
    const progress = weekProgress(scope, trackedWeek(zone, now).weekStart, localDate(zone, now));
    for (const person of progress) {
      const sportMissing = person.target > 0 && person.done + person.booked < person.target;
      if (!mealsMissing && !sportMissing) continue;
      const body =
        mealsMissing && sportMissing
          ? 'Next week: choose the meals and plan your sport.'
          : mealsMissing
            ? 'Next week’s meals are not chosen yet.'
            : 'Your sport for next week is not planned yet.';
      await notify(scope.homeId, [person.memberId], { title: 'weok', body, url: mealsMissing ? '/meals' : '/calendar', tag: 'planning' });
    }
  }

  /** Two hours before shopping time, if anything is still needed. */
  async function shoppingReminder(scope: HomeScope): Promise<void> {
    const needed = scope.get<{ n: number }>("SELECT count(*) AS n FROM items WHERE home_id = :home_id AND state = 'needed'")!.n;
    if (needed === 0) return;
    const members = scope.all<{ id: string }>('SELECT id FROM members WHERE home_id = :home_id').map((member) => member.id);
    await notify(scope.homeId, members, {
      title: 'weok',
      body: `Shopping in 2 hours: ${needed} ${needed === 1 ? 'thing' : 'things'} on the list.`,
      url: '/shopping',
      tag: 'shopping',
    });
  }

  /** In the morning: time together and birthdays that are 3 days or 1 day away. */
  async function eventReminder(scope: HomeScope, today: string): Promise<void> {
    const members = scope.all<{ id: string }>('SELECT id FROM members WHERE home_id = :home_id').map((member) => member.id);
    for (const [days, when] of [[3, 'in 3 days'], [1, 'tomorrow']] as const) {
      const events = scope.all<{ id: string; title: string; time: string | null }>(
        `SELECT id, title, time FROM events
         WHERE home_id = :home_id AND date = :date AND (together = 1 OR lower(title) LIKE '%birthday%')`,
        { date: addDays(today, days) },
      );
      for (const event of events) {
        await notify(scope.homeId, members, {
          title: 'weok',
          body: `${event.title} is ${when}${event.time ? ` at ${event.time}` : ''}.`,
          url: '/events',
          tag: `event-${event.id}`,
        });
      }
    }
  }

  /** A consistent copy of the database; the oldest ones beyond 14 are removed. */
  async function backup(date: string): Promise<void> {
    fs.mkdirSync(deps.backupDir, { recursive: true });
    await db.backup(path.join(deps.backupDir, `weok-${date}.db`));
    const files = fs.readdirSync(deps.backupDir).filter((name) => /^weok-\d{4}-\d{2}-\d{2}\.db$/.test(name)).sort();
    for (const name of files.slice(0, Math.max(0, files.length - BACKUPS_KEPT))) fs.rmSync(path.join(deps.backupDir, name));
  }

  /**
   * Runs one occurrence of a job unless it was handled before. A failure is retried on the
   * next tick; the third failure in a row alerts the admins and gives that occurrence up.
   */
  async function once(job: string, scope: string, occurrence: { key: string; late: number }, maxLate: number, run: () => unknown): Promise<void> {
    const claimed = db.prepare('INSERT OR IGNORE INTO job_runs (job, scope, key) VALUES (?, ?, ?)').run(job, scope, occurrence.key).changes === 1;
    if (!claimed || occurrence.late > maxLate) return; // done before, or too late to be useful
    try {
      await run();
      db.prepare('DELETE FROM job_failures WHERE job = ? AND scope = ?').run(job, scope);
    } catch (error) {
      log(`job ${job} failed`, error);
      db.prepare(
        'INSERT INTO job_failures (job, scope, failures) VALUES (?, ?, 1) ON CONFLICT (job, scope) DO UPDATE SET failures = failures + 1',
      ).run(job, scope);
      const failures = db.prepare('SELECT failures FROM job_failures WHERE job = ? AND scope = ?').pluck().get(job, scope) as number;
      if (failures < FAILURES_BEFORE_ALERT) {
        db.prepare('DELETE FROM job_runs WHERE job = ? AND scope = ? AND key = ?').run(job, scope, occurrence.key);
      } else if (failures === FAILURES_BEFORE_ALERT) {
        await alertAdmins(deps, `The job “${job}” failed ${FAILURES_BEFORE_ALERT} times in a row.`).catch(() => {});
      }
    }
  }

  return {
    /** Looks at every home and runs what is due. Called every minute and once at startup. */
    async tick(now = new Date()): Promise<void> {
      const homes = db.prepare('SELECT id, timezone, shopping_time AS shopping, reminder_time AS reminder FROM homes').all() as {
        id: string;
        timezone: string;
        shopping: string | null;
        reminder: string;
      }[];
      for (const home of homes) {
        const scope = homeScope(db, home.id);
        const local = zonedTime(home.timezone, now);
        const clock: Clock = { date: localDate(home.timezone, now), weekday: local.weekday, minutes: local.minutes };
        const due = (at: { weekday?: number; minutes: number }) => lastOccurrence(clock, at);

        await once('sunday-reset', home.id, due({ weekday: SUNDAY, minutes: 5 }), WEEK, () => sundayReset(home.id));
        await once('monday-cleanup', home.id, due({ weekday: 1, minutes: 5 }), WEEK, () => mondayCleanup(scope, now));

        const [hours, minutes] = home.reminder.split(':').map(Number) as [number, number];
        await once('planning-reminder', home.id, due({ weekday: SUNDAY, minutes: hours * 60 + minutes }), 2 * 60, () => planningReminder(scope, now));

        const shopping = home.shopping ? parseWeekly(home.shopping) : null;
        if (shopping) {
          // Two hours before the shopping time, which may fall on the day before.
          const [h, m] = shopping.time.split(':').map(Number) as [number, number];
          const at = ((shopping.weekday - 1) * DAY + h * 60 + m - SHOPPING_WARN_MINUTES + WEEK) % WEEK;
          const occurrence = due({ weekday: Math.floor(at / DAY) + 1, minutes: at % DAY });
          await once('shopping-reminder', home.id, occurrence, SHOPPING_WARN_MINUTES - 10, () => shoppingReminder(scope));
        }

        await once('event-reminder', home.id, due({ minutes: EVENT_REMINDER_AT }), 12 * 60, () => eventReminder(scope, clock.date));
      }

      // The server's own clock decides when it is night.
      const pad = (value: number) => String(value).padStart(2, '0');
      const serverClock: Clock = {
        date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
        weekday: ((now.getDay() + 6) % 7) + 1,
        minutes: now.getHours() * 60 + now.getMinutes(),
      };
      const night = lastOccurrence(serverClock, { minutes: BACKUP_AT });
      await once('nightly-backup', '', night, 20 * 60, () => backup(night.key));

      // Old bookkeeping is not needed for long.
      db.prepare('DELETE FROM job_runs WHERE ran_at < ?').run(new Date(now.getTime() - 60 * DAY * 60_000).toISOString());
    },
  };
}

/** Starts the ticker. Jobs missed while the server was down run at once. */
export function startJobs(app: FastifyInstance, jobs: ReturnType<typeof createJobs>): void {
  const run = () => jobs.tick().catch((error) => app.log.error(error, 'job ticker failed'));
  const task = cron.schedule('* * * * *', run);
  app.addHook('onClose', async () => {
    await task.stop();
  });
  void run();
}
