import type { CircleState, HomeInput } from './homeState.ts';

/**
 * The home screen states drawn in docs/design/weok-design/screens/01–07, as inputs.
 * Used by the homeState tests and by the dev-only panel in the web app.
 */
export interface Scenario {
  screen: string;
  title: string;
  input: HomeInput;
  /** Expected states: meals, shopping, exercise, events. */
  expect: [CircleState, CircleState, CircleState, CircleState];
}

const THURSDAY_NOON = { weekday: 4, minutes: 12 * 60 };
const SUNDAY_MORNING = { weekday: 7, minutes: 10 * 60 };
const SUNDAY_EVENING = { weekday: 7, minutes: 19 * 60 };
const pair = (a: [number, number], b: [number, number], target = 4) => ({
  members: [
    { target, done: a[0], booked: a[1] },
    { target, done: b[0], booked: b[1] },
  ],
});

export const SCENARIOS: Scenario[] = [
  {
    screen: '01',
    title: 'Home: meals planned, exercise not planned',
    input: {
      now: THURSDAY_NOON,
      meals: { chosen: 3, portionsLeft: 12, portionsTotal: 12 },
      shopping: { needed: 6, minutesToShopping: 2 * 24 * 60 },
      exercise: pair([1, 1], [1, 0]),
      events: { daysToNextTogether: 12 },
    },
    expect: ['pressing', 'normal', 'sinking', 'normal'],
  },
  {
    screen: '02',
    title: 'Day one: nothing yet',
    input: { now: THURSDAY_NOON, meals: null, shopping: null, exercise: null, events: null },
    expect: ['empty', 'empty', 'empty', 'empty'],
  },
  {
    screen: '03',
    title: 'Sunday evening, week not planned',
    input: {
      now: SUNDAY_EVENING,
      meals: { chosen: 1, portionsLeft: 4, portionsTotal: 4 },
      shopping: { needed: 6, minutesToShopping: 6 * 24 * 60 },
      exercise: pair([0, 1], [0, 0]),
      events: { daysToNextTogether: 14 },
    },
    expect: ['sinking', 'normal', 'sinking', 'normal'],
  },
  {
    screen: '04',
    title: 'Shopping about to burst (Sunday morning, sport still being planned)',
    input: {
      now: SUNDAY_MORNING,
      meals: { chosen: 3, portionsLeft: 6, portionsTotal: 12 },
      shopping: { needed: 22, minutesToShopping: 2 * 24 * 60 },
      exercise: pair([0, 1], [0, 1]),
      events: { daysToNextTogether: 14 },
    },
    expect: ['pressing', 'pressing', 'normal', 'normal'],
  },
  {
    screen: '05',
    title: 'Busy week: no food left, long list, lots of sport',
    input: {
      now: THURSDAY_NOON,
      meals: { chosen: 3, portionsLeft: 0, portionsTotal: 12 },
      shopping: { needed: 17, minutesToShopping: 2 * 24 * 60 },
      exercise: pair([5, 0], [2, 2]),
      events: { daysToNextTogether: 14 },
    },
    expect: ['sinking', 'pressing', 'pressing', 'normal'],
  },
  {
    screen: '06',
    title: 'Target reached and a busy day together',
    input: {
      now: THURSDAY_NOON,
      meals: { chosen: 1, portionsLeft: 1, portionsTotal: 4 },
      shopping: { needed: 3, minutesToShopping: 2 * 24 * 60 },
      exercise: pair([4, 0], [4, 0]),
      events: { daysToNextTogether: 0 },
    },
    expect: ['normal', 'normal', 'jumping', 'pressing'],
  },
  {
    screen: '07',
    title: 'Both reached the weekly target: starts jumping',
    input: {
      now: THURSDAY_NOON,
      meals: { chosen: 3, portionsLeft: 7, portionsTotal: 12 },
      shopping: { needed: 4, minutesToShopping: 2 * 24 * 60 },
      exercise: pair([4, 1], [4, 0]),
      events: { daysToNextTogether: 14 },
    },
    expect: ['pressing', 'normal', 'jumping', 'normal'],
  },
];
