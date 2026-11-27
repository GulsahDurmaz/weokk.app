import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homeState } from '@weok/shared';
import type { Circle, Me, MealPlan, ShoppingList } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { homeInput } from '../src/home.ts';
import { addItem, listItems, resetShoppingWeek, setItemState } from '../src/items.ts';
import {
  addFood,
  eatPortion,
  ingredientsToShopping,
  listMeals,
  mealsInput,
  mealWeek,
  planMeal,
  removeMeal,
  updateFood,
  updateMeal,
} from '../src/meals.ts';
import { homeScope } from '../src/scope.ts';
import { as, freshDb, newHome, ORIGIN } from './helpers.ts';

// Berlin time. 2026-11-30 is a Monday.
const WEDNESDAY = new Date('2026-12-02T12:00:00Z');
const FRIDAY_LATE = new Date('2026-12-04T22:30:00Z'); // 23:30 local
const SATURDAY = new Date('2026-12-04T23:30:00Z'); // 00:30 local
const SUNDAY = new Date('2026-12-06T12:00:00Z');
const NEXT_MONDAY = new Date('2026-12-07T08:00:00Z');

const names = (list: { name: string }[]) => list.map((entry) => entry.name);

test('the meals page shows this week on weekdays and the coming week from Saturday', () => {
  assert.deepEqual(mealWeek('Europe/Berlin', WEDNESDAY), { weekStart: '2026-11-30', planning: false });
  assert.deepEqual(mealWeek('Europe/Berlin', FRIDAY_LATE), { weekStart: '2026-11-30', planning: false });
  assert.deepEqual(mealWeek('Europe/Berlin', SATURDAY), { weekStart: '2026-12-07', planning: true });
  assert.deepEqual(mealWeek('Europe/Berlin', SUNDAY), { weekStart: '2026-12-07', planning: true });
  assert.deepEqual(mealWeek('Europe/Berlin', NEXT_MONDAY), { weekStart: '2026-12-07', planning: false });
  // A week that starts in the previous month, and one that plans into the next year.
  assert.equal(mealWeek('UTC', new Date('2026-07-01T10:00:00Z')).weekStart, '2026-06-29');
  assert.equal(mealWeek('UTC', new Date('2026-12-27T10:00:00Z')).weekStart, '2026-12-28');
  assert.equal(mealWeek('UTC', new Date('2027-01-02T10:00:00Z')).weekStart, '2027-01-04');
});

test('foods: favourites first, no duplicates, optional recipe', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId);

  const soup = addFood(scope, g.memberId, 'Lentil soup');
  const chili = addFood(scope, g.memberId, 'Chili');
  const curry = addFood(scope, g.memberId, 'Chicken curry');
  assert.equal(addFood(scope, g.memberId, 'chili'), chili);
  updateFood(scope, curry, { favorite: true, ingredients: ['Chicken thighs', 'Rice'], recipeNote: 'Simmer 30 min.' });

  const { foods } = listMeals(scope, WEDNESDAY);
  assert.deepEqual(names(foods), ['Chicken curry', 'Chili', 'Lentil soup']);
  assert.deepEqual(foods[0], {
    id: curry,
    name: 'Chicken curry',
    favorite: true,
    ingredients: ['Chicken thighs', 'Rice'],
    recipeNote: 'Simmer 30 min.',
  });
  assert.deepEqual(foods[2], { id: soup, name: 'Lentil soup', favorite: false, ingredients: [], recipeNote: '' });
  assert.equal(updateFood(scope, 'no-such-food', { favorite: true }), false);
});

