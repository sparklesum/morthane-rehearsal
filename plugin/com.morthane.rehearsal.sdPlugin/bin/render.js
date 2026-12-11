/* =====================================================================
   KEY DESIGNS
   ---------------------------------------------------------------------
   Every key image is drawn here as an SVG picture (144 × 144 pixels,
   sharp on the Stream Deck's screens). Same look as morthane.com:
   black, lime green, monospace letters, CRT scan lines, a green
   "roll bar" that drifts down over the whole deck, and a short glitch
   when a key is pressed.
   Only simple SVG is used (no filters or CSS), because the Stream Deck
   app draws SVG with a basic renderer.
   ===================================================================== */

'use strict';

const C = {
  lime: '#a6e22e', limeDim: '#4d6b14', white: '#e9ebe5', grey: '#9aa293', greyDark: '#3a4237',
  red: '#ff4d3d', redDim: '#5a1a14', cyan: '#3ee6e6', amber: '#ffb02e', bg: '#050605',
};
const FONT = "Menlo, Monaco, 'Courier New', monospace";

/* ---------- Icons: line drawings on a 24 × 24 grid ---------- */
const ICONS = {
  play:    '<path d="M8 5l11 7-11 7z"/>',
  pause:   '<path d="M8 5v14M16 5v14"/>',
  restart: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/>',
  drum: '<ellipse cx="12" cy="14" rx="7" ry="2.5"/><path d="M5 14v4c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-4"/><path d="M8 4l3 8M16 4l-3 8"/>',
  stop:    '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  panic:   '<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17h.01"/>',
  prev:    '<path d="M18 5l-9 7 9 7zM6 5v14"/>',
  next:    '<path d="M6 5l9 7-9 7zM18 5v14"/>',
  setlist: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  click:   '<path d="M9 3h6l4 18H5z"/><path d="M12 15l4-8"/>',
  synths:  '<rect x="3" y="7" width="18" height="11" rx="2"/><path d="M7 18v-5M11 18v-5M15 18v-5M7 11h.01M12 11h.01M17 11h.01"/>',
  layers:  '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  live:    '<circle cx="12" cy="12" r="3"/><path d="M6.3 6.3a8 8 0 0 0 0 11.4M17.7 6.3a8 8 0 0 1 0 11.4M3.5 3.5a12 12 0 0 0 0 17M20.5 3.5a12 12 0 0 1 0 17"/>',
  reh:     '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>',
  more:    '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  back:    '<path d="M10 6l-6 6 6 6M4 12h16"/>',
  drums:   '<ellipse cx="12" cy="8" rx="8" ry="3"/><path d="M4 8v8c0 1.7 3.6 3 8 3s8-1.3 8-3V8M15 3l-6 8"/>',
  bass:    '<path d="M14 3l7 7M18 6l-9 9"/><path d="M9 15c-2-2-6-1-6 2.5S6 23 8.5 21c2-1.5 1-4.5.5-6z"/>',
  lead:    '<path d="M15 3l6 6M19 5l-8 8"/><path d="M11 13c-2.5-1.5-7-.5-7 3s4 5.5 6.5 3.5c1.8-1.5 1.5-4.5.5-6.5z"/><path d="M7 16h.01"/>',
  rhythm:  '<path d="M15 3l6 6M19 5l-8 8"/><path d="M11 13c-2.5-1.5-7-.5-7 3s4 5.5 6.5 3.5c1.8-1.5 1.5-4.5.5-6.5z"/><path d="M5 9l2 2M8 6l2 2"/>',
  vocals:  '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  backing: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2"/>',
  fx:      '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18"/>',
  timer:   '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>',
  notes:   '<path d="M4 4h16v12H8l-4 4z"/><path d="M8 8h8M8 12h5"/>',
  mac:     '<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M3 18h18"/>',
  show:    '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  lights:  '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  talk:    '<path d="M4 5h16v11H9l-5 4z"/><path d="M9 10h.01M12 10h.01M15 10h.01"/>',
  pedal:   '<path d="M4 18h16l-2-9H6z"/><path d="M9 9V6h6v3"/>',
  check:   '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  output:  '<path d="M3 12h5"/><rect x="8" y="8" width="7" height="8" rx="1.5"/><path d="M15 10h6M15 14h6"/>',
  marker:  '<path d="M6 3v18M6 4h11l-3 4 3 4H6"/>',
  screen:  '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  logo:    '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6.8" stroke-width="0.6"/><path d="M12 0v4.5M12 19.5V24M0 12h4.5M19.5 12H24"/><path d="M8.3 16V8.2l3.7 4.4 3.7-4.4V16"/>',   // the Morthane M in the crosshair
  ear:     '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4" height="7" rx="1.5"/><rect x="17" y="13" width="4" height="7" rx="1.5"/>',
  horn:    '<path d="M3 10v4h3l9 5V5L6 10z"/><path d="M18 8l3-2M18 16l3 2M19 12h3"/>',
  drum:    '<ellipse cx="12" cy="8" rx="8" ry="3"/><path d="M4 8v8c0 1.7 3.6 3 8 3s8-1.3 8-3V8M15 3l-6 8"/>',
  crowd:   '<circle cx="6" cy="9" r="2"/><circle cx="12" cy="7" r="2"/><circle cx="18" cy="9" r="2"/><path d="M2 19c0-3 2-5 4-5s4 2 4 5M8 19c0-4 2-7 4-7s4 3 4 7M14 19c0-3 2-5 4-5s4 2 4 5"/>',
  glitchy: '<path d="M3 6h7M14 6h7M3 12h4M10 12h11M3 18h12M18 18h3"/>',
  tap:     '<path d="M9 11V5a1.5 1.5 0 0 1 3 0v6M12 10V4a1.5 1.5 0 0 1 3 0v7M15 10V6a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7 6 6 0 0 1-5-3l-2-4"/>',
  target:  '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  brain:   '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>',
  player:  '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  mic:     '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  voice:   '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2"/>',
  lyrics:  '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  fun:     '<circle cx="12" cy="12" r="9"/><path d="M8 14a4 4 0 0 0 8 0M9 9h.01M15 9h.01"/>',
  blank:   '',
  alert:   '<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17h.01"/>',
  turn:    '<path d="M19 12a7 7 0 1 1-2.05-4.95"/><path d="M19 3v5h-5"/>',
  push:    '<circle cx="12" cy="16" r="5"/><path d="M12 2v7M8.5 5.5L12 9l3.5-3.5"/>',
  midi:    '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="11" r=".6"/><circle cx="16" cy="11" r=".6"/><circle cx="10" cy="15" r=".6"/><circle cx="14" cy="15" r=".6"/><circle cx="12" cy="8" r=".6"/>',
};

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Tiny repeatable "random" so a glitch looks different per key but never flickers randomly
function rand(seed) { const x = Math.sin(seed * 12.9898) * 43758.5453; return x - Math.floor(x); }

