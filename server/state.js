'use strict';
// State model + validation. Quad corners are in canvas pixels, ordered
// top-left, top-right, bottom-right, bottom-left of the video rectangle.

// Media the library accepts. A photo has no end, so each one stays on screen for the window's / player's `imageSecs`.
const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|ogv|ogg)$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif)$/i;
const MEDIA_EXT = /\.(mp4|m4v|webm|mov|mkv|ogv|ogg|jpe?g|png|webp|gif|avif)$/i;
const IMAGE_SECS = 5;

const FITS = ['cover', 'contain', 'fill'];
const LOOP_MODES = ['all', 'one', 'none'];
// Test pattern drawn inside a window to align it (never part of a scene; reset to 'off' when the server starts).
const MIRES = ['off', 'lines', 'grid', 'bars', 'checker'];

function num(v, d, min = -Infinity, max = Infinity) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
}

function rectQuad(x, y, w, h) {
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
}

function defaultWindow(n = 1) {
  const off = ((n - 1) % 6) * 40;
  return {
    id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: 'Window ' + n,
    enabled: true,
    size: { w: 640, h: 360 }, // content aspect of the video rectangle
    quad: rectQuad(200 + off, 150 + off, 640, 360),
    playlist: [], // file names in /media, or http(s) URLs
    loopMode: 'all',
    shuffle: false,
    playing: true,
    muted: true,
    volume: 1,
    rate: 1,
    imageSecs: IMAGE_SECS, // seconds each photo of the playlist stays up
    fit: 'cover',
    opacity: 1,
    brightness: 1,
    flipH: false,
    flipV: false,
    showOutline: false,
    mire: 'off',
    mask: defaultMask(),
    sync: defaultSync(),
    lockRatio: true, // pulling corners keeps the picture's proportions (see Homography.constrainCorner)
  };
}

// Mask: a polygon in the window's own coordinates (0..1 across and down the video rectangle), so it follows the
// keystone. `invert` hides the inside instead of the outside. Never part of a scene (it is shape, like the quad).
const MASK_MAX_POINTS = 64;
function defaultMask() {
  return { enabled: false, invert: false, points: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]] };
}