test('planning a week: up to four meals, each once; the plan belongs to its week', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId);
  const food = (name: string) => addFood(scope, g.memberId, name);
  const [a, b, c, d, e] = ['A', 'B', 'C', 'D', 'E'].map(food) as [string, string, string, string, string];

  const first = planMeal(scope, a, WEDNESDAY);
  assert.equal(planMeal(scope, a, WEDNESDAY), first); // planning it twice changes nothing
  for (const id of [b, c, d]) planMeal(scope, id, WEDNESDAY);
  assert.throws(() => planMeal(scope, e, WEDNESDAY), /full/);
  assert.throws(() => planMeal(scope, 'no-such-food', WEDNESDAY), /No such food/);

  const week = listMeals(scope, WEDNESDAY);
  assert.deepEqual(names(week.meals), ['A', 'B', 'C', 'D']);
  assert.deepEqual([week.weekStart, week.planning, week.cookingTime, week.target], ['2026-11-30', false, '7 15:00', 3]);
  assert.deepEqual(week.meals[0], { id: first, foodId: a, name: 'A', portionsTotal: 4, portionsLeft: 4 });

  // On Saturday the page turns to the coming week, which is still empty.
  assert.deepEqual(listMeals(scope, SATURDAY).meals, []);
  planMeal(scope, e, SATURDAY);
  assert.deepEqual(names(listMeals(scope, SUNDAY).meals), ['E']);
  // On Monday that plan is the current week; last week's is history.
  assert.deepEqual(names(listMeals(scope, NEXT_MONDAY).meals), ['E']);

  assert.equal(removeMeal(scope, first), true);
  assert.equal(removeMeal(scope, first), false);
  assert.deepEqual(names(listMeals(scope, WEDNESDAY).meals), ['B', 'C', 'D']);
});

test('portions fade as they are eaten', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId);
  const meal = planMeal(scope, addFood(scope, g.memberId, 'Chili'), WEDNESDAY);
  const portions = () => {
    const [m] = listMeals(scope, WEDNESDAY).meals;
    return [m!.portionsLeft, m!.portionsTotal];
  };

  eatPortion(scope, meal);
  eatPortion(scope, meal);
  assert.deepEqual(portions(), [2, 4]);
  // A bigger pot: what was eaten stays eaten.
  updateMeal(scope, meal, { portionsTotal: 6 });
  assert.deepEqual(portions(), [4, 6]);
  // A smaller one never leaves more than it holds.
  updateMeal(scope, meal, { portionsTotal: 3 });
  assert.deepEqual(portions(), [1, 3]);
  // Un-eating by hand, and eating from an empty pot.
  updateMeal(scope, meal, { portionsLeft: 3 });
  assert.deepEqual(portions(), [3, 3]);
  for (let i = 0; i < 5; i++) eatPortion(scope, meal);
  assert.deepEqual(portions(), [0, 3]);
  assert.equal(eatPortion(scope, 'no-such-meal'), false);
  assert.equal(updateMeal(scope, 'no-such-meal', { portionsTotal: 2 }), false);
});

test('a recipe sends its ingredients to shopping, marked as needed for a meal', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId);
  const rice = addItem(scope, g.memberId, { name: 'Rice', kind: 'staple' });
  setItemState(scope, g.memberId, rice, 'home');
  addItem(scope, g.memberId, { name: 'garlic', kind: 'oneoff' }); // already on the list
  addItem(scope, g.memberId, { name: 'Dish soap', kind: 'oneoff' });

  const curry = addFood(scope, g.memberId, 'Chicken curry');
  updateFood(scope, curry, { ingredients: ['Chicken thighs', 'Garlic', 'Rice'] });
  assert.equal(ingredientsToShopping(scope, g.memberId, curry)?.length, 3);
  assert.equal(ingredientsToShopping(scope, g.memberId, 'no-such-food'), null);

  let list = listItems(scope);
  // Rice is a staple the home has: it stays a staple and is now needed, for a meal.
  assert.deepEqual(list.staples.map((i) => [i.name, i.state, i.forMeal]), [['Rice', 'needed', true]]);
  // Garlic was already listed and is not duplicated; soap has nothing to do with it.
  assert.deepEqual(list.needed.map((i) => [i.name, i.forMeal]), [
    ['garlic', true],
    ['Dish soap', false],
    ['Chicken thighs', true],
  ]);
  // Sending the same recipe again adds nothing.
  ingredientsToShopping(scope, g.memberId, curry);
  assert.equal(listItems(scope).needed.length, 3);

  // Once bought, the staple is just a staple again.
  setItemState(scope, g.memberId, rice, 'home');
  setItemState(scope, g.memberId, rice, 'needed');
  list = listItems(scope);
  assert.deepEqual(list.staples.map((i) => [i.state, i.forMeal]), [['needed', false]]);
});

