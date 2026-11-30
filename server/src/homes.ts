// A home's data rights: download everything as JSON, delete the home (its owner), or
// leave it (anyone else). Deleting is final: there is no bin and no undo.
import type { HomeExport } from '@weok/shared';
import type { Db } from './db.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';

/** What the person must type to delete a home. */
export const DELETE_WORD = 'DELETE';

/**
 * Everything the home holds, as plain data for its people to keep. No secrets are in it:
 * no passkeys, no sign-in or recovery codes, no calendar address, no notification
 * subscriptions. People appear by their initial, as in the app.
 */
export function exportHome(scope: HomeScope, now = new Date()): HomeExport {
  const all = <T>(sql: string) => scope.all<T>(sql);
  const home = scope.get<HomeExport['home']>(
    `SELECT name, timezone, met_on AS metOn, shopping_time AS shoppingTime, cooking_time AS cookingTime,
            reminder_time AS reminderTime, meals_target AS mealsTarget, default_portions AS defaultPortions, created_at AS createdAt
     FROM homes WHERE id = :home_id`,
  )!;
  return {
    app: 'weokk',
    exportedAt: now.toISOString(),
    home,
    members: all('SELECT initial, role, birthday, weekly_target AS weeklyTarget, created_at AS joinedAt FROM members WHERE home_id = :home_id ORDER BY rowid'),
    calendarLinked: scope.get('SELECT 1 FROM calendar_links WHERE home_id = :home_id LIMIT 1') !== undefined,
    foods: all<{ name: string; favorite: number; ingredients: string; recipeNote: string }>(
      'SELECT name, favorite, ingredients, recipe_note AS recipeNote FROM foods WHERE home_id = :home_id ORDER BY rowid',
    ).map((food) => ({ ...food, favorite: food.favorite === 1, ingredients: JSON.parse(food.ingredients) as string[] })),
    plannedMeals: all(
      `SELECT p.week_start AS weekStart, f.name AS food, p.portions_total AS portionsTotal, p.portions_left AS portionsLeft
       FROM planned_meals p JOIN foods f ON f.id = p.food_id WHERE p.home_id = :home_id ORDER BY p.week_start, p.rowid`,
    ),
    shopping: all<{ name: string; kind: string; state: string; forMeal: number; addedBy: string | null; boughtBy: string | null; boughtAt: string | null }>(
      `SELECT i.name, i.kind, i.state, i.for_meal AS forMeal, a.initial AS addedBy, b.initial AS boughtBy, i.bought_at AS boughtAt
       FROM items i LEFT JOIN members a ON a.id = i.added_by LEFT JOIN members b ON b.id = i.bought_by
       WHERE i.home_id = :home_id ORDER BY i.rowid`,
    ).map((item) => ({ ...item, forMeal: item.forMeal === 1 })),
    studios: all<{ name: string }>('SELECT name FROM studios WHERE home_id = :home_id ORDER BY rowid').map((studio) => studio.name),
    workouts: all<{ date: string; time: string | null; studio: string; title: string; owner: string | null; notAWorkout: number }>(
      `SELECT w.date, w.time, w.label AS studio, coalesce(w.title, w.label) AS title, m.initial AS owner, w.ignored AS notAWorkout
       FROM workouts w LEFT JOIN members m ON m.id = w.member_id WHERE w.home_id = :home_id ORDER BY w.date, w.time, w.rowid`,
    ).map((workout) => ({ ...workout, notAWorkout: workout.notAWorkout === 1 })),
    repeatingSports: all(
      `SELECT m.initial AS person, s.name AS studio, r.weekday, r.time
       FROM recurring_sports r JOIN members m ON m.id = r.member_id JOIN studios s ON s.id = r.studio_id
       WHERE r.home_id = :home_id ORDER BY r.rowid`,
    ),
    dateNights: all('SELECT title, date, time FROM events WHERE home_id = :home_id ORDER BY date, time, rowid'),
    updates: all(
      `SELECT m.initial AS person, a.section, a.text, a.created_at AS at
       FROM activity a JOIN members m ON m.id = a.member_id WHERE a.home_id = :home_id ORDER BY a.created_at`,
    ),
    nudges: all(
      `SELECT f.initial AS "from", t.initial AS "to", n.kind, n.created_at AS at
       FROM nudges n JOIN members f ON f.id = n.from_member JOIN members t ON t.id = n.to_member
       WHERE n.home_id = :home_id ORDER BY n.created_at`,
    ),
  };
}

/**
 * Deletes a home and everything that belongs to it: meals, shopping, workouts, studios,
 * date nights, the calendar link, updates, and its members with their passkeys, sessions,
 * recovery codes and notification subscriptions (all by ON DELETE CASCADE from `homes`).
 * Returns false if there is no such home. Other homes are not touched.
 */
export function deleteHome(db: Db, homeId: string): boolean {
  return db.transaction(() => {
    const gone = db.prepare('DELETE FROM homes WHERE id = ?').run(homeId).changes === 1;
    if (gone) {
      // The job bookkeeping carries the home's id without a foreign key.
      db.prepare('DELETE FROM job_runs WHERE scope = ?').run(homeId);
      db.prepare('DELETE FROM job_failures WHERE scope = ?').run(homeId);
    }
    return gone;
  })();
}

/**
 * Removes one member from their home: the person, their passkeys, sessions, recovery
 * code, notification subscriptions, repeating sports and what the home had learned about
 * their workout titles. The home keeps everything it shares. Their workouts stay the
 * home's calendar events: they go back into the pool, for whoever remains to sort out.
 * The owner cannot leave (they delete the home instead): returns false for the owner or
 * for someone who is not in this home.
 */
export function leaveHome(db: Db, homeId: string, memberId: string): boolean {
  return db.transaction(() => {
    const scope = homeScope(db, homeId);
    const member = scope.get<{ role: string }>('SELECT role FROM members WHERE home_id = :home_id AND id = :member', { member: memberId });
    if (!member || member.role === 'owner') return false;
    scope.run('UPDATE workouts SET member_id = NULL WHERE home_id = :home_id AND member_id = :member', { member: memberId });
    scope.run('DELETE FROM members WHERE home_id = :home_id AND id = :member', { member: memberId });
    return true;
  })();
}
