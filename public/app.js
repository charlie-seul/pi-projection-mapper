'use strict';
// Control UI: live preview with draggable keystone handles + per-window panel.

(function () {
  const $ = (id) => document.getElementById(id);
  const SVGNS = 'http://www.w3.org/2000/svg';

  let state = { canvas: { w: 1920, h: 1080 }, blackout: false, showGrid: false, windows: [], scenes: [] };
  let media = [];
  let status = {}; // window id -> latest playback status from the output page
  let selId = null;
  let selCorner = null;
  let ws;

  const win = (id) => state.windows.find((w) => w.id === id);
  const sel = () => win(selId);
  // Window colours: eight distinct hues, no violet (the page's own palette has none).
  const WINDOW_COLORS = ['#ff7a1f', '#22d3ee', '#a3e635', '#facc15', '#fb7185', '#2dd4bf', '#60a5fa', '#f59e0b'];
  const color = (i) => WINDOW_COLORS[i % WINDOW_COLORS.length];

  // ---- networking ---------------------------------------------------------

  function send(msg) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  }

  function connect() {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    ws.onopen = () => setConn(true);
    ws.onclose = () => {
      setConn(false);
      setTimeout(connect, 1000);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      switch (msg.type) {
        case 'hello': {
          const { windows, ...g } = msg.state;
          state = { ...g, windows, scenes: g.scenes || [] };
          media = msg.media;
          if (!sel()) selId = state.windows[0] ? state.windows[0].id : null;
          renderAll();
          break;
        }
        case 'global': {
          state = { ...state, ...msg.global };
          renderAll();
          break;
        }
        case 'windows':
          state.windows = msg.windows;
          if (!sel()) selId = state.windows[0] ? state.windows[0].id : null;
          renderAll();
          break;
        case 'window': {
          const i = state.windows.findIndex((w) => w.id === msg.window.id);
          if (i >= 0) state.windows[i] = msg.window;
          renderAll();
          break;
        }
        case 'scenes':
          state.scenes = msg.scenes;
          renderScenes();
          break;
        case 'media':
          media = msg.media;
          renderMedia();
          renderPlayer();
          break;
        case 'status':
          status = {};
          msg.status.forEach((s) => (status[s.id] = s));
          renderStatus();
          // highlight the clip the player is on without rebuilding its list
          document.querySelectorAll('#plList li').forEach((li, i) => li.classList.toggle('cur', !!status.player && player().enabled && i === status.player.idx));
          break;
      }
    };
  }

  function setConn(ok) {
    const el = $('conn');
    el.textContent = ok ? 'connected' : 'disconnected';
    el.className = 'pill ' + (ok ? 'ok' : 'bad');
  }

  // Local-first edits: apply immediately, push to server (others get it via broadcast).
  let pending = null;
  function patchWindow(id, patch, { live = false } = {}) {
    const w = win(id);
    if (!w) return;
    Object.assign(w, patch);
    if (live) {
      // coalesce drag updates to one message per frame
      pending = pending && pending.id === id ? { id, patch: { ...pending.patch, ...patch } } : { id, patch };
      requestAnimationFrame(flushPending);
    } else {
      send({ type: 'window', id, patch });
    }
    renderOverlay();
    syncPanel();
  }
  function flushPending() {
    if (!pending) return;
    send({ type: 'window', id: pending.id, patch: pending.patch });
    pending = null;
  }
  const patchGlobal = (patch) => {
    Object.assign(state, patch);
    send({ type: 'global', patch });
  };

  // ---- overlay (keystone handles) ----------------------------------------

  const overlay = $('overlay');
  const stageWrap = $('stageWrap');
  let drag = null;

  function layoutStage() {
    const { w, h } = state.canvas;
    stageWrap.style.aspectRatio = `${w} / ${h}`;
    overlay.setAttribute('viewBox', `0 0 ${w} ${h}`);
  }

  // View zoom: only magnifies the preview (stageZoom) so corners can be placed precisely; windows are untouched.
  // x, y = where the picture's top-left sits inside the stage box, in screen px (0 when not zoomed, negative when zoomed).
  const view = { z: 1, x: 0, y: 0 };
  let handKey = false; // H or Space held
  let handToggle = false; // the ✋ Move button
  const handOn = () => handKey || handToggle;
  const stageZoom = $('stageZoom');
  function clampView() {
    const W = stageWrap.clientWidth;
    const H = stageWrap.clientHeight;
    view.z = Math.min(8, Math.max(1, view.z));
    view.x = Math.min(0, Math.max(W * (1 - view.z), view.x));
    view.y = Math.min(0, Math.max(H * (1 - view.z), view.y));
  }
  function applyView() {
    clampView();
    stageZoom.style.transform = view.z === 1 ? '' : `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
    $('viewZoom').value = Math.round(view.z * 100);
    $('viewZoomLbl').textContent = Math.round(view.z * 100) + '%';
    stageWrap.classList.toggle('hand', handOn() && view.z > 1);
    renderOverlay(); // handles keep their size on screen
  }
  // Zoom to z, keeping the point under (sx, sy) (px inside the stage box) where it is.
  function zoomAt(z, sx, sy) {
    const k = z / view.z;
    view.x = sx - (sx - view.x) * k;
    view.y = sy - (sy - view.y) * k;
    view.z = z;
    applyView();
  }
  // Slider: keep the selected corner (else the selected window's centre, else the middle of the view) under the same pixel.
  function focusPoint() {
    const w = sel();
    const W = stageWrap.clientWidth;
    const H = stageWrap.clientHeight;
    const mid = [W / 2, H / 2];
    if (!w) return mid;
    const c = selCorner !== null ? w.quad[selCorner] : centroid(w.quad);
    const sx = (c[0] / state.canvas.w) * W * view.z + view.x;
    const sy = (c[1] / state.canvas.h) * H * view.z + view.y;
    return sx >= 0 && sx <= W && sy >= 0 && sy <= H ? [sx, sy] : mid;
  }

  function pxScale() {
    return state.canvas.w / (overlay.clientWidth || state.canvas.w) / view.z;
  }

  function renderOverlay() {
    layoutStage();
    const k = pxScale();
    overlay.replaceChildren();
    if (player().enabled && !spanIsOn()) return; // player mode: nothing to map, the preview just shows the video
    state.windows.forEach((w, i) => {
      const c = color(i);
      const isSel = w.id === selId;
      if (isSel && maskEdit && w.mask && w.mask.enabled) {
        drawMaskEditor(w, c, k);
        return;
      }
      const poly = document.createElementNS(SVGNS, 'polygon');
      poly.setAttribute('points', w.quad.map((p) => p.join(',')).join(' '));
      poly.setAttribute('fill', isSel ? 'rgba(255,255,255,.04)' : 'rgba(0,0,0,0.001)');
      poly.setAttribute('stroke', c);
      poly.setAttribute('stroke-width', (isSel ? 2.5 : 1.5) * k);
      poly.setAttribute('stroke-dasharray', w.enabled ? '' : `${6 * k} ${5 * k}`);
      poly.style.cursor = 'move';
      poly.addEventListener('pointerdown', (e) => startDrag(e, w.id, -1));
      overlay.appendChild(poly);

      if (isSel) {
        const [cx, cy] = centroid(w.quad);
        const t = document.createElementNS(SVGNS, 'text');
        t.textContent = w.name;
        t.setAttribute('x', cx);
        t.setAttribute('y', cy);
        t.setAttribute('fill', c);
        t.setAttribute('font-size', 16 * k);
        t.setAttribute('text-anchor', 'middle');
        t.setAttribute('pointer-events', 'none');
        overlay.appendChild(t);
        w.quad.forEach((p, ci) => {
          const h = document.createElementNS(SVGNS, 'circle');
          h.setAttribute('cx', p[0]);
          h.setAttribute('cy', p[1]);
          h.setAttribute('r', (ci === selCorner ? 10 : 8) * k);
          h.setAttribute('fill', ci === selCorner ? c : 'rgba(0,0,0,.6)');
          h.setAttribute('stroke', c);
          h.setAttribute('stroke-width', 2 * k);
          h.style.cursor = 'crosshair';
          h.addEventListener('pointerdown', (e) => startDrag(e, w.id, ci));
          overlay.appendChild(h);
        });
      }
    });
    if (spanEditing()) drawSpanPanels(k);
  }

  // ---- EXPERIMENTAL master/follower panel --------------------------------------------------------------------
  const fmtT = (t) => {
    t = Math.round((Number(t) || 0) * 10) / 10;
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const sec = t - h * 3600 - m * 60;
    const ss = (sec < 10 ? '0' : '') + (Number.isInteger(sec) ? sec : sec.toFixed(1));
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  };
  // "9:24", "1:02:03", "564" or "9:24.5" -> seconds; empty -> 0; junk -> null
  const parseT = (str) => {
    str = String(str).trim();
    if (!str) return 0;
    const parts = str.split(':');
    if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
    return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
  };
  let syncOptsKey = '';
  function syncPanelBox(w) {
    const on = !!(state.sync && state.sync.enabled);
    $('syncBox').hidden = !on;
    if (!on) return;
    const sy = w.sync || {};
    const others = state.windows.filter((x) => x.id !== w.id);
    const master = win(sy.master);
    const key = JSON.stringify([w.id, others.map((x) => [x.id, x.name]), master ? master.playlist : []]);
    if (key !== syncOptsKey) {
      syncOptsKey = key;
      $('wSyncMaster').replaceChildren(new Option('— nobody (plays on its own)', ''), ...others.map((x) => new Option(x.name, x.id)));
      $('wSyncItem').replaceChildren(new Option('any clip', ''), ...(master ? master.playlist : []).map((n) => new Option(n.split('/').pop(), n)));
    }
    setVal('wSyncMaster', master ? sy.master : '');
    setVal('wSyncItem', sy.masterItem || '');
    $('wSyncItem').disabled = !master;
    for (const id of ['wSyncRow', 'wSyncRow2']) $(id).hidden = !master;
    if (document.activeElement !== $('wSyncAt')) setVal('wSyncAt', fmtT(sy.at));
    if (document.activeElement !== $('wSyncStop')) setVal('wSyncStop', sy.stopAt ? fmtT(sy.stopAt) : '');
    setVal('wSyncHideW', sy.hideWaiting !== false);
    setVal('wSyncHideD', sy.hideDone !== false);
    const st = status[w.id] && status[w.id].sy;
    $('wSyncState').textContent = master ? { wait: '⏳ waiting for the master', run: '▶ playing', done: '■ finished' }[st] || '' : '';
  }
  const patchSync = (w, p) => patchWindow(w.id, { sync: { ...w.sync, ...p } });

  // ---- mask editor: the shape's points, drawn through the window's keystone ------------------------------------
  let maskEdit = false;
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const maskToCanvas = (w, p) => Homography.apply(Homography.fromRect(w.size.w, w.size.h, w.quad), p[0] * w.size.w, p[1] * w.size.h);
  function canvasToMask(w, x, y) {
    const M = Homography.invert(Homography.fromRect(w.size.w, w.size.h, w.quad));
    if (!M) return null;
    const [lx, ly] = Homography.applyInv(M, x, y);
    return [clamp01(lx / w.size.w), clamp01(ly / w.size.h)];
  }
  const setMask = (w, patch, live) => patchWindow(w.id, { mask: { ...w.mask, ...patch } }, { live });

  function drawMaskEditor(w, c, k) {
    const mk = (tag, attrs) => {
      const e = document.createElementNS(SVGNS, tag);
      for (const [n, v] of Object.entries(attrs)) e.setAttribute(n, v);
      overlay.appendChild(e);
      return e;
    };
    // the window's own outline, for reference only
    mk('polygon', { points: w.quad.map((p) => p.join(',')).join(' '), fill: 'none', stroke: c, 'stroke-width': 1.5 * k, 'stroke-dasharray': `${6 * k} ${5 * k}`, 'pointer-events': 'none' });
    const pts = w.mask.points.map((p) => maskToCanvas(w, p));
    mk('polygon', { points: pts.map((p) => p.join(',')).join(' '), fill: 'rgba(255,255,255,.12)', stroke: '#fff', 'stroke-width': 2 * k, 'pointer-events': 'none' });
    // fat invisible edges: click one to insert a point there
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      const e = mk('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], stroke: 'transparent', 'stroke-width': 16 * k });
      e.style.cursor = 'copy';
      e.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (w.mask.points.length >= 64) return;
        const np = canvasToMask(w, ...toCanvas(ev));
        if (!np) return;
        const list = w.mask.points.map((x) => [...x]);
        list.splice(i + 1, 0, np);
        setMask(w, { points: list });
        drag = { mask: true, id: w.id, index: i + 1, last: [0, 0], acc: [0, 0] };
        overlay.setPointerCapture(ev.pointerId);
      });
    });
    pts.forEach((p, i) => {
      const h = mk('circle', { cx: p[0], cy: p[1], r: 7 * k, fill: '#fff', stroke: '#000', 'stroke-width': 1.5 * k });
      h.style.cursor = 'grab';
      const remove = () => {
        if (w.mask.points.length <= 3) return;
        setMask(w, { points: w.mask.points.filter((_, j) => j !== i) });
      };
      h.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.altKey) return remove();
        drag = { mask: true, id: w.id, index: i, last: [0, 0], acc: [0, 0] };
        overlay.setPointerCapture(ev.pointerId);
      });
      h.addEventListener('dblclick', remove);
    });
  }

  const ELLIPSE_PTS = 32;
  const MASK_SHAPES = {
    rect: () => [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
    ellipse: () => Array.from({ length: ELLIPSE_PTS }, (_, i) => {
      const a = (i / ELLIPSE_PTS) * Math.PI * 2;
      return [Math.round((0.5 + 0.45 * Math.cos(a)) * 10000) / 10000, Math.round((0.5 + 0.45 * Math.sin(a)) * 10000) / 10000];
    }),
    tri: () => [[0.5, 0.08], [0.92, 0.92], [0.08, 0.92]],
  };

  // ---- EXPERIMENTAL span: corner handles for each projector's whole picture ---------------------------------
  const spanEditing = () => !!(state.span && state.span.enabled && $('spanEdit') && $('spanEdit').checked);
  const panelOffset = (side) => (side === 'left' ? 0 : state.canvas.w - state.span.panelW);
  const localWarp = (side) => {
    const q = state.span.warp && state.span.warp[side];
    const pw = state.span.panelW;
    const H = state.canvas.h;
    return q ? q.map((p) => [...p]) : [[0, 0], [pw, 0], [pw, H], [0, H]];
  };
  let warpTimer = null;
  function setWarp(side, quad) {
    state.span.warp = { ...(state.span.warp || { left: null, right: null }), [side]: quad };
    renderOverlay();
    if (warpTimer) return; // at most one message every 40 ms while dragging
    warpTimer = setTimeout(() => {
      warpTimer = null;
      send({ type: 'global', patch: { span: { warp: state.span.warp } } });
    }, 40);
  }
  function drawSpanPanels(k) {
    for (const side of ['left', 'right']) {
      const x0 = panelOffset(side);
      const q = localWarp(side).map(([x, y]) => [x + x0, y]);
      const c = side === 'left' ? '#22d3ee' : '#fb7185';
      const poly = document.createElementNS(SVGNS, 'polygon');
      poly.setAttribute('points', q.map((p) => p.join(',')).join(' '));
      poly.setAttribute('fill', 'none');
      poly.setAttribute('stroke', c);
      poly.setAttribute('stroke-width', 2 * k);
      poly.setAttribute('stroke-dasharray', `${10 * k} ${6 * k}`);
      poly.setAttribute('pointer-events', 'none');
      overlay.appendChild(poly);
      q.forEach((p, ci) => {
        const h = document.createElementNS(SVGNS, 'circle');
        h.setAttribute('cx', p[0]);
        h.setAttribute('cy', p[1]);
        h.setAttribute('r', 9 * k);
        h.setAttribute('fill', 'rgba(0,0,0,.6)');
        h.setAttribute('stroke', c);
        h.setAttribute('stroke-width', 2 * k);
        h.style.cursor = 'crosshair';
        h.addEventListener('pointerdown', (e) => startSpanDrag(e, side, ci));
        overlay.appendChild(h);
      });
    }
  }
  function startSpanDrag(e, side, corner) {
    e.preventDefault();
    e.stopPropagation();
    drag = { span: true, side, corner, last: toCanvas(e), acc: [0, 0], quad: localWarp(side) };
    overlay.setPointerCapture(e.pointerId);
  }

  function toCanvas(e) {
    const r = overlay.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * state.canvas.w, ((e.clientY - r.top) / r.height) * state.canvas.h];
  }

  function startDrag(e, id, corner) {
    e.preventDefault();
    e.stopPropagation();
    const changed = selId !== id;
    selId = id;
    selCorner = corner >= 0 ? corner : null;
    const w = win(id);
    // `acc` is how far the grabbed corner/window has moved, built up event by event so the precision mode can be
    // switched on or off in the middle of a drag without a jump.
    drag = { id, corner, last: toCanvas(e), acc: [0, 0], quad: w.quad.map((p) => [...p]) };
    overlay.setPointerCapture(e.pointerId);
    if (changed) renderAll();
    else renderOverlay();
  }

  // Ratio lock: the projector is modelled as a pinhole with an assumed throw ratio (focal length / image width) and the
  // optical axis at the canvas centre. Only matters for strong perspective; a straight rectangle is exact whatever it is.
  const PRECISION = 0.15;
  const PROJ_THROW = 1.3;
  const intrinsics = () => [PROJ_THROW * state.canvas.w, state.canvas.w / 2, state.canvas.h / 2];
  const ratioLocked = (w) => w.lockRatio !== false;

  // Move one corner of `quad` to `target`; with the ratio lock it slides to the nearest spot that keeps w:h.
  // Returns the new quad, or null when no such spot exists (then nothing moves).
  function moveCorner(w, quad, corner, target, free) {
    const out = quad.map((p) => [...p]);
    if (free || !ratioLocked(w)) {
      out[corner] = [Math.round(target[0]), Math.round(target[1])];
      return out;
    }
    const [f, u0, v0] = intrinsics();
    const p = Homography.constrainCorner(quad, corner, target, w.size.w / w.size.h, f, u0, v0);
    if (!p) return null;
    out[corner] = [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
    return out;
  }

  overlay.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const [x, y] = toCanvas(e);
    if (drag.mask) {
      const w = win(drag.id);
      const np = w && canvasToMask(w, x, y);
      if (!np) return;
      const list = w.mask.points.map((p) => [...p]);
      if (drag.index < list.length) list[drag.index] = np;
      setMask(w, { points: list }, true);
      return;
    }
    // Precision mode (Cmd or Ctrl held, or the "Precision" box): the pointer moves things PRECISION times as far.
    const k = $('precision').checked || e.metaKey || e.ctrlKey ? PRECISION : 1;
    drag.acc[0] += (x - drag.last[0]) * k;
    drag.acc[1] += (y - drag.last[1]) * k;
    drag.last = [x, y];
    const dx = drag.acc[0];
    const dy = drag.acc[1];
    if (drag.span) {
      const q = drag.quad.map((p) => [...p]);
      const p = drag.quad[drag.corner];
      q[drag.corner] = [Math.round((p[0] + dx) * 10) / 10, Math.round((p[1] + dy) * 10) / 10];
      setWarp(drag.side, q);
      return;
    }
    let quad;
    if (drag.corner < 0) {
      quad = drag.quad.map((p) => [Math.round(p[0] + dx), Math.round(p[1] + dy)]);
    } else {
      const w = win(drag.id);
      const p = drag.quad[drag.corner];
      quad = w && moveCorner(w, drag.quad, drag.corner, [p[0] + dx, p[1] + dy], e.altKey);
      if (!quad) return;
    }
    patchWindow(drag.id, { quad }, { live: true });
  });
  const endDrag = () => {
    drag = null;
  };
  overlay.addEventListener('pointerup', endDrag);
  overlay.addEventListener('pointercancel', endDrag);

  $('viewZoom').addEventListener('input', (e) => {
    const [sx, sy] = focusPoint();
    zoomAt(Number(e.target.value) / 100, sx, sy);
  });
  $('viewZoomFit').addEventListener('click', () => {
    view.z = 1;
    view.x = view.y = 0;
    applyView();
  });
  // Move the zoomed view: Space + drag, or the middle button (captured before any window/corner handler sees it).
  // Hand tool: hold H or Space, or switch the "✋ Move" button on, then drag. Middle button always works.
  let panDrag = null;
  const syncHand = () => {
    stageWrap.classList.toggle('hand', handOn() && view.z > 1);
    $('viewHand').classList.toggle('on', handToggle);
  };
  const typing = (t) => !!t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !/^(range|checkbox|radio|button)$/.test(t.type)));
  addEventListener('keydown', (e) => {
    if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Space' || e.key === 'h' || e.key === 'H') {
      handKey = true;
      if (e.code === 'Space' && view.z > 1) e.preventDefault(); // no page scroll / button click while panning
      syncHand();
    }
  });
  addEventListener('keyup', (e) => {
    if (e.code === 'Space' || e.key === 'h' || e.key === 'H') {
      handKey = false;
      syncHand();
    }
  });
  addEventListener('blur', () => {
    handKey = false;
    syncHand();
  });
  $('viewHand').addEventListener('click', () => {
    handToggle = !handToggle;
    syncHand();
  });
  // after using the slider, give the keyboard back to the page so H / Space / arrows work at once
  $('viewZoom').addEventListener('change', (e) => e.target.blur());
  overlay.addEventListener(
    'pointerdown',
    (e) => {
      if (!(e.button === 1 || (handOn() && e.button === 0)) || view.z === 1) return;
      e.preventDefault();
      e.stopPropagation();
      panDrag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
      stageWrap.classList.add('panning');
      overlay.setPointerCapture(e.pointerId);
    },
    true
  );
  overlay.addEventListener('pointermove', (e) => {
    if (!panDrag) return;
    view.x = panDrag.vx + (e.clientX - panDrag.x);
    view.y = panDrag.vy + (e.clientY - panDrag.y);
    applyView();
  });
  const endPan = () => {
    panDrag = null;
    stageWrap.classList.remove('panning');
  };
  overlay.addEventListener('pointerup', endPan);
  overlay.addEventListener('pointercancel', endPan);

  overlay.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey) {
        // trackpad pinch / Ctrl + wheel: zoom the view around the cursor
        e.preventDefault();
        const r = stageWrap.getBoundingClientRect();
        zoomAt(Math.min(8, Math.max(1, view.z * Math.pow(1.01, -e.deltaY))), e.clientX - r.left, e.clientY - r.top);
        return;
      }
      const w = sel();
      if (!w) return;
      e.preventDefault();
      scaleQuad(w, Math.pow(1.002, -e.deltaY), true);
    },
    { passive: false }
  );

  overlay.addEventListener('pointerdown', () => {
    selCorner = null;
    renderOverlay();
  });

  addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) && t.type !== 'range' && t.type !== 'checkbox') return;
    const w = sel();
    if (!w) return;
    const step = e.shiftKey ? 10 : 1;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    let quad;
    if (selCorner === null) {
      quad = w.quad.map((p) => [p[0] + d[0], p[1] + d[1]]);
    } else {
      const p = w.quad[selCorner];
      quad = moveCorner(w, w.quad, selCorner, [p[0] + d[0], p[1] + d[1]], e.altKey);
      if (!quad) return;
    }
    patchWindow(w.id, { quad }, { live: true });
  });

  // ---- geometry helpers ---------------------------------------------------

  function centroid(q) {
    return [q.reduce((s, p) => s + p[0], 0) / 4, q.reduce((s, p) => s + p[1], 0) / 4];
  }

  function scaleQuad(w, f, live) {
    const [cx, cy] = centroid(w.quad);
    const quad = w.quad.map(([x, y]) => [Math.round(cx + (x - cx) * f), Math.round(cy + (y - cy) * f)]);
    patchWindow(w.id, { quad }, { live });
  }

  // Straighten the window into a flat rectangle of format `size`, keeping its centre and the area it covers (so
  // switching to portrait makes it narrower and taller, not taller than the screen), and keeping it inside the canvas.
  function resetShape(w, size = w.size) {
    const [cx0, cy0] = centroid(w.quad);
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const curW = (d(w.quad[0], w.quad[1]) + d(w.quad[3], w.quad[2])) / 2;
    const curH = (d(w.quad[0], w.quad[3]) + d(w.quad[1], w.quad[2])) / 2;
    const ratio = size.w / size.h;
    let width = curW > 8 && curH > 8 ? Math.sqrt(curW * curH * ratio) : 400;
    let height = width / ratio;
    const k = Math.min(1, (0.9 * state.canvas.w) / width, (0.9 * state.canvas.h) / height);
    width *= k;
    height *= k;
    const cx = Math.min(Math.max(cx0, width / 2), state.canvas.w - width / 2);
    const cy = Math.min(Math.max(cy0, height / 2), state.canvas.h - height / 2);
    const x = Math.round(cx - width / 2);
    const y = Math.round(cy - height / 2);
    const X = Math.round(x + width);
    const Y = Math.round(y + height);
    patchWindow(w.id, { size, quad: [[x, y], [X, y], [X, Y], [x, Y]] });
  }

  // ---- video format: portrait / landscape ----------------------------------
  // A window has one fixed format (its Aspect). A portrait video in a landscape window would be cropped, so the window
  // follows the video's format when the first video is added, and "Reset window" can restore it at any time.

  const mediaUrl = (item) => (/^https?:\/\//i.test(item) ? item : '/media/' + encodeURIComponent(item));
  const formatCache = new Map();
  // Real pixel size of a video ({w, h}, rotation applied), read from its metadata; null if it cannot be read.
  const isImageName = (s) => /\.(jpe?g|png|webp|gif|avif)$/i.test(String(s).split(/[?#]/)[0]);
  const clampSecs = (v) => Math.max(1, Math.min(3600, Math.round(Number(v)) || 5));
  function probeFormat(item) {
    if (formatCache.has(item)) return Promise.resolve(formatCache.get(item));
    if (isImageName(item)) {
      return new Promise((resolve) => {
        const im = new Image();
        const timer = setTimeout(() => resolve(null), 6000);
        im.onload = () => {
          clearTimeout(timer);
          const r = im.naturalWidth && im.naturalHeight ? { w: im.naturalWidth, h: im.naturalHeight } : null;
          if (r) formatCache.set(item, r);
          resolve(r);
        };
        im.onerror = () => {
          clearTimeout(timer);
          resolve(null);
        };
        im.src = mediaUrl(item);
      });
    }
    return new Promise((resolve) => {
      const v = document.createElement('video');
      v.preload = 'metadata';
      v.muted = true;
      let timer = null;
      const done = (r) => {
        clearTimeout(timer);
        v.removeAttribute('src');
        v.load();
        if (r) formatCache.set(item, r);
        resolve(r);
      };
      timer = setTimeout(() => done(null), 6000);
      v.onloadedmetadata = () => done(v.videoWidth && v.videoHeight ? { w: v.videoWidth, h: v.videoHeight } : null);
      v.onerror = () => done(null);
      v.src = mediaUrl(item);
    });
  }
  // Logical size of a window for a given width/height ratio: the short side is 360 (16:9 gives the usual 640x360).
  const sizeFor = (r) => (r >= 1 ? { w: Math.round(360 * r), h: 360 } : { w: 360, h: Math.round(360 / r) });
  const isFlat = (q) =>
    Math.abs(q[0][1] - q[1][1]) <= 2 && Math.abs(q[3][1] - q[2][1]) <= 2 && Math.abs(q[0][0] - q[3][0]) <= 2 && Math.abs(q[1][0] - q[2][0]) <= 2;
  const orientation = (f) => (f.h > f.w ? 'portrait' : f.w > f.h ? 'landscape' : 'square');

  let fmtNote = { id: '', text: '' };
  function setFmtNote(id, text) {
    fmtNote = { id, text };
    const w = sel();
    $('fmtNote').textContent = w && w.id === id ? text : '';
  }

  // Called when a video is added to a window whose playlist was empty.
  async function adaptFormat(id, item) {
    const f = await probeFormat(item);
    const w = win(id);
    if (!f || !w) return;
    const r = f.w / f.h;
    if (Math.abs(r / (w.size.w / w.size.h) - 1) < 0.03) return setFmtNote(id, '');
    if (isFlat(w.quad)) {
      resetShape(w, sizeFor(r));
      setFmtNote(id, `Window set to the video's format (${f.w}×${f.h}, ${orientation(f)}).`);
    } else {
      setFmtNote(id, `This video is ${f.w}×${f.h} (${orientation(f)}) but the window is ${w.size.w}×${w.size.h}: the picture is cropped. "Reset window" matches the video's format.`);
    }
  }

  // Back to zero: a flat rectangle in the format of the video being played (else the window's own format), centred.
  async function resetWindow(w) {
    if (!confirm('Reset this window? It becomes a flat rectangle, centred, in the video\'s format. Its corner alignment is lost.')) return;
    let r = w.size.w / w.size.h;
    const s = status[w.id];
    const item = w.playlist[s && w.playlist[s.idx] ? s.idx : 0];
    if (item) {
      const f = await probeFormat(item);
      if (f) r = f.w / f.h;
    }
    const size = sizeFor(r);
    const k = Math.min((0.4 * state.canvas.w) / size.w, (0.5 * state.canvas.h) / size.h);
    const width = size.w * k;
    const height = size.h * k;
    const x = Math.round((state.canvas.w - width) / 2);
    const y = Math.round((state.canvas.h - height) / 2);
    const X = Math.round(x + width);
    const Y = Math.round(y + height);
    patchWindow(w.id, { size, quad: [[x, y], [X, y], [X, Y], [x, Y]], lockRatio: true });
    setFmtNote(w.id, '');
  }

  // ---- rendering ----------------------------------------------------------

  // The header "Mire" menu shows the pattern all windows share, or "Mixed" when they differ.
  function syncMireAll() {
    const modes = new Set(state.windows.map((w) => w.mire || 'off'));
    $('mireAll').value = modes.size === 1 ? [...modes][0] : modes.size ? 'mixed' : 'off';
  }

  function renderAll() {
    syncMireAll();
    $('showGrid').checked = state.showGrid;
    $('blackout').checked = state.blackout;
    $('syncOn').checked = !!(state.sync && state.sync.enabled);
    if (document.activeElement !== $('canvasW')) $('canvasW').value = state.canvas.w;
    if (document.activeElement !== $('canvasH')) $('canvasH').value = state.canvas.h;
    renderOverlay();
    renderScenes();
    renderWinList();
    renderPlaylist();
    renderLibPick();
    renderMedia();
    renderPlayer();
    syncPanel();
  }

  function renderScenes() {
    const ul = $('sceneList');
    ul.replaceChildren();
    for (const sc of state.scenes) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = sc.name;
      name.title = location.origin + '/api/scenes/' + encodeURIComponent(sc.name) + '/apply';
      const go = btn('▶ Apply', 'Apply this scene now', () => send({ type: 'applyScene', id: sc.id }));
      go.className = 'go';
      li.append(
        name,
        go,
        btn('⟳', 'Overwrite with the current state', () => {
          if (confirm(`Overwrite scene "${sc.name}" with what is set up now?`)) send({ type: 'saveScene', id: sc.id });
        }),
        btn('✎', 'Rename', () => {
          const n = prompt('Scene name', sc.name);
          if (n) send({ type: 'renameScene', id: sc.id, name: n });
        }),
        btn('✕', 'Delete scene', () => {
          if (confirm(`Delete scene "${sc.name}"?`)) send({ type: 'deleteScene', id: sc.id });
        })
      );
      ul.appendChild(li);
    }
    if (!state.scenes.length) ul.innerHTML = '<li class="muted">No scenes yet. Set up your windows, then save.</li>';
  }

  function renderWinList() {
    const ul = $('winList');
    ul.replaceChildren();
    state.windows.forEach((w, i) => {
      const li = document.createElement('li');
      li.className = w.id === selId ? 'sel' : '';
      li.innerHTML = '<span class="sw"></span><span class="name"></span>';
      li.querySelector('.sw').style.background = color(i);
      li.querySelector('.name').textContent = w.name + (w.enabled ? '' : ' (off)');
      li.addEventListener('click', () => {
        selId = w.id;
        selCorner = null;
        renderAll();
      });
      const up = btn('↑', 'Move down in stacking order (behind)', (e) => {
        e.stopPropagation();
        reorder(i, -1);
      });
      const dn = btn('↓', 'Move up in stacking order (in front)', (e) => {
        e.stopPropagation();
        reorder(i, 1);
      });
      const tg = btn(w.playing ? '⏸' : '▶', 'Play / pause', (e) => {
        e.stopPropagation();
        patchWindow(w.id, { playing: !w.playing });
        renderWinList();
      });
      li.append(tg, up, dn);
      ul.appendChild(li);
    });
    $('winPanel').classList.toggle('hidden', !sel());
  }

  function btn(text, title, fn) {
    const b = document.createElement('button');
    b.textContent = text;
    b.title = title;
    b.addEventListener('click', fn);
    return b;
  }

  function reorder(i, d) {
    const j = i + d;
    if (j < 0 || j >= state.windows.length) return;
    const ids = state.windows.map((w) => w.id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    send({ type: 'reorder', order: ids });
  }

  function setVal(id, v) {
    const el = $(id);
    if (document.activeElement === el) return;
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = v;
  }

  function syncPanel() {
    const w = sel();
    $('winPanel').classList.toggle('hidden', !w);
    if (!w) return;
    setVal('wName', w.name);
    setVal('wEnabled', w.enabled);
    setVal('wOutline', w.showOutline);
    setVal('wRatio', ratioLocked(w));
    $('fmtNote').textContent = fmtNote.id === w.id ? fmtNote.text : '';
    setVal('wMire', w.mire || 'off');
    setVal('wMuted', w.muted);
    setVal('wVolume', Math.round(w.volume * 100));
    setVal('wRate', String(w.rate));
    // photos stay up for a number of seconds: the field only shows when the list holds one
    $('wImageRow').hidden = !w.playlist.some(isImageName);
    if (document.activeElement !== $('wImageSecs')) setVal('wImageSecs', w.imageSecs ?? 5);
    setVal('wLoop', w.loopMode);
    setVal('wShuffle', w.shuffle);
    setVal('wFit', w.fit);
    setVal('wFlipH', w.flipH);
    setVal('wFlipV', w.flipV);
    setVal('wOpacity', Math.round(w.opacity * 100));
    setVal('wBright', Math.round(w.brightness * 100));
    const mk = w.mask || { enabled: false, invert: false };
    setVal('mOn', mk.enabled);
    setVal('mInvert', mk.invert);
    if (!mk.enabled) maskEdit = false;
    $('mEdit').classList.toggle('on', maskEdit);
    $('mEdit').textContent = maskEdit ? '✓ Done editing' : '✎ Edit shape';
    $('mHelp').hidden = !maskEdit;
    $('mTools').hidden = !mk.enabled;
    $('mEdit').disabled = !mk.enabled;
    syncPanelBox(w);
    setVal('wW', w.size.w);
    setVal('wH', w.size.h);
    const r = (w.size.w / w.size.h).toFixed(3);
    const preset = [...$('wAspect').options].find((o) => o.value && eval_ratio(o.value).toFixed(3) === r);
    $('wAspect').value = preset ? preset.value : '';
    $('bPlay').textContent = w.playing ? '⏸' : '▶';
    $('corners').textContent = ['TL', 'TR', 'BR', 'BL'].map((n, i) => `${n} ${w.quad[i][0]}, ${w.quad[i][1]}`).join('   ');
    renderStatus();
  }
  const eval_ratio = (s) => {
    const [a, b] = s.split(':').map(Number);
    return a / b;
  };

  const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  let seeking = false;
  let lastIdx = -1;

  function renderStatus() {
    const w = sel();
    if (!w) return;
    const s = status[w.id];
    if (!s) {
      $('timeLbl').textContent = 'no output connected';
      $('nowPlaying').textContent = '';
      return;
    }
    syncPanelBox(w);
    if (!seeking) $('seek').value = s.duration ? Math.round((s.time / s.duration) * 1000) : 0;
    $('timeLbl').textContent = `${fmt(s.time)} / ${fmt(s.duration)}`;
    const item = w.playlist[s.idx];
    const drop = s.frames ? ` (dropped ${s.dropped}/${s.frames} frames)` : '';
    $('nowPlaying').textContent = s.error ? '⚠ ' + s.error : item ? 'Now: ' + item + drop : 'Nothing queued — add a clip below';
    if (s.idx !== lastIdx) {
      lastIdx = s.idx;
      renderPlaylist();
    }
  }

  function renderPlaylist() {
    const w = sel();
    const ol = $('playlist');
    ol.replaceChildren();
    if (!w) return;
    const cur = status[w.id] ? status[w.id].idx : 0;
    w.playlist.forEach((item, i) => {
      const li = document.createElement('li');
      if (i === cur) li.className = 'cur';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = item;
      name.title = item;
      li.append(
        name,
        btn('▶', 'Play this now', () => send({ type: 'cmd', id: w.id, action: 'jump', value: i })),
        btn('↑', 'Move up', () => movePl(w, i, -1)),
        btn('↓', 'Move down', () => movePl(w, i, 1)),
        btn('✕', 'Remove', () => patchWindow(w.id, { playlist: w.playlist.filter((_, k) => k !== i) }) || renderPlaylist())
      );
      ol.appendChild(li);
    });
    if (!w.playlist.length) ol.innerHTML = '<li class="muted">Empty playlist</li>';
  }

  function movePl(w, i, d) {
    const j = i + d;
    if (j < 0 || j >= w.playlist.length) return;
    const pl = [...w.playlist];
    [pl[i], pl[j]] = [pl[j], pl[i]];
    patchWindow(w.id, { playlist: pl });
    renderPlaylist();
  }

  function renderLibPick() {
    const s = $('libPick');
    const v = s.value;
    s.replaceChildren(...media.map((m) => new Option(m.name, m.name)));
    if (!media.length) s.appendChild(new Option('(upload a video first)', ''));
    s.value = v;
  }

  const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
  function renderMedia() {
    renderLibPick();
    const ul = $('mediaList');
    ul.replaceChildren();
    media.forEach((m) => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="name"></span><span class="size"></span>';
      li.querySelector('.name').textContent = m.name;
      li.querySelector('.size').textContent = mb(m.size) + (isImageName(m.name) ? ' · photo' : '');
      li.append(
        btn('✕', 'Delete file', async () => {
          if (confirm(`Delete ${m.name} from the library?`)) await fetch('/api/media/' + encodeURIComponent(m.name), { method: 'DELETE' });
        })
      );
      ul.appendChild(li);
    });
    if (!media.length) ul.innerHTML = '<li class="muted">No media yet</li>';
  }

  // ---- wiring -------------------------------------------------------------

  const bind = (id, ev, fn) => $(id).addEventListener(ev, fn);
  const onWin = (id, ev, fn) =>
    bind(id, ev, (e) => {
      const w = sel();
      if (w) fn(w, e.target);
    });

  bind('showGrid', 'change', (e) => patchGlobal({ showGrid: e.target.checked }));
  bind('blackout', 'change', (e) => patchGlobal({ blackout: e.target.checked }));
  bind('playAll', 'click', () => state.windows.forEach((w) => patchWindow(w.id, { playing: true })) || renderWinList());
  bind('pauseAll', 'click', () => state.windows.forEach((w) => patchWindow(w.id, { playing: false })) || renderWinList());
  const canvasChange = () => patchGlobal({ canvas: { w: +$('canvasW').value, h: +$('canvasH').value } }) || renderOverlay();
  bind('canvasW', 'change', canvasChange);
  bind('canvasH', 'change', canvasChange);
  bind('addWin', 'click', () => {
    const before = new Set(state.windows.map((w) => w.id));
    send({ type: 'addWindow' });
    const t = setInterval(() => {
      const n = state.windows.find((w) => !before.has(w.id));
      if (n) {
        selId = n.id;
        clearInterval(t);
        renderAll();
      }
    }, 50);
    setTimeout(() => clearInterval(t), 2000);
  });
  bind('sceneSave', 'click', () => {
    send({ type: 'saveScene', name: $('sceneName').value.trim() });
    $('sceneName').value = '';
  });
  bind('livePreview', 'change', (e) => loadPreview(e.target.checked));

  onWin('wName', 'input', (w, el) => {
    patchWindow(w.id, { name: el.value });
    renderWinList();
  });
  onWin('wEnabled', 'change', (w, el) => {
    patchWindow(w.id, { enabled: el.checked });
    renderWinList();
  });
  onWin('wOutline', 'change', (w, el) => patchWindow(w.id, { showOutline: el.checked }));
  onWin('wRatio', 'change', (w, el) => {
    const patch = { lockRatio: el.checked };
    if (el.checked) {
      // Switching the lock on: reshape the quad once so the picture is not already squashed.
      const [f, u0, v0] = intrinsics();
      const q = Homography.fitAspect(w.quad, w.size.w / w.size.h, f, u0, v0);
      // Accept only a gentle correction: every corner moves less than 12% of the canvas width and stays on the canvas.
      const gentle = q && q.every(([x, y], i) =>
        Math.hypot(x - w.quad[i][0], y - w.quad[i][1]) < 0.12 * state.canvas.w &&
        x >= 0 && y >= 0 && x <= state.canvas.w && y <= state.canvas.h);
      if (gentle) {
        patch.quad = q;
      } else {
        el.checked = false; // keep the lock off rather than snapping the corners later
        return alert('The shape is too distorted to be corrected automatically, so Ratio stays off. Use "Reset keystone", then turn Ratio on and pull the corners again.');
      }
    }
    patchWindow(w.id, patch);
  });
  onWin('wMire', 'change', (w, el) => {
    patchWindow(w.id, { mire: el.value });
    syncMireAll();
  });
  // Header menu: the same test pattern on every window at once, or off everywhere.
  bind('mireAll', 'change', (e) => {
    if (e.target.value === 'mixed') return;
    state.windows.forEach((w) => patchWindow(w.id, { mire: e.target.value }));
    syncMireAll();
  });
  onWin('wDelete', 'click', (w) => {
    if (confirm(`Delete "${w.name}"?`)) send({ type: 'removeWindow', id: w.id });
  });

  onWin('bPlay', 'click', (w) => {
    patchWindow(w.id, { playing: !w.playing });
    renderWinList();
  });
  onWin('bRestart', 'click', (w) => send({ type: 'cmd', id: w.id, action: 'restart' }));
  onWin('bNext', 'click', (w) => send({ type: 'cmd', id: w.id, action: 'next' }));
  onWin('bPrev', 'click', (w) => send({ type: 'cmd', id: w.id, action: 'prev' }));
  bind('seek', 'pointerdown', () => (seeking = true));
  bind('seek', 'change', () => {
    seeking = false;
    const w = sel();
    const s = w && status[w.id];
    if (s && s.duration) send({ type: 'cmd', id: w.id, action: 'seek', value: ($('seek').value / 1000) * s.duration });
  });
  onWin('wMuted', 'change', (w, el) => patchWindow(w.id, { muted: el.checked }));
  onWin('wVolume', 'input', (w, el) => patchWindow(w.id, { volume: el.value / 100 }));
  onWin('wRate', 'change', (w, el) => patchWindow(w.id, { rate: +el.value }));
  onWin('wImageSecs', 'change', (w, el) => {
    const v = clampSecs(el.value);
    el.value = v;
    patchWindow(w.id, { imageSecs: v });
  });
  onWin('wLoop', 'change', (w, el) => patchWindow(w.id, { loopMode: el.value }));
  onWin('wShuffle', 'change', (w, el) => patchWindow(w.id, { shuffle: el.checked }));

  onWin('libAdd', 'click', (w) => {
    const v = $('libPick').value;
    if (v) {
      const first = w.playlist.length === 0;
      patchWindow(w.id, { playlist: [...w.playlist, v] });
      renderPlaylist();
      if (first) adaptFormat(w.id, v);
    }
  });
  onWin('urlAdd', 'click', (w) => {
    const v = $('urlIn').value.trim();
    if (/^https?:\/\//i.test(v)) {
      const first = w.playlist.length === 0;
      patchWindow(w.id, { playlist: [...w.playlist, v] });
      $('urlIn').value = '';
      renderPlaylist();
      if (first) adaptFormat(w.id, v);
    }
  });

  onWin('wFit', 'change', (w, el) => patchWindow(w.id, { fit: el.value }));
  bind('syncOn', 'change', (e) => patchGlobal({ sync: { enabled: e.target.checked } }));
  onWin('wSyncMaster', 'change', (w, el) => patchSync(w, { master: el.value, masterItem: '' }));
  onWin('wSyncItem', 'change', (w, el) => patchSync(w, { masterItem: el.value }));
  onWin('wSyncAt', 'change', (w, el) => {
    const t = parseT(el.value);
    if (t === null) return syncPanel();
    patchSync(w, { at: t });
  });
  onWin('wSyncStop', 'change', (w, el) => {
    const t = parseT(el.value);
    if (t === null) return syncPanel();
    patchSync(w, { stopAt: t });
  });
  onWin('wSyncNow', 'click', (w) => {
    const m = win(w.sync && w.sync.master);
    const st = m && status[m.id];
    if (st) patchSync(w, { at: Math.round(st.time * 10) / 10, masterItem: m.playlist[st.idx] || w.sync.masterItem });
  });
  onWin('wSyncHideW', 'change', (w, el) => patchSync(w, { hideWaiting: el.checked }));
  onWin('wSyncHideD', 'change', (w, el) => patchSync(w, { hideDone: el.checked }));
  onWin('mOn', 'change', (w, el) => {
    maskEdit = el.checked;
    setMask(w, { enabled: el.checked });
  });
  onWin('mInvert', 'change', (w, el) => setMask(w, { invert: el.checked }));
  onWin('mEdit', 'click', () => {
    maskEdit = !maskEdit;
    renderOverlay();
    syncPanel();
  });
  for (const [id, shape] of [['mRect', 'rect'], ['mEllipse', 'ellipse'], ['mTri', 'tri']]) {
    onWin(id, 'click', (w) => setMask(w, { enabled: true, points: MASK_SHAPES[shape]() }));
  }
  onWin('wFlipH', 'change', (w, el) => patchWindow(w.id, { flipH: el.checked }));
  onWin('wFlipV', 'change', (w, el) => patchWindow(w.id, { flipV: el.checked }));
  onWin('wOpacity', 'input', (w, el) => patchWindow(w.id, { opacity: el.value / 100 }));
  onWin('wBright', 'input', (w, el) => patchWindow(w.id, { brightness: el.value / 100 }));

  onWin('wAspect', 'change', (w, el) => {
    if (!el.value) return;
    const [a, b] = el.value.split(':').map(Number);
    resetShape(w, { w: w.size.w, h: Math.round((w.size.w * b) / a) });
  });
  const sizeChange = (w) => resetShape(w, { w: +$('wW').value || w.size.w, h: +$('wH').value || w.size.h });
  onWin('wW', 'change', sizeChange);
  onWin('wH', 'change', sizeChange);
  onWin('gShrink', 'click', (w) => scaleQuad(w, 1 / 1.05));
  onWin('gGrow', 'click', (w) => scaleQuad(w, 1.05));
  onWin('gReset', 'click', (w) => resetShape(w));
  onWin('gResetAll', 'click', (w) => resetWindow(w));
  onWin('gCenter', 'click', (w) => {
    const [cx, cy] = centroid(w.quad);
    const dx = Math.round(state.canvas.w / 2 - cx);
    const dy = Math.round(state.canvas.h / 2 - cy);
    patchWindow(w.id, { quad: w.quad.map(([x, y]) => [x + dx, y + dy]) });
  });

  // upload
  bind('upBtn', 'click', () => $('upIn').click());
  bind('upIn', 'change', () => uploadFiles($('upIn').files));
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files);
  });
  function uploadFiles(files) {
    if (!files.length) return;
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/media');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) $('upStatus').textContent = `Uploading… ${Math.round((e.loaded / e.total) * 100)}%`;
    };
    xhr.onload = () => {
      $('upStatus').textContent = xhr.status === 200 ? 'Upload complete' : 'Upload failed: ' + xhr.responseText;
      $('upIn').value = '';
    };
    xhr.onerror = () => ($('upStatus').textContent = 'Upload failed');
    xhr.send(fd);
  }

  function loadPreview(on) {
    $('preview').src = on ? 'output.html?role=preview' : 'about:blank';
  }

  // ---- second output (port 2) --------------------------------------------
  // Instance 1 shows a "Port 2" switch + a link to the second control page; instance 2 shows its label.
  function initPort2() {
    const box = $('port2Box');
    const link = $('port2Link');
    const sw = $('port2');
    const paint = (info) => {
      sw.checked = !!info.port2Enabled;
      link.hidden = !info.port2Enabled;
      link.href = `${location.protocol}//${location.hostname}:${info.port2Port}/`;
      link.textContent = `Port 2 control ↗ (${location.hostname}:${info.port2Port})`;
    };
    fetch('/api/instance')
      .then((r) => r.json())
      .then((info) => {
        // Instance 1 (the one that controls port 2) has no label of its own: it is Port 1.
        const label = info.label || (info.port2Control ? 'Port 1' : '');
        if (label) {
          const tag = $('instanceLabel');
          tag.textContent = label;
          tag.className = 'pill portTag ' + label.toLowerCase().replace(/\s+/g, '');
          tag.hidden = false;
        }
        if (info.title) document.title = `${info.title} · Control`;
        if (!info.port2Control) return;
        box.hidden = false;
        paint(info);
        sw.addEventListener('change', () => {
          const want = sw.checked;
          sw.disabled = true;
          fetch(`/api/port2/${want ? 'on' : 'off'}`, { method: 'POST' })
            .then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(new Error(j.error || r.status)))))
            .then((j) => paint({ port2Enabled: j.port2Enabled, port2Port: j.port2Port }))
            .catch((e) => {
              sw.checked = !want;
              alert('Port 2: ' + e.message);
            })
            .finally(() => (sw.disabled = false));
        });
      })
      .catch(() => {});
  }

  // ---- Raspberry Pi status + power -----------------------------------------
  const fmtBytes = (n) => (n >= 2 ** 30 ? (n / 2 ** 30).toFixed(1) + ' GB' : Math.round(n / 2 ** 20) + ' MB');
  const fmtUp = (s) => {
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return (d ? d + 'd ' : '') + (d || h ? h + 'h ' : '') + m + 'm';
  };

  function initSystem() {
    const info = $('sysInfo');
    const temp = $('sysTemp');
    const refresh = () =>
      fetch('/api/system')
        .then((r) => r.json())
        .then((s) => {
          temp.textContent = s.tempC == null ? '–' : s.tempC.toFixed(1) + ' °C';
          temp.className = 'pill' + (s.tempC == null ? '' : s.tempC >= 80 ? ' bad' : s.tempC < 70 ? ' ok' : '');
          const lines = [
            `${s.hostname}.local`,
            ...s.ips.map((i) => `${i.address}  (${i.iface})`),
            ...(s.displays || []).map((d) => `${d.name}: ${d.status || '?'}${d.status === 'connected' && d.mode ? ' ' + d.mode : ''}`),
            `CPU load ${s.load.map((x) => x.toFixed(2)).join(' ')}` +
              (s.freqMHz ? ` · ${Math.round(s.freqMHz)} MHz` : '') + (s.governor ? ` ${s.governor}` : ''),
            `RAM ${fmtBytes(s.memTotal - s.memAvail)} / ${fmtBytes(s.memTotal)}`,
            s.disk ? `Disk ${fmtBytes(s.disk.total - s.disk.free)} / ${fmtBytes(s.disk.total)}` : null,
            `Up ${fmtUp(s.uptimeS)}`,
          ];
          // Low 4 bits = happening now (under-voltage, freq capped, throttled, soft temp limit).
          if (s.throttled && (s.throttled & 0xf)) lines.push('⚠ power/thermal limit active (0x' + s.throttled.toString(16) + ')');
          info.textContent = lines.filter(Boolean).join('\n');
          // remind people to change the shared password until they have
          const note = $('authNote');
          note.hidden = s.passwordMode === 'custom' || !s.passwordMode;
          note.textContent =
            s.passwordMode === 'none'
              ? 'No password: anyone on this network can control the outputs. Put one on the first line of password.txt in the project folder on the Pi.'
              : 'Default password in use (projectionmapper). Change it: put your own on the first line of password.txt in the project folder on the Pi. It applies at once.';
        })
        .catch(() => {
          temp.textContent = 'offline';
          temp.className = 'pill bad';
        });
    refresh();
    setInterval(refresh, 5000);

    const power = (action, label) => {
      if (!confirm(`${label} the Raspberry Pi now? The outputs will go dark.`)) return;
      fetch('/api/system/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      })
        .then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(new Error(j.error || r.status)))))
        .then(() => {
          info.textContent = action === 'reboot' ? 'Rebooting… this page reconnects when the Pi is back.' : 'Shutting down… wait for the green LED to stop blinking before unplugging.';
        })
        .catch((e) => alert(label + ' failed: ' + e.message));
    };
    $('sysReboot').addEventListener('click', () => power('reboot', 'Reboot'));
    $('sysShutdown').addEventListener('click', () => power('shutdown', 'Shut down'));
  }

  // ---- audio output of this display ----------------------------------------
  function initAudio() {
    const sel = $('audioSink');
    const note = $('audioNote');
    let busy = false;
    const load = () =>
      fetch('/api/audio')
        .then((r) => r.json())
        .then((a) => {
          if (busy) return;
          if (!a.available) {
            $('audioRow').hidden = true;
            note.textContent = 'Audio server not running: no output selection.';
            return;
          }
          $('audioRow').hidden = false;
          sel.textContent = '';
          const add = (value, label) => {
            const o = document.createElement('option');
            o.value = value;
            o.textContent = label;
            sel.appendChild(o);
          };
          add('', 'Auto (system default)');
          a.sinks.forEach((s) => add(s.name, s.description + (s.name === a.default ? ' · default' : '')));
          // A saved choice whose device is gone (e.g. HDMI unplugged) stays visible instead of silently changing.
          if (a.current && !a.sinks.some((s) => s.name === a.current)) add(a.current, a.current + ' (not available now)');
          sel.value = a.current;
          note.textContent = a.sinks.length ? '' : 'No audio output detected (an HDMI display must be connected for HDMI sound).';
        })
        .catch(() => {});
    load();
    sel.addEventListener('focus', load); // re-scan when opened: picks up a freshly plugged display
    sel.addEventListener('change', () => {
      if (!confirm("Switch this display's audio output? Its browser restarts (a few seconds of black).")) {
        busy = false;
        return load();
      }
      busy = true;
      fetch('/api/audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sink: sel.value }),
      })
        .then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(new Error(j.error || r.status)))))
        .then((j) => (note.textContent = j.restarted ? 'Saved. This display is restarting…' : 'Saved. Applies when this display starts.'))
        .catch((e) => alert('Audio: ' + e.message))
        .finally(() => {
          busy = false;
          setTimeout(load, 4000);
        });
    });
  }

  // Wi-Fi: pick a scanned network (or type a hidden one), enter its password, join it. Needs the polkit rule of install.sh.
  function initWifi() {
    const sel = $('wifiSsid');
    const note = $('wifiNote');
    const OTHER = '__other__';
    let nets = [];
    let current = '';
    let busy = false;
    const showForm = () => {
      const other = sel.value === OTHER;
      const n = nets.find((x) => x.ssid === sel.value);
      $('wifiForm').hidden = !other && (!n || n.inUse);
      $('wifiName').hidden = !other;
      const pass = $('wifiPass');
      pass.hidden = !other && !!n && n.security === '';
      pass.placeholder = n && n.saved ? 'Password (leave empty to use the saved one)' : 'Password';
    };
    const load = (rescan) => {
      if (busy) return Promise.resolve();
      if (rescan) note.textContent = 'Scanning…';
      return fetch('/api/wifi' + (rescan ? '?rescan=1' : ''))
        .then((r) => r.json())
        .then((w) => {
          if (busy) return;
          if (!w.available) {
            $('wifiRow').hidden = true;
            $('wifiForm').hidden = true;
            note.textContent = '';
            return;
          }
          $('wifiRow').hidden = false;
          nets = w.networks;
          current = w.current ? w.current.ssid : '';
          const keep = sel.value;
          sel.textContent = '';
          const add = (value, label) => {
            const o = document.createElement('option');
            o.value = value;
            o.textContent = label;
            sel.appendChild(o);
          };
          nets.forEach((n) =>
            add(n.ssid, `${n.ssid} · ${n.signal}%${n.security ? ' 🔒' : ''}${n.inUse ? ' · connected' : n.saved ? ' · saved' : ''}`));
          add(OTHER, 'Other / hidden network…');
          if (!w.current) add('', 'Not connected');
          sel.value = keep && [...sel.options].some((o) => o.value === keep) ? keep : current || '';
          note.textContent = w.current ? `Connected to ${w.current.ssid}${w.current.ip ? ' · ' + w.current.ip : ''}` : 'Not connected to a Wi-Fi network.';
          showForm();
        })
        .catch(() => {});
    };
    load(false);
    sel.addEventListener('focus', () => load(false));
    sel.addEventListener('change', showForm);
    $('wifiScan').addEventListener('click', () => load(true));
    $('wifiConnect').addEventListener('click', () => {
      const other = sel.value === OTHER;
      const ssid = other ? $('wifiName').value.trim() : sel.value;
      const password = $('wifiPass').value;
      if (!ssid) return alert('Enter the network name.');
      const host = location.hostname.endsWith('.local') ? location.hostname : 'videopi1.local';
      if (!confirm(`Join "${ssid}"?\n\nIf this changes the network, this page stops responding: connect your computer to the same network, then open http://${host}:${location.port || 80}/ . If the Pi cannot join, it goes back to "${current || 'its previous network'}".`)) return;
      busy = true;
      $('wifiConnect').disabled = true;
      note.textContent = `Connecting to ${ssid}… (up to a minute)`;
      fetch('/api/wifi/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ssid, password, hidden: other, confirm: true }),
      })
        .then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(new Error(j.error || r.status)))))
        .then((j) => {
          $('wifiPass').value = '';
          note.textContent = `Connected to ${j.ssid}${j.ip ? ' · ' + j.ip : ''}.`;
        })
        .catch((e) => {
          note.textContent =
            e instanceof TypeError
              ? `Connection lost (normal if the network changed). Reconnect your computer to the same network and open http://${host}:${location.port || 80}/`
              : 'Could not connect: ' + e.message;
        })
        .finally(() => {
          busy = false;
          $('wifiConnect').disabled = false;
          setTimeout(() => load(false), 3000);
        });
    });
  }

  // ---- simple player: a plain fullscreen video list on this output, no mapping ------------------------------
  const defaultPlayer = () => ({ enabled: false, playlist: [], loopMode: 'all', shuffle: false, playing: true, muted: false, volume: 1, fit: 'contain' });
  const player = () => state.player || defaultPlayer();
  const spanIsOn = () => !!(state.span && state.span.enabled);
  const setPlayer = (patch) => {
    patchGlobal({ player: { ...player(), ...patch } });
    renderPlayer();
    renderOverlay();
  };
  function movePlayerItem(i, d) {
    const j = i + d;
    const pl = [...player().playlist];
    if (j < 0 || j >= pl.length) return;
    [pl[i], pl[j]] = [pl[j], pl[i]];
    setPlayer({ playlist: pl });
  }
  function renderPlayer() {
    const p = player();
    const blocked = spanIsOn();
    $('plOn').checked = p.enabled && !blocked;
    $('plOn').disabled = blocked;
    $('plOnQuick').checked = $('plOn').checked;
    $('plOnQuick').disabled = blocked;
    // The controls below drive the fullscreen player only, never the mapped windows: show them only while it is on.
    $('plBody').hidden = !p.enabled || blocked;
    const ol = $('plList');
    ol.replaceChildren();
    const cur = status.player ? status.player.idx : 0;
    p.playlist.forEach((item, i) => {
      const li = document.createElement('li');
      if (i === cur && p.enabled) li.className = 'cur';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = item;
      name.title = item;
      li.append(
        name,
        btn('▶', 'Play this now', () => send({ type: 'cmd', id: 'player', action: 'jump', value: i })),
        btn('↑', 'Move up', () => movePlayerItem(i, -1)),
        btn('↓', 'Move down', () => movePlayerItem(i, 1)),
        btn('✕', 'Remove', () => setPlayer({ playlist: p.playlist.filter((_, k) => k !== i) }))
      );
      ol.appendChild(li);
    });
    if (!p.playlist.length) {
      const li = document.createElement('li');
      li.className = 'muted';
      li.textContent = 'Empty list: add a video below';
      ol.appendChild(li);
    }
    const pick = $('plPick');
    const v = pick.value;
    pick.replaceChildren(...media.map((m) => new Option(m.name, m.name)));
    if (!media.length) pick.appendChild(new Option('(upload a video first)', ''));
    pick.value = v;
    $('plImageRow').hidden = !p.playlist.some(isImageName);
    if (document.activeElement !== $('plImageSecs')) setVal('plImageSecs', p.imageSecs ?? 5);
    setVal('plLoop', p.loopMode);
    setVal('plShuffle', p.shuffle);
    setVal('plFit', p.fit);
    setVal('plMuted', p.muted);
    setVal('plVol', Math.round(p.volume * 100));
    $('plPlay').textContent = p.playing ? '⏸' : '▶';
    $('plNote').textContent = blocked
      ? 'Not available while span is on.'
      : p.enabled
        ? 'On: this plays a plain fullscreen list and your mapped windows are paused and hidden. These controls are for the player only. Turn it off to get your mapping back.'
        : 'Off. Turn it on to play a plain fullscreen video list. Your windows are not affected until then.';
  }
  function initPlayer() {
    bind('plOn', 'change', () => setPlayer({ enabled: $('plOn').checked }));
    bind('plOnQuick', 'change', (e) => setPlayer({ enabled: e.target.checked }));
    bind('plAdd', 'click', () => {
      const v = $('plPick').value;
      if (v) setPlayer({ playlist: [...player().playlist, v] });
    });
    bind('plUrlAdd', 'click', () => {
      const v = $('plUrl').value.trim();
      if (!/^https?:\/\//i.test(v)) return;
      $('plUrl').value = '';
      setPlayer({ playlist: [...player().playlist, v] });
    });
    bind('plPrev', 'click', () => send({ type: 'cmd', id: 'player', action: 'prev' }));
    bind('plNext', 'click', () => send({ type: 'cmd', id: 'player', action: 'next' }));
    bind('plPlay', 'click', () => setPlayer({ playing: !player().playing }));
    bind('plLoop', 'change', () => setPlayer({ loopMode: $('plLoop').value }));
    bind('plImageSecs', 'change', () => {
      const v = clampSecs($('plImageSecs').value);
      $('plImageSecs').value = v;
      setPlayer({ imageSecs: v });
    });
    bind('plShuffle', 'change', () => setPlayer({ shuffle: $('plShuffle').checked }));
    bind('plFit', 'change', () => setPlayer({ fit: $('plFit').value }));
    bind('plMuted', 'change', () => setPlayer({ muted: $('plMuted').checked }));
    bind('plVol', 'input', () => setPlayer({ volume: $('plVol').value / 100 }));
  }

  // EXPERIMENTAL span: both outputs show halves of one wide canvas (port 1 only). The server does the work.
  function initSpan() {
    const note = $('spanNote');
    fetch('/api/span')
      .then((r) => r.json())
      .then((a) => {
        if (!a.available) return;
        $('spanCard').hidden = false;
        $('spanOn').checked = a.span.enabled;
        $('spanPanel').value = a.span.panelW;
        $('spanOverlap').value = a.span.overlap;
        $('spanLift').value = a.span.blackLift;
        if (a.span.enabled) {
          $('port2').disabled = true; // Port 2 is the right half while span is on
          note.textContent = `Span is on: canvas ${a.canvas.w}×${a.canvas.h}.`;
        }
      })
      .catch(() => {});
    // Live tuning while span is on: black lift and projector corners go through the normal state channel.
    $('spanLift').addEventListener('change', () => {
      const v = Math.max(0, Math.min(64, Math.round(+$('spanLift').value) || 0));
      $('spanLift').value = v;
      if (state.span) state.span.blackLift = v;
      if (state.span && state.span.enabled) send({ type: 'global', patch: { span: { blackLift: v } } });
    });
    $('spanEdit').addEventListener('change', () => {
      if (state.span && !state.span.enabled && $('spanEdit').checked) {
        $('spanEdit').checked = false;
        note.textContent = 'Turn span on first (Enable span, then Apply).';
      }
      renderOverlay();
    });
    $('spanWarpReset').addEventListener('click', () => {
      if (!state.span) return;
      state.span.warp = { left: null, right: null };
      send({ type: 'global', patch: { span: { warp: state.span.warp } } });
      renderOverlay();
    });
    $('spanApply').addEventListener('click', () => {
      const enabled = $('spanOn').checked;
      const msg = enabled
        ? 'Turn span on (or apply the new sizes)? Both displays restart, and the canvas becomes two projectors wide.'
        : 'Turn span off? Both displays restart, the canvas goes back to its old size and Port 2 is turned off.';
      if (!confirm(msg)) return;
      $('spanApply').disabled = true;
      note.textContent = 'Applying… (the displays restart, a few seconds of black)';
      fetch('/api/span', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, panelW: +$('spanPanel').value, overlap: +$('spanOverlap').value, blackLift: Math.max(0, Math.min(64, Math.round(+$('spanLift').value) || 0)), confirm: true }),
      })
        .then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(new Error(j.error || r.status)))))
        .then((j) => {
          state.span = j.span;
          state.canvas = j.canvas;
          $('port2').disabled = j.span.enabled;
          if (!j.span.enabled) $('spanEdit').checked = false;
          renderAll();
          note.textContent = j.span.enabled ? `Span is on: canvas ${j.canvas.w}×${j.canvas.h}.` : 'Span is off.';
        })
        .catch((e) => (note.textContent = 'Could not apply: ' + e.message))
        .finally(() => ($('spanApply').disabled = false));
    });
  }

  addEventListener('resize', applyView);
  loadPreview(true);
  connect();
  initPort2();
  initSystem();
  initAudio();
  initWifi();
  initSpan();
  initPlayer();

  // ---- tabs ------------------------------------------------------------------------------------------------
  const TABS = ['map', 'player', 'media', 'pi', 'exp'];
  function showTab(name) {
    if (!TABS.includes(name)) name = 'map';
    document.body.dataset.tab = name;
    document.querySelectorAll('#tabs .tab').forEach((b) => {
      const on = b.dataset.go === name;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on);
    });
    try { localStorage.setItem('pm.tab', name); } catch (e) { /* private mode */ }
  }
  document.querySelectorAll('#tabs .tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.go)));
  let savedTab = 'map';
  try { savedTab = localStorage.getItem('pm.tab') || 'map'; } catch (e) { /* ignore */ }
  showTab(savedTab);
})();