test('the home screen follows the plan', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId);
  assert.equal(mealsInput(scope, WEDNESDAY), null); // nothing at all yet: empty ring

  const foods = ['A', 'B', 'C'].map((name) => addFood(scope, g.memberId, name));
  // A collection but nothing planned: on a weekday that is "no food left".
  assert.deepEqual(mealsInput(scope, WEDNESDAY), { target: 3, chosen: 0, portionsLeft: 0, portionsTotal: 0 });

  const meals = foods.map((food) => planMeal(scope, food, WEDNESDAY));
  eatPortion(scope, meals[0]!);
  assert.deepEqual(mealsInput(scope, WEDNESDAY), { target: 3, chosen: 3, portionsLeft: 11, portionsTotal: 12 });
  // From Saturday the circle is about the coming week, which is not planned yet.
  assert.deepEqual(mealsInput(scope, SATURDAY), { target: 3, chosen: 0, portionsLeft: 0, portionsTotal: 0 });
});

test('meals API: one home cannot see or change another home\'s foods and plans', async () => {
  const db = freshDb();
  const a = newHome(db, 'A');
  const b = newHome(db, 'B');
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const call = (memberId: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: as(db, memberId), payload });
  const plan = async (memberId: string) => (await call(memberId, 'GET', '/api/meals')).json<MealPlan>();

  const food = (await call(a.memberId, 'POST', '/api/foods', { name: ' Chili ' })).json<{ id: string }>().id;
  assert.equal(
    (await call(a.memberId, 'PATCH', `/api/foods/${food}`, { favorite: true, ingredients: ['Beans', ' Tomatoes '] })).statusCode,
    200,
  );
  const meal = (await call(a.memberId, 'POST', '/api/meals', { foodId: food })).json<{ id: string }>().id;
  assert.equal((await call(a.memberId, 'POST', `/api/meals/${meal}/eat`)).statusCode, 200);

  const mine = await plan(a.memberId);
  assert.deepEqual(mine.foods.map((f) => [f.name, f.favorite, f.ingredients]), [['Chili', true, ['Beans', 'Tomatoes']]]);
  assert.deepEqual(mine.meals.map((m) => [m.name, m.portionsLeft, m.portionsTotal]), [['Chili', 3, 4]]);

  // B sees none of it and cannot touch it, even knowing the ids.
  const theirs = await plan(b.memberId);
  assert.deepEqual([theirs.foods, theirs.meals], [[], []]);
  assert.equal((await call(b.memberId, 'PATCH', `/api/foods/${food}`, { name: 'Mine now' })).statusCode, 404);
  assert.equal((await call(b.memberId, 'DELETE', `/api/foods/${food}`)).statusCode, 404);
  assert.equal((await call(b.memberId, 'POST', `/api/foods/${food}/to-shopping`)).statusCode, 404);
  assert.equal((await call(b.memberId, 'POST', '/api/meals', { foodId: food })).statusCode, 404);
  assert.equal((await call(b.memberId, 'PATCH', `/api/meals/${meal}`, { portionsTotal: 1 })).statusCode, 404);
  assert.equal((await call(b.memberId, 'POST', `/api/meals/${meal}/eat`)).statusCode, 404);
  assert.equal((await call(b.memberId, 'DELETE', `/api/meals/${meal}`)).statusCode, 404);
  assert.deepEqual((await call(b.memberId, 'GET', '/api/items')).json<ShoppingList>().needed, []);
  assert.deepEqual(await plan(a.memberId), mine);

  // Validation and auth.
  assert.equal((await call(a.memberId, 'POST', '/api/foods', { name: '' })).statusCode, 400);
  assert.equal((await call(a.memberId, 'PATCH', `/api/meals/${meal}`, { portionsTotal: 0 })).statusCode, 400);
  assert.equal((await app.inject({ url: '/api/meals' })).statusCode, 401);

  // A's own home: ingredients go to A's shopping list and the home screen moves.
  assert.deepEqual((await call(a.memberId, 'POST', `/api/foods/${food}/to-shopping`)).json(), { added: 2 });
  const list = (await call(a.memberId, 'GET', '/api/items')).json<ShoppingList>();
  assert.deepEqual(list.needed.map((i) => [i.name, i.forMeal]), [['Beans', true], ['Tomatoes', true]]);
  const circles = (await call(a.memberId, 'GET', '/api/home')).json<{ circles: Circle[] }>().circles;
  assert.notEqual(circles[0]!.state, 'empty');
  assert.equal((await call(b.memberId, 'GET', '/api/home')).json<{ circles: Circle[] }>().circles[0]!.state, 'empty');

  // The cooking time is a home setting; deleting a food takes its plan with it.
  assert.equal((await call(a.memberId, 'PATCH', '/api/home', { cookingTime: '6 17:00' })).statusCode, 200);
  assert.equal((await plan(a.memberId)).cookingTime, '6 17:00');
  assert.equal((await plan(b.memberId)).cookingTime, '7 15:00');
  assert.equal((await call(a.memberId, 'DELETE', `/api/foods/${food}`)).statusCode, 200);
  assert.deepEqual([(await plan(a.memberId)).foods, (await plan(a.memberId)).meals], [[], []]);
  await app.close();
});

