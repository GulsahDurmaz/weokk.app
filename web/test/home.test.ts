import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backAction, EDGE_PX, HOME_EDGE_SWIPE_OPENS, HOME_GEAR_OPENS, homeSwipeTarget, SWIPE_PX } from '../src/gestures.ts';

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
