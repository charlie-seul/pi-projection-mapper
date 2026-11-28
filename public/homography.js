'use strict';
// Maps a w x h rectangle onto an arbitrary quad (4-corner keystone) and
// returns the CSS matrix3d() string. Works in browser and Node (for tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Homography = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Solve A x = b by Gaussian elimination with partial pivoting.
  function solve(A, b) {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = c + 1; r < n; r++) {
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    const x = new Array(n);
    for (let r = n - 1; r >= 0; r--) {
      let s = M[r][n];
      for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
      x[r] = s / M[r][r];
    }
    return x;
  }

  // quad: [[x,y] x4] ordered TL, TR, BR, BL. Returns [a,b,c,d,e,f,g,h] with
  //   X = (a x + b y + c) / (g x + h y + 1),  Y = (d x + e y + f) / (g x + h y + 1)
  function fromRect(w, h, quad) {
    const src = [[0, 0], [w, 0], [w, h], [0, h]];
    const A = [];
    const B = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i];
      const [X, Y] = quad[i];
      A.push([x, y, 1, 0, 0, 0, -X * x, -X * y]);
      B.push(X);
      A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y]);
      B.push(Y);
    }
    return solve(A, B);
  }

  function matrix3d(w, h, quad) {
    const H = fromRect(w, h, quad);
    if (!H) return 'none';
    const [a, b, c, d, e, f, g, hh] = H;
    // CSS matrix3d is column-major.
    return `matrix3d(${a},${d},0,${g},${b},${e},0,${hh},0,0,1,0,${c},${f},0,1)`;
  }

  function apply(H, x, y) {
    const [a, b, c, d, e, f, g, h] = H;
    const k = g * x + h * y + 1;
    return [(a * x + b * y + c) / k, (d * x + e * y + f) / k];
  }

  // ---- keeping the picture's proportions while the quad is in perspective -----------------------------
  // The projector is modelled as a pinhole camera (focal length f, principal point u0,v0, in canvas pixels). A quad
  // [TL,TR,BR,BL] on the canvas is then the image of a real rectangle lying on the wall; its true width/height follows
  // from the quad alone (Zhang & He, "Whiteboard scanning and image enhancement"). Keeping that ratio equal to the
  // window's w:h is what stops the video from looking squashed or stretched when corners are pulled.
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  // Real width/height of the rectangle seen as `quad`; NaN when the quad is not a plausible view of a rectangle.
  function quadAspect(quad, f, u0, v0) {
    const m = quad.map(([x, y]) => [x - u0, y - v0, 1]);
    const m1 = m[0];
    const m2 = m[1];
    const m4 = m[2];
    const m3 = m[3];
    const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
    const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
    if (!(k2 > 0 && k3 > 0) || !isFinite(k2) || !isFinite(k3)) return NaN;
    const n2 = m2.map((v, i) => k2 * v - m1[i]);
    const n3 = m3.map((v, i) => k3 * v - m1[i]);
    const len2 = (n) => (n[0] * n[0] + n[1] * n[1]) / (f * f) + n[2] * n[2];
    const r = Math.sqrt(len2(n2) / len2(n3));
    return isFinite(r) && r > 0 ? r : NaN;
  }

  // Move corner `i` towards `target`, but only to a position where the real ratio stays `aspect` (the nearest one,
  // found by Newton steps on log(ratio)). Returns [x, y], or null when no such position exists nearby.
  function constrainCorner(quad, i, target, aspect, f, u0, v0) {
    const g = (p) => Math.log(quadAspect(quad.map((c, j) => (j === i ? p : c)), f, u0, v0) / aspect);
    let p = [target[0], target[1]];
    const e = 0.5;
    for (let it = 0; it < 40; it++) {
      const v = g(p);
      if (!isFinite(v)) return null;
      if (Math.abs(v) < 1e-5) return p;
      const gx = (g([p[0] + e, p[1]]) - g([p[0] - e, p[1]])) / (2 * e);
      const gy = (g([p[0], p[1] + e]) - g([p[0], p[1] - e])) / (2 * e);
      const n2 = gx * gx + gy * gy;
      if (!isFinite(n2) || n2 < 1e-14) return null;
      let sx = (v * gx) / n2;
      let sy = (v * gy) / n2;
      const L = Math.hypot(sx, sy);
      if (L > 50) { sx *= 50 / L; sy *= 50 / L; } // damp huge steps
      p = [p[0] - sx, p[1] - sy];
    }
    const v = g(p);
    return isFinite(v) && Math.abs(v) < 1e-3 ? p : null;
  }

  // Reshape a whole quad so its real ratio becomes `aspect`: stretch it about its centre by a factor a horizontally
  // and 1/a vertically (area kept), a found by bisection. Returns the new quad, or null if none works.
  function fitAspect(quad, aspect, f, u0, v0) {
    const cx = quad.reduce((s, p) => s + p[0], 0) / 4;
    const cy = quad.reduce((s, p) => s + p[1], 0) / 4;
    const at = (a) => quad.map(([x, y]) => [cx + (x - cx) * a, cy + (y - cy) / a]);
    const g = (a) => Math.log(quadAspect(at(a), f, u0, v0) / aspect);
    let lo = 0.2;
    let hi = 5;
    const glo = g(lo);
    const ghi = g(hi);
    if (!isFinite(glo) || !isFinite(ghi) || glo * ghi > 0) return null;
    for (let it = 0; it < 60; it++) {
      const mid = Math.sqrt(lo * hi);
      const gm = g(mid);
      if (!isFinite(gm)) return null;
      if ((gm < 0) === (glo < 0)) lo = mid;
      else hi = mid;
    }
    return at(Math.sqrt(lo * hi)).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]); // 0.1 px: whole pixels would drift the ratio
  }

  // Inverse of the projective map H (as returned by fromRect): canvas point -> window-local point. null if singular.
  function invert(H) {
    const [a, b, c, d, e, f, g, h] = H;
    const A = e - f * h, B = c * h - b, C = b * f - c * e;
    const D = f * g - d, E = a - c * g, F = c * d - a * f;
    const G = d * h - e * g, Hh = b * g - a * h, I = a * e - b * d;
    const det = a * A + b * D + c * G;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
    return [A, B, C, D, E, F, G, Hh, I].map((v) => v / det);
  }
  function applyInv(M, x, y) {
    const k = M[6] * x + M[7] * y + M[8];
    return [(M[0] * x + M[1] * y + M[2]) / k, (M[3] * x + M[4] * y + M[5]) / k];
  }

  return { fromRect, matrix3d, apply, invert, applyInv, quadAspect, constrainCorner, fitAspect };
});
