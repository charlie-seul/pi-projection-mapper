'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../public/span.js');
const { sanitizeState, sanitizeSpan, defaultState } = require('../server/state.js');

test('canvas width covers two projectors minus the overlap', () => {
  assert.strictEqual(S.canvasWidth(1920, 0), 3840);
  assert.strictEqual(S.canvasWidth(1920, 240), 3600);
});

test('each projector shows its own end of the canvas', () => {
  assert.deepStrictEqual(S.viewRange('left', 3600, 1920), [0, 1920]);
  assert.deepStrictEqual(S.viewRange('right', 3600, 1920), [1680, 3600]);
});

test('visibility: left only, right only, both (the overlap), neither', () => {
  const rect = (x0, x1) => [[x0, 0], [x1, 0], [x1, 100], [x0, 100]];
  assert.deepStrictEqual(S.visibleOn(rect(100, 500), 3600, 1920), { left: true, right: false });
  assert.deepStrictEqual(S.visibleOn(rect(2500, 3000), 3600, 1920), { left: false, right: true });
  assert.deepStrictEqual(S.visibleOn(rect(1500, 2100), 3600, 1920), { left: true, right: true });
  assert.deepStrictEqual(S.visibleOn(rect(1700, 1800), 3600, 1920), { left: true, right: true });
  assert.deepStrictEqual(S.visibleOn(rect(1920, 1950), 3840, 1920), { left: false, right: true });
});

test('blend: the light of both projectors adds up to 1 across the overlap', () => {
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    const light = Math.pow(S.fade('left', t), S.GAMMA) + Math.pow(S.fade('right', t), S.GAMMA);
    assert.ok(Math.abs(light - 1) < 1e-9, `t=${t} light=${light}`);
  }
  assert.strictEqual(S.fade('left', 0), 1);
  assert.strictEqual(S.fade('left', 1), 0);
  assert.strictEqual(S.fade('right', 0), 0);
  assert.strictEqual(S.fade('right', 1), 1);
});

test('overlay gradient goes from clear to black (left) and black to clear (right)', () => {
  const l = S.overlayGradient('left', 4);
  const r = S.overlayGradient('right', 4);
  assert.ok(l.startsWith('linear-gradient(to right, rgba(0,0,0,0.0000) 0.00%'));
  assert.ok(l.endsWith('rgba(0,0,0,1.0000) 100.00%)'));
  assert.ok(r.startsWith('linear-gradient(to right, rgba(0,0,0,1.0000) 0.00%'));
  assert.ok(r.endsWith('rgba(0,0,0,0.0000) 100.00%)'));
});

test('follower correction: jump when far, nudge the speed when close, nothing when in step', () => {
  assert.deepStrictEqual(S.correction(1.2, 1), { seek: true, rate: 1 });
  assert.deepStrictEqual(S.correction(-0.9, 1), { seek: true, rate: 1 });
  assert.strictEqual(S.correction(0.01, 1).rate, 1);
  const behind = S.correction(0.2, 1);
  assert.ok(!behind.seek && behind.rate > 1 && behind.rate <= 1.05);
  const ahead = S.correction(-0.2, 1);
  assert.ok(!ahead.seek && ahead.rate < 1 && ahead.rate >= 0.95);
  assert.ok(Math.abs(S.correction(0.3, 2).rate - 2 * 1.05) < 1e-9);
});

test('span state is off by default and sanitised', () => {
  assert.strictEqual(defaultState().span.enabled, false);
  const sp = sanitizeSpan({ enabled: 'yes', panelW: 99999, overlap: -5 });
  assert.strictEqual(sp.enabled, false); // only a real true enables it
  assert.strictEqual(sp.panelW, 4096);
  assert.strictEqual(sp.overlap, 0);
  assert.strictEqual(sanitizeSpan({ panelW: 1920, overlap: 5000 }).overlap, 960);
  const st = sanitizeState({ span: { enabled: true, panelW: 1920, overlap: 200, prevCanvas: { w: 1920, h: 1080 } } });
  assert.deepStrictEqual(st.span, {
    enabled: true, panelW: 1920, overlap: 200, prevCanvas: { w: 1920, h: 1080 },
    warp: { left: null, right: null }, blackLift: 0, port2Was: false,
  });
  assert.strictEqual(sanitizeState({}).span.enabled, false);
});

