/* =====================================================================
   NEON DECK – LOOK
   ---------------------------------------------------------------------
   Every key (144 x 144) and every touch-strip part (200 x 100 per dial)
   is drawn here as a small SVG picture: dark glass, neon cyan / magenta /
   yellow, cut corners, scan lines and a short glitch when you press.
   Only simple SVG (the Stream Deck app has a basic SVG renderer).
   ===================================================================== */
'use strict';

const C = {
  bg: '#0b0b0d', panel: '#1a1b1f', cyan: '#00d8ff', pink: '#ff3b6b', yellow: '#00d8ff', green: '#00d8ff',
  white: '#e6e8ec', grey: '#8a8e98', dim: '#2c2e34', dark: '#141518', line: '#3a3d45', icon: '#d4d7de',
};
const ACCENT = { cyan: C.cyan, pink: C.cyan, yellow: C.cyan, green: C.cyan, grey: C.grey };   // calm look: one accent colour
/* ---------- Look switch (setup page): "calm" = dark grey + one accent, "neon" = the colourful original ---------- */
const L = { neon: false, balanced: true, scan: true };
const PALETTE = {
  calm: { bg: '#0b0b0d', panel: '#1a1b1f', pink: '#ff3b6b', white: '#e6e8ec', grey: '#8a8e98', dim: '#2c2e34', dark: '#141518', line: '#3a3d45', icon: '#d4d7de' },
  neon: { bg: '#07060d', panel: '#0d0b18', pink: '#ff2a6d', white: '#e8f7ff', grey: '#7d8aa3', dim: '#2a3046', dark: '#14121f', line: '#3a3d45', icon: '#d4d7de' },
};
function setLook(o) {
  o = o || {};
  const accent = /^#[0-9a-f]{6}$/i.test(o.accent || '') ? o.accent : '#00d8ff';
  L.neon = o.style === 'neon'; L.balanced = !L.neon && o.style !== 'calm'; L.scan = o.scan !== false;
  Object.assign(C, PALETTE[L.neon ? 'neon' : 'calm'], { cyan: accent, yellow: accent, green: accent });
  if (L.neon) Object.assign(ACCENT, { cyan: accent, pink: '#ff2a6d', yellow: '#fcee0a', green: '#39ff88', grey: C.grey });
  else if (L.balanced) Object.assign(ACCENT, { cyan: '#5fa8c9', pink: '#d0798d', yellow: '#d6ad5c', green: '#72b88f', grey: C.grey });   // soft, muted colour per section
  else Object.assign(ACCENT, { cyan: accent, pink: accent, yellow: accent, green: accent, grey: C.grey });
}
const FONT = "Bahnschrift, 'Segoe UI', Arial, sans-serif";
const MONO = "Consolas, 'Courier New', monospace";

