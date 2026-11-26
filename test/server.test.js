'use strict';
// Starts the real server (temp folders, free port) and checks access control, the WebSocket guard, uploads and window names.
// PM_TRUST_LOCALHOST=0 makes the test's own loopback requests go through the password like any other visitor's.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');
const { createAuth, originOk, csrfBlocked, DEFAULT_PASSWORD } = require('../server/auth.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const basic = (pw, user = 'x') => 'Basic ' + Buffer.from(`${user}:${pw}`).toString('base64');

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

async function startServer(extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-test-'));
  const port = await freePort();
  const passwordFile = path.join(dir, 'password.txt');
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: {
      ...process.env, PORT: String(port), DATA_DIR: path.join(dir, 'data'), MEDIA_DIR: path.join(dir, 'media'),
      PASSWORD_FILE: passwordFile, PM_TRUST_LOCALHOST: '0', ...extraEnv,
    },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(base + '/api/state'); // any answer, even a 401, means it is up
      break;
    } catch (_) {
      await sleep(100);
    }
  }
  return {
    base, port, passwordFile, dir,
    get: (p, headers = {}) => fetch(base + p, { headers }),
    stop: () => {
      child.kill();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

// Node's fetch adds its own `Sec-Fetch-Mode: cors`, which would hide what a real browser navigation sends: use raw http.
function rawGet(port, pathname, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method: 'GET', headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

function wsTry(url, headers) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    ws.on('open', () => resolve({ ok: true, ws }));
    ws.on('unexpected-response', (_req, res) => resolve({ ok: false, status: res.statusCode }));
    ws.on('error', () => resolve({ ok: false, status: 0 }));
  });
}

test('auth module: password file, modes, rate limit, origin check', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-auth-'));
  const file = path.join(dir, 'password.txt');
  const a = createAuth({ file, trustLocalhost: true, maxFails: 3, windowMs: 300 });
  a.ensureFile();
  assert.strictEqual(fs.readFileSync(file, 'utf8').trim(), DEFAULT_PASSWORD); // created on first start
  assert.strictEqual(a.mode(), 'default');
  const req = (ip, pw) => ({ socket: { remoteAddress: ip }, headers: pw === undefined ? {} : { authorization: basic(pw) } });
  assert.ok(a.check(req('127.0.0.1')).ok, 'the Pi itself is trusted');
  assert.ok(a.check(req('::ffff:127.0.0.1')).ok);
  assert.strictEqual(a.check(req('192.168.1.9')).status, 401);
  assert.ok(a.check(req('192.168.1.9', DEFAULT_PASSWORD)).ok);
  // wrong passwords: three in a row lock that address out, even for the right password
  for (let i = 0; i < 3; i++) assert.strictEqual(a.check(req('10.0.0.5', 'nope')).status, 401);
  const locked = a.check(req('10.0.0.5', DEFAULT_PASSWORD));
  assert.strictEqual(locked.status, 429);
  assert.ok(locked.retryAfter >= 1);
  assert.ok(a.check(req('10.0.0.6', DEFAULT_PASSWORD)).ok, 'another address is not affected');
  // missing credentials (the browser's first try) never count as a failure
  for (let i = 0; i < 6; i++) assert.strictEqual(a.check(req('10.0.0.7')).status, 401);
  assert.ok(a.check(req('10.0.0.7', DEFAULT_PASSWORD)).ok);
  // editing the file changes the password at once
  fs.writeFileSync(file, 'my secret: with colon\n');
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000)); // make sure the mtime moves
  assert.strictEqual(a.mode(), 'custom');
  assert.ok(a.check(req('192.168.1.9', 'my secret: with colon')).ok);
  assert.strictEqual(a.check(req('192.168.1.8', DEFAULT_PASSWORD)).status, 401);
  // an empty first line turns the password off
  fs.writeFileSync(file, '\n');
  fs.utimesSync(file, new Date(), new Date(Date.now() + 10000));
  assert.strictEqual(a.mode(), 'none');
  assert.ok(a.check(req('192.168.1.9')).ok);
  // origins
  assert.ok(originOk(undefined, 'pi.local:3000'));
  assert.ok(originOk('http://pi.local:3000', 'pi.local:3000'));
  assert.ok(!originOk('http://evil.example', 'pi.local:3000'));
  assert.ok(!originOk('http://pi.local:3001', 'pi.local:3000'));
  assert.ok(!originOk('not a url', 'pi.local:3000'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('server: password on pages, API and media; default, change by file, off', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const r1 = await s.get('/api/state');
  assert.strictEqual(r1.status, 401);
  assert.match(r1.headers.get('www-authenticate') || '', /^Basic realm=/);
  assert.strictEqual((await s.get('/')).status, 401, 'the page itself needs the password');
  assert.strictEqual((await s.get('/media/nothing.mp4')).status, 401, 'media too');
  assert.strictEqual((await s.get('/api/state', { Authorization: basic('wrong') })).status, 401);
  const ok = await s.get('/api/state', { Authorization: basic(DEFAULT_PASSWORD, 'anything') });
  assert.strictEqual(ok.status, 200);
  const sys = await (await s.get('/api/system', { Authorization: basic(DEFAULT_PASSWORD) })).json();
  assert.strictEqual(sys.passwordMode, 'default');
  assert.strictEqual((await s.get('/media/nothing.mp4', { Authorization: basic(DEFAULT_PASSWORD) })).status, 404, 'past the password');
  // change the password by editing the file: no restart
  fs.writeFileSync(s.passwordFile, 'newpass\n');
  fs.utimesSync(s.passwordFile, new Date(), new Date(Date.now() + 5000));
  assert.strictEqual((await s.get('/api/state', { Authorization: basic(DEFAULT_PASSWORD) })).status, 401);
  assert.strictEqual((await s.get('/api/state', { Authorization: basic('newpass') })).status, 200);
  const sys2 = await (await s.get('/api/system', { Authorization: basic('newpass') })).json();
  assert.strictEqual(sys2.passwordMode, 'custom');
  // empty file: no password
  fs.writeFileSync(s.passwordFile, '\n');
  fs.utimesSync(s.passwordFile, new Date(), new Date(Date.now() + 10000));
  assert.strictEqual((await s.get('/api/state')).status, 200);
});

test('server: WebSocket needs the password and the page\'s own origin', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const url = `ws://127.0.0.1:${s.port}/ws`;
  const auth = { Authorization: basic(DEFAULT_PASSWORD) };
  assert.strictEqual((await wsTry(url, {})).status, 401);
  assert.strictEqual((await wsTry(url, { Authorization: basic('bad') })).status, 401);
  assert.strictEqual((await wsTry(url, { ...auth, Origin: 'http://evil.example' })).status, 403, 'another site cannot drive the Pi');
  const same = await wsTry(url, { ...auth, Origin: `http://127.0.0.1:${s.port}` });
  assert.ok(same.ok, 'the page\'s own origin is accepted');
  same.ws.close();
  const script = await wsTry(url, auth); // no Origin: curl, HomeSeer, scripts
  assert.ok(script.ok);
  script.ws.close();
});