/* ---------- Shared layers ---------- */

// Background: dark CRT glass, slightly lighter in the middle
function base(tint) {
  const centre = tint === 'lime' ? '#14200b' : tint === 'red' ? '#200b09' : '#0c100b';
  return '<defs><radialGradient id="g" cx="50%" cy="45%" r="70%"><stop offset="0" stop-color="' + centre + '"/>'
    + '<stop offset="1" stop-color="' + C.bg + '"/></radialGradient></defs>'
    + '<rect width="144" height="144" fill="url(#g)"/>';
}

// CRT scan lines + the slow green roll bar (rollY = where the bar is on this key, or null)
function crt(rollY) {
  let s = '';
  for (let y = 1; y < 144; y += 4) s += '<rect x="0" y="' + y + '" width="144" height="1.4" fill="#000" fill-opacity="0.38"/>';
  if (rollY !== null && rollY > -40 && rollY < 144) {
    s += '<rect x="0" y="' + rollY.toFixed(1) + '" width="144" height="26" fill="' + C.lime + '" fill-opacity="0.05"/>'
       + '<rect x="0" y="' + (rollY + 11).toFixed(1) + '" width="144" height="3" fill="' + C.lime + '" fill-opacity="0.09"/>';
  }
  return s;
}

// A thin frame; lit keys get a lime frame, alerts a red one
function frame(tone, strong) {
  const col = tone === 'red' ? C.red : tone === 'lime' ? C.lime : '#ffffff';
  const op = strong ? 0.8 : tone === 'grey' || tone === 'white' ? 0.08 : 0.35;
  return '<rect x="3" y="3" width="138" height="138" rx="14" fill="none" stroke="' + col + '" stroke-opacity="' + op + '" stroke-width="' + (strong ? 4 : 2) + '"/>';
}

function icon(name, colour, x, y, size, extra = '') {
  const s = size / 24;
  return '<g transform="translate(' + x + ' ' + y + ') scale(' + s.toFixed(3) + ')" fill="none" stroke="' + colour
    + '" stroke-width="' + (1.9 / s * 2.4).toFixed(2) + '" stroke-linecap="round" stroke-linejoin="round"' + extra + '>' + (ICONS[name] || ICONS.fx) + '</g>';
}

function text(str, x, y, size, colour, anchor = 'middle', weight = 'bold') {
  return '<text x="' + x + '" y="' + y + '" font-family="' + FONT + '" font-size="' + size + '" font-weight="' + weight
    + '" fill="' + colour + '" text-anchor="' + anchor + '">' + esc(str) + '</text>';
}

// Short glitch: the icon splits into red/cyan copies and a few lines jump sideways
function glitchLayer(name, seed) {
  let s = icon(name, C.red, 41 - 5, 18, 62, ' stroke-opacity="0.75"') + icon(name, C.cyan, 41 + 5, 18, 62, ' stroke-opacity="0.6"');
  for (let i = 0; i < 4; i++) {
    const y = 10 + rand(seed + i) * 120, w = 30 + rand(seed + i + 9) * 90, x = rand(seed + i + 3) * (144 - w);
    s += '<rect x="' + x.toFixed(0) + '" y="' + y.toFixed(0) + '" width="' + w.toFixed(0) + '" height="' + (2 + rand(seed + i + 5) * 4).toFixed(0)
       + '" fill="' + (i % 2 ? C.lime : C.white) + '" fill-opacity="0.55"/>';
  }
  return s;
}

