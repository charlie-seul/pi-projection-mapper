'use strict';
// EXPERIMENTAL span mode: one wide canvas shown by two projectors side by side, with an optional blended overlap.
// Pure helpers shared by output.js (browser) and the unit tests (Node). Nothing here runs unless span is on.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Span = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const GAMMA = 2.2;

  // Canvas width that two projectors of `panelW` pixels cover when their images overlap by `overlap` pixels.
  const canvasWidth = (panelW, overlap) => 2 * panelW - overlap;

  // Horizontal range of the canvas that one projector shows: [from, to].
  function viewRange(side, canvasW, panelW) {
    return side === 'left' ? [0, panelW] : [canvasW - panelW, canvasW];
  }

  // Horizontal extent of a window's quad: [min, max].
  const quadRange = (quad) => {
    const xs = quad.map((p) => p[0]);
    return [Math.min(...xs), Math.max(...xs)];
  };

  const overlaps = (a, b) => a[1] > b[0] && a[0] < b[1];

  // Which projectors show (part of) this window: { left, right }.
  function visibleOn(quad, canvasW, panelW) {
    const r = quadRange(quad);
    return { left: overlaps(r, viewRange('left', canvasW, panelW)), right: overlaps(r, viewRange('right', canvasW, panelW)) };
  }

  // Fade of one projector across the overlap, at position t in 0..1 (0 = start of the strip, in canvas order).
  // For the sum of the two light outputs to stay constant after the display gamma, each side is
  // (1 - t)^(1/gamma) (left, fading out) and t^(1/gamma) (right, fading in).
  const fade = (side, t, gamma = GAMMA) => Math.pow(side === 'left' ? 1 - t : t, 1 / gamma);

  // CSS gradient of a black overlay that applies that fade across the strip (left to right, in canvas order).
  function overlayGradient(side, steps = 24, gamma = GAMMA) {
    const stops = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const alpha = 1 - fade(side, t, gamma);
      stops.push(`rgba(0,0,0,${alpha.toFixed(4)}) ${(t * 100).toFixed(2)}%`);
    }
    return `linear-gradient(to right, ${stops.join(', ')})`;
  }

  // Keep a follower video in step with the leader. `diff` = where the leader says we should be minus where we are
  // (seconds). Returns { seek, rate }: a big gap jumps, a small one speeds up or slows down by at most 5%.
  function correction(diff, rate) {
    const a = Math.abs(diff);
    if (a > 0.4) return { seek: true, rate };
    if (a > 0.03) return { seek: false, rate: rate * (1 + Math.max(-0.05, Math.min(0.05, diff * 0.6))) };
    return { seek: false, rate };
  }

  return { GAMMA, canvasWidth, viewRange, quadRange, overlaps, visibleOn, fade, overlayGradient, correction };
});
