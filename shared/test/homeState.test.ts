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
  exercise: { members: [{ target: 4, done: 2, booked: 2 }, { target: 4, done: 1, booked: 3 }] },
  events: { daysToNextTogether: 7 },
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

test('exercise: size is (done + booked) / target across everyone', () => {
  const members = [{ target: 4, done: 1, booked: 1 }, { target: 4, done: 0, booked: 2 }];
  assert.equal(circle({ exercise: { members } }, EXERCISE).size, 0.5);
  // One person planning more than their share makes up for the other.
  const uneven = [{ target: 4, done: 0, booked: 6 }, { target: 4, done: 1, booked: 1 }];
  assert.deepEqual(circle({ exercise: { members: uneven } }, EXERCISE), { section: 'exercise', size: 1, state: 'pressing', lift: 0 });
});

test('exercise: red whenever the tracked week is not fully planned, Sunday morning included', () => {
  const members = [{ target: 4, done: 0, booked: 3 }, { target: 4, done: 0, booked: 4 }];
  const state = (weekday: number, minutes: number) =>
    circle({ exercise: { members }, now: { weekday, minutes } }, EXERCISE).state;
  // Sunday is planning day: no grace period, at any hour.
  assert.equal(state(7, 0), 'sinking');
  assert.equal(state(7, 9 * 60), 'sinking');
  assert.equal(state(7, 17 * 60 + 59), 'sinking');
  assert.equal(state(7, 18 * 60), 'sinking');
  assert.equal(state(1, 8 * 60), 'sinking');
  assert.equal(state(6, 20 * 60), 'sinking');
  // Fully planned is never red, on any day.
  const planned = [{ target: 4, done: 0, booked: 4 }, { target: 4, done: 1, booked: 3 }];
  for (const weekday of [1, 4, 7]) {
    assert.equal(circle({ exercise: { members: planned }, now: { weekday, minutes: 600 } }, EXERCISE).state, 'pressing');
  }
});

test('exercise: jumps only when everyone reached their target; lift = 34 + 28 × extra', () => {
  const lift = (a: number, b: number) =>
    circle({ exercise: { members: [{ target: 4, done: a, booked: 0 }, { target: 3, done: b, booked: 0 }] } }, EXERCISE);
  assert.equal(lift(4, 2).state, 'sinking'); // one of them is not there yet
  assert.deepEqual([lift(4, 3).state, lift(4, 3).lift], ['jumping', JUMP_BASE_LIFT]);
  assert.equal(lift(5, 3).lift, 34 + 28);
  assert.equal(lift(6, 4).lift, JUMP_BASE_LIFT + 3 * JUMP_LIFT_PER_EXTRA);
});

test('events: closer is bigger; nothing together within 14 days sinks', () => {
  const at = (days: number | null) => circle({ events: { daysToNextTogether: days } }, EVENTS);
  assert.equal(at(0).size, 1);
  assert.equal(at(7).size, 0.5);
  assert.equal(at(14).size, 0);
  assert.equal(at(14).state, 'normal');
  assert.equal(at(15).state, 'sinking');
  assert.equal(at(null).state, 'sinking');
});

test('each circle looks only at its own data', () => {
  const busy = homeState({ ...base, shopping: { needed: 30, minutesToShopping: 10 } });
  const calm = homeState(base);
  for (const index of [MEALS, EXERCISE, EVENTS]) assert.deepEqual(busy[index], calm[index]);
});
