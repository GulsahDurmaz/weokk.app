import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { HomeInput, Item, ItemKind, ItemState, ShoppingList } from '@weok/shared';
import type { Db } from './db.ts';
import type { Publish } from './live.ts';
import { HttpError } from './errors.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Session } from './sessions.ts';
import { minutesUntil, shoppingWeekStart } from './time.ts';
import { recordActivity } from './updates.ts';

/** Which states each kind of item can be in. */
const STATES: Record<ItemKind, ItemState[]> = {
  staple: ['unknown', 'needed', 'home'],
  oneoff: ['needed', 'bought'],
};

type Row = Item & { boughtAt: string | null };

/**
 * Everything the shopping page shows. "Bought this week" starts again every Sunday at
 * 00:00 (home time), together with the staples (see `resetShoppingWeek`).
 */
export function listItems(scope: HomeScope, now = new Date()): ShoppingList {
  const home = scope.get<{ timezone: string; shoppingTime: string | null }>(
    'SELECT timezone, shopping_time AS shoppingTime FROM homes WHERE id = :home_id',
  );
  const rows = scope
    .all<Omit<Row, 'forMeal'> & { forMeal: number }>(
      `SELECT i.id, i.name, i.kind, i.state, i.for_meal AS forMeal, i.bought_at AS boughtAt,
              a.initial AS addedBy, b.initial AS boughtBy
       FROM items i
       LEFT JOIN members a ON a.id = i.added_by
       LEFT JOIN members b ON b.id = i.bought_by
       WHERE i.home_id = :home_id
       ORDER BY i.rowid`,
    )
    .map((row): Row => ({ ...row, forMeal: row.forMeal === 1 }));

  const since = shoppingWeekStart(home?.timezone ?? 'UTC', now).toISOString();
  const item = ({ boughtAt: _boughtAt, ...rest }: Row): Item => rest;
  return {
    shoppingTime: home?.shoppingTime ?? null,
    staples: rows.filter((row) => row.kind === 'staple').map(item),
    needed: rows.filter((row) => row.kind === 'oneoff' && row.state === 'needed').map(item),
    bought: rows
      .filter((row) => (row.state === 'home' || row.state === 'bought') && row.boughtAt !== null && row.boughtAt >= since)
      .sort((a, b) => a.boughtAt!.localeCompare(b.boughtAt!))
      .map(item),
  };
}

/**
 * Adds an item. A one-off is needed. A new staple starts as unknown (nobody has looked
 * whether it is at home), unless a recipe asks for it: then it is needed. Adding
 * something that is already on the list (same name and kind, still relevant) does not
 * duplicate it: a staple is marked as needed, since someone just asked for it.
 */
export function addItem(
  scope: HomeScope,
  memberId: string,
  input: { name: string; kind: ItemKind; /** set when a recipe asks for it */ forFoodId?: string },
): string {
  const { name, kind } = input;
  const food = input.forFoodId ?? null;
  const existing = scope.get<{ id: string }>(
    `SELECT id FROM items
     WHERE home_id = :home_id AND kind = :kind AND lower(name) = lower(:name)
       AND (kind = 'staple' OR state = 'needed')`,
    { name, kind },
  );
  if (existing) {
    setItemState(scope, memberId, existing.id, 'needed');
    if (food) {
      scope.run('UPDATE items SET for_meal = 1, from_food_id = :food WHERE home_id = :home_id AND id = :id', {
        id: existing.id,
        food,
      });
    }
    return existing.id;
  }
  const id = randomUUID();
  scope.run(
    `INSERT INTO items (id, home_id, name, kind, state, for_meal, from_food_id, added_by)
     VALUES (:id, :home_id, :name, :kind, :state, :forMeal, :food, :member)`,
    { id, name, kind, state: kind === 'staple' && !food ? 'unknown' : 'needed', forMeal: food ? 1 : 0, food, member: memberId },
  );
  return id;
}

/** Returns false if the item does not exist in this home. */
export function setItemState(
  scope: HomeScope,
  memberId: string,
  id: string,
  state: ItemState,
  now = new Date(),
): boolean {
  const item = scope.get<{ kind: ItemKind }>('SELECT kind FROM items WHERE home_id = :home_id AND id = :id', { id });
  if (!item) return false;
  if (!STATES[item.kind].includes(state)) throw new HttpError(400, `A ${item.kind} item cannot be "${state}"`);
  // "home" and "bought" mean someone just bought it (so no meal is waiting for it any
  // more). "needed" and "unknown" forget who bought it; unknown also forgets the meal.
  const bought = state === 'home' || state === 'bought';
  scope.run(
    `UPDATE items SET state = :state, bought_by = :by, bought_at = :at,
            for_meal = CASE WHEN :state = 'needed' THEN for_meal ELSE 0 END
     WHERE home_id = :home_id AND id = :id AND state <> :state`,
    { id, state, by: bought ? memberId : null, at: bought ? now.toISOString() : null },
  );
  return true;
}

