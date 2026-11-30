import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homeState, TIP_IDS, tipCards, tipOpensByItself } from '../src/index.ts';
import type { HomeInput, TipId } from '../src/index.ts';

const real = { demo: false, partner: 'E' };
const demo = { demo: true, partner: 'J' };
const text = (tip: TipId, context: Parameters<typeof tipCards>[1]) => tipCards(tip, context).flatMap((card) => [card.title, ...card.lines]).join('\n');

test('the home screen has a three-step tour; every section has one card', () => {
  assert.deepEqual(TIP_IDS, ['home', 'meals', 'shopping', 'exercise', 'events']);
  assert.deepEqual(tipCards('home', real).map((card) => card.title), ['Your week, on one line', 'Red means it needs you', 'Around the edges']);
  assert.deepEqual(tipCards('home', real).map((card) => card.spot), ['circles', 'red', 'edge']);
  for (const tip of ['meals', 'shopping', 'exercise', 'events'] as const) {
    for (const context of [real, demo]) {
      const cards = tipCards(tip, context);
      assert.equal(cards.length, 1, tip);
      assert.equal(cards[0]!.spot, tip);
      assert.equal(cards[0]!.lines.length, 3);
    }
  }
});

test('a card opens by itself only until the member has seen it', () => {
  assert.equal(tipOpensByItself('home', []), true);
  assert.equal(tipOpensByItself('meals', ['home']), true);
  assert.equal(tipOpensByItself('home', ['home', 'meals']), false);
  assert.ok(TIP_IDS.every((tip) => !tipOpensByItself(tip, TIP_IDS)));
});

test('real homes and demo homes are told different things about exercise and date night', () => {
  // Real: bookings come from the calendar, and the home learns from a swipe.
  assert.equal(tipCards('exercise', real)[0]!.title, 'Your bookings land here');
  assert.match(text('exercise', real), /Sport bookings from your shared calendar fall into this pool\./);
  assert.match(text('exercise', real), /Swipe left: yours\. Right: E’s\. Up: not a workout\. Same titles go to the same person next time\./);
  assert.doesNotMatch(text('exercise', real), /\+/);
  assert.match(text('events', real), /Any event called “Date night” in your shared calendar shows up here\./);
  assert.doesNotMatch(text('events', real), /Add one with \+/);

  // Demo: added by hand with +.
  assert.equal(tipCards('exercise', demo)[0]!.title, 'Your workouts land here');
  assert.match(text('exercise', demo), /In weokk, bookings come straight from your calendar\. Here, add them with \+\./);
  assert.match(text('exercise', demo), /New ones wait in this pool\. Swipe left: yours\. Right: J’s\. Up: not a workout\./);
  assert.doesNotMatch(text('exercise', demo), /Same titles/);
  assert.match(text('events', demo), /In weokk, any calendar event called “Date night” shows up here\./);
  assert.match(text('events', demo), /Add one with \+\./);

  // Meals and shopping say the same in both.
  assert.equal(text('meals', real), text('meals', { ...demo, partner: 'E' }));
  assert.equal(text('shopping', real), text('shopping', demo));
  assert.match(text('meals', { ...real, mealsTarget: 2 }), /Cook 2 meals on the weekend/);
});

test('a home of one: no partner line in the tour, and "Sideways: yours" in the pool card', () => {
  for (const context of [{ demo: false, partner: null }, { demo: true, partner: null }]) {
    const edges = tipCards('home', context)[2]!;
    assert.deepEqual(edges.lines, ['Swipe in from the left edge for your calendar.', 'The gear top left opens settings.']);
    assert.match(text('exercise', context), /Sideways: yours\. Up: not a workout\./);
    assert.doesNotMatch(text('exercise', context), /Swipe left|Right:/);
    assert.doesNotMatch(text('home', context), /partner/);
  }
  assert.match(tipCards('home', real)[2]!.lines[2]!, /^E, top right: your partner’s updates\. Tap it to nudge them\.$/);
  assert.match(tipCards('home', demo)[2]!.lines[2]!, /^J, top right/);
});

test('the tour names the circle that is red right now', () => {
  const line = (context: Parameters<typeof tipCards>[1]) => tipCards('home', context)[1]!.lines[1]!;
  assert.equal(line({ ...real, sinking: 'exercise' }), 'Here: sport. Once enough workouts are booked, it comes back up.');
  assert.equal(line({ ...demo, sinking: 'exercise' }), 'Here: sport. Book enough workouts for the week and it comes back up.');
  assert.match(line({ ...real, sinking: 'meals' }), /^Here: meals\./);
  assert.match(line({ ...real, sinking: 'shopping' }), /^Here: shopping\./);
  assert.match(line({ ...real, sinking: 'events' }), /^Here: date night\./);
  assert.doesNotMatch(line({ ...real, sinking: null }), /Here/);
});

test('a home of one: the exercise circle is about that one person’s target', () => {
  const input = (members: HomeInput['exercise'] & object) => ({
    now: { weekday: 3, minutes: 12 * 60 },
    meals: null,
    shopping: null,
    exercise: members,
    events: null,
  });
  const exercise = (data: HomeInput['exercise'] & object) => homeState(input(data))[2]!;
  // Three of my three done: it jumps, whatever anybody else would have needed.
  assert.equal(exercise({ daysLeft: 5, members: [{ target: 3, done: 3, booked: 0 }] }).state, 'jumping');
  // With a partner who has done nothing, the same week is not complete.
  assert.equal(exercise({ daysLeft: 5, members: [{ target: 3, done: 3, booked: 0 }, { target: 3, done: 0, booked: 0 }] }).state, 'normal');
  // Nothing planned: red. One of four planned with four days left: three missing, still fine.
  assert.equal(exercise({ daysLeft: 5, members: [{ target: 4, done: 0, booked: 0 }] }).state, 'sinking');
  assert.equal(exercise({ daysLeft: 4, members: [{ target: 4, done: 1, booked: 0 }] }).state, 'normal');
  assert.equal(exercise({ daysLeft: 2, members: [{ target: 4, done: 1, booked: 0 }] }).state, 'sinking');
  // All four circles are there for one person too.
  assert.equal(homeState(input({ daysLeft: 5, members: [{ target: 3, done: 0, booked: 0 }] })).length, 4);
});
