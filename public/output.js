'use strict';
// Output page: renders every window as a <video> warped onto its quad and
// follows state pushed by the server. ?role=preview mutes audio and does not
// report playback status (used for the live preview inside the control UI).

(function () {
  const params = new URLSearchParams(location.search);
  const isPreview = params.get('role') === 'preview';

  const stage = document.getElementById('stage');
  const gridEl = document.getElementById('grid');
  const blackEl = document.getElementById('blackout');
  const connEl = document.getElementById('conn');

  let global = { canvas: { w: 1920, h: 1080 }, blackout: false, showGrid: false };
  const wins = new Map(); // id -> { w, el, video, outline, label, idx, listKey }

  function srcUrl(item) {
    return /^https?:\/\//i.test(item) ? item : '/media/' + encodeURIComponent(item);
  }

  // ---- EXPERIMENTAL span mode ------------------------------------------------------------------------------------
  // With ?view=left|right and span enabled in the state, this page shows only its half of one wide canvas (the two
  // projectors side by side, optionally blended where they overlap). With span off, none of this runs: no timer, no
  // extra work. Videos outside this half are paused; a video visible on both halves is played on both, the right
  // one following the left one's clock (and muted).
  const viewParam = params.get('view');
  const view = viewParam === 'left' || viewParam === 'right' ? viewParam : null;
  const blendEl = document.getElementById('blend');
  const spanOn = () => !!(view && !isPreview && global.span && global.span.enabled);
  const visibility = (w) => Span.visibleOn(w.quad, global.canvas.w, global.span.panelW); // { left, right }
  // Simple player mode (no mapping): while on, the windows are hidden and paused, a single fullscreen video list plays.
  const playerOn = () => !!(global.player && global.player.enabled && !spanOn());
  const isCulled = (w) => playerOn() || (spanOn() && !visibility(w)[view]);
  const isFollower = (w) => {
    if (!spanOn() || view !== 'right') return false;
    const v = visibility(w);
    return v.left && v.right;
  };
  // Which output tells the control page about a window's playback: the left one, except for right-only windows.
  const reports = (w) => {
    if (!spanOn()) return true;
    const v = visibility(w);
    return view === 'left' ? v.left || !v.right : v.right && !v.left;
  };
  const spanScale = () => Math.min(innerWidth / global.span.panelW, innerHeight / global.canvas.h);

  // Both overlays live inside #view, in this projector's own (unscaled) pixels, so they follow its keystone.
  const liftEl = document.getElementById('lift');
  function updateBlend() {
    const ov = spanOn() ? global.span.overlap : 0;
    if (!ov) {
      blendEl.style.display = 'none';
    } else {
      blendEl.style.display = 'block';
      blendEl.style.width = ov + 'px';
      blendEl.style.left = (view === 'left' ? global.span.panelW - ov : 0) + 'px';
      blendEl.style.background = Span.overlayGradient(view);
    }
    // Black level: where only one projector shines, add the grey that the other projector's black adds in the overlap.
    const g = spanOn() && ov ? global.span.blackLift || 0 : 0;
    if (!g) {
      liftEl.style.display = 'none';
    } else {
      const { panelW } = global.span;
      liftEl.style.display = 'block';
      liftEl.style.left = (view === 'left' ? 0 : ov) + 'px';
      liftEl.style.width = panelW - ov + 'px';
      liftEl.style.background = `rgb(${g},${g},${g})`;
    }
  }

  const leads = new Map(); // follower only: window id -> { idx, time, paused, at } last heard from the left output
  let followTimer = null;
  function onStatus(msg) {
    if (!(spanOn() && view === 'right')) return;
    const now = performance.now();
    for (const s of msg.status || []) if (wins.has(s.id)) leads.set(s.id, { idx: s.idx, time: s.time, paused: s.paused, at: now });
  }
  function followTick() {
    const now = performance.now();
    for (const [id, rec] of wins) {
      if (!rec.follower || rec.culled) continue;
      const lead = leads.get(id);
      if (!lead || now - lead.at > 3000) continue; // no fresh leader: play freely
      if (rec.idx !== lead.idx) {
        if (rec.w.playlist[lead.idx] !== undefined) {
          rec.idx = lead.idx;
          loadCurrent(rec);
        }
        continue;
      }
      if (rec.isImage) continue; // photos only follow the clip index; nothing to keep in step
      const v = rec.video;
      if (v.readyState < 2) continue;
      const expected = lead.time + (lead.paused ? 0 : ((now - lead.at) / 1000) * rec.w.rate);
      if (v.duration && expected > v.duration) continue; // the leader just looped: wait for its next report
      const c = Span.correction(expected - v.currentTime, rec.w.rate);
      if (c.seek) v.currentTime = expected;
      else if (v.playbackRate !== c.rate) v.playbackRate = c.rate;
    }
  }
  function syncFollowTimer() {
    const want = spanOn() && view === 'right';
    if (want && !followTimer) followTimer = setInterval(followTick, 250);
    if (!want && followTimer) {
      clearInterval(followTimer);
      followTimer = null;
      leads.clear();
    }
  }

  function fitStage() {
    stage.style.width = global.canvas.w + 'px';
    stage.style.height = global.canvas.h + 'px';
    const viewEl = stage.parentElement; // #view
    if (spanOn()) {
      // #view = this projector's picture (panelW x canvas height), scaled to the screen, with its own 4-corner keystone;
      // the stage inside it is slid so that only this projector's half of the canvas shows.
      const { panelW } = global.span;
      const H = global.canvas.h;
      const s = spanScale();
      const q = global.span.warp && global.span.warp[view];
      let warp = q ? Homography.matrix3d(panelW, H, q) : '';
      if (warp === 'none') warp = '';
      viewEl.style.width = panelW + 'px';
      viewEl.style.height = H + 'px';
      viewEl.style.overflow = 'hidden';
      viewEl.style.transformOrigin = '0 0';
      viewEl.style.transform = `translate(0px, ${(innerHeight - H * s) / 2}px) scale(${s}) ${warp}`;
      stage.style.transform = `translate(${-Span.viewRange(view, global.canvas.w, panelW)[0]}px, 0px)`;
      return;
    }
    viewEl.removeAttribute('style'); // span off: #view just fills the window, nothing changes
    const s = Math.min(innerWidth / global.canvas.w, innerHeight / global.canvas.h);
    stage.style.transform = `translate(${(innerWidth - global.canvas.w * s) / 2}px, ${(innerHeight - global.canvas.h * s) / 2}px) scale(${s})`;
  }
  addEventListener('resize', () => {
    fitStage();
    updateBlend();
  });

  let spanKey = '';
  function applyGlobal() {
    fitStage();
    updateBlend();
    gridEl.style.display = global.showGrid ? 'block' : 'none';
    blackEl.style.display = global.blackout ? 'block' : 'none';
    // Span or player switched on/off or resized: re-evaluate which windows this page shows and plays.
    const key = (spanOn() ? JSON.stringify([view, global.span.panelW, global.span.overlap, global.canvas.w]) : '') + '|' + playerOn();
    if (key !== spanKey) {
      spanKey = key;
      for (const rec of wins.values()) applyWindow(rec.w);
      syncFollowTimer();
    }
    stage.parentElement.style.display = playerOn() ? 'none' : ''; // the mapped scene is hidden behind the player
    applyPlayer();
  }

  // ---- simple player: created only while enabled, removed (and its video released) when disabled ----
  let prec = null;
  function playerWindow(p) {
    return {
      id: 'player', enabled: true, rate: 1, playlist: p.playlist, loopMode: p.loopMode, shuffle: p.shuffle,
      playing: p.playing, muted: p.muted, volume: p.volume, fit: p.fit, imageSecs: p.imageSecs,
    };
  }
  function destroyPlayer() {
    if (!prec) return;
    clearImageTimer(prec);
    prec.video.pause();
    prec.video.removeAttribute('src');
    prec.video.load();
    prec.el.remove();
    prec = null;
  }
  function applyPlayer() {
    if (!playerOn()) return destroyPlayer();
    const w = playerWindow(global.player);
    if (!prec) {
      prec = makeWin(w, false);
      const el = prec.el;
      el.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;transform:none;z-index:2;background:#000';
      prec.outline.style.display = 'none'; // the alignment outline belongs to mapped windows
      prec.mire.style.display = 'none';
      document.body.insertBefore(el, document.getElementById('conn'));
    }
    prec.w = w;
    styleMedia(prec, w);
    const key = w.playlist.join('\n');
    if (key !== prec.listKey) {
      prec.listKey = key;
      prec.idx = 0;
      loadCurrent(prec);
    } else {
      applyPlayback(prec);
    }
  }

  function makeWin(w, register = true) {
    const el = document.createElement('div');
    el.className = 'win';
    const video = document.createElement('video');
    video.playsInline = true;
    video.preload = 'auto';
    video.disablePictureInPicture = true;
    el.appendChild(video);
    const mire = document.createElement('div');
    mire.className = 'mire';
    el.appendChild(mire);
    const outline = document.createElement('div');
    outline.className = 'outline';
    const label = document.createElement('div');
    label.className = 'label';
    outline.appendChild(label);
    el.appendChild(outline);
    stage.insertBefore(el, gridEl);
    const rec = {
      w, el, video, outline, label, mire, mireKey: '', idx: 0, listKey: null, lastError: null,
      isImage: false, img: null, imgTimer: null, imgLeft: 0, imgT0: 0, imgMs: 0, // photos: see imageSync()
    };
    video.addEventListener('ended', () => onEnded(rec));
    video.addEventListener('error', () => {
      rec.lastError = 'cannot play ' + (video.currentSrc || '');
      // Skip a broken item when there is something else to play.
      if (rec.w.playlist.length > 1 && !rec.follower) setTimeout(() => advance(rec, 1), 1000);
    });
    video.addEventListener('playing', () => (rec.lastError = null));
    if (register) wins.set(w.id, rec);
    return rec;
  }

  function currentItem(rec) {
    return rec.w.playlist[rec.idx] || null;
  }

  // ---- photos --------------------------------------------------------------------------------------------
  // A playlist item that is an image is shown in an <img> for `imageSecs` seconds, then the playlist moves on exactly
  // as if a video had ended. The timer runs only while the window plays; pausing keeps the time left.
  const IMAGE_RE = /\.(jpe?g|png|webp|gif|avif)$/i;
  const isImageItem = (item) => !!item && IMAGE_RE.test(String(item).split(/[?#]/)[0]);
  const secsOf = (w) => Math.max(1, Number(w.imageSecs) || 5);

  function ensureImg(rec) {
    if (rec.img) return rec.img;
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:none;background:#000';
    rec.el.insertBefore(img, rec.video.nextSibling);
    img.addEventListener('error', () => {
      rec.lastError = 'cannot show ' + (img.currentSrc || '');
      if (rec.w.playlist.length > 1 && !rec.follower) setTimeout(() => advance(rec, 1), 1000);
    });
    img.addEventListener('load', () => (rec.lastError = null));
    rec.img = img;
    return img;
  }

  // fit, brightness and flips apply to the video and to the photo alike
  function styleMedia(rec, w) {
    for (const el of [rec.video, rec.img]) {
      if (!el) continue;
      el.style.objectFit = w.fit;
      el.style.filter = (w.brightness ?? 1) === 1 ? '' : `brightness(${w.brightness})`;
      el.style.transform = `scale(${w.flipH ? -1 : 1}, ${w.flipV ? -1 : 1})`;
    }
    // the clip goes on the (never flipped) window box's children via a wrapper-free trick: clip the window itself and
    // let it be transparent, so what the mask hides really shows what is under it
    const clip = maskClip(w.mask);
    rec.el.style.clipPath = clip;
    rec.el.style.background = clip ? 'transparent' : '';
    rec.video.style.background = clip ? 'transparent' : '';
  }

  // Mask: clip-path in % of the window box, so it is warped with the window. Inverted = outer box + polygon, even-odd.
  function maskClip(m) {
    if (!m || !m.enabled || !Array.isArray(m.points) || m.points.length < 3) return '';
    const pc = (p) => `${(p[0] * 100).toFixed(3)}% ${(p[1] * 100).toFixed(3)}%`;
    const pts = m.points.map(pc);
    return m.invert
      ? `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${pts.join(', ')}, ${pts[0]})`
      : `polygon(${pts.join(', ')})`;
  }

  // ---- EXPERIMENTAL master/follower ------------------------------------------------------------------------------
  // A follower window (w.sync.master = another window of this output) sits still at its first clip until the master's
  // clock reaches w.sync.at, then plays; its own loop mode says what happens at its end. All of it is inert unless the
  // global switch is on, and off in span mode. rec.sy is null for a window that is not following anything.
  const syncSwitch = () => !!(global.sync && global.sync.enabled) && !(global.span && global.span.enabled);
  function syncMaster(rec) {
    const sy = rec.w.sync;
    if (!syncSwitch() || !sy || !sy.master || sy.master === rec.w.id) return null;
    const m = wins.get(sy.master);
    return m && m !== rec ? m : null;
  }
  const syncActive = (rec) => !!syncMaster(rec);
  const syncHeld = (rec) => !!rec.sy && rec.sy.state !== 'run'; // waiting or finished: stays paused
  const clock = (rec) => (rec.isImage ? imageStatus(rec).time : rec.video.currentTime || 0);

  function syncShow(rec) {
    const sy = rec.sy;
    const hide = !!sy && ((sy.state === 'wait' && rec.w.sync.hideWaiting) || (sy.state === 'done' && rec.w.sync.hideDone));
    rec.el.style.visibility = hide ? 'hidden' : '';
  }
  function syncRewind(rec) {
    if (rec.idx !== 0) {
      rec.idx = 0;
      loadCurrent(rec);
    } else if (rec.isImage) {
      restartImage(rec);
    } else {
      try { rec.video.currentTime = 0; } catch (e) { /* not loaded yet */ }
    }
  }
  function syncSet(rec, state) {
    if (!rec.sy) rec.sy = { state, prevT: 0, key: '' };
    rec.sy.state = state;
    if (state !== 'done') syncRewind(rec); // waiting and running both begin on the first clip, from the start
    applyPlayback(rec);
    syncShow(rec);
  }
  function syncRelease(rec) {
    rec.sy = null;
    rec.el.style.visibility = '';
    applyPlayback(rec);
  }

  function syncTick() {
    for (const rec of wins.values()) {
      const m = syncMaster(rec);
      if (!m) {
        if (rec.sy) syncRelease(rec);
        continue;
      }
      if (!rec.sy) syncSet(rec, 'wait');
      const cfg = rec.w.sync;
      const sy = rec.sy;
      const item = currentItem(m);
      const t = clock(m);
      const key = m.idx + '|' + item;
      const jumped = key !== sy.key || t < sy.prevT - 0.5; // master changed clip, looped or was dragged back
      sy.prevT = t;
      sy.key = key;
      if (cfg.masterItem && item !== cfg.masterItem) {
        if (sy.state === 'done') syncSet(rec, 'wait'); // the master left the trigger clip: ready for its next pass
        continue; // a follower that is running keeps going
      }
      if (sy.state !== 'wait' && (t < cfg.at - 0.3 || (jumped && t < cfg.at + 1.5))) {
        syncSet(rec, 'wait'); // the master is back before the trigger point: re-arm
      } else if (sy.state === 'wait' && t >= cfg.at && t < cfg.at + 1.5) {
        syncSet(rec, 'run');
      } else if (sy.state === 'run' && cfg.stopAt > cfg.at && t >= cfg.stopAt) {
        syncSet(rec, 'done');
      }
    }
  }
  setInterval(syncTick, 100);

  function clearImageTimer(rec) {
    if (rec.imgTimer) clearTimeout(rec.imgTimer);
    rec.imgTimer = null;
  }

  // Start or stop the photo's countdown to match the window state.
  function imageSync(rec) {
    const w = rec.w;
    const active = w.playing && w.enabled && !rec.culled && !rec.follower && !syncHeld(rec);
    if (!active) {
      if (rec.imgTimer) rec.imgLeft = Math.max(0, rec.imgLeft - (performance.now() - rec.imgT0)); // keep what is left
      clearImageTimer(rec);
      return;
    }
    if (rec.imgTimer) return;
    rec.imgT0 = performance.now();
    rec.imgTimer = setTimeout(() => {
      rec.imgTimer = null;
      imageEnded(rec);
    }, rec.imgLeft);
  }

  function imageEnded(rec) {
    const { loopMode, playlist } = rec.w;
    rec.imgLeft = secsOf(rec.w) * 1000;
    if (loopMode === 'one' || (loopMode === 'all' && playlist.length <= 1)) return imageSync(rec); // same photo again
    onEnded(rec); // next item, or stay on the last one for "play once"
  }

  // Seconds of the photo shown so far, its length, and whether the countdown is stopped (for the status feed).
  function imageStatus(rec) {
    const total = secsOf(rec.w);
    const left = rec.imgTimer ? rec.imgLeft - (performance.now() - rec.imgT0) : rec.imgLeft;
    return { time: Math.max(0, total - left / 1000), duration: total, paused: !rec.imgTimer };
  }

  function loadCurrent(rec) {
    const item = currentItem(rec);
    const v = rec.video;
    clearImageTimer(rec);
    rec.isImage = isImageItem(item);
    if (rec.isImage) {
      v.pause();
      v.removeAttribute('src');
      v.load();
      v.style.display = 'none';
      const img = ensureImg(rec);
      img.style.display = 'block';
      img.src = srcUrl(item);
      styleMedia(rec, rec.w);
      rec.imgMs = secsOf(rec.w) * 1000;
      rec.imgLeft = rec.imgMs;
      applyPlayback(rec);
      return;
    }
    if (rec.img) {
      rec.img.style.display = 'none';
      rec.img.removeAttribute('src');
    }
    v.style.display = '';
    if (!item) {
      v.removeAttribute('src');
      v.load();
      return;
    }
    v.src = srcUrl(item);
    v.load();
    applyPlayback(rec);
  }

  function advance(rec, dir) {
    const list = rec.w.playlist;
    if (!list.length) return;
    if (rec.w.shuffle && list.length > 1 && dir > 0) {
      let n;
      do n = Math.floor(Math.random() * list.length); while (n === rec.idx);
      rec.idx = n;
    } else {
      rec.idx = (rec.idx + dir + list.length) % list.length;
    }
    loadCurrent(rec);
  }

  function onEnded(rec) {
    if (rec.follower) return; // span: the left output decides, we follow its clip index
    const { loopMode, playlist } = rec.w;
    if (rec.sy && rec.sy.state === 'run' && loopMode === 'none' && rec.idx >= playlist.length - 1) {
      return syncSet(rec, 'done'); // master/follower: played once, finished
    }
    if (loopMode === 'none') {
      if (rec.idx < playlist.length - 1) advance(rec, 1);
      return;
    }
    if (loopMode === 'one') return; // handled by video.loop
    advance(rec, 1);
  }

  function applyPlayback(rec) {
    const w = rec.w;
    const v = rec.video;
    v.loop = w.loopMode === 'one' || (w.loopMode === 'all' && w.playlist.length <= 1);
    v.muted = isPreview || w.muted || !!rec.follower; // the follower stays silent: one sound, from the left
    v.volume = w.volume;
    v.playbackRate = w.rate;
    if (rec.isImage) {
      // a new duration takes effect at once, counting from now
      if (rec.imgMs !== secsOf(w) * 1000) {
        rec.imgMs = secsOf(w) * 1000;
        rec.imgLeft = rec.imgMs;
        clearImageTimer(rec);
      }
      imageSync(rec);
      return;
    }
    if (w.playing && w.enabled && !rec.culled && !syncHeld(rec)) {
      const p = v.play();
      if (p) p.catch(() => {});
    } else {
      v.pause();
    }
  }

  // Test pattern drawn in the window's own w x h space, so the keystone warps it exactly like the video:
  // straight lines and a round circle mean the corners are right; the corner colours (top-left red, top-right
  // green, bottom-right blue, bottom-left yellow) show orientation and flips.
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(parent, tag, attrs, text) {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    parent.appendChild(e);
    return e;
  }

  function renderMire(rec) {
    const { w } = rec;
    const mode = w.mire || 'off';
    const key = `${mode}|${w.size.w}x${w.size.h}|${w.name}`;
    if (key === rec.mireKey) return;
    rec.mireKey = key;
    rec.mire.textContent = '';
    rec.mire.style.display = mode === 'off' ? 'none' : 'block';
    if (mode === 'off') return;

    const W = w.size.w;
    const H = w.size.h;
    const m = Math.min(W, H);
    const svg = svgEl(rec.mire, 'svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}` });
    const line = (x1, y1, x2, y2, stroke, sw) => svgEl(svg, 'line', { x1, y1, x2, y2, stroke, 'stroke-width': sw });

    if (mode === 'bars') {
      const bars = ['#fff', '#ff0', '#0ff', '#0f0', '#f0f', '#f00', '#00f'];
      const bh = H * 0.75;
      const bw = W / bars.length;
      bars.forEach((c, i) => svgEl(svg, 'rect', { x: i * bw, y: 0, width: bw + 1, height: bh, fill: c }));
      for (let i = 0; i < 8; i++) {
        const g = Math.round((255 * i) / 7);
        svgEl(svg, 'rect', { x: (i * W) / 8, y: bh, width: W / 8 + 1, height: H - bh, fill: `rgb(${g},${g},${g})` });
      }
    } else {
      // 'lines' stays transparent so the video can be seen through the grid
      if (mode !== 'lines') svgEl(svg, 'rect', { x: 0, y: 0, width: W, height: H, fill: '#000' });
      if (mode === 'checker') {
        const s = m / 8;
        for (let r = 0; r * s < H; r++) {
          for (let c = 0; c * s < W; c++) {
            if ((r + c) % 2 === 0) {
              svgEl(svg, 'rect', { x: c * s, y: r * s, width: Math.min(s, W - c * s), height: Math.min(s, H - r * s), fill: '#fff' });
            }
          }
        }
      } else if (mode === 'lines') {
        // plain quadrillage: fine minor lines, stronger major lines, centre cross; nothing else to read
        const s = m / 20;
        for (let i = 1; i * s < W; i++) line(i * s, 0, i * s, H, i % 2 ? '#555' : '#aaa', i % 2 ? 1 : 2);
        for (let i = 1; i * s < H; i++) line(0, i * s, W, i * s, i % 2 ? '#555' : '#aaa', i % 2 ? 1 : 2);
        line(W / 2, 0, W / 2, H, '#fff', 3);
        line(0, H / 2, W, H / 2, '#fff', 3);
      } else {
        // grid: square cells, centre cross, diagonals, and a circle that must look round once aligned
        const s = m / 10;
        for (let x = s; x < W; x += s) line(x, 0, x, H, '#666', 2);
        for (let y = s; y < H; y += s) line(0, y, W, y, '#666', 2);
        line(W / 2, 0, W / 2, H, '#fff', 3);
        line(0, H / 2, W, H / 2, '#fff', 3);
        line(0, 0, W, H, '#ff6a00', 2);
        line(W, 0, 0, H, '#ff6a00', 2);
        svgEl(svg, 'circle', { cx: W / 2, cy: H / 2, r: m * 0.4, fill: 'none', stroke: '#0ff', 'stroke-width': 4 });
      }
    }

    // frame + orientation markers on every pattern
    svgEl(svg, 'rect', { x: 2, y: 2, width: W - 4, height: H - 4, fill: 'none', stroke: '#ff6a00', 'stroke-width': 4 });
    const k = m * 0.12;
    [[0, 0, '#f00'], [W - k, 0, '#0c0'], [W - k, H - k, '#33f'], [0, H - k, '#ff0']]
      .forEach(([x, y, c]) => svgEl(svg, 'rect', { x, y, width: k, height: k, fill: c }));

    if (mode === 'lines') return; // plain grid: no text over the lines

    // name + size on a dark plate so it stays readable over any pattern
    const fs = Math.max(14, m * 0.07);
    svgEl(svg, 'rect', { x: W / 2 - fs * 5, y: H / 2 - fs * 1.3, width: fs * 10, height: fs * 2.6, fill: 'rgba(0,0,0,.75)' });
    const font = { 'text-anchor': 'middle', 'font-family': 'system-ui, sans-serif' };
    svgEl(svg, 'text', { ...font, x: W / 2, y: H / 2 - fs * 0.1, fill: '#fff', 'font-weight': 700, 'font-size': fs }, w.name);
    svgEl(svg, 'text', { ...font, x: W / 2, y: H / 2 + fs * 0.95, fill: '#aaa', 'font-size': fs * 0.7 }, `${W}×${H}`);
  }

  function applyWindow(w) {
    const rec = wins.get(w.id) || makeWin(w);
    rec.w = w;
    rec.culled = isCulled(w); // span mode: not on this projector's half
    rec.follower = isFollower(w); // span mode: right projector copying the left one's clock
    const el = rec.el;
    el.style.display = w.enabled && !rec.culled ? 'block' : 'none';
    el.style.width = w.size.w + 'px';
    el.style.height = w.size.h + 'px';
    el.style.transform = Homography.matrix3d(w.size.w, w.size.h, w.quad);
    el.style.opacity = w.opacity;
    styleMedia(rec, w);
    rec.outline.style.display = w.showOutline ? 'block' : 'none';
    rec.label.textContent = w.name;
    renderMire(rec);
    if (syncActive(rec)) {
      if (!rec.sy) rec.sy = { state: 'wait', prevT: 0, key: '' }; // held from the start; syncTick rewinds and arms it
    } else if (rec.sy) {
      rec.sy = null;
    }
    syncShow(rec);

    const key = w.playlist.join('\n');
    if (key !== rec.listKey) {
      rec.listKey = key;
      rec.idx = 0;
      loadCurrent(rec);
    } else {
      applyPlayback(rec);
    }
  }

  function setWindows(list) {
    const ids = new Set(list.map((w) => w.id));
    for (const [id, rec] of wins) {
      if (!ids.has(id)) {
        clearImageTimer(rec);
        rec.video.pause();
        rec.el.remove();
        wins.delete(id);
      }
    }
    list.forEach((w, i) => {
      applyWindow(w);
      wins.get(w.id).el.style.zIndex = i + 1; // later windows on top
    });
  }

  function restartImage(rec) {
    clearImageTimer(rec);
    rec.imgLeft = secsOf(rec.w) * 1000;
    imageSync(rec);
  }

  function runCmd(msg) {
    const rec = msg.id === 'player' ? prec : wins.get(msg.id);
    if (!rec) return;
    switch (msg.action) {
      case 'reset': // scene change: back to first clip, from the start
        if (rec.idx !== 0) {
          rec.idx = 0;
          loadCurrent(rec);
        } else if (rec.isImage) {
          restartImage(rec);
        } else {
          rec.video.currentTime = 0;
        }
        break;
      case 'restart':
        if (rec.isImage) {
          restartImage(rec);
          break;
        }
        rec.video.currentTime = 0;
        if (rec.w.playing) rec.video.play().catch(() => {});
        break;
      case 'seek':
        if (!rec.isImage) rec.video.currentTime = Math.max(0, Number(msg.value) || 0); // a photo has nothing to seek
        break;
      case 'next':
        advance(rec, 1);
        break;
      case 'prev':
        advance(rec, -1);
        break;
      case 'jump':
        if (rec.w.playlist[msg.value] !== undefined) {
          rec.idx = msg.value;
          loadCurrent(rec);
        }
        break;
    }
  }

  // ---- websocket ----------------------------------------------------------

  let ws;
  let retry = 500;
  function connect() {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    ws.onopen = () => {
      retry = 500;
      connEl.style.display = 'none';
    };
    ws.onclose = () => {
      connEl.style.display = isPreview ? 'none' : 'block';
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, 5000);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      switch (msg.type) {
        case 'hello': {
          const { windows, scenes, ...g } = msg.state;
          global = g;
          applyGlobal();
          setWindows(windows);
          break;
        }
        case 'global':
          global = msg.global;
          applyGlobal();
          break;
        case 'windows':
          setWindows(msg.windows);
          break;
        case 'window': {
          // Keep z-order: re-applying a single window must not change its stacking.
          const prev = wins.get(msg.window.id);
          const z = prev ? prev.el.style.zIndex : '';
          applyWindow(msg.window);
          if (z) wins.get(msg.window.id).el.style.zIndex = z;
          break;
        }
        case 'cmd':
          runCmd(msg);
          break;
        case 'status':
          onStatus(msg); // span only: the right output follows the left one
          break;
      }
    };
  }
  connect();

  if (!isPreview) {
    setInterval(() => {
      if (!ws || ws.readyState !== 1) return;
      const status = [];
      for (const [id, rec] of wins) {
        if (!reports(rec.w)) continue; // span: the other output reports this window
        const v = rec.video;
        const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
        const ph = rec.isImage ? imageStatus(rec) : null; // a photo reports its own countdown
        status.push({
          id,
          idx: rec.idx,
          time: ph ? ph.time : v.currentTime || 0,
          duration: ph ? ph.duration : isFinite(v.duration) ? v.duration : 0,
          paused: ph ? ph.paused : v.paused,
          frames: q && !ph ? q.totalVideoFrames : 0,
          dropped: q && !ph ? q.droppedVideoFrames : 0,
          error: rec.lastError,
          sy: rec.sy ? rec.sy.state : null,
        });
      }
      if (prec) {
        const v = prec.video;
        const ph = prec.isImage ? imageStatus(prec) : null;
        status.push({
          id: 'player', idx: prec.idx, time: ph ? ph.time : v.currentTime || 0,
          duration: ph ? ph.duration : isFinite(v.duration) ? v.duration : 0, paused: ph ? ph.paused : v.paused,
          frames: 0, dropped: 0, error: prec.lastError,
        });
      }
      ws.send(JSON.stringify({ type: 'status', status }));
    }, 500);
  }
})();

// Tab/window title = "<pi name> · Port 1|2 · Output", so each screen is identifiable on a multi-Pi setup.
fetch('/api/instance').then((r) => r.json()).then((i) => { if (i && i.title) document.title = `${i.title} · Output`; }).catch(() => {});