test('server: new windows get the lowest free "Window N"', async (t) => {
  const s = await startServer({ PM_TRUST_LOCALHOST: '1' }); // trusted loopback: no password needed here
  t.after(() => s.stop());
  const ws = (await wsTry(`ws://127.0.0.1:${s.port}/ws`, {})).ws;
  const add = async () => {
    ws.send(JSON.stringify({ type: 'addWindow' }));
    await sleep(150);
  };
  await add(); await add(); await add();
  let st = await (await s.get('/api/state')).json();
  assert.deepStrictEqual(st.windows.map((w) => w.name), ['Window 1', 'Window 2', 'Window 3']);
  ws.send(JSON.stringify({ type: 'removeWindow', id: st.windows[1].id }));
  await sleep(150);
  await add();
  st = await (await s.get('/api/state')).json();
  const names = st.windows.map((w) => w.name);
  assert.strictEqual(new Set(names).size, names.length, 'no duplicate: ' + names);
  assert.ok(names.includes('Window 2'));
  ws.close();
});

test('server: uploads refuse bad types, fake images and files over the limit', async (t) => {
  const s = await startServer({ PM_TRUST_LOCALHOST: '1', MAX_UPLOAD_MB: '1' });
  t.after(() => s.stop());
  const send = async (name, bytes) => {
    const fd = new FormData();
    fd.append('files', new Blob([bytes]), name);
    const r = await fetch(s.base + '/api/media', { method: 'POST', body: fd });
    return { status: r.status, body: await r.json() };
  };
  const txt = await send('notes.txt', 'hello');
  assert.strictEqual(txt.status, 400);
  const fake = await send('evil.jpg', '#EXTM3U\n#EXTINF:1,\nfile:///etc/hostname\n'); // a playlist wearing a .jpg name
  assert.strictEqual(fake.status, 400);
  assert.match(fake.body.error, /Not a real image/);
  const big = await send('huge.mp4', Buffer.alloc(2 * 1024 * 1024));
  assert.strictEqual(big.status, 413);
  assert.match(big.body.error, /too large/i);
  const fine = await send('clip.mp4', Buffer.alloc(1000));
  assert.strictEqual(fine.status, 200);
  assert.deepStrictEqual(fine.body.map((m) => m.name), ['clip.mp4']);
  assert.ok(!fs.existsSync(path.join(s.dir, 'media', 'evil.jpg')), 'the fake image was deleted');
  assert.ok(!fs.existsSync(path.join(s.dir, 'media', 'huge.mp4')), 'the oversize file was not kept');
});

