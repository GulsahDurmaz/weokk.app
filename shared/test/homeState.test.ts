import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homeState, JUMP_BASE_LIFT, JUMP_LIFT_PER_EXTRA } from '../src/index.ts';
import type { HomeInput } from '../src/index.ts';
import { SCENARIOS } from '../src/scenarios.ts';

const THURSDAY = { weekday: 4, minutes: 12 * 60 };
const base: HomeInput = {
  now: THURSDAY,
  meals: { chosen: 3, portionsLeft: 12, portionsTotal: 12 },
  shopping: { needed: 6, minutesToShopping: 2 * 24 * 60 },
  exercise: { daysLeft: 4, members: [{ target: 4, done: 2, booked: 2 }, { target: 4, done: 1, booked: 3 }] },
  events: { done: false, daysToNext: 7 },
};
const [MEALS, SHOPPING, EXERCISE, EVENTS] = [0, 1, 2, 3] as const;
const circle = (input: Partial<HomeInput>, index: number) => homeState({ ...base, ...input })[index]!;

// One test per home screen state in the designs.
for (const scenario of SCENARIOS) {
  test(`screen ${scenario.screen}: ${scenario.title}`, () => {
    const circles = homeState(scenario.input);
    assert.deepEqual(circles.map((c) => c.section), ['meals', 'shopping', 'exercise', 'events']);
    assert.deepEqual(circles.map((c) => c.state), scenario.expect);
    for (const c of circles) {
      assert.ok(c.size >= 0 && c.size <= 1, `${c.section} size ${c.size}`);
      assert.equal(c.lift > 0, c.state === 'jumping');
    }
  });
}

test('meals: size is chosen / 3 and shrinks slightly as portions run out', () => {
  assert.equal(circle({ meals: { chosen: 3, portionsLeft: 12, portionsTotal: 12 } }, MEALS).size, 1);
  assert.ok(Math.abs(circle({ meals: { chosen: 1, portionsLeft: 4, portionsTotal: 4 } }, MEALS).size - 1 / 3) < 1e-9);
  const half = circle({ meals: { chosen: 3, portionsLeft: 6, portionsTotal: 12 } }, MEALS).size;
  assert.ok(half < 1 && half > 0.8);
});

test('meals: sinks from Saturday 00:00 with fewer than 3 chosen, or on a weekday with nothing left', () => {
  const two = { chosen: 2, portionsLeft: 5, portionsTotal: 8 };
  assert.equal(circle({ meals: two, now: { weekday: 5, minutes: 23 * 60 + 59 } }, MEALS).state, 'normal');
  assert.equal(circle({ meals: two, now: { weekday: 6, minutes: 0 } }, MEALS).state, 'sinking');
  assert.equal(circle({ meals: two, now: { weekday: 7, minutes: 600 } }, MEALS).state, 'sinking');
  const eaten = { chosen: 3, portionsLeft: 0, portionsTotal: 12 };
  assert.equal(circle({ meals: eaten }, MEALS).state, 'sinking');
  // On the weekend only the plan counts, not what is left.
  assert.notEqual(circle({ meals: eaten, now: { weekday: 6, minutes: 600 } }, MEALS).state, 'sinking');
});

test('shopping: size is needed / 15, reaching about-to-burst above it', () => {
  const size = (needed: number) => circle({ shopping: { needed, minutesToShopping: null } }, SHOPPING).size;
  assert.equal(size(0), 0);
  assert.ok(size(6) < size(15) && size(15) < size(18) && size(18) < size(20));
  assert.equal(size(20), 1);
  assert.equal(size(40), 1);
  assert.equal(circle({ shopping: { needed: 15, minutesToShopping: null } }, SHOPPING).state, 'pressing');
});

