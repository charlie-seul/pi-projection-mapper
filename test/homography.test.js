'use strict';
const test = require('node:test');
const assert = require('node:assert');
const H = require('../public/homography.js');
const { sanitizeWindow, sanitizeState } = require('../server/state.js');

test('homography maps rect corners onto the quad', () => {
  const quad = [[100, 80], [620, 120], [580, 400], [60, 360]];
  const m = H.fromRect(640, 360, quad);
  const src = [[0, 0], [640, 0], [640, 360], [0, 360]];
  src.forEach(([x, y], i) => {
    const [X, Y] = H.apply(m, x, y);
    assert.ok(Math.abs(X - quad[i][0]) < 1e-6 && Math.abs(Y - quad[i][1]) < 1e-6);
  });
});

test('identity-ish quad yields translation only', () => {
  const m = H.fromRect(100, 50, [[10, 20], [110, 20], [110, 70], [10, 70]]);
  const [X, Y] = H.apply(m, 50, 25);
  assert.ok(Math.abs(X - 60) < 1e-9 && Math.abs(Y - 45) < 1e-9);
});

test('degenerate quad returns none', () => {
  assert.strictEqual(H.matrix3d(100, 100, [[0, 0], [0, 0], [0, 0], [0, 0]]), 'none');
});

test('sanitizeWindow clamps and defaults', () => {
  const w = sanitizeWindow({ id: 'x', volume: 9, rate: 'abc', fit: 'bogus', quad: [[1, 2]] });
  assert.strictEqual(w.volume, 1);
  assert.strictEqual(w.rate, 1);
  assert.strictEqual(w.fit, 'cover');
  assert.strictEqual(w.quad.length, 4);
});

test('sanitizeState tolerates garbage', () => {
  const s = sanitizeState({ canvas: { w: 'x' }, windows: 5 });
  assert.deepStrictEqual(s.windows, []);
  assert.strictEqual(s.canvas.w, 1920);
});

test('scenes capture playback but not geometry, and apply by id or name', () => {
  const { captureScene, applyScene, findScene, sanitizeState, defaultWindow } = require('../server/state.js');
  const a = { ...defaultWindow(1), id: 'a', playlist: ['x.mp4'] };
  let st = sanitizeState({ windows: [a] });
  const sc = captureScene(st, 'Spooky', 's1');
  assert.ok(!('quad' in sc.windows.a) && !('name' in sc.windows.a));
  st.scenes = [sc];
  // change playlist + geometry, then apply the scene
  st.windows[0] = { ...st.windows[0], playlist: ['y.mp4'], quad: [[0, 0], [9, 0], [9, 9], [0, 9]] };
  const out = applyScene(st, findScene(st, 'spooky'));
  assert.deepStrictEqual(out[0].playlist, ['x.mp4']);
  assert.deepStrictEqual(out[0].quad, [[0, 0], [9, 0], [9, 9], [0, 9]]);
  assert.strictEqual(findScene(st, 's1').name, 'Spooky');
});

// ---- proportions kept in perspective ----------------------------------------------------------------
// Project a real w x h rectangle, tilted in space, through a pinhole (f, pp) and give back the canvas quad.
function viewQuad(w, h, f, u0, v0, rx, ry, tz, tx = 0, ty = 0) {
  const pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  return pts.map(([x, y]) => {
    let X = x, Y = y, Z = 0;
    [Y, Z] = [Y * Math.cos(rx) - Z * Math.sin(rx), Y * Math.sin(rx) + Z * Math.cos(rx)];
    [X, Z] = [X * Math.cos(ry) + Z * Math.sin(ry), -X * Math.sin(ry) + Z * Math.cos(ry)];
    X += tx; Y += ty; Z += tz;
    return [u0 + (f * X) / Z, v0 + (f * Y) / Z];
  });
}
const F = 1.3 * 1920;
const U0 = 960;
const V0 = 540;

test('quadAspect recovers the real ratio of a tilted rectangle', () => {
  for (const [w, h] of [[16, 9], [4, 3], [1, 1], [9, 16]]) {
    for (const [rx, ry] of [[0, 0], [0.3, 0], [0, -0.4], [0.35, 0.25], [-0.5, 0.4]]) {
      const q = viewQuad(w, h, F, U0, V0, rx, ry, 8 * Math.max(w, h), 1.5, -1);
      const r = H.quadAspect(q, F, U0, V0);
      assert.ok(Math.abs(r - w / h) < 1e-6 * (w / h), `${w}:${h} rx=${rx} ry=${ry} got ${r}`);
    }
  }
});

test('quadAspect of a plain rectangle is its side ratio, whatever the focal length', () => {
  const q = [[100, 100], [500, 100], [500, 300], [100, 300]];
  assert.ok(Math.abs(H.quadAspect(q, F, U0, V0) - 2) < 1e-9);
  assert.ok(Math.abs(H.quadAspect(q, 500, U0, V0) - 2) < 1e-9);
});

test('quadAspect rejects a non-convex quad', () => {
  assert.ok(Number.isNaN(H.quadAspect([[0, 0], [100, 0], [20, 20], [0, 100]], F, U0, V0)));
});

test('constrainCorner keeps the ratio and stays near the pointer', () => {
  const A = 16 / 9;
  const q = viewQuad(16, 9, F, U0, V0, 0.2, -0.15, 140);
  const i = 2;
  const target = [q[i][0] + 40, q[i][1] - 25];
  const p = H.constrainCorner(q, i, target, A, F, U0, V0);
  assert.ok(p, 'a solution exists');
  const r = H.quadAspect(q.map((c, j) => (j === i ? p : c)), F, U0, V0);
  assert.ok(Math.abs(Math.log(r / A)) < 1e-4, `ratio ${r}`);
  assert.ok(Math.hypot(p[0] - target[0], p[1] - target[1]) < 60, 'close to the pointer');
});

test('fitAspect un-flattens a stretched quad', () => {
  const A = 16 / 9;
  const good = viewQuad(16, 9, F, U0, V0, 0.2, 0.1, 100);
  const cy = good.reduce((s, p) => s + p[1], 0) / 4;
  const flat = good.map(([x, y]) => [x, cy + (y - cy) * 0.4]);
  assert.ok(H.quadAspect(flat, F, U0, V0) > A * 1.5);
  const fixed = H.fitAspect(flat, A, F, U0, V0);
  assert.ok(fixed);
  assert.ok(Math.abs(Math.log(H.quadAspect(fixed, F, U0, V0) / A)) < 0.01);
});

test('invert maps canvas points back to window-local points', () => {
  const H = require('../public/homography.js');
  const quad = [[100, 80], [700, 120], [660, 500], [90, 430]];
  const M = H.invert(H.fromRect(640, 360, quad));
  for (const [x, y] of [[0, 0], [640, 360], [320, 180], [100, 300]]) {
    const [X, Y] = H.apply(H.fromRect(640, 360, quad), x, y);
    const [bx, by] = H.applyInv(M, X, Y);
    assert.ok(Math.abs(bx - x) < 1e-6 && Math.abs(by - y) < 1e-6);
  }
});
