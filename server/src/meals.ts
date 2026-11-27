import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { MEAL_SLOTS, MEALS_PLAN_BY_WEEKDAY } from '@weok/shared';
import type { Food, HomeInput, MealPlan, PlannedMeal } from '@weok/shared';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { addItem } from './items.ts';
import type { Publish } from './live.ts';
import { homeScope } from './scope.ts';
import type { HomeScope } from './scope.ts';
import type { Session } from './sessions.ts';
import { zonedTime } from './time.ts';
import { recordActivity } from './updates.ts';

/**
 * The week the meals page is about: this week on weekdays, the coming week from Saturday
 * 00:00 (home time), when it is time to choose and cook for it.
 */
export function mealWeek(timeZone: string, date = new Date()): { weekStart: string; planning: boolean } {
  const now = zonedTime(timeZone, date);
  const planning = now.weekday >= MEALS_PLAN_BY_WEEKDAY;
  // Date.UTC normalises day numbers outside the month.
  const monday = new Date(Date.UTC(now.year, now.month - 1, now.day - (now.weekday - 1) + (planning ? 7 : 0)));
  return { weekStart: monday.toISOString().slice(0, 10), planning };
}

function homeWeek(scope: HomeScope, date: Date) {
  const home = scope.get<{ timezone: string; cookingTime: string | null; target: number; portions: number }>(
    'SELECT timezone, cooking_time AS cookingTime, meals_target AS target, default_portions AS portions FROM homes WHERE id = :home_id',
  )!;
  return { ...mealWeek(home.timezone, date), cookingTime: home.cookingTime, target: home.target, portions: home.portions };
}

function weekMeals(scope: HomeScope, weekStart: string): PlannedMeal[] {
  return scope.all<PlannedMeal>(
    `SELECT p.id, p.food_id AS foodId, f.name, p.portions_total AS portionsTotal, p.portions_left AS portionsLeft
     FROM planned_meals p JOIN foods f ON f.id = p.food_id
     WHERE p.home_id = :home_id AND p.week_start = :weekStart
     ORDER BY p.rowid`,
    { weekStart },
  );
}

/**
 * Everything the meals page shows. The collection is all of the home's foods, always:
 * planning one does not take it out, and neither does a new week.
 */
export function listMeals(scope: HomeScope, now = new Date()): MealPlan {
  const { portions: _portions, ...week } = homeWeek(scope, now);
  const foods = scope
    .all<Omit<Food, 'favorite' | 'ingredients'> & { favorite: number; ingredients: string }>(
      `SELECT id, name, favorite, ingredients, recipe_note AS recipeNote
       FROM foods WHERE home_id = :home_id
       ORDER BY favorite DESC, name COLLATE NOCASE`,
    )
    .map((food): Food => ({ ...food, favorite: food.favorite === 1, ingredients: JSON.parse(food.ingredients) }));
  return { ...week, meals: weekMeals(scope, week.weekStart), foods };
}

/** Adds a food to the collection; a name that already exists returns that food. */
export function addFood(scope: HomeScope, memberId: string, name: string): string {
  const existing = scope.get<{ id: string }>(
    'SELECT id FROM foods WHERE home_id = :home_id AND lower(name) = lower(:name)',
    { name },
  );
  if (existing) return existing.id;
  const id = randomUUID();
  scope.run('INSERT INTO foods (id, home_id, name, created_by) VALUES (:id, :home_id, :name, :member)', {
    id,
    name,
    member: memberId,
  });
  return id;
}

export function updateFood(
  scope: HomeScope,
  id: string,
  changes: { name?: string; favorite?: boolean; ingredients?: string[]; recipeNote?: string },
): boolean {
  const columns = {
    name: changes.name,
    favorite: changes.favorite === undefined ? undefined : Number(changes.favorite),
    ingredients: changes.ingredients === undefined ? undefined : JSON.stringify(changes.ingredients),
    recipe_note: changes.recipeNote,
  };
  let found = scope.get('SELECT 1 FROM foods WHERE home_id = :home_id AND id = :id', { id }) !== undefined;
  for (const [column, value] of Object.entries(columns)) {
    if (value === undefined || !found) continue;
    found = scope.run(`UPDATE foods SET ${column} = :value WHERE home_id = :home_id AND id = :id`, { id, value }).changes === 1;
  }
  return found;
}

