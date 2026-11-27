import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  atRightEdge,
  backAction,
  calendarSwipeShift,
  calendarSwipeTarget,
  EDGE_PX,
  HOME_EDGE_SWIPE_OPENS,
  HOME_GEAR_OPENS,
  homeSwipeTarget,
  SWIPE_PX,
} from '../src/gestures.ts';

test('home screen entry points: the gear opens Settings, the left-edge swipe opens the Calendar', () => {
  assert.equal(HOME_GEAR_OPENS, '/settings');
  assert.equal(HOME_EDGE_SWIPE_OPENS, '/calendar');
  // In from the left edge, to the right: the calendar.
  assert.equal(homeSwipeTarget({ x: 2, y: 400 }, { x: 180, y: 410 }), '/calendar');
  assert.equal(homeSwipeTarget({ x: EDGE_PX, y: 300 }, { x: EDGE_PX + SWIPE_PX, y: 300 }), '/calendar');
  assert.equal(homeSwipeTarget({ x: 10, y: 80 }, { x: 200, y: 60 }), '/calendar'); // across the gear, too
});

test('nothing but that swipe opens anything, and no swipe ever opens Settings', () => {
  const none: [string, { x: number; y: number }, { x: number; y: number }][] = [
    ['started away from the edge', { x: EDGE_PX + 1, y: 400 }, { x: 300, y: 400 }],
    ['from the middle (scrolling the circles)', { x: 200, y: 430 }, { x: 330, y: 430 }],
    ['to the left', { x: 20, y: 400 }, { x: 0, y: 400 }],
    ['from the right edge to the left', { x: 388, y: 400 }, { x: 100, y: 400 }],
    ['too short', { x: 5, y: 400 }, { x: 5 + SWIPE_PX - 1, y: 400 }],
    ['a tap', { x: 20, y: 70 }, { x: 21, y: 71 }],
    ['down along the edge', { x: 5, y: 100 }, { x: 40, y: 500 }],
    ['more vertical than horizontal', { x: 5, y: 400 }, { x: 105, y: 460 }],
  ];
  for (const [what, from, to] of none) assert.equal(homeSwipeTarget(from, to), null, what);
  // Whatever the touch: the result is the calendar or nothing, never Settings.
  for (let x0 = 0; x0 <= 390; x0 += 13) {
    for (let x1 = 0; x1 <= 390; x1 += 26) {
      for (const dy of [-200, -40, 0, 40, 200]) {
        const target = homeSwipeTarget({ x: x0, y: 400 }, { x: x1, y: 400 + dy });
        assert.ok(target === null || target === '/calendar', `${x0} → ${x1}, ${dy}`);
        assert.notEqual(target, HOME_GEAR_OPENS);
      }
    }
  }
});

test('back buttons step back through the history, so no Settings entry is left behind the home screen', () => {
  // Home (0) → Settings (1): back returns through the history, leaving nothing after Home.
  assert.equal(backAction(1), 'history');
  assert.equal(backAction(3), 'history');
  // The app was opened on this page: there is nothing in-app behind it, so go to its parent.
  assert.equal(backAction(0), 'replace');
});

const WIDTH = 390;

test('calendar page: a swipe in from the right edge to the left returns to the home screen', () => {
  assert.equal(calendarSwipeTarget({ x: 388, y: 400 }, { x: 200, y: 410 }, WIDTH), '/');
  assert.equal(calendarSwipeTarget({ x: WIDTH - EDGE_PX, y: 300 }, { x: WIDTH - EDGE_PX - SWIPE_PX, y: 300 }, WIDTH), '/');
  assert.equal(calendarSwipeTarget({ x: 385, y: 80 }, { x: 150, y: 60 }, WIDTH), '/'); // across the header, too
  // It mirrors the swipe that opens the calendar: the same touch, flipped left to right.
  for (const [from, to] of [
    [{ x: 2, y: 400 }, { x: 180, y: 410 }],
    [{ x: 5, y: 400 }, { x: 5 + SWIPE_PX - 1, y: 400 }],
    [{ x: EDGE_PX + 1, y: 400 }, { x: 300, y: 400 }],
    [{ x: 5, y: 400 }, { x: 105, y: 460 }],
  ] as const) {
    const flip = (p: { x: number; y: number }) => ({ x: WIDTH - p.x, y: p.y });
    assert.equal(calendarSwipeTarget(flip(from), flip(to), WIDTH) !== null, homeSwipeTarget(from, to) !== null);
  }
});

test('calendar page: the page follows the finger, and snaps back when released too early', () => {
  const from = { x: 380, y: 400 };
  // It follows the finger by exactly the distance travelled left...
  assert.deepEqual([370, 340, 311, 310, 200].map((x) => calendarSwipeShift(from, { x, y: 400 }, WIDTH)), [10, 40, 69, 70, 180]);
  // ...and only from SWIPE_PX on does letting go leave the page; before that it snaps back.
  assert.deepEqual([370, 340, 311, 310, 200].map((x) => calendarSwipeTarget(from, { x, y: 400 }, WIDTH)), [null, null, null, '/', '/']);
  // Going back to the right before letting go cancels it; so does turning it into a scroll.
  assert.equal(calendarSwipeShift(from, { x: 385, y: 400 }, WIDTH), 0);
  assert.equal(calendarSwipeShift(from, { x: 300, y: 500 }, WIDTH), 0);
  assert.equal(calendarSwipeTarget(from, { x: 300, y: 500 }, WIDTH), null);
  assert.equal(calendarSwipeShift(from, { x: -500, y: 400 }, WIDTH), WIDTH); // never further than the page is wide
});

test('calendar page: swipes that start elsewhere keep their meaning (the month view changes the month)', () => {
  assert.equal(atRightEdge(WIDTH - EDGE_PX, WIDTH), true);
  assert.equal(atRightEdge(WIDTH - EDGE_PX - 1, WIDTH), false); // the month view takes this one
  const none: [string, { x: number; y: number }, { x: number; y: number }][] = [
    ['from the middle to the left (next month)', { x: 250, y: 300 }, { x: 80, y: 300 }],
    ['from the middle to the right (previous month)', { x: 100, y: 300 }, { x: 300, y: 300 }],
    ['just outside the edge', { x: WIDTH - EDGE_PX - 1, y: 300 }, { x: 100, y: 300 }],
    ['from the left edge to the right', { x: 3, y: 300 }, { x: 250, y: 300 }],
    ['a tap at the right edge', { x: 380, y: 300 }, { x: 379, y: 301 }],
    ['down along the right edge (scrolling)', { x: 385, y: 100 }, { x: 350, y: 500 }],
    ['more vertical than horizontal', { x: 385, y: 400 }, { x: 285, y: 460 }],
  ];
  for (const [what, from, to] of none) {
    assert.equal(calendarSwipeTarget(from, to, WIDTH), null, what);
    assert.equal(calendarSwipeShift(from, to, WIDTH) >= SWIPE_PX, false, what);
  }
});
