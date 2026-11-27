import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EXERCISE_BALL_BASE_DIAMETER,
  EXERCISE_BALL_MAX_DIAMETER,
  exerciseBall,
  exerciseBallDiameter,
  JUMP_BASE_LIFT,
  JUMP_LIFT_PER_EXTRA,
} from '../src/index.ts';

test('exercise balls: the area is proportional to the count (40 px × √count)', () => {
  assert.deepEqual([EXERCISE_BALL_BASE_DIAMETER, EXERCISE_BALL_MAX_DIAMETER], [40, 300]);
  assert.equal(exerciseBallDiameter(1), 40);
  assert.ok(Math.abs(exerciseBallDiameter(2) - 56.57) < 0.01);
  assert.equal(exerciseBallDiameter(4), 80);
  assert.equal(exerciseBallDiameter(9), 120);
  assert.equal(exerciseBallDiameter(25), 200);
  // Twice the workouts is twice the area, whatever the count.
  for (const count of [1, 2, 3, 5, 8, 13, 21]) {
    const area = (diameter: number) => Math.PI * (diameter / 2) ** 2;
    assert.ok(Math.abs(area(exerciseBallDiameter(2 * count)) / area(exerciseBallDiameter(count)) - 2) < 1e-9, `${count}`);
  }
});

test('exercise balls: no minimum size, so 1, 2 and 3 workouts always look different', () => {
  const [one, two, three] = [1, 2, 3].map(exerciseBallDiameter) as [number, number, number];
  assert.ok(one < two && two < three);
  // Clearly different on a screen, not by a fraction of a pixel.
  assert.ok(two - one > 12 && three - two > 12);
  // And every further workout still makes the ball larger, up to the cap.
  for (let count = 1; count < 56; count++) assert.ok(exerciseBallDiameter(count + 1) > exerciseBallDiameter(count), `${count}`);
  // Nothing: a small empty ring, smaller than one workout.
  assert.deepEqual([exerciseBall(0).empty, exerciseBall(1).empty], [true, false]);
  assert.ok(exerciseBallDiameter(0) < one);
});

test('exercise balls: capped at 300 px', () => {
  assert.ok(exerciseBallDiameter(56) < 300);
  assert.deepEqual([57, 80, 365, 5000].map(exerciseBallDiameter), [300, 300, 300, 300]);
});

test('exercise balls: the same count is the same size in every view and period', () => {
  // The three views build their balls like this (web/src/Exercise.tsx): each ball from
  // its own count, and a weekly target only for a person's ball in the week.
  const views = {
    partner: (mine: number, theirs: number, week: boolean) => [exerciseBall(mine, week ? 3 : null), exerciseBall(theirs, week ? 4 : null)],
    last: (now: number, before: number, week: boolean) => [exerciseBall(now, week ? 3 : null), exerciseBall(before)],
    sports: (counts: number[]) => counts.map((count) => exerciseBall(count)),
  };
  for (const count of [0, 1, 2, 3, 7, 30, 200]) {
    const expected = exerciseBallDiameter(count);
    const seen = [
      // Next to a small ball, next to a huge one, alone, in the week, month or year.
      ...[true, false].flatMap((week) => [views.partner(count, 1, week)[0]!, views.partner(500, count, week)[1]!]),
      ...[true, false].flatMap((week) => [views.last(count, 90, week)[0]!, views.last(2, count, week)[1]!]),
      views.sports([count])[0]!,
      views.sports([900, 40, count, 1])[2]!,
    ];
    assert.deepEqual(seen.map((ball) => ball.diameter), seen.map(() => expected), `${count}`);
  }
  // A ball cannot be told what stands next to it: it only takes its own count and target.
  assert.equal(exerciseBall.length, 1);
});

test('exercise balls: reaching the weekly target makes it jump, without changing its size', () => {
  assert.equal(exerciseBall(3, 4).lift, 0);
  assert.equal(exerciseBall(4, 4).lift, JUMP_BASE_LIFT);
  assert.equal(exerciseBall(6, 4).lift, JUMP_BASE_LIFT + 2 * JUMP_LIFT_PER_EXTRA);
  assert.equal(exerciseBall(40, 4).lift, JUMP_BASE_LIFT + 3 * JUMP_LIFT_PER_EXTRA); // no higher than three extra
  assert.deepEqual([exerciseBall(4, null).lift, exerciseBall(4, 0).lift, exerciseBall(0, 0).lift], [0, 0, 0]);
  assert.equal(exerciseBall(4, 4).diameter, exerciseBall(4).diameter);
});
