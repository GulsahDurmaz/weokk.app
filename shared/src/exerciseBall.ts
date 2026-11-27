import {
  EXERCISE_BALL_BASE_DIAMETER,
  EXERCISE_BALL_MAX_DIAMETER,
  EXERCISE_EMPTY_DIAMETER,
  EXERCISE_MAX_EXTRA,
  JUMP_BASE_LIFT,
  JUMP_LIFT_PER_EXTRA,
} from './constants.ts';

/**
 * How wide the ball for a count is, in pixels. The area is proportional to the count:
 * 40 px × √count, capped at 300 px. There is deliberately no minimum for small counts,
 * so that 1, 2 and 3 workouts never look the same.
 */
export function exerciseBallDiameter(count: number): number {
  if (count <= 0) return EXERCISE_EMPTY_DIAMETER;
  return Math.min(EXERCISE_BALL_MAX_DIAMETER, EXERCISE_BALL_BASE_DIAMETER * Math.sqrt(count));
}

export interface ExerciseBall {
  diameter: number;
  /** A count of zero: a small empty ring instead of a ball. */
  empty: boolean;
  /** Jump height in pixels; 0 unless the count reached the weekly target. */
  lift: number;
}

/**
 * One ball of the exercise page. It is a function of its own count (and, for the jump,
 * of its owner's weekly target) and of nothing else: not of the view, not of the period,
 * not of the other balls next to it. That is what makes one workout the same size
 * everywhere. Pass a target only where one applies (a person's ball in the week).
 */
export function exerciseBall(count: number, target: number | null = null): ExerciseBall {
  const reached = count > 0 && target !== null && target > 0 && count >= target;
  return {
    diameter: exerciseBallDiameter(count),
    empty: count <= 0,
    lift: reached ? JUMP_BASE_LIFT + JUMP_LIFT_PER_EXTRA * Math.min(EXERCISE_MAX_EXTRA, count - target) : 0,
  };
}
