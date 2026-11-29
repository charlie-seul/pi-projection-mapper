'use strict';
// Pi Projection Mapper server.
//  - serves the control UI (/) and the output page (/output.html)
//  - holds the authoritative state and persists it to disk
//  - relays state/commands between controllers and output pages over WebSocket
//  - manages the media library (upload / list / delete)

const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const { execFile } = require('child_process');
const express = require('express');
const multer = require('multer');
const { WebSocketServer } = require('ws');
const {
  defaultState, defaultWindow, sanitizeState, sanitizeSpan, sanitizePlayer, sanitizeWindow, captureScene, applyScene, findScene,
  IMAGE_EXT, MEDIA_EXT,
} = require('./state');
const Span = require('../public/span.js'); // shared with the output page (experimental span mode)
const { createAuth, originOk, csrfGuard } = require('./auth');

const PORT = Number(process.env.PORT || 3000);
const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const MEDIA_DIR = path.resolve(process.env.MEDIA_DIR || path.join(ROOT, 'media'));
const STATE_FILE = path.join(DATA_DIR, 'state.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(MEDIA_DIR, { recursive: true });

// ---- state ---------------------------------------------------------------

let state = defaultState();
try {
  state = sanitizeState(JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')));
} catch (e) {
  if (e.code !== 'ENOENT') console.warn('Could not read state.json, starting fresh:', e.message);
}

// A test pattern is an alignment aid: never come back from a restart with one lit on the projector.
state.windows.forEach((w) => { w.mire = 'off'; });

let saveTimer = null;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = STATE_FILE + '.tmp';
    fs.writeFile(tmp, JSON.stringify(state, null, 2), (err) => {
      if (err) return console.warn('save failed:', err.message);
      fs.rename(tmp, STATE_FILE, (e2) => e2 && console.warn('save failed:', e2.message));
    });
  }, 300);
}

// ---- http ----------------------------------------------------------------

const app = express();
// Everything below (pages, API, media, WebSocket) needs the shared password, except requests from the Pi itself.
// The password lives in password.txt (see server/auth.js): edit the file to change it, empty it to turn it off.
const PASSWORD_FILE = path.resolve(process.env.PASSWORD_FILE || path.join(ROOT, 'password.txt'));
const auth = createAuth({ file: PASSWORD_FILE, trustLocalhost: process.env.PM_TRUST_LOCALHOST !== '0' });
auth.ensureFile();
app.use(csrfGuard); // refuse what the browser marks as cross-site (the remembered password would otherwise ride along)
app.use(auth.middleware);
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(ROOT, 'public')));
app.use('/media', express.static(MEDIA_DIR, { acceptRanges: true }));