const COLOURS = { lime: C.lime, white: C.white, grey: C.grey, red: C.red, cyan: C.cyan, amber: C.amber };

function wrap(svgBody) {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">' + svgBody + '</svg>';
}

/* ---------- The key types ---------- */

/* A normal key: icon + label (+ small second line)
   k = { icon, label, sub, tone: lime|white|grey|red, lit, slash, hold (0..1), glitch, rollY } */
function button(k) {
  const col = COLOURS[k.tone] || C.white;
  let s = base(k.lit ? k.tone : null);
  if (k.solid) s += '<rect x="6" y="6" width="132" height="132" rx="14" fill="' + col + '" fill-opacity="0.85"/>';   // fully lit (games)
  if (k.glitch) s += glitchLayer(k.icon, k.glitch);
  s += icon(k.icon, k.solid ? '#050605' : col, 41, k.sub ? 14 : 20, 62);
  if (k.slash) s += '<path d="M36 22L108 88" stroke="' + C.red + '" stroke-width="7" stroke-linecap="round"/>';
  s += text(k.label, 72, k.sub ? 106 : 116, k.label.length > 8 ? 16 : 19, k.solid ? '#050605' : col);
  if (k.sub) s += text(k.sub, 72, 128, 14, k.subTone ? COLOURS[k.subTone] : C.grey, 'middle', 'normal');
  if (k.hold) {                                                   // hold-to-confirm: a bar fills up
    s += '<rect x="10" y="134" width="124" height="5" rx="2.5" fill="' + C.greyDark + '"/>'
       + '<rect x="10" y="134" width="' + (124 * Math.min(1, k.hold)).toFixed(0) + '" height="5" rx="2.5" fill="' + C.red + '"/>';
  }
  s += crt(k.rollY ?? null) + (k.lit || k.tone === 'red' ? frame(k.tone, k.lit) : '');      // only lit or red keys get a frame
  return wrap(s);
}

/* The time display: 01:24 big, / 03:52 small, progress bar, glows near the end */
function clock(k) {
  const warn = k.warn, col = k.idle ? C.grey : warn ? (k.blink ? C.red : C.lime) : C.lime;
  let s = base(warn ? 'red' : k.idle ? null : 'lime');
  s += text(k.label || 'TIME', 72, 30, 14, C.grey, 'middle', 'normal');
  s += text(k.big, 72, 78, k.big.length > 5 ? 30 : 38, col);
  s += text('/ ' + k.total, 72, 104, 17, C.white, 'middle', 'normal');
  s += '<rect x="14" y="120" width="116" height="7" rx="3.5" fill="' + C.greyDark + '"/>'
     + '<rect x="14" y="120" width="' + (116 * Math.max(0, Math.min(1, k.progress))).toFixed(1) + '" height="7" rx="3.5" fill="' + col + '"/>';
  s += crt(k.rollY ?? null) + frame(warn ? 'red' : 'lime', warn && k.blink);
  return wrap(s);
}

function splitInTwo(name) {
  const parts = name.split(' ');
  if (parts.length < 2) return [name.slice(0, Math.ceil(name.length / 2)), name.slice(Math.ceil(name.length / 2))];
  let best = 1, diff = 1e9;
  for (let i = 1; i < parts.length; i++) {
    const d = Math.abs(parts.slice(0, i).join(' ').length - parts.slice(i).join(' ').length);
    if (d < diff) { diff = d; best = i; }
  }
  return [parts.slice(0, best).join(' '), parts.slice(best).join(' ')];
}

/* A small live readout (Mac check, set timer): label + big value + small line */
function readout(k) {
  const col = COLOURS[k.tone] || C.lime;
  let s = base(k.tone === 'red' ? 'red' : null);
  s += icon(k.icon, C.grey, 12, 10, 26) + text(k.label, 132, 30, 14, C.grey, 'end', 'normal');
  s += text(k.big, 72, 86, k.big.length > 5 ? 28 : 34, col);
  if (k.sub) s += text(k.sub, 72, 118, 14, C.white, 'middle', 'normal');
  if (k.glitch) s += glitchLayer(k.icon, k.glitch);
  if (k.hold) s += '<rect x="10" y="134" width="124" height="5" rx="2.5" fill="' + C.greyDark + '"/>'
     + '<rect x="10" y="134" width="' + (124 * Math.min(1, k.hold)).toFixed(0) + '" height="5" rx="2.5" fill="' + C.red + '"/>';
  s += crt(k.rollY ?? null) + frame(k.tone === 'red' ? 'red' : 'grey', false);
  return wrap(s);
}