test('dropping a food on a slot: an empty one is the first empty slot, an occupied one is replaced in place', () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId);
  const [a, b, c, d, e] = ['A', 'B', 'C', 'D', 'E'].map((name) => addFood(scope, g.memberId, name)) as [string, string, string, string, string];
  const week = () => listMeals(scope, WEDNESDAY).meals;
  const [first, second] = [planMeal(scope, a, WEDNESDAY), planMeal(scope, b, WEDNESDAY)];
  planMeal(scope, c, WEDNESDAY);
  eatPortion(scope, second);

  // D is dropped on the second circle: it takes B's place, in that slot, with fresh portions.
  assert.equal(planMeal(scope, d, WEDNESDAY, { replace: second }), second);
  assert.deepEqual(week().map((meal) => [meal.name, meal.portionsLeft, meal.portionsTotal]), [['A', 4, 4], ['D', 4, 4], ['C', 4, 4]]);
  // A food is in the week once: dropping one that is already planned moves nothing.
  assert.equal(planMeal(scope, a, WEDNESDAY, { replace: second }), first);
  assert.deepEqual(names(week()), ['A', 'D', 'C']);
  // Replacing works when the week is full too; a plain drop then has nowhere to go.
  planMeal(scope, b, WEDNESDAY);
  assert.throws(() => planMeal(scope, e, WEDNESDAY), /full/);
  planMeal(scope, e, WEDNESDAY, { replace: first });
  assert.deepEqual(names(week()), ['E', 'D', 'C', 'B']);
  // Only a meal of the week being shown can be replaced.
  assert.throws(() => planMeal(scope, a, WEDNESDAY, { replace: 'no-such-meal' }), /No such meal/);
  assert.throws(() => planMeal(scope, a, SATURDAY, { replace: first }), /No such meal/);
});

test('the collection is permanent: planning, a new week and the weekly reset leave it unchanged', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const scope = homeScope(db, g.homeId);
  const [chili, curry, soup] = ['Chili', 'Curry', 'Soup'].map((name) => addFood(scope, g.memberId, name)) as [string, string, string];
  updateFood(scope, curry, { favorite: true, ingredients: ['Rice', 'Coconut milk'], recipeNote: 'Simmer.' });
  const collection = (date: Date) => listMeals(scope, date).foods;
  const before = collection(WEDNESDAY);
  assert.deepEqual(names(before), ['Curry', 'Chili', 'Soup']);

  // Planning a food does not take it out of the list: it can be opened and planned again later.
  const meal = planMeal(scope, chili, WEDNESDAY);
  planMeal(scope, curry, WEDNESDAY);
  assert.deepEqual(collection(WEDNESDAY), before);
  // Nor does replacing it in its slot, eating it up, or taking it out of the week.
  planMeal(scope, soup, WEDNESDAY, { replace: meal });
  for (let portion = 0; portion < 4; portion++) eatPortion(scope, meal);
  removeMeal(scope, meal);
  assert.deepEqual(collection(WEDNESDAY), before);

  // A new week: the page turns on Saturday, the shopping week on Sunday, Monday comes.
  // The plan of the old week is history; the collection is exactly what it was.
  assert.equal(resetShoppingWeek(scope, SUNDAY), false);
  for (const date of [SATURDAY, SUNDAY, NEXT_MONDAY, new Date('2027-03-01T12:00:00Z')]) assert.deepEqual(collection(date), before, date.toISOString());
  assert.deepEqual(listMeals(scope, NEXT_MONDAY).meals, []);
  // The scheduled jobs (Sunday reset, Monday clean-up) do not touch it either.
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const { createJobs } = await import('../src/jobs.ts');
  const jobs = createJobs({ db, publish: () => {}, notify: async () => 0, backupDir: '' });
  await jobs.tick(new Date('2026-12-05T23:05:00Z')).catch(() => {}); // Sunday 00:05 in Berlin
  await jobs.tick(new Date('2026-12-06T23:05:00Z')).catch(() => {}); // Monday 00:05
  assert.deepEqual(collection(NEXT_MONDAY), before);
  // And next week the same foods can be planned again.
  planMeal(scope, chili, NEXT_MONDAY);
  assert.deepEqual(names(listMeals(scope, NEXT_MONDAY).meals), ['Chili']);
  assert.deepEqual(collection(NEXT_MONDAY), before);
  await app.close();
});