/** Deleting a food also removes it from every week it was planned in. */
export function deleteFood(scope: HomeScope, id: string): boolean {
  return scope.run('DELETE FROM foods WHERE home_id = :home_id AND id = :id', { id }).changes === 1;
}

/**
 * Plans a food into the week being shown: into the first empty slot, or, with `replace`,
 * into the slot of that meal, whose food it takes the place of (dropping a food on an
 * occupied circle). A new meal has the home's default number of portions. A food is in a
 * week at most once: planning it again returns the meal it already is and moves nothing.
 * The food stays in the collection either way.
 */
export function planMeal(scope: HomeScope, foodId: string, now = new Date(), options: { replace?: string } = {}): string {
  const { weekStart, portions } = homeWeek(scope, now);
  if (!scope.get('SELECT 1 FROM foods WHERE home_id = :home_id AND id = :foodId', { foodId })) {
    throw new HttpError(404, 'No such food');
  }
  const planned = weekMeals(scope, weekStart);
  const existing = planned.find((meal) => meal.foodId === foodId);
  if (existing) return existing.id;
  if (options.replace !== undefined) {
    // The slot keeps its place (and its row); only what is cooked in it changes.
    if (!planned.some((meal) => meal.id === options.replace)) throw new HttpError(404, 'No such meal');
    scope.run(
      'UPDATE planned_meals SET food_id = :foodId, portions_total = :portions, portions_left = :portions WHERE home_id = :home_id AND id = :id',
      { id: options.replace, foodId, portions },
    );
    return options.replace;
  }
  if (planned.length >= MEAL_SLOTS) throw new HttpError(409, 'The week is full');
  const id = randomUUID();
  scope.run(
    `INSERT INTO planned_meals (id, home_id, week_start, food_id, portions_total, portions_left)
     VALUES (:id, :home_id, :weekStart, :foodId, :portions, :portions)`,
    { id, weekStart, foodId, portions },
  );
  return id;
}

/** Changes how many portions a meal has, or how many are left. Returns false if not found. */
export function updateMeal(
  scope: HomeScope,
  id: string,
  changes: { portionsTotal?: number; portionsLeft?: number },
): boolean {
  const meal = scope.get<{ total: number; left: number }>(
    'SELECT portions_total AS total, portions_left AS left FROM planned_meals WHERE home_id = :home_id AND id = :id',
    { id },
  );
  if (!meal) return false;
  const total = changes.portionsTotal ?? meal.total;
  // A bigger pot means more is left; whatever was eaten stays eaten.
  const left = changes.portionsLeft ?? meal.left + (total - meal.total);
  scope.run(
    'UPDATE planned_meals SET portions_total = :total, portions_left = :left WHERE home_id = :home_id AND id = :id',
    { id, total, left: Math.min(total, Math.max(0, left)) },
  );
  return true;
}

/** One portion eaten. Returns false if the meal does not exist; eating from an empty pot does nothing. */
export function eatPortion(scope: HomeScope, id: string): boolean {
  if (!scope.get('SELECT 1 FROM planned_meals WHERE home_id = :home_id AND id = :id', { id })) return false;
  scope.run(
    'UPDATE planned_meals SET portions_left = portions_left - 1 WHERE home_id = :home_id AND id = :id AND portions_left > 0',
    { id },
  );
  return true;
}

export function removeMeal(scope: HomeScope, id: string): boolean {
  return scope.run('DELETE FROM planned_meals WHERE home_id = :home_id AND id = :id', { id }).changes === 1;
}

/**
 * Puts every ingredient of a food on the shopping list, marked "needed for a meal".
 * Things already listed are not duplicated. Returns the affected item ids, or null if
 * the food does not exist.
 */
export function ingredientsToShopping(scope: HomeScope, memberId: string, foodId: string): string[] | null {
  const food = scope.get<{ ingredients: string }>(
    'SELECT ingredients FROM foods WHERE home_id = :home_id AND id = :foodId',
    { foodId },
  );
  if (!food) return null;
  return (JSON.parse(food.ingredients) as string[]).map((name) => {
    // Something the home buys every week anyway stays a staple; it is just needed now.
    const staple = scope.get(
      "SELECT 1 FROM items WHERE home_id = :home_id AND kind = 'staple' AND lower(name) = lower(:name)",
      { name },
    );
    return addItem(scope, memberId, { name, kind: staple ? 'staple' : 'oneoff', forFoodId: foodId });
  });
}