function listMedia() {
  return fs
    .readdirSync(MEDIA_DIR)
    .filter((f) => MEDIA_EXT.test(f))
    .map((f) => {
      const st = fs.statSync(path.join(MEDIA_DIR, f));
      return { name: f, size: st.size, mtime: st.mtimeMs };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function safeName(name) {
  return path.basename(name).replace(/[^\w.\- ()]/g, '_');
}

const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) > 0 ? Number(process.env.MAX_UPLOAD_MB) : 2048; // per file
const upload = multer({
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 30 },
  storage: multer.diskStorage({
    destination: MEDIA_DIR,
    filename: (_req, file, cb) => cb(null, safeName(file.originalname)),
  }),
  fileFilter: (_req, file, cb) =>
    MEDIA_EXT.test(file.originalname) ? cb(null, true) : cb(new Error('Unsupported file type')),
});

app.get('/api/media', (_req, res) => res.json(listMedia()));

// A phone photo is 12 megapixels: too heavy for a Pi to show and warp. Photos bigger than ~2200 px are scaled down once,
// at upload, to 1920 px on the long side (animated GIFs are left alone). If ffmpeg is missing or fails, the original stays.
const IMAGE_MAX = 1920;
const IMAGE_SHRINK_ABOVE = 2200;
// ffmpeg picks its demuxer from the file CONTENT, so a "photo.jpg" that is really a playlist could make it read local
// files or call internal addresses. Two guards: the first bytes must match the extension, and ffmpeg/ffprobe are told to
// treat the file as a plain image (-f image2) with only the local file protocol allowed.
function looksLikeImage(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(16);
    fs.readSync(fd, b, 0, 16, 0);
    fs.closeSync(fd);
    const ext = path.extname(file).toLowerCase();
    const at = (from, to) => b.subarray(from, to).toString('latin1');
    if (ext === '.jpg' || ext === '.jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    if (ext === '.png') return b[0] === 0x89 && at(1, 4) === 'PNG';
    if (ext === '.gif') return at(0, 4) === 'GIF8';
    if (ext === '.webp') return at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP';
    if (ext === '.avif') return at(4, 8) === 'ftyp';
  } catch (_) { /* unreadable: treated as not an image */ }
  return false;
}
const SAFE_INPUT = ['-protocol_whitelist', 'file', '-f', 'image2'];

function shrinkImage(file, cb) {
  if (!IMAGE_EXT.test(file) || /\.gif$/i.test(file)) return cb();
  execFile('ffprobe', ['-v', 'error', ...SAFE_INPUT, '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', '-i', file], { timeout: 20000 }, (e1, out) => {
    const [w, h] = String(out || '').trim().split(',').map(Number);
    if (e1 || !(w > 0 && h > 0) || Math.max(w, h) <= IMAGE_SHRINK_ABOVE) return cb();
    const tmp = file + '.tmp' + path.extname(file);
    const quality = /\.jpe?g$/i.test(file) ? ['-q:v', '3'] : [];
    const scale = `scale=w='min(${IMAGE_MAX},iw)':h='min(${IMAGE_MAX},ih)':force_original_aspect_ratio=decrease`;
    execFile('ffmpeg', ['-nostdin', '-y', '-loglevel', 'error', ...SAFE_INPUT, '-i', file, '-vf', scale, '-frames:v', '1', ...quality, '-f', 'image2', tmp], { timeout: 60000 }, (e2) => {
      if (e2) return fs.rm(tmp, { force: true }, () => cb());
      fs.rename(tmp, file, () => cb());
    });
  });
}

app.post('/api/media', (req, res) => {
  upload.array('files')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `File too large (limit ${MAX_UPLOAD_MB} MB)` });
      return res.status(400).json({ error: err.message });
    }
    const all = (req.files || []).map((f) => f.path);
    // an "image" whose content does not match its extension is deleted, never handed to ffmpeg
    const rejected = all.filter((f) => IMAGE_EXT.test(f) && !looksLikeImage(f));
    for (const f of rejected) fs.rmSync(f, { force: true });
    const files = all.filter((f) => !rejected.includes(f));
    const next = () => {
      if (files.length) return shrinkImage(files.shift(), next);
      broadcast({ type: 'media', media: listMedia() });
      if (rejected.length) return res.status(400).json({ error: 'Not a real image: ' + rejected.map((f) => path.basename(f)).join(', ') });
      res.json(listMedia());
    };
    next();
  });
});

app.delete('/api/media/:name', (req, res) => {
  const file = path.join(MEDIA_DIR, safeName(req.params.name));
  fs.unlink(file, (err) => {
    if (err && err.code !== 'ENOENT') return res.status(500).json({ error: err.message });
    broadcast({ type: 'media', media: listMedia() });
    res.json(listMedia());
  });
});

app.get('/api/state', (_req, res) => res.json(state));

// ---- second output (port 2) ----------------------------------------------
// Each HDMI output is an independent instance of this server (own PORT, DATA_DIR) with its own
// Chromium kiosk. Instance 1 (PORT2_CONTROL=1) can start/stop instance 2 through systemd; instance 2
// is only a label. Starting/stopping goes through sudo with a narrow sudoers rule (see
// scripts/setup-port2.sh), so nothing else can be touched from here.
const PORT2_CONTROL = process.env.PORT2_CONTROL === '1';
const PORT2_PORT = Number(process.env.PORT2_PORT || 3001);
const INSTANCE_LABEL = process.env.INSTANCE_LABEL || '';
const SYSTEMCTL = '/usr/bin/systemctl';
const P2_SERVER = 'projection-mapper-2.service';
const P2_KIOSK = 'projection-mapper-2-kiosk.service';

function port2Active(cb) {
  execFile(SYSTEMCTL, ['is-active', P2_SERVER], (_err, out) => cb(String(out).trim() === 'active'));
}

app.get('/api/instance', (_req, res) => {
  // title = "<pi name> · Port 1|2": lets you tell the outputs apart on screen and in the browser tab.
  const host = os.hostname();
  const title = `${host} · ${INSTANCE_LABEL || 'Port 1'}`;
  if (!PORT2_CONTROL) return res.json({ label: INSTANCE_LABEL, host, title, port2Control: false });
  port2Active((on) => res.json({ label: INSTANCE_LABEL, host, title, port2Control: true, port2Enabled: on, port2Port: PORT2_PORT }));
});

