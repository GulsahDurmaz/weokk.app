import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateNightDays, defaultWorkoutDay, workoutDays } from '../src/demoDays.ts';

test('adding a workout in the demo offers the week the home circle is about', () => {
  // Thursday 26 November 2026: this week, Monday to Sunday, and today is preselected.
  assert.deepEqual(workoutDays('2026-11-26').map((day) => day.label), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.deepEqual(workoutDays('2026-11-26').map((day) => day.date), ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
  assert.equal(defaultWorkoutDay('2026-11-26'), '2026-11-26');
  // On a Monday the week starts today.
  assert.equal(workoutDays('2026-11-23')[0]!.date, '2026-11-23');
  // On a Sunday the circle is already about the coming week, across the month's end.
  assert.deepEqual([workoutDays('2026-11-29')[0]!.date, workoutDays('2026-11-29')[6]!.date], ['2026-11-30', '2026-12-06']);
  assert.equal(defaultWorkoutDay('2026-11-29'), '2026-11-30');
});

test('adding a date night offers the Fridays and Saturdays left in this month', () => {
  assert.deepEqual(dateNightDays('2026-12-01').map((day) => day.label), ['Fri 4', 'Sat 5', 'Fri 11', 'Sat 12', 'Fri 18', 'Sat 19']);
  // Today counts when it is one of them.
  assert.deepEqual(dateNightDays('2026-11-27').map((day) => day.label), ['Fri 27', 'Sat 28']);
  // With fewer than two left, every remaining day of the month is offered: never next month.
  assert.deepEqual(dateNightDays('2026-11-28').map((day) => day.date), ['2026-11-28', '2026-11-29', '2026-11-30']);
  assert.deepEqual(dateNightDays('2026-11-30').map((day) => day.label), ['Mon 30']);
  assert.deepEqual(dateNightDays('2026-02-27').map((day) => day.date), ['2026-02-27', '2026-02-28']);
  for (const today of ['2026-11-01', '2026-11-15', '2026-12-31', '2028-02-29']) {
    const days = dateNightDays(today);
    assert.ok(days.length >= 1 && days.length <= 6, today);
    assert.ok(days.every((day) => day.date >= today && day.date.slice(0, 7) === today.slice(0, 7)), today);
  }
});