test('shopping: sinks when less than 2 hours remain and items are still needed', () => {
  const state = (needed: number, minutes: number | null) =>
    circle({ shopping: { needed, minutesToShopping: minutes } }, SHOPPING).state;
  assert.equal(state(4, 119), 'sinking');
  assert.equal(state(4, 120), 'normal');
  assert.equal(state(0, 30), 'normal');
  assert.equal(state(4, null), 'normal');
});

const sport = (daysLeft: number, ...members: [target: number, done: number, booked: number][]) =>
  circle({ exercise: { daysLeft, members: members.map(([target, done, booked]) => ({ target, done, booked })) } }, EXERCISE);

test('exercise: black and growing, size is (done + booked) / target across everyone', () => {
  assert.deepEqual(sport(7, [4, 0, 1], [4, 0, 0]), { section: 'exercise', size: 0.125, state: 'normal', lift: 0 });
  assert.equal(sport(5, [4, 1, 1], [4, 0, 2]).size, 0.5);
  assert.equal(sport(5, [4, 1, 1], [4, 0, 2]).state, 'normal');
  assert.equal(sport(3, [4, 2, 1], [4, 2, 1]).state, 'pressing'); // 6 of 8
  // One person planning more than their share makes up for the other.
  assert.deepEqual(sport(4, [4, 0, 6], [4, 1, 1]), { section: 'exercise', size: 1, state: 'pressing', lift: 0 });
});

test('exercise: red when nothing is planned or done for the week', () => {
  assert.equal(sport(7, [4, 0, 0], [4, 0, 0]).state, 'sinking'); // Sunday, coming week untouched
  assert.equal(sport(4, [4, 0, 0], [4, 0, 0]).state, 'sinking');
  // A single booked workout is enough to be black again, while there is time.
  assert.equal(sport(7, [4, 0, 1], [4, 0, 0]).state, 'normal');
});

test('exercise: red when fewer days are left than workouts still needed', () => {
  // 8 wanted, 3 done or booked: 5 still to plan.
  assert.equal(sport(5, [4, 2, 0], [4, 0, 1]).state, 'normal'); // 5 days: still possible
  assert.equal(sport(4, [4, 2, 0], [4, 0, 1]).state, 'sinking'); // 4 days: not any more
  // Booking one more brings it back.
  assert.equal(sport(4, [4, 2, 0], [4, 0, 2]).state, 'normal');
  // On the last day, exactly one missing is still fine; two are not.
  assert.equal(sport(1, [4, 4, 0], [4, 3, 0]).state, 'pressing');
  assert.equal(sport(1, [4, 3, 0], [4, 3, 0]).state, 'sinking');
  // Fully planned is never red, however little time is left.
  assert.equal(sport(1, [4, 2, 2], [4, 0, 4]).state, 'pressing');
});

test('exercise: workouts in the pool count for the home, but cannot make it jump', () => {
  const withPool = (pool: { done: number; booked: number }, ...members: [number, number, number][]) =>
    homeState({
      now: { weekday: 4, minutes: 600 },
      meals: null,
      shopping: null,
      exercise: { daysLeft: 4, pool, members: members.map(([target, done, booked]) => ({ target, done, booked })) },
      events: null,
    })[2]!;
  // Nothing is anybody's yet, but two are in the pool: black, half full.
  const waiting = withPool({ done: 1, booked: 1 }, [2, 0, 0], [2, 0, 0]);
  assert.deepEqual([waiting.state, waiting.size], ['normal', 0.5]);
  // Five missing with four days left is red; a pool booking makes it four.
  assert.equal(withPool({ done: 0, booked: 0 }, [4, 2, 0], [4, 0, 1]).state, 'sinking');
  assert.equal(withPool({ done: 0, booked: 1 }, [4, 2, 0], [4, 0, 1]).state, 'normal');
  // E is one short: the pool fills the home's circle, but nobody jumps for E.
  assert.equal(withPool({ done: 1, booked: 0 }, [4, 4, 0], [4, 3, 0]).state, 'pressing');
});

