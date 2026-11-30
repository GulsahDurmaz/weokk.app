import assert from 'node:assert/strict';
import { test } from 'node:test';
import { birthdayLabel, fullDate } from '../src/time.ts';

test('a birthday row is "Your birthday" for yourself and "<initial>’s birthday" for anyone else', () => {
  const [g, e] = [{ id: 'g', initial: 'G' }, { id: 'e', initial: 'E' }];
  // Settings: my own row, whoever I am (the owner or the person who joined).
  assert.equal(birthdayLabel(g, 'g'), 'Your birthday');
  assert.equal(birthdayLabel(e, 'e'), 'Your birthday');
  // Date night settings: the partner's row carries their initial.
  assert.equal(birthdayLabel(e, 'g'), 'E’s birthday');
  assert.equal(birthdayLabel(g, 'e'), 'G’s birthday');
  assert.equal(birthdayLabel({ id: 'x', initial: 'Ö' }, 'g'), 'Ö’s birthday');
});

test('a chosen date is shown with its year, without going through a time zone', () => {
  assert.equal(fullDate('1993-07-08'), '8 Jul 1993');
  assert.equal(fullDate('1991-03-14'), '14 Mar 1991');
  assert.equal(fullDate('2000-01-01'), '1 Jan 2000');
  assert.equal(fullDate('2020-12-31'), '31 Dec 2020');
});