test('span warp, black lift and port2Was are sanitised', () => {
  const quad = [[10, 5], [1900, 0], [1910, 1070], [0, 1080]];
  const sp = sanitizeSpan({ warp: { left: quad, right: [[1, 2]] }, blackLift: 999, port2Was: 'yes' });
  assert.deepStrictEqual(sp.warp.left, quad);
  assert.strictEqual(sp.warp.right, null); // not four corners
  assert.strictEqual(sp.blackLift, 64);
  assert.strictEqual(sp.port2Was, false);
  assert.strictEqual(sanitizeSpan({ port2Was: true }).port2Was, true);
  assert.deepStrictEqual(sanitizeSpan({ warp: { left: [[0, 0], [1, 1], ['a', 2], [3, 3]] } }).warp, { left: null, right: null });
  assert.deepStrictEqual(defaultState().span.warp, { left: null, right: null });
  assert.strictEqual(defaultState().span.blackLift, 0);
});

test('simple player state is off by default and sanitised', () => {
  const { sanitizePlayer } = require('../server/state.js');
  assert.strictEqual(defaultState().player.enabled, false);
  assert.strictEqual(sanitizeState({}).player.enabled, false);
  const p = sanitizePlayer({ enabled: 'yes', playlist: ['a.mp4', 5], loopMode: 'bogus', volume: 7, fit: 'weird', muted: 1 });
  assert.strictEqual(p.enabled, false); // only a real true enables it
  assert.deepStrictEqual(p.playlist, ['a.mp4', '5']);
  assert.strictEqual(p.loopMode, 'all');
  assert.strictEqual(p.volume, 1);
  assert.strictEqual(p.fit, 'contain');
  assert.strictEqual(p.muted, true);
  assert.strictEqual(sanitizePlayer({ enabled: true }).enabled, true);
  assert.strictEqual(sanitizePlayer({ playing: false }).playing, false);
});

test('photos: accepted extensions, seconds per photo on windows, scenes and the player', () => {
  const { VIDEO_EXT, IMAGE_EXT, MEDIA_EXT, sanitizeWindow, sanitizePlayer, defaultWindow, captureScene } = require('../server/state.js');
  for (const f of ['a.jpg', 'a.JPEG', 'b.png', 'c.webp', 'd.gif', 'e.avif']) {
    assert.ok(IMAGE_EXT.test(f) && MEDIA_EXT.test(f) && !VIDEO_EXT.test(f), f);
  }
  for (const f of ['a.mp4', 'b.webm', 'c.mov', 'd.mkv']) assert.ok(VIDEO_EXT.test(f) && MEDIA_EXT.test(f) && !IMAGE_EXT.test(f), f);
  for (const f of ['notes.txt', 'a.jpg.exe', 'script.js', 'a.svg']) assert.ok(!MEDIA_EXT.test(f), f);
  assert.strictEqual(defaultWindow().imageSecs, 5);
  assert.strictEqual(sanitizeWindow({ id: 'x', imageSecs: 12 }).imageSecs, 12);
  assert.strictEqual(sanitizeWindow({ id: 'x', imageSecs: 0 }).imageSecs, 1);
  assert.strictEqual(sanitizeWindow({ id: 'x', imageSecs: 99999 }).imageSecs, 3600);
  assert.strictEqual(sanitizeWindow({ id: 'x', imageSecs: 'abc' }).imageSecs, 5);
  assert.strictEqual(sanitizePlayer({ imageSecs: 8 }).imageSecs, 8);
  assert.strictEqual(sanitizePlayer({}).imageSecs, 5);
  const st = { blackout: false, windows: [sanitizeWindow({ id: 'w1', imageSecs: 9 })] };
  assert.strictEqual(captureScene(st, 'S', 's1').windows.w1.imageSecs, 9); // part of a scene's playback
});
