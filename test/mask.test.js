'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { sanitizeMask, sanitizeWindow, defaultWindow } = require('../server/state');

test('mask: default is off with a rectangle', () => {
  const m = defaultWindow().mask;
  assert.strictEqual(m.enabled, false);
  assert.strictEqual(m.points.length, 4);
});

test('mask: points are clamped to 0..1, junk dropped, capped at 64', () => {
  const m = sanitizeMask({ enabled: true, points: [[-1, 0.5], [2, 2], ['a', 1], [0.2, 0.3], [0.5, 0.5]] });
  assert.deepStrictEqual(m.points, [[0, 0.5], [1, 1], [0.2, 0.3], [0.5, 0.5]]);
  const big = sanitizeMask({ enabled: true, points: Array.from({ length: 100 }, () => [0.1, 0.2]) });
  assert.strictEqual(big.points.length, 64);
});

test('mask: fewer than 3 valid points cannot be enabled', () => {
  const m = sanitizeMask({ enabled: true, points: [[0, 0], [1, 1]] });
  assert.strictEqual(m.enabled, false);
  assert.strictEqual(m.points.length, 4);
});

test('mask: survives sanitizeWindow and invert is kept', () => {
  const w = sanitizeWindow({ mask: { enabled: true, invert: true, points: [[0, 0], [1, 0], [0.5, 1]] } });
  assert.strictEqual(w.mask.enabled, true);
  assert.strictEqual(w.mask.invert, true);
});