/** The meals part of the home screen input; null while the home has no food and no plan at all. */
export function mealsInput(scope: HomeScope, date = new Date()): HomeInput['meals'] {
  const any = scope.get<{ foods: number; meals: number }>(
    `SELECT (SELECT count(*) FROM foods WHERE home_id = :home_id) AS foods,
            (SELECT count(*) FROM planned_meals WHERE home_id = :home_id) AS meals`,
  );
  if (!any || any.foods + any.meals === 0) return null;
  const week = homeWeek(scope, date);
  const meals = weekMeals(scope, week.weekStart);
  return {
    target: week.target,
    chosen: meals.length,
    portionsLeft: meals.reduce((sum, meal) => sum + meal.portionsLeft, 0),
    portionsTotal: meals.reduce((sum, meal) => sum + meal.portionsTotal, 0),
  };
}

const idSchema = z.object({ id: z.string().min(1).max(64) });
const nameSchema = z.string().trim().min(1).max(40);
const foodSchema = z
  .object({
    name: nameSchema,
    favorite: z.boolean(),
    ingredients: z.array(z.string().trim().min(1).max(40)).max(40),
    recipeNote: z.string().trim().max(2000),
  })
  .partial();
const mealSchema = z
  .object({ portionsTotal: z.number().int().min(1).max(12), portionsLeft: z.number().int().min(0).max(12) })
  .partial();

export function registerMealRoutes(
  app: FastifyInstance,
  db: Db,
  auth: (req: FastifyRequest) => Session,
  publish: Publish,
): void {
  const context = (req: FastifyRequest) => {
    const session = auth(req);
    return { session, scope: homeScope(db, session.homeId) };
  };
  const found = (ok: boolean, what: string) => {
    if (!ok) throw new HttpError(404, `No such ${what}`);
  };

  app.get('/api/meals', (req): MealPlan => listMeals(context(req).scope));

  app.post('/api/foods', (req) => {
    const { session, scope } = context(req);
    const { name } = z.object({ name: nameSchema }).parse(req.body);
    const id = addFood(scope, session.memberId, name);
    publish(session.homeId, 'food.created', id, { name });
    return { id };
  });

  app.patch('/api/foods/:id', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    const changes = foodSchema.parse(req.body);
    found(updateFood(scope, id, changes), 'food');
    publish(session.homeId, 'food.updated', id, changes);
    return { ok: true };
  });

  app.delete('/api/foods/:id', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    found(deleteFood(scope, id), 'food');
    publish(session.homeId, 'food.deleted', id);
    return { ok: true };
  });

  app.post('/api/foods/:id/to-shopping', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    const items = ingredientsToShopping(scope, session.memberId, id);
    if (!items) throw new HttpError(404, 'No such food');
    if (items.length > 0) recordActivity(scope, session.memberId, 'shopping', 'Added ingredients for a meal');
    publish(session.homeId, 'item.created', id, { items });
    return { added: items.length };
  });

  app.post('/api/meals', (req) => {
    const { session, scope } = context(req);
    const { foodId, replace } = z.object({ foodId: z.string().min(1).max(64), replace: z.string().min(1).max(64).optional() }).parse(req.body);
    const before = listMeals(scope).meals.length;
    const id = db.transaction(() => planMeal(scope, foodId, new Date(), { replace }))();
    const plan = listMeals(scope);
    // One entry when the week becomes complete, not one per meal.
    if (before < plan.target && plan.meals.length >= plan.target) {
      recordActivity(scope, session.memberId, 'meals', plan.planning ? 'Chose next week’s meals' : 'Chose this week’s meals');
    }
    publish(session.homeId, 'meal.planned', id, { foodId });
    return { id };
  });

  app.patch('/api/meals/:id', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    const changes = mealSchema.parse(req.body);
    found(updateMeal(scope, id, changes), 'meal');
    publish(session.homeId, 'meal.updated', id, changes);
    return { ok: true };
  });

  app.post('/api/meals/:id/eat', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    found(eatPortion(scope, id), 'meal');
    publish(session.homeId, 'meal.eaten', id);
    return { ok: true };
  });

  app.delete('/api/meals/:id', (req) => {
    const { session, scope } = context(req);
    const { id } = idSchema.parse(req.params);
    found(removeMeal(scope, id), 'meal');
    publish(session.homeId, 'meal.removed', id);
    return { ok: true };
  });
}