// POST /api/port2/on | /api/port2/off  (persists across reboots: enable/disable --now)
app.post('/api/port2/:state', (req, res) => {
  if (!PORT2_CONTROL) return res.status(404).json({ error: 'port 2 control is not enabled on this instance' });
  const on = req.params.state === 'on';
  if (!on && req.params.state !== 'off') return res.status(400).json({ error: 'use /on or /off' });
  if (state.span.enabled) return res.status(409).json({ error: 'Port 2 is the right half of the span (experimental); turn span off first' });
  const args = on ? ['enable', '--now', P2_KIOSK] : ['disable', '--now', P2_KIOSK, P2_SERVER];
  execFile('/usr/bin/sudo', ['-n', SYSTEMCTL, ...args], { timeout: 20000 }, (err, _out, stderr) => {
    if (err) return res.status(500).json({ error: String(stderr || err.message).trim() });
    port2Active((active) => res.json({ port2Enabled: active, port2Port: PORT2_PORT }));
  });
});

// ---- Raspberry Pi status + power -------------------------------------------
const readTxt = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return null; } };
const readNum = (f) => { const t = readTxt(f); return t == null || t === '' ? null : Number(t); };
function memAvailable() {
  const m = /MemAvailable:\s+(\d+)/.exec(readTxt('/proc/meminfo') || '');
  return m ? Number(m[1]) * 1024 : os.freemem();
}

// HDMI/DSI connectors as the kernel sees them (read-only, no root needed): "connected" / "disconnected".
function readDisplays() {
  const out = [];
  try {
    for (const d of fs.readdirSync('/sys/class/drm')) {
      const m = /^card\d+-((?:HDMI-A|DSI|Composite)-\d+)$/.exec(d);
      if (!m) continue;
      const mode = (readTxt(`/sys/class/drm/${d}/modes`) || '').split('\n')[0] || null;
      out.push({ name: m[1], status: readTxt(`/sys/class/drm/${d}/status`), mode });
    }
  } catch { /* no DRM info available */ }
  return out;
}