test('csrf: what the browser marks as cross-site is refused, scripts are not', () => {
  const r = (method, url, headers) => ({ method, originalUrl: url, headers: { host: 'pi.local:3000', ...headers } });
  // scripts and home automation send neither header
  assert.ok(!csrfBlocked(r('GET', '/api/blackout/on', {})));
  assert.ok(!csrfBlocked(r('POST', '/api/media', {})));
  // the page itself
  assert.ok(!csrfBlocked(r('GET', '/api/state', { 'sec-fetch-site': 'same-origin' })));
  assert.ok(!csrfBlocked(r('POST', '/api/media', { 'sec-fetch-site': 'same-origin', origin: 'http://pi.local:3000' })));
  assert.ok(!csrfBlocked(r('GET', '/', { 'sec-fetch-site': 'none' })), 'typed in the address bar');
  // another site: an <img src> / fetch / form to the API, or a POST with a foreign Origin
  assert.ok(csrfBlocked(r('GET', '/api/blackout/on', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' })));
  assert.ok(csrfBlocked(r('GET', '/api/state', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' })));
  assert.ok(csrfBlocked(r('GET', '/api/blackout/on', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })), 'a link into the API');
  assert.ok(csrfBlocked(r('POST', '/api/media', { origin: 'http://evil.example' })));
  assert.ok(csrfBlocked(r('POST', '/api/media', { origin: 'null' })), 'sandboxed frames send Origin: null');
  assert.ok(csrfBlocked(r('DELETE', '/api/media/x.mp4', { origin: 'http://pi.local:3001' })), 'another port is another origin');
  // following a link to the page from another site is allowed
  assert.ok(!csrfBlocked(r('GET', '/', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })));
  assert.ok(!csrfBlocked(r('GET', '/output.html?role=preview', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })));
});

test('csrf: the API cannot be reached by spelling tricks, nor from the same site, nor without Fetch Metadata', () => {
  const r = (method, url, headers) => ({ method, originalUrl: url, headers: { host: 'pi.local:3000', ...headers } });
  const nav = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' };
  // Express matches routes case-insensitively, so a case change must not turn an API call into a "page"
  for (const u of ['/API/blackout/on', '/Api/scenes/x/apply', '/api/../api/pause', '//api/pause', '/index.html/../api/pause', '/%61pi/pause', '/api/pause?x=/index.html', '/media/a.mp4', '/app.js']) {
    assert.ok(csrfBlocked(r('GET', u, nav)), u + ' via a cross-site link');
    assert.ok(csrfBlocked(r('GET', u, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' })), u + ' via <img>');
  }
  assert.ok(csrfBlocked(r('POST', '/', nav)), 'a cross-site form post, even to the page');
  // same-site (another port or sibling host) is not the page itself either
  assert.ok(csrfBlocked(r('GET', '/api/pause', { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors' })));
  assert.ok(csrfBlocked(r('GET', '/api/pause', { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate' })));
  assert.ok(!csrfBlocked(r('GET', '/', { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate' })), 'the Port 2 link opens the other page');
  // browsers without Fetch Metadata: a foreign Referer or Origin is refused, our own passes, scripts have neither
  assert.ok(csrfBlocked(r('GET', '/api/blackout/on', { referer: 'http://evil.example/page.html' })));
  assert.ok(csrfBlocked(r('GET', '/api/blackout/on', { referer: 'garbage' })));
  assert.ok(!csrfBlocked(r('GET', '/api/blackout/on', { referer: 'http://pi.local:3000/' })));
  assert.ok(!csrfBlocked(r('GET', '/', { referer: 'http://evil.example/page.html' })), 'a link to the page');
  assert.ok(csrfBlocked(r('GET', '/api/state', { origin: 'http://evil.example' })));
  assert.ok(!csrfBlocked(r('GET', '/api/blackout/on', {})), 'a script');
});

test('server: cross-site requests with the right password are still refused', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const auth = { Authorization: basic(DEFAULT_PASSWORD) };
  assert.strictEqual((await s.get('/api/state', { ...auth, 'Sec-Fetch-Site': 'same-origin' })).status, 200);
  assert.strictEqual((await s.get('/api/blackout/on', { ...auth, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors' })).status, 403);
  const post = await fetch(s.base + '/api/span', { method: 'POST', headers: { ...auth, Origin: 'http://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.strictEqual(post.status, 403);
  // spelling tricks do not turn an API call into a page: Express routes are case-insensitive
  const nav = { Host: `127.0.0.1:${s.port}`, Authorization: auth.Authorization, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' };
  assert.strictEqual(await rawGet(s.port, '/API/blackout/on', nav), 403);
  assert.strictEqual(await rawGet(s.port, '/Api/pause', { ...nav, 'Sec-Fetch-Site': 'same-site', 'Sec-Fetch-Mode': 'no-cors' }), 403);
  const { 'Sec-Fetch-Site': _site, 'Sec-Fetch-Mode': _mode, ...noMetadata } = nav; // an older browser: no Fetch Metadata
  assert.strictEqual(await rawGet(s.port, '/api/blackout/on', { ...noMetadata, Referer: 'http://evil.example/x.html' }), 403);
  assert.strictEqual(await rawGet(s.port, '/api/blackout/on', { ...noMetadata, Referer: `http://127.0.0.1:${s.port}/` }), 200, 'our own page as referer');
  assert.strictEqual(await rawGet(s.port, '/', nav), 200, 'a link from another site to the page itself opens it');
  assert.strictEqual(await rawGet(s.port, '/output.html?role=preview', nav), 200);
  assert.strictEqual((await s.get('/api/blackout/on', auth)).status, 200, 'a script with the password still works');
});
