import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIT_MARGIN, fitScale, rowWidth } from '../src/fit.ts';

const GAP = 14;
const PHONE = 390;

test('home screen: circles that fit are drawn as they are', () => {
  const usual = [40, 34, 44, 38]; // radii: meals, shopping, exercise, date night
  assert.equal(rowWidth(usual, GAP), 2 * (40 + 34 + 44 + 38) + 3 * GAP);
  assert.equal(fitScale(usual, GAP, PHONE), 1);
  // Never blown up to fill the screen, however small they are or wide it is.
  assert.equal(fitScale([10, 10, 10, 10], GAP, 1200), 1);
  // Exactly as wide as the room there is: still not scaled.
  const exact = [80, 80, 80, (PHONE - 2 * FIT_MARGIN - 3 * GAP - 480) / 2];
  assert.equal(fitScale(exact, GAP, PHONE), 1);
});

test('home screen: circles too wide for the screen are all scaled down by one factor, and all four fit', () => {
  // Shopping overflowing, exercise above target, date night close.
  const grown = [50, 80, 72, 49];
  const needed = rowWidth(grown, GAP);
  assert.ok(needed > PHONE);
  const scale = fitScale(grown, GAP, PHONE);
  assert.ok(scale < 1 && scale > 0.5);
  // After scaling, the row (radii and gaps alike) takes exactly the screen less its margins:
  // no circle is off the screen, nothing needs to scroll.
  const drawn = rowWidth(grown.map((r) => r * scale), GAP * scale);
  assert.ok(Math.abs(drawn - (PHONE - 2 * FIT_MARGIN)) < 1e-9);
  // The same factor for every circle: their relative sizes stay what they were.
  const scaled = grown.map((r) => r * scale);
  for (let i = 1; i < grown.length; i++) assert.ok(Math.abs(scaled[i]! / scaled[0]! - grown[i]! / grown[0]!) < 1e-12);
  // A narrower phone scales more, a wider one less; a tablet not at all.
  assert.ok(fitScale(grown, GAP, 320) < scale && fitScale(grown, GAP, 430) > scale);
  assert.equal(fitScale(grown, GAP, 820), 1);
  // Whatever the sizes, the row always fits.
  for (const radii of [[80, 80, 80, 80], [30, 96, 30, 30], [56, 56, 72, 52], [200, 200, 200, 200]]) {
    for (const width of [320, 375, 390, 430]) {
      const factor = fitScale(radii, GAP, width);
      assert.ok(rowWidth(radii.map((r) => r * factor), GAP * factor) <= width - 2 * FIT_MARGIN + 1e-9, `${radii} at ${width}`);
    }
  }
});

test('home screen: degenerate input does not divide by zero', () => {
  assert.equal(fitScale([], GAP, PHONE), 1);
  assert.equal(fitScale([0, 0], 0, PHONE), 1);
  assert.equal(fitScale([40, 40], GAP, 0), 1);
});
