'use strict';
// Access control for the control page, the API and the WebSocket.
//
// One shared password, kept on the Pi in a one-line text file (default `password.txt` in the project folder, created
// with the default password on first start). Edit that file to change it: the change applies at once, no restart.
// An empty first line turns the password off. HTTP Basic auth: the browser asks once and remembers; any user name works.
// Scripts send it too: `curl -u :projectionmapper http://pi.local:3000/api/scenes/Scary/apply`.
//
// Requests from the Pi itself (the kiosk browsers) are trusted and never asked, so the projectors keep working.
// This is a shared household-level password over plain HTTP on a trusted LAN, not strong security: anyone who can
// sniff the network can read it. It keeps casual visitors and stray web pages out, and nothing more.
const crypto = require('crypto');
const fs = require('fs');

const DEFAULT_PASSWORD = 'projectionmapper';

function createAuth({ file, trustLocalhost = true, maxFails = 10, windowMs = 60000 } = {}) {
  let cache = { mtime: -1, pw: DEFAULT_PASSWORD };
  const fails = new Map(); // ip -> { n, first, until }

  // First start: write the default so people can see where to change it.
  function ensureFile() {
    try {
      if (!fs.existsSync(file)) fs.writeFileSync(file, DEFAULT_PASSWORD + '\n', { mode: 0o600 });
    } catch (e) {
      console.warn('password file:', e.message);
    }
  }

  // The password, re-read whenever the file changes (first line, trimmed; empty = no password).
  function password() {
    try {
      const st = fs.statSync(file);
      if (st.mtimeMs !== cache.mtime) cache = { mtime: st.mtimeMs, pw: fs.readFileSync(file, 'utf8').split(/\r?\n/)[0].trim() };
    } catch (_) {
      cache = { mtime: -1, pw: DEFAULT_PASSWORD };
    }
    return cache.pw;
  }

  const mode = () => {
    const p = password();
    return p === '' ? 'none' : p === DEFAULT_PASSWORD ? 'default' : 'custom';
  };

  const isLoopback = (addr) => addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';

  function parseBasic(header) {
    if (!/^Basic /i.test(header || '')) return null;
    const s = Buffer.from(String(header).slice(6), 'base64').toString('utf8');
    const i = s.indexOf(':');
    return i < 0 ? null : { user: s.slice(0, i), pass: s.slice(i + 1) };
  }

  // Compare through a hash so the comparison time does not depend on how much of the password matched.
  function same(a, b) {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
  }

  // Decide for one request (or WebSocket upgrade): { ok: true } or { ok: false, status, retryAfter? }.
  function check(req) {
    if (password() === '') return { ok: true };
    const ip = (req.socket && req.socket.remoteAddress) || '';
    if (trustLocalhost && isLoopback(ip)) return { ok: true };
    const now = Date.now();
    let f = fails.get(ip);
    if (f && f.until > now) return { ok: false, status: 429, retryAfter: Math.ceil((f.until - now) / 1000) };
    const cred = parseBasic(req.headers && req.headers.authorization);
    if (cred && same(cred.pass, password())) {
      fails.delete(ip);
      return { ok: true };
    }
    if (cred) {
      // a wrong password counts; a request with no credentials yet (the browser's first try) does not
      if (!f || now - f.first > windowMs) f = { n: 0, first: now, until: 0 };
      f.n += 1;
      if (f.n >= maxFails) f.until = now + windowMs;
      fails.set(ip, f);
      if (fails.size > 1000) for (const [k, v] of fails) if (v.until < now && now - v.first > windowMs) fails.delete(k);
    }
    return { ok: false, status: 401 };
  }

  // Express middleware.
  function middleware(req, res, next) {
    const r = check(req);
    if (r.ok) return next();
    if (r.status === 429) return res.set('Retry-After', String(r.retryAfter)).status(429).type('text').send('Too many wrong passwords. Try again later.');
    res.set('WWW-Authenticate', 'Basic realm="Projection Mapper", charset="UTF-8"');
    return res.status(401).type('text').send('Password required');
  }

  return { ensureFile, check, middleware, mode, password, isLoopback };
}

// Browsers send an Origin header on WebSocket connections. Accept only the page's own origin, so a web page from another
// site cannot drive the Pi through the visitor's browser. No Origin (curl, HomeSeer, scripts) is allowed.
function originOk(origin, host) {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch (_) {
    return false;
  }
}

// A browser re-sends the remembered password with EVERY request to the Pi, including ones a web page from another site
// triggers (an <img src=".../api/blackout/on">, a hidden form). So the HTTP side refuses what the browser itself marks as
// cross-site: `Sec-Fetch-Site: cross-site` on the API (a plain link click to a page is fine), and an `Origin` that is not
// the page's own on anything that changes state. Requests with neither header (curl, HomeSeer, scripts) are unaffected.
// An allowlist, not a blocklist: the only thing another site may do is send a visitor to one of the three pages. Everything
// else (any API path, in any letter case or spelling, the media, a script, a form post) is refused unless the browser says
// it comes from the page itself. Fetch Metadata (`Sec-Fetch-Site`) is the main signal; for browsers that lack it, a foreign
// `Origin` or `Referer` is refused instead.
const PAGES = new Set(['/', '/index.html', '/output.html']);

function csrfBlocked(req) {
  const h = req.headers || {};
  const pathname = String(req.originalUrl || req.url || '').split(/[?#]/)[0];
  const pageGet = (req.method === 'GET' || req.method === 'HEAD') && PAGES.has(pathname);
  const site = h['sec-fetch-site'];
  if (site) {
    if (site === 'same-origin' || site === 'none') return false; // the page itself, or typed in the address bar
    // cross-site or same-site (another port or host): only a click that opens one of the pages
    return !(pageGet && h['sec-fetch-mode'] === 'navigate');
  }
  // no Fetch Metadata (older browser, or a script)
  if (h.origin && !originOk(h.origin, h.host) && !pageGet) return true;
  if (h.referer && !pageGet) {
    try {
      if (new URL(h.referer).host !== h.host) return true;
    } catch (_) {
      return true;
    }
  }
  return false;
}

function csrfGuard(req, res, next) {
  if (csrfBlocked(req)) return res.status(403).type('text').send('Cross-site request refused');
  return next();
}

module.exports = { createAuth, originOk, csrfBlocked, csrfGuard, DEFAULT_PASSWORD };
