#!/usr/bin/env node
// Builds an invisible X cursor theme named "blank" so the compositor shows no mouse pointer on the projectors.
// Usage: node make-blank-cursor.js [icons-dir]   (default ~/.local/share/icons)
// Set XCURSOR_THEME=blank in ~/.config/labwc/environment to use it (scripts/install.sh does that).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const base = process.argv[2] || path.join(os.homedir(), '.local', 'share', 'icons');
const dir = path.join(base, 'blank', 'cursors');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(base, 'blank', 'index.theme'), '[Icon Theme]\nName=blank\nComment=Invisible pointer\n');

// Xcursor file with one 1x1 fully transparent image (all fields little-endian uint32).
const u32 = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, 4 * i)); return b; };
const IMAGE = 0xfffd0002;
const file = Buffer.concat([
  Buffer.from('Xcur'), u32(16, 0x10000, 1),   // magic, header size, version, number of table entries
  u32(IMAGE, 1, 28),                          // entry: type, nominal size, offset of the chunk
  u32(36, IMAGE, 1, 1),                       // chunk: header size, type, nominal size, version
  u32(1, 1, 0, 0, 0),                         // width, height, xhot, yhot, delay
  u32(0),                                     // the single pixel (ARGB), fully transparent
]);

// Names a compositor or toolkit may ask for.
const names = ['default', 'left_ptr', 'arrow', 'top_left_arrow', 'pointer', 'hand', 'hand1', 'hand2', 'text', 'xterm', 'ibeam',
  'watch', 'wait', 'progress', 'crosshair', 'cross', 'grab', 'grabbing', 'move', 'fleur', 'not-allowed', 'help', 'question_arrow',
  'sb_h_double_arrow', 'sb_v_double_arrow', 'col-resize', 'row-resize', 'all-scroll', 'zoom-in', 'zoom-out',
  'ew-resize', 'ns-resize', 'nesw-resize', 'nwse-resize', 'n-resize', 's-resize', 'e-resize', 'w-resize',
  'ne-resize', 'nw-resize', 'se-resize', 'sw-resize', 'top_side', 'bottom_side', 'left_side', 'right_side',
  'top_left_corner', 'top_right_corner', 'bottom_left_corner', 'bottom_right_corner'];
for (const n of names) fs.writeFileSync(path.join(dir, n), file);
console.log(`blank cursor theme written to ${path.join(base, 'blank')} (${names.length} cursors)`);
