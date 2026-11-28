'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { sanitizeSync, sanitizeWindow, sanitizeState, defaultState, defaultWindow } = require('../server/state');

test('sync: off by default, windows follow nobody', () => {
  assert.strictEqual(defaultState().sync.enabled, false);
  assert.strictEqual(defaultWindow().sync.master, '');
  assert.strictEqual(sanitizeState({}).sync.enabled, false);
});

test('sync: times are clamped and rounded, flags default to hidden', () => {
  const s = sanitizeSync({ master: 'wA', at: 564.04, stopAt: -5, hideWaiting: undefined });
  assert.deepStrictEqual(s, { master: 'wA', masterItem: '', at: 564, stopAt: 0, hideWaiting: true, hideDone: true });
  assert.strictEqual(sanitizeSync({ at: 'abc' }).at, 0);
  assert.strictEqual(sanitizeSync({ at: 1e9 }).at, 86400);
});

test('sync: a window cannot follow itself; a follower keeps its master through sanitize', () => {
  assert.strictEqual(sanitizeWindow({ id: 'wB', sync: { master: 'wB' } }).sync.master, '');
  assert.strictEqual(sanitizeWindow({ id: 'wB', sync: { master: 'wA', at: 12 } }).sync.master, 'wA');
});

test('sync: the global switch survives sanitizeState', () => {
  assert.strictEqual(sanitizeState({ sync: { enabled: true } }).sync.enabled, true);
});