/* ---------- Icons: line drawings on a 24 x 24 grid (own designs) ---------- */
const ICONS = {
  couch: '<path d="M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3"/><path d="M2 13a2 2 0 0 1 4 0v2h12v-2a2 2 0 0 1 4 0v5H2z"/><path d="M5 18v2M19 18v2"/>',
  desk: '<rect x="2" y="4" width="9" height="7" rx="1"/><rect x="13" y="4" width="9" height="7" rx="1"/><path d="M6.5 11v3M17.5 11v3M4 17h16"/>',
  tv: '<rect x="2" y="4" width="20" height="13" rx="1.5"/><path d="M8 21h8M12 17v4"/>',
  audio: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/>',
  headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="7" rx="1.5"/><rect x="17" y="14" width="4" height="7" rx="1.5"/>',
  soundbar: '<rect x="2" y="9" width="20" height="6" rx="2"/><circle cx="7" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="17" cy="12" r="1.2"/>',
  speaker: '<rect x="6" y="2" width="12" height="20" rx="2"/><circle cx="12" cy="14" r="3.5"/><circle cx="12" cy="6.5" r="1.2"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  micoff: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M3 3l18 18"/>',
  mute: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9l5 6M21 9l-5 6"/>',
  pad: '<path d="M6 8h12a4 4 0 0 1 4 4l.6 4.5a2.3 2.3 0 0 1-4.2 1.6L16.5 16h-9l-1.9 2.1a2.3 2.3 0 0 1-4.2-1.6L2 12a4 4 0 0 1 4-4z"/><path d="M7 11v3M5.5 12.5h3M16 12h.01M18 13.5h.01"/>',
  steam: '<circle cx="12" cy="12" r="9"/><circle cx="15.5" cy="9" r="2.5"/><circle cx="8.5" cy="15" r="1.8"/><path d="M10 14.2l3.6-3.4"/>',
  printer: '<path d="M4 3h16v18H4z"/><path d="M4 7h16"/><path d="M10 7v4l2 2 2-2V7"/><path d="M7 18h10"/>',
  media: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  system: '<rect x="6" y="6" width="12" height="12" rx="1.5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/><rect x="10" y="10" width="4" height="4"/>',
  setup: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  update: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v3h16v-3"/>',
  back: '<path d="M10 6l-6 6 6 6M4 12h16"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  playpause: '<path d="M4 5l8 7-8 7z"/><path d="M16 5v14M20 5v14"/>',
  next: '<path d="M6 5l9 7-9 7zM18 5v14"/>',
  prev: '<path d="M18 5l-9 7 9 7zM6 5v14"/>',
  bigpicture: '<rect x="2" y="3" width="20" height="13" rx="1.5"/><path d="M8 21h8M12 16v5"/><path d="M8 9.5h3M9.5 8v3M15 9.5h.01"/>',
  library: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 19h16"/>',
  friends: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 13.5a7 7 0 0 1 4 6.5"/>',
  camera: '<path d="M3 8h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13.5" r="3.5"/>',
  xbox: '<circle cx="12" cy="12" r="9"/><path d="M8 6c2 1.5 3.5 3.5 4 5 .5-1.5 2-3.5 4-5M6.5 17c1.5-3 3.5-5 5.5-6 2 1 4 3 5.5 6"/>',
  store: '<path d="M4 8h16l-1.5 12h-13z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  snip: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 7.5L20 18M8.5 16.5L20 6"/>',
  clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M8.5 10h7M8.5 14h7M8.5 18h4"/>',
  hdr: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M5.5 9v6M5.5 12h3M8.5 9v6M11 9v6h1.5a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2zM16.5 15V9h2a1.5 1.5 0 0 1 0 3h-2M18.5 12l1.5 3"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  activity: '<path d="M2 12h4l3-8 4 16 3-8h6"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/><path d="M12 15v2"/>',
  sleep: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/><path d="M15 3h4l-4 4h4"/>',
  light: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  cube: '<path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/>',
  gauge: '<path d="M4 18a9 9 0 1 1 16 0"/><path d="M12 15l4-6"/><circle cx="12" cy="15" r="1.3"/>',
  record: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>',
  gamebar: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><circle cx="17.5" cy="17.5" r="3.5"/>',
  wave: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  video: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M10 9l5 3-5 3z"/>',
  m: '<path d="M5 19V5l7 8 7-8v14"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  mouse: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 3v6"/>',
  settings: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  thermo: '<path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z"/><path d="M12 9v7"/>',
  plate: '<path d="M2 16h20M4 16l2-6h12l2 6M6 19h12"/>',
  stack: '<path d="M4 18h16M5 14h14M6 10h12M7 6h10"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  blank: '',
};

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function rand(seed) { const x = Math.sin(seed * 12.9898) * 43758.5453; return x - Math.floor(x); }
const fit = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function icon(name, colour, x, y, size, extra = '') {
  const s = size / 24;
  return '<g transform="translate(' + x + ' ' + y + ') scale(' + s.toFixed(3) + ')" fill="none" stroke="' + colour
    + '" stroke-width="' + (2.2 / s * 2.2).toFixed(2) + '" stroke-linecap="round" stroke-linejoin="round"' + extra + '>' + (ICONS[name] || '') + '</g>';
}
function text(str, x, y, size, colour, anchor = 'middle', font = FONT, weight = 'bold', extra = '') {
  return '<text x="' + x + '" y="' + y + '" font-family="' + font + '" font-size="' + size + '" font-weight="' + weight
    + '" fill="' + colour + '" text-anchor="' + anchor + '"' + extra + '>' + esc(str) + '</text>';
}
function wrap(w, h, body) { return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' + body + '</svg>'; }

// Scan lines, drawn faintly over everything
function scan(w, h) { let s = ''; for (let y = 2; y < h; y += 4) s += '<rect x="0" y="' + y + '" width="' + w + '" height="1.2" fill="#000" fill-opacity="0.32"/>'; return s; }

// The cut-corner frame (top-left and bottom-right corners cut off)
const FRAME = 'M20 4H140V124L124 140H4V20Z';

/* ---------------------------------------------------------------------
   key({ icon, label, sub, accent, lit, badge, value, bar, image, pressed, seed, alert, dim })
   - lit:    the key is "on" (filled with the accent colour)
   - value:  a big number/text in place of the icon (e.g. "42%")
   - bar:    0..1 progress bar along the bottom edge
   - badge:  tiny text in the top-right corner
   - image:  a data: URL shown dim behind the key (game covers)
   --------------------------------------------------------------------- */
function key(o) {
  const A = ACCENT[o.accent] || C.cyan;
  const lit = !!o.lit, dim = !!o.dim;
  const fg = lit ? C.bg : dim ? C.grey : C.white;
  let s = '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + (lit ? A : C.panel) + '"/>'
    + '<stop offset="1" stop-color="' + (lit ? A : C.bg) + '" stop-opacity="' + (lit ? 0.75 : 1) + '"/></linearGradient></defs>'
    + '<rect width="144" height="144" fill="' + C.bg + '"/>'
    + '<path d="' + FRAME + '" fill="url(#g)"/>';
  if (o.image) s += '<image href="' + o.image + '" xlink:href="' + o.image + '" x="4" y="4" width="136" height="136" preserveAspectRatio="xMidYMid slice" opacity="0.5"/>'
    + '<rect x="4" y="84" width="136" height="56" fill="' + C.bg + '" fill-opacity="0.7"/>';
  // grid lines + scan lines on dark keys
  if (L.neon && !lit) s += '<path d="M4 46H140M4 92H140M50 4V140M96 4V140" stroke="' + A + '" stroke-opacity="0.06" stroke-width="1"/>';
  s += lit || !L.scan ? '' : scan(144, 144);
  // the frame and its corner ticks
  s += '<path d="' + FRAME + '" fill="none" stroke="' + (o.alert ? C.pink : L.neon ? A : C.line) + '" stroke-opacity="' + (lit ? 0 : dim ? 0.5 : 1) + '" stroke-width="' + (o.alert ? 4 : 2) + '"/>'
    + '<path d="M4 30V20L20 4H34" fill="none" stroke="' + (lit ? C.bg : A) + '" stroke-width="4" stroke-opacity="' + (dim ? 0 : 1) + '"/>'
    + '<path d="M140 110V124L124 140H110" fill="none" stroke="' + (L.neon ? A : C.line) + '" stroke-width="4" stroke-opacity="' + (lit ? 0 : 1) + '"/>';
  if (o.badge) s += '<rect x="' + (136 - o.badge.length * 9 - 8) + '" y="10" width="' + (o.badge.length * 9 + 8) + '" height="18" fill="' + (lit ? C.bg : A) + '"/>'
    + text(o.badge, 132, 24, 14, lit ? A : C.bg, 'end', MONO);
  // middle: a value or an icon
  if (o.value != null) {
    const v = String(o.value), size = v.length <= 3 ? 50 : v.length <= 5 ? 38 : 28;
    s += text(v, 72, 72 + size * 0.18, size, lit ? C.bg : A, 'middle', FONT);
  } else if (o.icon) {
    s += icon(o.icon, lit ? C.bg : dim ? C.grey : L.neon || L.balanced ? A : C.icon, 44, 18, 56);
  }
  // label and small line under it
  if (o.label) {
    const L = String(o.label).toUpperCase(), size = L.length <= 7 ? 22 : L.length <= 9 ? 19 : L.length <= 11 ? 16 : 14;
    s += text(fit(L, 14), 72, o.sub ? 110 : 120, size, fg, 'middle', FONT, 'bold', ' letter-spacing="1"');
  }
  if (o.sub) s += text(fit(o.sub, 17), 72, 130, 13, lit ? C.bg : C.grey, 'middle', MONO, 'normal');
  if (o.bar != null) {
    const b = Math.max(0, Math.min(1, o.bar));
    s += '<rect x="20" y="134" width="104" height="4" fill="' + C.dim + '"/><rect x="20" y="134" width="' + (104 * b).toFixed(1) + '" height="4" fill="' + (lit ? C.bg : A) + '"/>';
  }
  if (o.pressed) s += glitch(o.seed || 1, A);
  return wrap(144, 144, s).replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ');
}

// The short glitch on a press: a few bars jump sideways in cyan and pink
function glitch(seed, A) {
  let s = '';
  for (let i = 0; i < 5; i++) {
    const y = 8 + rand(seed + i) * 128, w = 30 + rand(seed + i + 9) * 100, x = rand(seed + i + 3) * (144 - w);
    s += '<rect x="' + x.toFixed(0) + '" y="' + y.toFixed(0) + '" width="' + w.toFixed(0) + '" height="' + (2 + rand(seed + i + 5) * 5).toFixed(0)
       + '" fill="' + (i % 2 ? C.pink : A) + '" fill-opacity="0.7"/>';
  }
  return s;
}

/* ---------------------------------------------------------------------
   strip({ label, value, sub, bar, accent, icon, muted, hint, segs, bars })
   One dial's part of the touch strip (200 x 100).
   - bar: 0..1 level (drawn as segments), peak: 0..1 live level
   - bars: [0..1, ...] small history graph (FPS, CPU)
   --------------------------------------------------------------------- */
function strip(o) {
  const A = o.muted ? C.pink : (ACCENT[o.accent] || C.cyan);
  let s = '<rect width="200" height="100" fill="' + C.bg + '"/>'
    + '<path d="M2 12L12 2H198V88L188 98H2Z" fill="' + C.panel + '" stroke="' + (o.muted ? C.pink : L.neon ? A : C.line) + '" stroke-width="1.5"/>'
    + (L.scan ? scan(200, 100) : '');
  if (o.icon) s += icon(o.icon, A, 10, 9, 22);
  s += text(fit(String(o.label || '').toUpperCase(), o.icon ? 13 : 16), o.icon ? 38 : 12, 26, 15, A, 'start', FONT, 'bold', ' letter-spacing="1"');
  if (o.tag) s += '<rect x="' + (190 - o.tag.length * 8 - 6) + '" y="10" width="' + (o.tag.length * 8 + 6) + '" height="17" fill="' + A + '"/>' + text(o.tag, 187, 23, 13, C.bg, 'end', MONO);
  if (o.bars && o.bars.length) {                  // small history graph on the right
    const n = o.bars.length, w = 76 / n;
    s += '<rect x="112" y="36" width="78" height="40" fill="' + C.dark + '"/>';
    o.bars.forEach((v, i) => {
      const h = Math.max(1, Math.min(1, v) * 38);
      s += '<rect x="' + (113 + i * w).toFixed(1) + '" y="' + (75 - h).toFixed(1) + '" width="' + Math.max(1, w - 0.8).toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + A + '" fill-opacity="0.75"/>';
    });
  }
  const v = o.muted ? 'MUTED' : String(o.value == null ? '' : o.value);
  const room = o.bars ? 0.55 : 1;
  const size = v.length <= 5 * room ? 34 : v.length <= 9 * room ? 24 : v.length <= 14 * room ? 18 : 15;
  s += text(fit(v, o.bars ? 11 : 20), 12, o.bar != null ? 60 : 62, size, o.muted ? C.pink : (o.dim ? C.grey : C.white), 'start', FONT);
  if (o.sub) s += text(fit(o.sub, 24), 12, o.bar != null ? 76 : 88, 13, C.grey, 'start', MONO, 'normal');
  if (o.bar != null && !o.bars) {
    const b = Math.max(0, Math.min(1, o.bar)), n = 20, w = 176 / n;
    for (let i = 0; i < n; i++) {
      const on = (i + 0.5) / n <= b, pk = o.peak != null && (i + 0.5) / n <= o.peak;
      s += '<rect x="' + (12 + i * w).toFixed(1) + '" y="82" width="' + (w - 2).toFixed(1) + '" height="8" fill="'
        + (on ? (i >= n * 0.85 ? C.pink : A) : C.dim) + '" fill-opacity="' + (on ? 1 : pk ? 0.9 : 0.6) + '"/>';
      if (pk && !on) s += '<rect x="' + (12 + i * w).toFixed(1) + '" y="82" width="' + (w - 2).toFixed(1) + '" height="8" fill="' + A + '" fill-opacity="0.3"/>';
    }
  }
  if (o.hint) s += text(o.hint, 190, 52, 11, C.grey, 'end', MONO, 'normal');
  return wrap(200, 100, s);
}

module.exports = { key, strip, C, ICONS, fit, setLook };