/* ---------- The touch strip ----------
   Each dial owns the 200 × 100 piece of the touch strip right above it.
   Every piece looks the same, so the band learns it once:
     top     colour + icon + name of the dial (each dial has its own colour)
     middle  what it's set to now, big
     bottom  ⟳ TURN … / ⦿ PUSH … : what turning and pushing will do
   and a little arrow at the bottom edge pointing down at its dial.
   k = { tone, icon, label, corner, value, valueIcon, state, sub, meter, home, dots, turn, push, glitch, alert, flash, blink, scan } */
function strip(k) {
  const tone = k.alert ? C.red : COLOURS[k.tone] || C.white;
  // One continuous screen: same flat background on all four parts, only the header band carries the dial's colour
  let s = '<rect width="200" height="100" fill="' + C.bg + '"/>'
    + '<rect width="200" height="26" fill="' + tone + '" fill-opacity="' + (k.alert ? 0.25 : 0.08) + '"/>';
  if (k.alert) s += '<rect width="200" height="100" fill="' + C.red + '" fill-opacity="0.12"/>';
  if (k.solid) s += '<rect y="26" width="200" height="56" fill="' + tone + '" fill-opacity="0.32"/>';   // a flash (song loaded)

  // Header: icon + name in the dial's colour, small status on the right
  s += stripIcon(k.icon, tone, 7, 5, 17) + text(k.label, 30, 19, 14, tone, 'start');
  if (k.corner) s += text(k.corner, 193, 19, 11, k.cornerTone ? COLOURS[k.cornerTone] : C.grey, 'end', 'normal');
  s += '<rect x="0" y="25" width="200" height="1" fill="' + tone + '" fill-opacity="0.35"/>';

  // Waveform mode (SONG part while playing): seconds big, a small waveform with a moving line
  if (k.wave) {
    const w = k.wave, n = w.peaks.length, px = 6 + 188 * Math.max(0, Math.min(1, w.pos));
    s += text(w.time, 8, 52, 22, w.counting ? C.amber : C.white, 'start') + text(w.sub || '', 193, 50, 11, C.grey, 'end', 'normal');
    for (let i = 0; i < n; i++) {
      const x = 6 + 188 * i / n, h = Math.max(1, w.peaks[i] * 11);
      s += '<rect x="' + x.toFixed(1) + '" y="' + (70 - h).toFixed(1) + '" width="' + Math.max(0.8, 188 / n - 0.3).toFixed(2) + '" height="' + (h * 2).toFixed(1) + '" fill="' + (x < px ? tone : C.greyDark) + '"/>';
    }
    (w.marks || []).forEach(m => { s += '<rect x="' + (6 + 188 * m).toFixed(1) + '" y="57" width="1" height="26" fill="' + C.white + '" fill-opacity="0.35"/>'; });
    s += '<rect x="' + (px - 1).toFixed(1) + '" y="55" width="2" height="27" fill="' + C.white + '"/>';
    k = { ...k, value: '', sub: null };
  }

  // Middle: the value (song name, layer, volume)
  const valCol = k.dim ? C.grey : k.flash ? (k.blink ? tone : C.white) : C.white;
  const left = k.num ? 46 : k.valueIcon ? 40 : k.meter !== undefined ? 10 : 100, anchor = k.num || k.valueIcon || k.meter !== undefined ? 'start' : 'middle';
  const room = anchor === 'middle' ? 186 : (k.state ? 142 : 192) - left;     // pixels the value may use
  if (k.valueIcon) s += stripIcon(k.valueIcon, valCol, 8, 32, 26);
  if (k.num) {                                   // the setlist number in a box left of the name
    const nt = String(k.num), ny = k.sub ? 31 : 34;
    s += '<rect x="6" y="' + ny + '" width="34" height="34" rx="5" fill="' + tone + '" fill-opacity="' + (k.flash && k.blink ? 0.35 : k.solid ? 0.6 : 0.16) + '" stroke="' + tone + '" stroke-opacity="0.8"/>'
       + text(nt, 23, ny + 25, nt.length > 1 ? 20 : 24, (k.flash && !k.blink) || k.solid ? C.white : tone, 'middle');
  }
  let name = String(k.value || '').toUpperCase();
  if (k.small && name.length > 16) {                       // long text (a lyric line, a phrase): wrap it, smaller
    const words = name.split(/\s+/), rows = []; let cur = '';
    for (const w of words) { if ((cur + ' ' + w).trim().length > 24 && cur) { rows.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
    if (cur) rows.push(cur);
    const show = rows.slice(0, 3); if (rows.length > 3) show[2] = show[2].slice(0, 24) + '…';
    const fs = show.length > 2 ? 11 : 12, y0 = show.length > 2 ? 40 : 46;
    show.forEach((r, i) => { s += text(r, 100, y0 + i * (fs + 4), fs, C.white, 'middle'); });
    name = '';
  }
  const lines = name.length > (k.num ? 11 : 13) && !k.valueIcon && k.meter === undefined ? splitInTwo(name) : [name];
  const longest = Math.max(...lines.map(l => l.length));
  const size = Math.max(11, Math.min(lines.length > 1 ? 17 : k.meter !== undefined ? 28 : 22, Math.floor(room / (Math.max(1, longest) * 0.6))));
  const y0 = lines.length > 1 ? 44 : k.sub || k.dots || k.meter !== undefined ? 54 : 60;
  if (k.glitch && name) lines.forEach((l, i) => {                    // glitch: red/cyan copies of the value jump sideways
    s += text(l, left - 4, y0 + i * (size + 3), size, C.red, anchor) + text(l, left + 4, y0 + i * (size + 3), size, C.cyan, anchor);
  });
  lines.forEach((l, i) => { s += text(l, left, y0 + i * (size + 3), size, valCol, anchor); });
  if (k.state) {                                                      // ON / MUTED pill on the right
    const col = COLOURS[k.stateTone] || C.lime;
    s += '<rect x="148" y="' + (y0 - 15) + '" width="46" height="19" rx="4" fill="' + col + '" fill-opacity="0.16" stroke="' + col + '" stroke-opacity="0.7"/>'
       + text(k.state, 171, y0 - 1, 11, col);
  }

  // Info row: a sentence, a volume meter, or the row of layer squares
  if (k.sub) s += text(k.sub.length > 28 ? k.sub.slice(0, 27) + '…' : k.sub, 100, 76, 11, k.subTone ? COLOURS[k.subTone] : C.grey, 'middle', k.subTone ? 'bold' : 'normal');
  if (k.meter !== undefined) {
    const n = 24, w = 188 / n;
    for (let i = 0; i < n; i++) {
      const on = (i + 0.5) / n <= k.meter, hot = (i + 0.5) / n > 0.9;
      s += '<rect x="' + (6 + i * w + 0.8).toFixed(1) + '" y="64" width="' + (w - 1.6).toFixed(1) + '" height="11" fill="'
        + (on ? (k.dim ? C.grey : hot ? C.red : tone) : C.greyDark) + '" fill-opacity="' + (on ? 0.95 : 0.6) + '"/>';
    }
    if (k.home !== undefined) {                                       // where "normal" is
      const x = 6 + 188 * k.home;
      s += '<path d="M' + x.toFixed(1) + ' 61v17" stroke="' + C.white + '" stroke-width="2"/>';
    }
  }
  if (k.dots) {
    const w = 188 / k.dots.length;
    k.dots.forEach((d, i) => {
      const x = 6 + i * w, col = d.tone ? COLOURS[d.tone] : d.muted ? C.red : C.lime;
      s += '<rect x="' + (x + 1.5).toFixed(1) + '" y="63" width="' + (w - 3).toFixed(1) + '" height="15" rx="2" fill="' + col + '" fill-opacity="' + (d.muted ? 0.22 : 0.15) + '"'
        + (d.here ? ' stroke="' + C.white + '" stroke-width="2"' : '') + '/>'
        + text(d.letter, x + w / 2, 75, 11, d.here ? C.white : col);
    });
  }

  // Footer: what turning and pushing do, always in the same place
  s += '<rect x="0" y="82" width="200" height="18" fill="#000" fill-opacity="0.55"/>';
  if (k.turn) s += stripIcon('turn', tone, 6, 84, 14) + text('TURN', 23, 95, 10, tone, 'start') + text(k.turn, 52, 95, 10, C.white, 'start', 'normal');
  if (k.push) s += stripIcon('push', tone, 104, 84, 14) + text('PUSH', 121, 95, 10, tone, 'start') + text(k.push, 150, 95, 10, C.white, 'start', 'normal');

  // Glitch lines, CRT scan lines, a slow bright scan line, frame, and the arrow down to the dial
  if (k.glitch) for (let i = 0; i < 3; i++) {
    const y = 28 + rand(k.glitch + i) * 50, w = 40 + rand(k.glitch + i + 7) * 120, x = rand(k.glitch + i + 3) * (200 - w);
    s += '<rect x="' + x.toFixed(0) + '" y="' + y.toFixed(0) + '" width="' + w.toFixed(0) + '" height="3" fill="' + (i % 2 ? tone : C.white) + '" fill-opacity="0.5"/>';
  }
  for (let y = 1; y < 100; y += 3) s += '<rect x="0" y="' + y + '" width="200" height="1" fill="#000" fill-opacity="0.32"/>';
  if (k.scan !== undefined) s += '<rect x="0" y="' + (k.scan * 4) + '" width="200" height="2" fill="' + tone + '" fill-opacity="0.07"/>';
  if (k.alert) s += '<rect x="1.5" y="1.5" width="197" height="97" fill="none" stroke="' + C.red + '" stroke-width="3"/>';   // red edge only when refused
  if (k.index < 3) s += '<rect x="199" y="4" width="1" height="76" fill="' + C.grey + '" fill-opacity="0.35"/>';               // faint divider to the next dial
  s += '<path d="M93 100l7-6 7 6z" fill="' + tone + '"/>';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">' + s + '</svg>';
}
function stripIcon(name, colour, x, y, size) {
  const s = size / 24;
  return '<g transform="translate(' + x + ' ' + y + ') scale(' + s.toFixed(3) + ')" fill="none" stroke="' + colour
    + '" stroke-width="' + (2.2 / s * (size < 18 ? 0.8 : 1)).toFixed(2) + '" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || ICONS.fx) + '</g>';
}

/* ---------- Keys with their own shape ----------
   The main keys each get a shape you can recognise from the corner of
   your eye, without reading: a round PLAY lamp, a stop-sign octagon,
   hazard stripes on PANIC, an LCD screen for the time, a ring for the
   set timer, an "on air" sign for LIVE, a battery for the Mac. */

// Shared finish: glitch (content jumps sideways with red/cyan copies), glitch bars, CRT lines
function finish(inner, k, tint) {
  let s = base(tint);
  if (k.glitch) {
    const dx = (rand(k.glitch) * 10 - 5).toFixed(1);
    s += '<g transform="translate(' + (Number(dx) - 4) + ' 0)" opacity="0.45">' + inner.replace(/#[0-9a-f]{6}/gi, C.red) + '</g>'
       + '<g transform="translate(' + (Number(dx) + 4) + ' 0)" opacity="0.35">' + inner.replace(/#[0-9a-f]{6}/gi, C.cyan) + '</g>'
       + '<g transform="translate(' + dx + ' 0)">' + inner + '</g>';
    for (let i = 0; i < 3; i++) {
      const y = 10 + rand(k.glitch + i) * 120, w = 30 + rand(k.glitch + i + 9) * 90, x = rand(k.glitch + i + 3) * (144 - w);
      s += '<rect x="' + x.toFixed(0) + '" y="' + y.toFixed(0) + '" width="' + w.toFixed(0) + '" height="3" fill="' + C.white + '" fill-opacity="0.5"/>';
    }
  } else s += inner;
  return wrap(s + crt(k.rollY ?? null));
}
const arc = (cx, cy, r, from, to) => {             // arc path, angles in degrees, 0 = top, clockwise
  const p = a => [cx + r * Math.sin(a * Math.PI / 180), cy - r * Math.cos(a * Math.PI / 180)].map(n => n.toFixed(1)).join(' ');
  return 'M' + p(from) + ' A' + r + ' ' + r + ' 0 ' + (to - from > 180 ? 1 : 0) + ' 1 ' + p(to);
};
const poly = (cx, cy, r, n, rot) => Array.from({ length: n }, (_, i) => {
  const a = (rot + i * 360 / n) * Math.PI / 180; return (cx + r * Math.sin(a)).toFixed(1) + ',' + (cy - r * Math.cos(a)).toFixed(1);
}).join(' ');

/* PLAY: a round lamp. Lit and pulsing while playing (k.t = time in ms) */
function playKey(k) {
  let s = '';
  if (k.waiting) {                               // endless count-in: the click runs, press to start the song
    const f = (k.t % 900) / 900;
    s += '<circle cx="72" cy="62" r="' + (44 + f * 16).toFixed(1) + '" fill="none" stroke="' + C.amber + '" stroke-width="3" stroke-opacity="' + (0.7 * (1 - f)).toFixed(2) + '"/>'
       + '<circle cx="72" cy="62" r="44" fill="' + C.amber + '" fill-opacity="0.18" stroke="' + C.amber + '" stroke-width="5"/>' + text('GO', 72, 72, 30, C.amber);
    s += text('START SONG', 72, 132, 15, C.amber);
    return finish(s, k, 'amber');
  }
  if (k.playing) {
    const f = (k.t % 1200) / 1200;
    s += '<circle cx="72" cy="62" r="' + (44 + f * 18).toFixed(1) + '" fill="none" stroke="' + C.lime + '" stroke-width="3" stroke-opacity="' + (0.6 * (1 - f)).toFixed(2) + '"/>';
    s += '<circle cx="72" cy="62" r="44" fill="' + C.lime + '" fill-opacity="0.22" stroke="' + C.lime + '" stroke-width="5"/>'
       + '<rect x="56" y="42" width="11" height="40" rx="2" fill="' + C.lime + '"/><rect x="77" y="42" width="11" height="40" rx="2" fill="' + C.lime + '"/>';
  } else {
    s += '<circle cx="72" cy="62" r="44" fill="' + C.lime + '" fill-opacity="0.06" stroke="' + C.lime + '" stroke-width="4"/>'
       + '<path d="M60 40L94 62L60 84Z" fill="' + C.lime + '"/>';
  }
  s += text(k.playing ? 'PAUSE' : 'PLAY', 72, 132, 17, C.lime);
  return finish(s, k, k.playing ? 'lime' : null);
}

/* RESTART: a big circular arrow (spins a notch when pressed) */
function restartKey(k) {
  const turn = k.glitch ? 40 : 0;
  let s = '<g transform="rotate(' + turn + ' 72 60) translate(28 16) scale(3.67)" fill="none" stroke="' + C.white + '" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">'
    + ICONS.restart + '</g><circle cx="72" cy="60" r="6" fill="' + C.white + '"/>';
  s += text('RESTART', 72, 132, 17, C.white);
  return finish(s, k, null);
}

/* STOP: a stop-sign octagon; holding fills it red from the middle */
function stopKey(k) {
  const h = k.hold || 0, col = h ? C.red : C.white;
  let s = '<polygon points="' + poly(72, 60, 50, 8, 22.5) + '" fill="' + C.red + '" fill-opacity="' + (h ? 0.15 : 0.06) + '" stroke="' + col + '" stroke-width="4"/>';
  if (h) s += '<polygon points="' + poly(72, 60, 50 * h, 8, 22.5) + '" fill="' + C.red + '"/>';
  s += text('STOP', 72, 69, 24, h > 0.5 ? C.white : col);
  s += text(h ? 'HOLD…' : (k.sub !== undefined ? k.sub : 'hold 1s'), 72, 134, 14, h ? C.red : C.grey, 'middle', h ? 'bold' : 'normal');
  return finish(s, k, h ? 'red' : null);
}

/* PANIC: hazard stripes top and bottom, warning triangle; holding fills the bottom band red */
function panicKey(k) {
  const h = k.hold || 0;
  const stripes = y => {
    let out = '<rect x="0" y="' + y + '" width="144" height="16" fill="#000"/>';
    for (let x = -16; x < 160; x += 16) out += '<polygon points="' + x + ',' + (y + 16) + ' ' + (x + 8) + ',' + (y + 16) + ' ' + (x + 16) + ',' + y + ' ' + (x + 8) + ',' + y + '" fill="' + C.red + '" fill-opacity="0.85"/>';
    return out;
  };
  let s = stripes(0) + stripes(128);
  if (h) s += '<rect x="0" y="128" width="' + (144 * h).toFixed(0) + '" height="16" fill="' + C.white + '"/>';
  s += '<path d="M72 26L110 90H34Z" fill="' + C.red + '" fill-opacity="' + (h ? 0.5 : 0.12) + '" stroke="' + C.red + '" stroke-width="5" stroke-linejoin="round"/>'
     + '<rect x="68.5" y="46" width="7" height="24" rx="3" fill="' + C.white + '"/><circle cx="72" cy="80" r="4" fill="' + C.white + '"/>';
  s += text(h ? 'HOLD…' : 'PANIC', 72, 116, 18, h ? C.white : C.red);
  return finish(s, k, 'red');
}

/* TIME: a little LCD screen with ghost segments, and a segmented progress bar under it */
function lcdKey(k) {
  const warn = k.warn, col = k.idle ? C.limeDim : warn ? (k.blink ? C.red : C.lime) : C.lime;
  let s = '<rect x="8" y="14" width="128" height="82" rx="8" fill="#0a1306" stroke="' + (warn ? C.red : C.limeDim) + '" stroke-width="3"/>'
    + text(k.label, 18, 33, 12, k.idle ? C.grey : col, 'start', 'normal')
    + text('88:88', 72, 78, 34, C.lime, 'middle').replace('fill="' + C.lime + '"', 'fill="' + C.lime + '" fill-opacity="0.07"')
    + text(k.big, 72, 78, 34, col);
  const n = 10;
  for (let i = 0; i < n; i++) s += '<rect x="' + (10 + i * 12.6).toFixed(1) + '" y="104" width="10" height="9" fill="' + ((i + 0.5) / n <= k.progress ? col : C.greyDark) + '"/>';
  s += text(k.total, 72, 136, 15, C.white, 'middle', 'normal');
  return finish(s, k, warn ? 'red' : k.idle ? null : 'lime');
}

/* SET TIMER: a ring that fills up over the slot (30 min); holding to reset draws a red ring */
function ringKey(k) {
  const col = COLOURS[k.tone] || C.lime, f = Math.max(0, Math.min(1, k.progress || 0));
  let s = '<circle cx="72" cy="68" r="52" fill="none" stroke="' + C.greyDark + '" stroke-width="9"/>';
  if (f > 0.001) s += '<path d="' + arc(72, 68, 52, 0, Math.max(1, f * 359.9)) + '" fill="none" stroke="' + col + '" stroke-width="9" stroke-linecap="round"/>';
  if (k.hold) s += '<path d="' + arc(72, 68, 63, 0, Math.max(1, k.hold * 359.9)) + '" fill="none" stroke="' + C.red + '" stroke-width="4"/>';
  s += text('SET', 72, 48, 12, C.grey, 'middle', 'normal') + text(k.big, 72, 76, 25, col) + text(k.hold ? 'reset…' : k.sub, 72, 96, 12, k.hold ? C.red : C.white, 'middle', 'normal');
  return finish(s, k, k.tone === 'red' ? 'red' : null);
}

/* LIVE / REHEARSAL: an "on air" sign. Lit with a beating dot in LIVE, dark in REHEARSAL */
function signKey(k) {
  const live = k.live, col = k.alert ? C.red : live ? C.lime : C.white;
  let s = text('MODE', 72, 26, 12, C.grey, 'middle', 'normal');
  if (live) s += '<rect x="8" y="40" width="128" height="58" rx="12" fill="' + col + '" fill-opacity="0.06"/>';
  s += '<rect x="14" y="44" width="116" height="50" rx="9" fill="' + col + '" fill-opacity="' + (live ? 0.2 : 0.04) + '" stroke="' + col + '" stroke-opacity="' + (live ? 1 : 0.4) + '" stroke-width="3"/>';
  if (live) s += '<circle cx="34" cy="69" r="7" fill="' + col + '" fill-opacity="' + (k.blink ? 1 : 0.3) + '"/>' + text('LIVE', 80, 80, 28, col);
  else s += text('REHEARSAL', 72, 76, 17, col);
  s += text(k.sub, 72, 126, 13, k.alert ? C.red : C.grey, 'middle', k.alert ? 'bold' : 'normal');
  return finish(s, k, live || k.alert ? (k.alert ? 'red' : 'lime') : null);
}

/* LISTEN / PRACTICE: headphones sign. Lit amber = listening to the full song, no click */
function listenKey(k) {
  const on = k.on, col = k.alert ? C.red : on ? C.amber : C.lime;
  let s = text(on ? 'NOW' : 'MODE', 72, 24, 12, C.grey, 'middle', 'normal');
  s += '<rect x="12" y="34" width="120" height="66" rx="12" fill="' + col + '" fill-opacity="' + (on ? 0.2 : 0.05) + '" stroke="' + col + '" stroke-opacity="' + (on ? 1 : 0.45) + '" stroke-width="3"/>';
  s += '<g transform="translate(52 40) scale(1.65)" fill="none" stroke="' + col + '" stroke-width="2" stroke-linecap="round">' + ICONS.ear + '</g>';
  s += text(on ? 'LISTEN' : 'PRACTICE', 72, 124, 17, col);
  s += text(on ? 'full song' : 'tap: listen', 72, 140, 11, C.grey, 'middle', 'normal');
  return finish(s, k, on ? null : null);
}

/* Hazard key (fun page surprise): stripes, a big number or symbol, flashing */
function hazardKey(k) {
  const col = k.flash ? C.red : C.amber;
  let s = '';
  for (let x = -144; x < 144; x += 24) s += '<polygon points="' + x + ',0 ' + (x + 12) + ',0 ' + (x + 156) + ',144 ' + (x + 144) + ',144" fill="' + col + '" fill-opacity="' + (k.flash ? 0.55 : 0.25) + '"/>';
  s += '<rect x="18" y="30" width="108" height="84" rx="10" fill="#050605" fill-opacity="0.85" stroke="' + col + '" stroke-width="3"/>';
  s += text(k.big || '', 72, 88, 44, col) + text(k.label || '', 72, 134, 13, C.white);
  return finish(s, k, 'red');
}

/* MORE: a 3 × 3 grid of little tiles (one lit) */
function gridKey(k) {
  let s = '';
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const on = r === 1 && c === 1;
    s += '<rect x="' + (38 + c * 24) + '" y="' + (22 + r * 24) + '" width="18" height="18" rx="4" fill="' + (on ? C.lime : C.white) + '" fill-opacity="' + (on ? 0.9 : 0.25) + '"/>';
  }
  s += text(k.label || 'MORE', 72, 132, 17, C.white);
  return finish(s, k, null);
}

/* MAC: a battery that empties, with the CPU under it */
function batteryKey(k) {
  const col = COLOURS[k.tone] || C.lime, f = k.level === null ? 0 : Math.max(0, Math.min(1, k.level / 100));
  let s = text('MAC', 72, 28, 12, C.grey, 'middle', 'normal')
    + '<rect x="14" y="42" width="106" height="50" rx="8" fill="none" stroke="' + C.white + '" stroke-width="4"/>'
    + '<rect x="122" y="57" width="8" height="20" rx="2" fill="' + C.white + '"/>'
    + '<rect x="21" y="49" width="' + (92 * f).toFixed(1) + '" height="36" rx="4" fill="' + col + '" fill-opacity="0.85"/>'
    + text(k.big, 67, 75, 22, f > 0.55 ? '#071000' : C.white);
  if (k.charging) s += '<path d="M52 14l-5 8h7l-5 8" fill="none" stroke="' + C.lime + '" stroke-width="3"/>';
  s += text(k.sub, 72, 122, 13, C.white, 'middle', 'normal');
  return finish(s, k, k.tone === 'red' ? 'red' : null);
}

/* An empty spot */
function blank(k = {}) { return wrap(base(null) + text('··', 72, 80, 18, C.greyDark) + crt(k.rollY ?? null) + frame('grey', false)); }

module.exports = { button, clock, readout, strip, blank, playKey, restartKey, stopKey, panicKey, lcdKey, ringKey, signKey, gridKey, batteryKey, listenKey, ICONS, C, hazardKey };