/**
 * The weekly reset of the shopping list (the Sunday reset, 00:05 home time): a new week,
 * so nobody knows any more what is at home.
 *  - staples that are "at home" go back to "unknown";
 *  - staples that are "out" stay out: they still need buying;
 *  - one-off items bought before this Sunday are gone ("bought this week" starts empty).
 * Only what was bought before this Sunday 00:00 is touched, so a reset that runs late
 * (the server was down) does not undo what was bought since. Returns whether anything changed.
 */
export function resetShoppingWeek(scope: HomeScope, now = new Date()): boolean {
  const home = scope.get<{ timezone: string }>('SELECT timezone FROM homes WHERE id = :home_id');
  const sunday = shoppingWeekStart(home?.timezone ?? 'UTC', now).toISOString();
  const staples = scope.run(
    `UPDATE items SET state = 'unknown', bought_by = NULL, bought_at = NULL
     WHERE home_id = :home_id AND kind = 'staple' AND state = 'home' AND (bought_at IS NULL OR bought_at < :sunday)`,
    { sunday },
  );
  const bought = scope.run(
    "DELETE FROM items WHERE home_id = :home_id AND kind = 'oneoff' AND state = 'bought' AND bought_at < :sunday",
    { sunday },
  );
  return staples.changes + bought.changes > 0;
}

export function deleteItem(scope: HomeScope, id: string): boolean {
  return scope.run('DELETE FROM items WHERE home_id = :home_id AND id = :id', { id }).changes === 1;
}

/**
 * The shopping part of the home screen input; null while the home has never had an item.
 * What counts is what is still to buy: staples that are out and one-off items. A staple
 * nobody has looked at (unknown) does not count.
 */
export function shoppingInput(scope: HomeScope, now: HomeInput['now']): HomeInput['shopping'] {
  const row = scope.get<{ total: number; needed: number; shoppingTime: string | null }>(
    `SELECT (SELECT count(*) FROM items WHERE home_id = :home_id) AS total,
            (SELECT count(*) FROM items WHERE home_id = :home_id AND state = 'needed') AS needed,
            shopping_time AS shoppingTime
     FROM homes WHERE id = :home_id`,
  );
  if (!row || row.total === 0) return null;
  return {
    needed: row.needed,
    minutesToShopping: row.shoppingTime ? minutesUntil(row.shoppingTime, now) : null,
  };
}

const nameSchema = z.string().trim().min(1).max(40);
const idSchema = z.object({ id: z.string().min(1).max(64) });

export function registerItemRoutes(
  app: FastifyInstance,
  db: Db,
  auth: (req: FastifyRequest) => Session,
  publish: Publish,
): void {
  app.get('/api/items', (req): ShoppingList => listItems(homeScope(db, auth(req).homeId)));

  app.post('/api/items', (req) => {
    const session = auth(req);
    const input = z.object({ name: nameSchema, kind: z.enum(['staple', 'oneoff']) }).parse(req.body);
    const scope = homeScope(db, session.homeId);
    const id = addItem(scope, session.memberId, input);
    recordActivity(scope, session.memberId, 'shopping', `Added ${input.name}`);
    publish(session.homeId, 'item.created', id, input);
    return { id };
  });

  app.patch('/api/items/:id', (req) => {
    const session = auth(req);
    const { id } = idSchema.parse(req.params);
    const { state } = z.object({ state: z.enum(['unknown', 'home', 'needed', 'bought']) }).parse(req.body);
    if (!setItemState(homeScope(db, session.homeId), session.memberId, id, state)) {
      throw new HttpError(404, 'No such item');
    }
    publish(session.homeId, 'item.updated', id, { state });
    return { ok: true };
  });

  app.delete('/api/items/:id', (req) => {
    const session = auth(req);
    const { id } = idSchema.parse(req.params);
    if (!deleteItem(homeScope(db, session.homeId), id)) throw new HttpError(404, 'No such item');
    publish(session.homeId, 'item.deleted', id);
    return { ok: true };
  });
}