test('meals settings: the home\'s target drives the circle and the reminder; new meals get the default portions', async () => {
  const db = freshDb();
  const g = newHome(db, 'G');
  const other = newHome(db, 'X');
  const scope = homeScope(db, g.homeId);
  const app = buildApp(db, { origin: ORIGIN, logger: false });
  const patch = (memberId: string, payload: object) => app.inject({ method: 'PATCH', url: '/api/home', headers: as(db, memberId), payload });
  const me = async (memberId: string) => (await app.inject({ url: '/api/me', headers: as(db, memberId) })).json<Me>();
  assert.deepEqual([(await me(g.memberId)).home.mealsTarget, (await me(g.memberId)).home.defaultPortions], [3, 4]);

  const [a, b, c] = ['A', 'B', 'C'].map((name) => addFood(scope, g.memberId, name)) as [string, string, string];
  planMeal(scope, a, SATURDAY);
  planMeal(scope, b, SATURDAY);
  const meals = (date: Date) => homeState(homeInput(scope, date))[0]!;
  // Two of three chosen on the weekend: not planned yet, red.
  assert.deepEqual([meals(SUNDAY).state, listMeals(scope, SUNDAY).target], ['sinking', 3]);
  // The home decides two meals are a full week: the same plan is complete.
  assert.equal((await patch(g.memberId, { mealsTarget: 2, defaultPortions: 6 })).statusCode, 200);
  assert.deepEqual([(await me(g.memberId)).home.mealsTarget, (await me(g.memberId)).home.defaultPortions], [2, 6]);
  assert.deepEqual([meals(SUNDAY).state, meals(SUNDAY).size, listMeals(scope, SUNDAY).target], ['pressing', 1, 2]);
  assert.deepEqual(mealsInput(scope, SUNDAY), { target: 2, chosen: 2, portionsLeft: 8, portionsTotal: 8 });
  // A meal planned from now on has six portions; the ones planned before keep theirs.
  planMeal(scope, c, SATURDAY);
  assert.deepEqual(listMeals(scope, SUNDAY).meals.map((meal) => [meal.name, meal.portionsTotal, meal.portionsLeft]), [['A', 4, 4], ['B', 4, 4], ['C', 6, 6]]);
  // Four is the most (there are four slots), one the least; portions from 1 to 12.
  for (const bad of [{ mealsTarget: 0 }, { mealsTarget: 5 }, { defaultPortions: 0 }, { defaultPortions: 13 }, { mealsTarget: 2.5 }]) {
    assert.equal((await patch(g.memberId, bad)).statusCode, 400, JSON.stringify(bad));
  }
  // Another home has its own settings.
  assert.deepEqual([(await me(other.memberId)).home.mealsTarget, (await me(other.memberId)).home.defaultPortions], [3, 4]);

  // Over HTTP: a drop on an occupied slot replaces that meal.
  const post = (payload: object) => app.inject({ method: 'POST', url: '/api/meals', headers: as(db, g.memberId), payload });
  const d = addFood(scope, g.memberId, 'D');
  const shown = (await app.inject({ url: '/api/meals', headers: as(db, g.memberId) })).json<MealPlan>();
  const planned = shown.meals.length > 0 ? shown.meals : [{ id: (await post({ foodId: a })).json<{ id: string }>().id }];
  const replaced = await post({ foodId: d, replace: planned[0]!.id });
  assert.deepEqual([replaced.statusCode, replaced.json<{ id: string }>().id], [200, planned[0]!.id]);
  assert.equal((await app.inject({ url: '/api/meals', headers: as(db, g.memberId) })).json<MealPlan>().meals[0]!.name, 'D');
  assert.equal((await post({ foodId: a, replace: 'no-such-meal' })).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: '/api/meals', headers: as(db, other.memberId), payload: { foodId: a } })).statusCode, 404);
  await app.close();
});