function sanitizeMask(m) {
  const d = defaultMask();
  if (!m || typeof m !== 'object') return d;
  const pts = (Array.isArray(m.points) ? m.points : [])
    .map((p) => (Array.isArray(p) && p.length === 2 ? [num(p[0], NaN, 0, 1), num(p[1], NaN, 0, 1)] : null))
    .filter((p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map((p) => [Math.round(p[0] * 10000) / 10000, Math.round(p[1] * 10000) / 10000])
    .slice(0, MASK_MAX_POINTS);
  return { enabled: m.enabled === true && pts.length >= 3, invert: m.invert === true, points: pts.length >= 3 ? pts : d.points };
}

// EXPERIMENTAL master/follower. A follower window waits, then starts from its first clip when its master window reaches
// `at` seconds (in `masterItem`, or in any clip when empty). `stopAt` > `at` ends it by time (0 = never). Loop mode
// decides what happens at its own end. Only used while the global switch state.sync.enabled is on; never part of a scene.
function defaultSync() {
  return { master: '', masterItem: '', at: 0, stopAt: 0, hideWaiting: true, hideDone: true };
}

function sanitizeSync(sy) {
  sy = sy && typeof sy === 'object' ? sy : {};
  const t = (v) => Math.round(num(v, 0, 0, 86400) * 10) / 10;
  return {
    master: String(sy.master || '').slice(0, 40),
    masterItem: String(sy.masterItem || '').slice(0, 300),
    at: t(sy.at),
    stopAt: t(sy.stopAt),
    hideWaiting: sy.hideWaiting !== false,
    hideDone: sy.hideDone !== false,
  };
}

function sanitizeQuad(q, fallback) {
  if (!Array.isArray(q) || q.length !== 4) return fallback;
  const out = q.map((p) => (Array.isArray(p) && p.length === 2 ? [num(p[0], 0), num(p[1], 0)] : null));
  return out.every(Boolean) ? out : fallback;
}

function sanitizeWindow(w) {
  const d = defaultWindow();
  const size = w.size || {};
  const id = String(w.id || d.id);
  const sync = sanitizeSync(w.sync);
  if (sync.master === id) sync.master = ''; // a window cannot follow itself
  return {
    id,
    name: String(w.name ?? d.name).slice(0, 60),
    enabled: w.enabled !== false,
    size: { w: num(size.w, d.size.w, 16, 8192), h: num(size.h, d.size.h, 16, 8192) },
    quad: sanitizeQuad(w.quad, d.quad),
    playlist: (Array.isArray(w.playlist) ? w.playlist : []).map(String).slice(0, 200),
    loopMode: LOOP_MODES.includes(w.loopMode) ? w.loopMode : d.loopMode,
    shuffle: !!w.shuffle,
    playing: w.playing !== false,
    muted: w.muted !== false,
    volume: num(w.volume, 1, 0, 1),
    rate: num(w.rate, 1, 0.1, 4),
    imageSecs: num(w.imageSecs, IMAGE_SECS, 1, 3600),
    fit: FITS.includes(w.fit) ? w.fit : d.fit,
    opacity: num(w.opacity, 1, 0, 1),
    brightness: num(w.brightness, 1, 0, 2),
    flipH: !!w.flipH,
    flipV: !!w.flipV,
    showOutline: !!w.showOutline,
    mire: MIRES.includes(w.mire) ? w.mire : 'off',
    mask: sanitizeMask(w.mask),
    sync,
    lockRatio: w.lockRatio !== false,
  };
}

// ---- scenes ---------------------------------------------------------------
// A scene snapshots what each window plays and how it looks (not where it is:
// size/quad/name stay put so switching scenes never disturbs alignment).

const SCENE_KEYS = [
  'enabled', 'playlist', 'loopMode', 'shuffle', 'playing', 'muted', 'volume', 'rate', 'imageSecs',
  'fit', 'opacity', 'brightness', 'flipH', 'flipV',
];

function pickSceneKeys(w) {
  const out = {};
  for (const k of SCENE_KEYS) if (k in w) out[k] = w[k];
  return out;
}

function sanitizeScene(sc) {
  const entries = {};
  for (const [id, e] of Object.entries(sc.windows || {})) {
    // run through window validation, then keep only the keys that were present
    const clean = sanitizeWindow({ ...e, id });
    entries[id] = pickSceneKeys(Object.fromEntries(Object.keys(e).map((k) => [k, clean[k]])));
  }
  return {
    id: String(sc.id || 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)),
    name: String(sc.name ?? 'Scene').slice(0, 60),
    blackout: !!sc.blackout,
    windows: entries,
  };
}

function captureScene(state, name, id) {
  const windows = {};
  for (const w of state.windows) windows[w.id] = pickSceneKeys(w);
  return sanitizeScene({ id, name, blackout: state.blackout, windows });
}

// Returns the windows with the scene applied; windows the scene doesn't know are left alone.
function applyScene(state, scene) {
  return state.windows.map((w) => (scene.windows[w.id] ? sanitizeWindow({ ...w, ...scene.windows[w.id] }) : w));
}

function findScene(state, key) {
  const k = String(key).toLowerCase();
  return state.scenes.find((s) => s.id === key) || state.scenes.find((s) => s.name.toLowerCase() === k);
}

// Simple player: one fullscreen video list on this output, no mapping. While enabled the windows are paused and hidden.
function defaultPlayer() {
  return { enabled: false, playlist: [], loopMode: 'all', shuffle: false, playing: true, muted: false, volume: 1, fit: 'contain', imageSecs: IMAGE_SECS };
}

function sanitizePlayer(p) {
  const d = defaultPlayer();
  p = p || {};
  return {
    enabled: p.enabled === true,
    playlist: (Array.isArray(p.playlist) ? p.playlist : []).map(String).slice(0, 200),
    loopMode: LOOP_MODES.includes(p.loopMode) ? p.loopMode : d.loopMode,
    shuffle: !!p.shuffle,
    playing: p.playing !== false,
    muted: !!p.muted,
    volume: num(p.volume, 1, 0, 1),
    fit: FITS.includes(p.fit) ? p.fit : d.fit,
    imageSecs: num(p.imageSecs, IMAGE_SECS, 1, 3600),
  };
}

function defaultState() {
  return {
    canvas: { w: 1920, h: 1080 },
    blackout: false,
    showGrid: false,
    sync: { enabled: false }, // EXPERIMENTAL master/follower switch: off, windows play exactly as before
    player: defaultPlayer(),
    // EXPERIMENTAL "span": one wide canvas shared by both projectors (see docs). Off by default, costs nothing when off.
    // panelW = pixel width of one projector; overlap = width of the blended strip; prevCanvas = canvas to restore;
    // warp = per-projector 4-corner keystone of the whole picture (corners TL,TR,BR,BL in that projector's own pixels,
    // null = straight); blackLift = grey level (0-64) added outside the overlap to match the lifted black inside it;
    // port2Was = port 2 was already on before span, so it is put back when span is turned off.
    span: { enabled: false, panelW: 1920, overlap: 0, prevCanvas: null, warp: { left: null, right: null }, blackLift: 0, port2Was: false },
    windows: [],
    scenes: [],
  };
}

function sanitizeSpan(sp) {
  const d = defaultState().span;
  sp = sp || {};
  const panelW = Math.round(num(sp.panelW, d.panelW, 640, 4096));
  const pc = sp.prevCanvas;
  const wp = sp.warp || {};
  return {
    enabled: sp.enabled === true,
    panelW,
    overlap: Math.round(num(sp.overlap, 0, 0, Math.floor(panelW / 2))),
    prevCanvas: pc && typeof pc === 'object' ? { w: num(pc.w, 1920, 320, 8192), h: num(pc.h, 1080, 240, 8192) } : null,
    warp: { left: sanitizeWarpQuad(wp.left), right: sanitizeWarpQuad(wp.right) },
    blackLift: Math.round(num(sp.blackLift, 0, 0, 64)),
    port2Was: sp.port2Was === true,
  };
}

// One projector's corner quad, or null (straight). Corners may sit a little outside the picture.
function sanitizeWarpQuad(q) {
  if (!Array.isArray(q) || q.length !== 4) return null;
  const out = q.map((p) => (Array.isArray(p) && p.length === 2 ? [num(p[0], NaN, -8192, 16384), num(p[1], NaN, -8192, 16384)] : null));
  return out.every((p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1])) ? out : null;
}

function sanitizeState(s) {
  const d = defaultState();
  const c = s.canvas || {};
  return {
    canvas: { w: num(c.w, d.canvas.w, 320, 8192), h: num(c.h, d.canvas.h, 240, 8192) },
    blackout: !!s.blackout,
    showGrid: !!s.showGrid,
    sync: { enabled: !!(s.sync && s.sync.enabled) },
    span: sanitizeSpan(s.span),
    player: sanitizePlayer(s.player),
    windows: (Array.isArray(s.windows) ? s.windows : []).map(sanitizeWindow),
    scenes: (Array.isArray(s.scenes) ? s.scenes : []).map(sanitizeScene).slice(0, 100),
  };
}

module.exports = {
  sanitizeMask, defaultMask, sanitizeSync, defaultSync,
  defaultState, defaultWindow, sanitizeState, sanitizeSpan, sanitizePlayer, sanitizeWindow, rectQuad,
  VIDEO_EXT, IMAGE_EXT, MEDIA_EXT,
  sanitizeScene, captureScene, applyScene, findScene,
};