test('exercise: jumps only when everyone reached their target; lift = 34 + 28 × extra', () => {
  const lift = (a: number, b: number) => sport(3, [4, a, 0], [3, b, 0]);
  assert.equal(lift(4, 2).state, 'pressing'); // 6 of 7, one of them is not there yet
  assert.deepEqual([lift(4, 3).state, lift(4, 3).lift], ['jumping', JUMP_BASE_LIFT]);
  assert.equal(lift(5, 3).lift, 34 + 28);
  assert.equal(lift(6, 4).lift, JUMP_BASE_LIFT + 3 * JUMP_LIFT_PER_EXTRA);
});

test('meals: the home\'s own target replaces the default of three', () => {
  const weekend = { weekday: 6, minutes: 600 };
  const meals = (chosen: number, target?: number) => homeState({ ...base, now: weekend, meals: { chosen, portionsLeft: chosen * 4, portionsTotal: chosen * 4, target } })[MEALS]!;
  // By default three meals make a full week.
  assert.deepEqual([meals(2).state, meals(3).state, meals(3).size], ['sinking', 'pressing', 1]);
  // With a target of two, two are a full week; with four, three are not enough.
  assert.deepEqual([meals(1, 2).state, meals(2, 2).state, meals(2, 2).size], ['sinking', 'pressing', 1]);
  assert.deepEqual([meals(3, 4).state, meals(3, 4).size, meals(4, 4).state], ['sinking', 0.75, 'pressing']);
  assert.deepEqual([meals(1, 1).state, meals(1, 1).size], ['pressing', 1]);
});

test('date night: one per month; red until planned, growing slightly as it comes closer, "done" once it has been', () => {
  const heart = (done: boolean, daysToNext: number | null) => circle({ events: { done, daysToNext } }, EVENTS);
  // Nothing this month and nothing planned for the rest of it: small, red, sinking.
  assert.deepEqual([heart(false, null).state, heart(false, null).size], ['sinking', 0]);
  // Planned: black and resting, never red, never pressing...
  for (const days of [30, 25, 14, 7, 1, 0]) assert.equal(heart(false, days).state, 'normal', `${days}`);
  // ...and it grows, but only slightly, as the date comes closer.
  assert.deepEqual([heart(false, 30).size, heart(false, 15).size, heart(false, 0).size], [0.3, 0.5, 0.7]);
  assert.ok(heart(false, 20).size < heart(false, 3).size);
  assert.equal(heart(false, 45).size, 0.3); // no smaller than that, however far away
  // It has been: "done" for the rest of the month, whatever else is planned. It is its
  // own state: not "empty" (that is a section without data), not pressing, not jumping.
  // It is drawn as a grey empty ring at the default size with a solid red heart inside.
  assert.deepEqual(heart(true, null), { section: 'events', size: 1, state: 'done', lift: 0 });
  assert.notEqual(heart(true, null).state, circle({ events: null }, EVENTS).state);
  // "Done" wins over everything else this month, also on the day of a second date night.
  assert.equal(heart(true, 0).state, 'done');
  assert.deepEqual(heart(true, 5), heart(true, null));
  // A new month has no date night that has been: red again if nothing is planned.
  assert.equal(heart(false, null).state, 'sinking');
  // No other circle is ever "done": only the heart has that state.
  for (const scenario of SCENARIOS) assert.ok(homeState(scenario.input).slice(0, 3).every((c) => c.state !== 'done'), scenario.screen);
  // No data at all (no calendar linked yet): an empty ring, not a red one.
  assert.equal(circle({ events: null }, EVENTS).state, 'empty');
});

test('each circle looks only at its own data', () => {
  const busy = homeState({ ...base, shopping: { needed: 30, minutesToShopping: 10 } });
  const calm = homeState(base);
  for (const index of [MEALS, EXERCISE, EVENTS]) assert.deepEqual(busy[index], calm[index]);
});