app.get('/api/system', (_req, res) => {
  const ips = [];
  for (const [iface, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) ips.push({ iface, address: a.address });
  }
  const t = readNum('/sys/class/thermal/thermal_zone0/temp');
  const f = readNum('/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq');
  let disk = null;
  try {
    const s = fs.statfsSync(ROOT);
    disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch { /* statfs unavailable */ }
  execFile('vcgencmd', ['get_throttled'], (_err, out) => {
    const m = /0x([0-9a-f]+)/i.exec(String(out));
    res.json({
      hostname: os.hostname(),
      ips,
      tempC: t == null ? null : t / 1000,
      load: os.loadavg(),
      cpus: os.cpus().length,
      freqMHz: f == null ? null : f / 1000,
      governor: readTxt('/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor'),
      memTotal: os.totalmem(),
      memAvail: memAvailable(),
      disk,
      uptimeS: Math.round(os.uptime()),
      throttled: m ? parseInt(m[1], 16) : null,
      displays: readDisplays(),
      passwordMode: auth.mode(), // 'default' | 'custom' | 'none'
    });
  });
});

// POST /api/system/reboot | /api/system/shutdown  (body: {"confirm":true})
// Browsers cannot send application/json cross-site without a CORS preflight, which this server never
// grants, so requiring it plus an explicit confirm stops drive-by requests from other web pages.
// Anyone on the LAN who can reach this page can still use it (same trust model as the rest of the UI).
const POWER = { reboot: 'reboot', shutdown: 'poweroff' };
app.post('/api/system/:action', hostGuard, (req, res) => {
  const cmd = POWER[req.params.action];
  if (!cmd) return res.status(400).json({ error: 'use /reboot or /shutdown' });
  if (!req.is('application/json') || !req.body || req.body.confirm !== true) {
    return res.status(400).json({ error: 'send JSON {"confirm": true}' });
  }
  execFile('/usr/bin/sudo', ['-n', SYSTEMCTL, cmd], { timeout: 20000 }, (err, _out, stderr) => {
    if (err) return res.status(500).json({ error: String(stderr || err.message).trim() });
    res.json({ ok: true, action: req.params.action });
  });
});

// ---- audio output of this display ------------------------------------------
// Each output's Chromium sends its sound to one PipeWire/PulseAudio sink. The choice is stored in
// DATA_DIR/audio-sink (empty/absent = system default) and read by scripts/kiosk.sh, which exports it as
// PULSE_SINK when the browser starts, so changing it restarts this output's kiosk unit.
// Sinks come from the audio server, so the list adapts to the hardware: HAT / HDMI (when a display is
// connected) / the 3.5 mm jack of a Pi 4.
const AUDIO_FILE = path.join(DATA_DIR, 'audio-sink');
const KIOSK_UNIT = process.env.KIOSK_UNIT || '';
const PULSE_ENV = { ...process.env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}` };

function listSinks(cb) {
  execFile('pactl', ['list', 'sinks'], { env: PULSE_ENV, timeout: 5000 }, (err, out) => {
    if (err) return cb(err);
    const sinks = [];
    for (const block of String(out).split(/\n(?=Sink #)/)) {
      const n = /^\s*Name: (.+)$/m.exec(block);
      const d = /^\s*Description: (.+)$/m.exec(block);
      if (n) sinks.push({ name: n[1].trim(), description: d ? d[1].trim() : n[1].trim() });
    }
    // Both HDMI sinks get the same description from PipeWire: tell them apart.
    // Known controller addresses: Pi 5 (107c701400 / 107c706400), Pi 4 (fef00700 / fef05700).
    const known = { '107c701400': 1, '107c706400': 2, 'fef00700': 1, 'fef05700': 2 };
    const hdmi = sinks.filter((s) => /\.hdmi\./.test(s.name)).sort((a, b) => a.name.localeCompare(b.name));
    hdmi.forEach((s, i) => {
      const addr = /platform-([0-9a-f]+)\.hdmi/.exec(s.name);
      const num = (addr && known[addr[1]]) || i + 1;
      s.description = `HDMI ${num} (connector HDMI-A-${num})`;
    });
    cb(null, sinks);
  });
}

app.get('/api/audio', (_req, res) => {
  listSinks((err, sinks) => {
    const current = (readTxt(AUDIO_FILE) || '').split('\n')[0];
    if (err) return res.json({ available: false, sinks: [], current, canRestart: !!KIOSK_UNIT });
    execFile('pactl', ['get-default-sink'], { env: PULSE_ENV, timeout: 5000 }, (_e, def) =>
      res.json({ available: true, sinks, current, default: String(def || '').trim(), canRestart: !!KIOSK_UNIT }));
  });
});

// POST /api/audio {"sink": "<name>" | ""}
app.post('/api/audio', (req, res) => {
  const sink = req.body && typeof req.body.sink === 'string' ? req.body.sink : null;
  if (sink === null) return res.status(400).json({ error: 'send JSON {"sink": "<name>" or ""}' });
  listSinks((err, sinks) => {
    if (err) return res.status(503).json({ error: 'audio server not available' });
    if (sink !== '' && !sinks.some((s) => s.name === sink)) return res.status(400).json({ error: 'unknown audio output' });
    try {
      if (sink === '') fs.rmSync(AUDIO_FILE, { force: true });
      else fs.writeFileSync(AUDIO_FILE, sink + '\n');
    } catch (e) {
      return res.status(500).json({ error: 'could not save: ' + e.message });
    }
    if (!KIOSK_UNIT) return res.json({ ok: true, restarted: false });
    execFile(SYSTEMCTL, ['is-active', KIOSK_UNIT], (_e, out) => {
      if (String(out).trim() !== 'active') return res.json({ ok: true, restarted: false });
      execFile('/usr/bin/sudo', ['-n', SYSTEMCTL, 'restart', KIOSK_UNIT], { timeout: 20000 }, (e2, _o, stderr) => {
        if (e2) return res.status(500).json({ error: 'saved, but restart failed: ' + String(stderr || e2.message).trim() });
        res.json({ ok: true, restarted: true });
      });
    });
  });
});

// ---- Wi-Fi (NetworkManager) -------------------------------------------------
// Lets you join another network from the control page. This service has no login session, so NetworkManager
// only accepts its commands thanks to a polkit rule installed by scripts/install.sh (scripts/polkit-nm.rules).
// Caveat: nmcli takes the password as an argument, so it is visible in `ps` on the Pi for a few seconds.
const { promisify } = require('util');
const execFileP = promisify(execFile);
const NMCLI = '/usr/bin/nmcli';
const nmcli = async (args, timeout = 60000) => (await execFileP(NMCLI, args, { timeout })).stdout;
const errText = (e) => String((e && (e.stderr || e.message)) || e).trim().split('\n')[0].slice(0, 300);

// `nmcli -t -e yes`: fields are separated by ':' and a literal ':' or '\' inside a field is escaped with '\'.
function splitTerse(line) {
  const f = [];
  let cur = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && i + 1 < line.length) cur += line[++i];
    else if (c === ':') { f.push(cur); cur = ''; }
    else cur += c;
  }
  f.push(cur);
  return f;
}

async function wifiDevice() {
  const out = await nmcli(['-t', '-e', 'yes', '-f', 'DEVICE,TYPE', 'device'], 10000);
  for (const l of out.split('\n')) {
    const [dev, type] = splitTerse(l);
    if (type === 'wifi') return dev;
  }
  return null;
}

// Saved Wi-Fi profiles: [{ name, ssid }]
async function savedWifi() {
  const out = await nmcli(['-t', '-e', 'yes', '-f', 'NAME,TYPE', 'connection', 'show'], 10000);
  const res = [];
  for (const l of out.split('\n')) {
    const [name, type] = splitTerse(l);
    if (type !== '802-11-wireless') continue;
    // Always list the profile: the rollback below compares names, so one must never silently drop out.
    let ssid = '';
    try {
      ssid = (await nmcli(['-e', 'no', '-g', '802-11-wireless.ssid', 'connection', 'show', 'id', name], 10000)).trim();
    } catch (_) { /* unknown SSID: still counted as an existing profile */ }
    res.push({ name, ssid });
  }
  return res;
}

// DNS-rebinding guard for the sensitive endpoints: the Host must be an IP address, localhost, this machine's name
// or a .local name. A page served from an attacker's domain (re-pointed at the Pi) is refused.
function hostGuard(req, res, next) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  const ok = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host === 'localhost' ||
    host === os.hostname().toLowerCase() || host.endsWith('.local');
  if (ok) return next();
  res.status(403).json({ error: 'unexpected Host header' });
}

async function wifiState(rescan) {
  const dev = await wifiDevice();
  if (!dev) return { available: false };
  let list = '';
  try {
    list = await nmcli(['-t', '-e', 'yes', '-f', 'IN-USE,SSID,SIGNAL,SECURITY', 'device', 'wifi', 'list', 'ifname', dev, '--rescan', rescan ? 'yes' : 'no'], 30000);
  } catch (_) { /* scan throttled or busy: show nothing new */ }
  const saved = new Set((await savedWifi().catch(() => [])).map((s) => s.ssid));
  const bySsid = new Map();
  for (const l of list.split('\n')) {
    const [inUse, ssid, signal, security] = splitTerse(l);
    if (!ssid) continue; // hidden network: type its name instead
    const n = { ssid, signal: Number(signal) || 0, security: security || '', inUse: inUse === '*', saved: saved.has(ssid) };
    const old = bySsid.get(ssid);
    if (!old || n.inUse || (!old.inUse && n.signal > old.signal)) bySsid.set(ssid, n);
  }
  const networks = [...bySsid.values()].sort((a, b) => (b.inUse - a.inUse) || (b.signal - a.signal));
  let ip = '';
  try {
    ip = (await nmcli(['-e', 'no', '-g', 'IP4.ADDRESS', 'device', 'show', dev], 10000)).split('\n')[0].split('|')[0].split('/')[0].trim();
  } catch (_) { /* no address yet */ }
  const cur = networks.find((n) => n.inUse);
  return { available: true, device: dev, current: cur ? { ssid: cur.ssid, signal: cur.signal, ip } : null, networks };
}

app.get('/api/wifi', async (req, res) => {
  try {
    res.json(await wifiState(req.query.rescan === '1'));
  } catch (e) {
    res.json({ available: false, error: errText(e) });
  }
});

let wifiBusy = false;
// POST /api/wifi/connect {"ssid": "...", "password": "..." (empty for a saved/open network), "hidden": false, "confirm": true}
app.post('/api/wifi/connect', hostGuard, async (req, res) => {
  const b = req.body || {};
  if (!req.is('application/json') || b.confirm !== true) return res.status(400).json({ error: 'send JSON with "confirm": true' });
  const ssid = typeof b.ssid === 'string' ? b.ssid : '';
  const password = typeof b.password === 'string' ? b.password : '';
  if (!ssid || Buffer.byteLength(ssid) > 32 || /[\x00-\x1f\x7f]/.test(ssid)) return res.status(400).json({ error: 'invalid network name' });
  if (ssid.startsWith('-')) return res.status(400).json({ error: 'network names starting with "-" are not supported here' });
  if (password && (/[\x00-\x1f\x7f]/.test(password) || !(password.length >= 8 && password.length <= 63) && !/^[0-9a-fA-F]{64}$/.test(password))) {
    return res.status(400).json({ error: 'password must be 8 to 63 characters (WPA)' });
  }
  if (wifiBusy) return res.status(409).json({ error: 'a Wi-Fi change is already in progress' });
  wifiBusy = true;
  let dev = null;
  let previous = '';
  let before = [];
  let snapshotTaken = false; // the rollback may only delete profiles that provably did not exist before
  try {
    dev = await wifiDevice();
    if (!dev) return res.status(503).json({ error: 'no Wi-Fi adapter' });
    previous = (await nmcli(['-e', 'no', '-g', 'GENERAL.CONNECTION', 'device', 'show', dev], 10000)).trim();
    before = await savedWifi();
    snapshotTaken = true;
    const existing = before.find((s) => s.ssid === ssid);
    if (!password && existing) {
      await nmcli(['--wait', '45', 'connection', 'up', 'id', existing.name, 'ifname', dev], 60000);
    } else {
      const args = ['--wait', '45', 'device', 'wifi', 'connect', ssid];
      if (password) args.push('password', password);
      args.push('ifname', dev);
      if (b.hidden === true) args.push('hidden', 'yes');
      await nmcli(args, 60000);
    }
    const st = await wifiState(false).catch(() => null);
    return res.json({ ok: true, ssid, ip: st && st.current ? st.current.ip : '' });
  } catch (e) {
    const msg = errText(e).split(password || '\u0000').join('***');
    // Roll back: remove the profile this attempt created, then go back to the previous network.
    try {
      if (snapshotTaken) {
        const names = new Set(before.map((s) => s.name));
        for (const s of await savedWifi()) if (!names.has(s.name)) await nmcli(['connection', 'delete', 'id', s.name], 15000).catch(() => {});
      }
      if (dev && previous && previous !== '--') await nmcli(['--wait', '30', 'connection', 'up', 'id', previous, 'ifname', dev], 40000);
    } catch (_) { /* NetworkManager will autoconnect to a known network anyway */ }
    return res.status(500).json({ error: msg });
  } finally {
    wifiBusy = false;
  }
});

// ---- EXPERIMENTAL span: one wide canvas across both projectors ------------------------------------------------------
// Off by default and costs nothing while off. When on, this instance (port 1) drives BOTH outputs: kiosk 1 shows the
// left part (output.html?view=left), kiosk 2 the right part (?view=right, fetched from this server, not from port 2).
// scripts/kiosk.sh picks those URLs when DATA_DIR/span exists. Only the systemctl commands already allowed by the
// sudoers rule are used. Turning span off also turns port 2 off (it shares kiosk 2 and its hardware output).
const SPAN_FILE = path.join(DATA_DIR, 'span');
function syncSpanFile() {
  try {
    if (state.span.enabled) fs.writeFileSync(SPAN_FILE, JSON.stringify({ panelW: state.span.panelW, overlap: state.span.overlap }) + '\n');
    else fs.rmSync(SPAN_FILE, { force: true });
  } catch (e) {
    console.error('span file:', e.message);
  }
}
if (PORT2_CONTROL) syncSpanFile();

const sudoSystemctl = (args) => execFileP('/usr/bin/sudo', ['-n', SYSTEMCTL, ...args], { timeout: 30000 });
const unitActive = (unit) => new Promise((r) => execFile(SYSTEMCTL, ['is-active', unit], (_e, out) => r(String(out).trim() === 'active')));

app.get('/api/span', (_req, res) => res.json({ available: PORT2_CONTROL, span: state.span, canvas: state.canvas }));

let spanBusy = false;
// POST /api/span {"enabled": true, "panelW": 1920, "overlap": 0, "confirm": true}
app.post('/api/span', hostGuard, async (req, res) => {
  if (!PORT2_CONTROL) return res.status(404).json({ error: 'span is controlled from port 1' });
  const b = req.body || {};
  if (!req.is('application/json') || b.confirm !== true || typeof b.enabled !== 'boolean') {
    return res.status(400).json({ error: 'send JSON {"enabled": true|false, "confirm": true}' });
  }
  const panelW = b.panelW === undefined ? state.span.panelW : Number(b.panelW);
  const overlap = b.overlap === undefined ? state.span.overlap : Number(b.overlap);
  if (!Number.isInteger(panelW) || panelW < 640 || panelW > 4096) return res.status(400).json({ error: 'panelW must be a whole number between 640 and 4096' });
  if (!Number.isInteger(overlap) || overlap < 0 || overlap > panelW / 2) return res.status(400).json({ error: 'overlap must be between 0 and half of panelW' });
  if (spanBusy) return res.status(409).json({ error: 'a span change is already in progress' });
  spanBusy = true;
  const before = { span: state.span, canvas: state.canvas };
  const was = state.span.enabled;
  try {
    const k2 = !was && b.enabled ? await unitActive(P2_KIOSK) : false; // port 2 on before span? remembered for later
    if (b.enabled) {
      state.canvas = { w: Span.canvasWidth(panelW, overlap), h: state.canvas.h };
      state.span = sanitizeSpan({
        ...state.span,
        enabled: true,
        panelW,
        overlap,
        prevCanvas: was ? state.span.prevCanvas : before.canvas,
        blackLift: b.blackLift === undefined ? state.span.blackLift : b.blackLift,
        port2Was: was ? state.span.port2Was : k2,
      });
    } else {
      state.canvas = state.span.prevCanvas ? { ...state.span.prevCanvas } : { w: 1920, h: state.canvas.h };
      state.span = sanitizeSpan({ ...state.span, enabled: false, prevCanvas: null });
    }
    syncSpanFile();
    saveSoon();
    broadcast({ type: 'global', global: globalOf(state) });
    if (b.enabled !== was) {
      // Switching on/off changes which page each kiosk loads, so (re)start them.
      if (b.enabled) {
        await sudoSystemctl(['enable', '--now', P2_KIOSK]);
        if (k2) await sudoSystemctl(['restart', P2_KIOSK]); // already running: reload it onto the right half
      } else if (before.span.port2Was) {
        await sudoSystemctl(['restart', P2_KIOSK]); // port 2 was on before span: back to its own page
      } else {
        await sudoSystemctl(['disable', '--now', P2_KIOSK, P2_SERVER]);
      }
      if (await unitActive(KIOSK_UNIT || 'projection-mapper-kiosk.service')) await sudoSystemctl(['restart', 'projection-mapper-kiosk.service']);
    }
    res.json({ ok: true, span: state.span, canvas: state.canvas });
  } catch (e) {
    state.span = before.span;
    state.canvas = before.canvas;
    syncSpanFile();
    saveSoon();
    broadcast({ type: 'global', global: globalOf(state) });
    res.status(500).json({ error: 'could not switch span: ' + errText(e) });
  } finally {
    spanBusy = false;
  }
});

// ---- simple player: fullscreen video list, no mapping ------------------------------------------------------------
// GET/POST /api/player/on | /api/player/off  (like the scene triggers, so a plain URL works). The playlist and options
// are edited from the control page through the normal state channel.
app.all('/api/player/:state', (req, res) => {
  const on = req.params.state === 'on';
  if (!on && req.params.state !== 'off') return res.status(400).json({ error: 'use /on or /off' });
  state.player = sanitizePlayer({ ...state.player, enabled: on });
  saveSoon();
  broadcast({ type: 'global', global: globalOf(state) });
  res.json({ ok: true, player: state.player });
});

// ---- scenes + trigger endpoints (for HomeSeer, Home Assistant, curl, ...) ----
// Apply by id or case-insensitive name. GET is allowed so a plain URL works as a trigger.

function runScene(sc) {
  state.windows = applyScene(state, sc);
  state.blackout = sc.blackout;
  saveSoon();
  broadcast({ type: 'global', global: globalOf(state) });
  broadcast({ type: 'windows', windows: state.windows });
  for (const id of Object.keys(sc.windows)) broadcast({ type: 'cmd', id, action: 'reset' });
}

function sceneRoute(req, res) {
  const sc = findScene(state, req.params.key);
  if (!sc) return res.status(404).json({ error: 'no such scene' });
  runScene(sc);
  res.json({ ok: true, scene: sc.name });
}
app.get('/api/scenes', (_req, res) => res.json(state.scenes.map(({ id, name }) => ({ id, name }))));
app.get('/api/scenes/:key/apply', sceneRoute);
app.post('/api/scenes/:key/apply', sceneRoute);

function blackoutRoute(on) {
  return (_req, res) => {
    state.blackout = on;
    saveSoon();
    broadcast({ type: 'global', global: globalOf(state) });
    res.json({ ok: true, blackout: on });
  };
}
for (const m of ['get', 'post']) {
  app[m]('/api/blackout/on', blackoutRoute(true));
  app[m]('/api/blackout/off', blackoutRoute(false));
}

function playAllRoute(playing) {
  return (_req, res) => {
    state.windows = state.windows.map((w) => ({ ...w, playing }));
    saveSoon();
    broadcast({ type: 'windows', windows: state.windows });
    res.json({ ok: true, playing });
  };
}
for (const m of ['get', 'post']) {
  app[m]('/api/play', playAllRoute(true));
  app[m]('/api/pause', playAllRoute(false));
}

// ---- websocket -----------------------------------------------------------

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  path: '/ws',
  // Same password as the pages, and only the page's own origin: a web page from another site cannot drive the Pi.
  verifyClient: (info, done) => {
    if (!originOk(info.origin, info.req.headers.host)) return done(false, 403, 'Forbidden origin');
    const r = auth.check(info.req);
    if (r.ok) return done(true);
    done(false, r.status, r.status === 429 ? 'Too many attempts' : 'Password required', r.status === 401 ? { 'WWW-Authenticate': 'Basic realm="Projection Mapper"' } : {});
  },
});

function broadcast(msg, except) {
  const data = JSON.stringify(msg);
  for (const c of wss.clients) if (c !== except && c.readyState === 1) c.send(data);
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'hello', state, media: listMedia() })); // state includes scenes

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    switch (msg.type) {
      // Patch global settings: { type:'global', patch:{ canvas, blackout, showOutlines, ... } }
      case 'global': {
        const spanBefore = state.span;
        state = sanitizeState({ ...state, ...msg.patch, windows: state.windows, scenes: state.scenes });
        // Span is switched on/off only through POST /api/span (it restarts the displays). From here a client may
        // only tune the projector corners and the black lift; the canvas width stays tied to the span.
        const ps = msg.patch && msg.patch.span ? msg.patch.span : {};
        const sp = sanitizeSpan({
          ...spanBefore,
          warp: ps.warp !== undefined ? ps.warp : spanBefore.warp,
          blackLift: ps.blackLift !== undefined ? ps.blackLift : spanBefore.blackLift,
        });
        state.span = { ...spanBefore, warp: sp.warp, blackLift: sp.blackLift };
        if (state.span.enabled) state.canvas = { w: Span.canvasWidth(state.span.panelW, state.span.overlap), h: state.canvas.h };
        saveSoon();
        broadcast({ type: 'global', global: globalOf(state) }, ws); // sender already applied it locally
        break;
      }
      // Patch one window: { type:'window', id, patch:{...} }
      case 'window': {
        const i = state.windows.findIndex((w) => w.id === msg.id);
        if (i < 0) break;
        state.windows[i] = sanitizeWindow({ ...state.windows[i], ...msg.patch, id: msg.id });
        saveSoon();
        broadcast({ type: 'window', window: state.windows[i] }, ws);
        break;
      }
      case 'addWindow': {
        // lowest free "Window N": naming by count gave two "Window 3" after a deletion
        const used = new Set(state.windows.map((x) => x.name));
        let n = 1;
        while (used.has('Window ' + n)) n += 1;
        const w = sanitizeWindow({ ...defaultWindow(n), ...(msg.window || {}) });
        state.windows.push(w);
        saveSoon();
        broadcast({ type: 'windows', windows: state.windows });
        break;
      }
      case 'removeWindow': {
        state.windows = state.windows.filter((w) => w.id !== msg.id);
        saveSoon();
        broadcast({ type: 'windows', windows: state.windows });
        break;
      }
      case 'reorder': {
        const order = Array.isArray(msg.order) ? msg.order : [];
        state.windows.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        saveSoon();
        broadcast({ type: 'windows', windows: state.windows });
        break;
      }
      // Scenes: save current playback/appearance as a scene (new, or overwrite with id), apply, rename, delete.
      case 'saveScene': {
        const old = state.scenes.find((s) => s.id === msg.id);
        const sc = captureScene(state, String(msg.name || (old && old.name) || 'Scene ' + (state.scenes.length + 1)), old && old.id);
        if (old) state.scenes[state.scenes.indexOf(old)] = sc;
        else state.scenes.push(sc);
        saveSoon();
        broadcast({ type: 'scenes', scenes: state.scenes });
        break;
      }
      case 'renameScene': {
        const sc = state.scenes.find((s) => s.id === msg.id);
        if (sc) sc.name = String(msg.name || sc.name).slice(0, 60);
        saveSoon();
        broadcast({ type: 'scenes', scenes: state.scenes });
        break;
      }
      case 'deleteScene':
        state.scenes = state.scenes.filter((s) => s.id !== msg.id);
        saveSoon();
        broadcast({ type: 'scenes', scenes: state.scenes });
        break;
      case 'applyScene': {
        const sc = state.scenes.find((s) => s.id === msg.id);
        if (sc) runScene(sc);
        break;
      }
      // Transient playback commands (not persisted): restart, seek, next, prev.
      case 'cmd':
        broadcast({ type: 'cmd', id: msg.id, action: msg.action, value: msg.value });
        break;
      // Output -> controllers playback status (not persisted).
      case 'status':
        broadcast({ type: 'status', status: msg.status }, ws);
        break;
    }
  });
});

function globalOf(s) {
  const { windows, scenes, ...rest } = s;
  return rest;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Projection mapper listening on http://0.0.0.0:${PORT}`);
  console.log(`  control: http://<this-host>:${PORT}/`);
  console.log(`  output:  http://localhost:${PORT}/output.html`);
  console.log(`  media:   ${MEDIA_DIR}`);
});
