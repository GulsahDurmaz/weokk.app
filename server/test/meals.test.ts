import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Circle, MealPlan, ShoppingList } from '@weok/shared';
import { buildApp } from '../src/app.ts';
import { addItem, listItems, setItemState } from '../src/items.ts';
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
  assert.deepEqual([week.weekStart, week.planning, week.cookingTime], ['2026-11-30', false, '7 15:00']);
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
  assert.deepEqual(mealsInput(scope, WEDNESDAY), { chosen: 0, portionsLeft: 0, portionsTotal: 0 });

  const meals = foods.map((food) => planMeal(scope, food, WEDNESDAY));
  eatPortion(scope, meals[0]!);
  assert.deepEqual(mealsInput(scope, WEDNESDAY), { chosen: 3, portionsLeft: 11, portionsTotal: 12 });
  // From Saturday the circle is about the coming week, which is not planned yet.
  assert.deepEqual(mealsInput(scope, SATURDAY), { chosen: 0, portionsLeft: 0, portionsTotal: 0 });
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
