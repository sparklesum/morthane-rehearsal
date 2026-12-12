'use strict';
/* =====================================================================
   DRUM HERO ON THE STREAM DECK
   While Drum Hero is open in the app, it takes over the deck (like the FUN page does):
   - the touch strip (all four parts together) is a mini highway: the same notes as on the screen,
     scrolling from right to left onto a strike line, with the part and the streak
   - keys:  PLAY/PAUSE · RESTART · SPEED − · SPEED + · SCORE · STREAK · TIMING · EXIT
            in the song list: START · ▲ · ▼ · (the song) · EXIT ;  after a song: AGAIN · SONGS · rank · hit % · timing · EXIT
   - dials: 1 SPEED (in the list: pick the song, push = start) · 2 PART (push = practise that part)
            3 NOTE SPEED (push = drums in the mix on/off) · 4 push = pause/resume
   The app reports its state (app/drumhero.js deckState) and gets commands back ({cmd:'dh', a, v}).
   ===================================================================== */
const C = { bg: '#050805', lime: '#a6e22e', white: '#e8ffc8', grey: '#6f8a4a', dark: '#1d2a12', red: '#ff4d3d', amber: '#ffd23d', cyan: '#3db8ff', orange: '#ff9a2e' };
const LANE = ['#ff9a2e', '#ff4d3d', '#ffd23d', '#3db8ff', '#a6e22e'];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const T = (s, x, y, size, col, anchor = 'middle', w = 'bold') => '<text x="' + x + '" y="' + y + '" font-family="Menlo, Consolas, monospace" font-size="' + size + '" font-weight="' + w + '" fill="' + col + '" text-anchor="' + anchor + '">' + esc(s) + '</text>';
const scan = (w, h) => { let s = ''; for (let y = 1; y < h; y += 4) s += '<rect x="0" y="' + y + '" width="' + w + '" height="1.3" fill="#000" fill-opacity="0.35"/>'; return s; };
const keySvg = body => '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144"><rect width="144" height="144" fill="' + C.bg + '"/>' + body + scan(144, 144) + '</svg>';
const frameK = (col, strong) => '<rect x="3" y="3" width="138" height="138" rx="12" fill="none" stroke="' + col + '" stroke-opacity="' + (strong ? 0.85 : 0.35) + '" stroke-width="' + (strong ? 4 : 2) + '"/>';

function createDhDeck(deps) {
  const now = () => Date.now();
  const D = () => (deps.app() || {}).dh || null;
  const active = () => deps.online() && !!(deps.app() || {}).drumhero && !!D();
  const cmd = (a, v) => deps.command({ cmd: 'dh', a, v });
  let flash = {};                                   // key index -> until (a press shows)
  const press = i => { flash[i] = now() + 180; };

  // where the song is right now, between the app's reports
  function songNow(d) { return d.mode === 'play' ? d.h + (now() - d.at) / 1000 * (d.rate || 1) : d.h; }

  /* ---------- keys ---------- */
  function keyDown(i) {
    const d = D(); if (!d) return; press(i);
    if (i === 7) return cmd('exit');
    if (d.mode === 'menu') { if (i === 0) cmd('start'); if (i === 1) cmd('sel', -1); if (i === 2) cmd('sel', 1); return; }
    if (d.mode === 'results') { if (i === 0) cmd('again'); if (i === 1) cmd('back'); return; }
    if (i === 0) cmd(d.mode === 'pause' ? 'resume' : 'pause');
    if (i === 1) cmd('restart');
    if (i === 2) cmd('speed', -0.05);
    if (i === 3) cmd('speed', 0.05);
  }
  function keyUp() {}
  function dialRotate(i, ticks) {
    const d = D(); if (!d) return; const st = Math.sign(ticks);
    if (i === 0) { if (d.mode === 'menu') cmd('sel', st); else cmd('speed', 0.05 * st); }
    if (i === 1) cmd('part', st);
    if (i === 2) cmd('ns', 0.1 * st);
  }
  function dialPush(i) {
    const d = D(); if (!d) return;
    if (i === 0) { if (d.mode === 'menu') cmd('start'); else if (d.mode === 'results') cmd('again'); else cmd(d.mode === 'pause' ? 'resume' : 'pause'); }
    if (i === 1) cmd('loop');
    if (i === 2) cmd('drums');
    if (i === 3) { if (d.mode === 'play' || d.mode === 'pause') cmd(d.mode === 'pause' ? 'resume' : 'pause'); else if (d.mode === 'results') cmd('back'); }
  }

  function key(icon, label, sub, col, lit) {
    return keySvg((lit ? '<rect width="144" height="144" fill="' + col + '" fill-opacity="0.18"/>' : '') + icon + T(label, 72, 104, 17, col) + (sub ? T(sub, 72, 126, 13, C.grey, 'middle', 'normal') : '') + frameK(col, lit));
  }
  const ICON = {
    play: '<path d="M56 30 L94 54 L56 78 Z" fill="none" stroke-width="5" stroke-linejoin="round"/>',
    pause: '<path d="M60 32 V76 M84 32 V76" stroke-width="8" stroke-linecap="round"/>',
    restart: '<path d="M52 54 a22 22 0 1 0 7-15.5" fill="none" stroke-width="5"/><path d="M50 30 v14 h14" fill="none" stroke-width="5"/>',
    minus: '<path d="M50 54 H94" stroke-width="7" stroke-linecap="round"/>', plus: '<path d="M50 54 H94 M72 32 V76" stroke-width="7" stroke-linecap="round"/>',
    up: '<path d="M52 66 L72 42 L92 66" fill="none" stroke-width="6" stroke-linejoin="round"/>', down: '<path d="M52 42 L72 66 L92 42" fill="none" stroke-width="6" stroke-linejoin="round"/>',
    exit: '<path d="M54 36 L90 72 M90 36 L54 72" stroke-width="6" stroke-linecap="round"/>',
    drum: '<ellipse cx="72" cy="62" rx="24" ry="8" fill="none" stroke-width="4"/><path d="M48 62 v12 c0 5 11 8 24 8 s24-3 24-8 v-12" fill="none" stroke-width="4"/><path d="M58 30 l9 28 M86 30 l-9 28" stroke-width="4"/>',
  };
  const ic = (n, col) => '<g stroke="' + col + '" fill="none">' + ICON[n] + '</g>';
  function big(value, label, col, sub) { return keySvg(T(value, 72, 74, value.length > 5 ? 26 : 38, col) + T(label, 72, 108, 13, C.grey) + (sub ? T(sub, 72, 128, 12, col, 'middle', 'normal') : '') + frameK(col, false)); }

  function describeKey(i, t) {
    const d = D(); if (!d) return keySvg(T('DRUM HERO', 72, 78, 16, C.lime));
    const lit = flash[i] > t;
    if (i === 7) return key(ic('exit', C.red), 'EXIT', 'drum hero', C.red, lit);
    if (d.mode === 'menu') {
      if (i === 0) return key(ic('play', C.lime), 'START', '', C.lime, lit || true);
      if (i === 1) return key(ic('up', C.white), 'PREV', 'song', C.white, lit);
      if (i === 2) return key(ic('down', C.white), 'NEXT', 'song', C.white, lit);
      if (i === 3) return key(ic('drum', C.amber), 'DRUM', 'hero', C.amber, false);
      const name = String(d.selName || '—').toUpperCase(), words = name.split(' ');
      const lines = []; let cur = '';
      for (const w of words) { if ((cur + ' ' + w).trim().length > 9) { if (cur) lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); } if (cur) lines.push(cur);
      if (i === 4) { const ls = lines.slice(0, 3), y0 = 78 - (ls.length - 1) * 13; return keySvg(T('SONG ' + (d.sel + 1) + '/' + d.count, 72, 26, 12, C.grey) + ls.map((l, k) => T(l, 72, y0 + k * 26, 17, C.white)).join('') + frameK(C.lime, true)); }
      if (i === 5) return keySvg(T(String(d.selInfo || '').toUpperCase().slice(0, 10), 72, 78, 18, C.lime) + frameK(C.lime, false));
      return keySvg(T('DIAL 1:', 72, 62, 13, C.grey) + T('TURN = SONG', 72, 84, 13, C.white) + T('PUSH = START', 72, 104, 13, C.white) + frameK(C.grey, false));
    }
    if (d.mode === 'results') {
      if (i === 0) return key(ic('restart', C.lime), 'AGAIN', '', C.lime, true);
      if (i === 1) return key(ic('up', C.white), 'SONGS', 'back', C.white, lit);
      if (i === 2) return keySvg(T(d.rank || '-', 72, 96, 84, d.rank === 'D' ? C.red : C.lime) + frameK(d.rank === 'D' ? C.red : C.lime, true));
      if (i === 3) return big((d.acc || 0) + '%', 'HIT RATE', C.white);
      if (i === 4) return big(String(d.score || 0), 'SCORE', C.white);
      if (i === 5) return big(String(d.best || 0), 'BEST STREAK', C.lime);
      if (i === 6) return big(d.avg || '—', 'TIMING', C.amber);
    }
    // playing / paused
    if (i === 0) return d.mode === 'pause' ? key(ic('play', C.lime), 'RESUME', 'paused', C.lime, true) : key(ic('pause', C.white), 'PAUSE', '', C.white, lit);
    if (i === 1) return key(ic('restart', C.white), 'RESTART', '', C.white, lit);
    if (i === 2) return key(ic('minus', C.cyan), 'SLOWER', Math.round((d.rate || 1) * 100) + '%', C.cyan, lit);
    if (i === 3) return key(ic('plus', C.cyan), 'FASTER', Math.round((d.rate || 1) * 100) + '%', C.cyan, lit);
    if (i === 4) return big(String(d.score || 0).padStart(6, '0'), 'SCORE', C.white, (d.acc || 0) + '% HIT');
    if (i === 5) return big(String(d.combo || 0), d.over ? 'OVERDRIVE' : 'STREAK', d.over ? C.amber : C.lime, d.mult > 1 ? '×' + d.mult : '');
    if (i === 6) { const age = now() - (d.errAt || 0), ms = d.err;
      if (ms == null || age > 1500) return big('—', 'TIMING', C.grey);
      const great = Math.abs(ms) <= 35; return big(great ? 'PERFECT' : (ms > 0 ? '+' : '') + ms, great ? (Math.abs(ms) > 8 ? (ms > 0 ? '+' : '') + ms + ' MS' : 'ON THE BEAT') : ms > 0 ? 'MS LATE' : 'MS EARLY', great ? C.lime : ms > 0 ? C.cyan : C.amber); }
    return keySvg('');
  }

  /* ---------- the strip: one 800 x 100 highway over the four parts ---------- */
  const STRIKE = 46, PX = 760;                       // strike line x, pixels for the time shown
  function describeDial(i, t) {
    const d = D(); const x0 = i * 200;
    let s = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect width="200" height="100" fill="' + C.bg + '"/>';
    const g = (inner) => '<g transform="translate(' + (-x0) + ' 0)">' + inner + '</g>';
    if (!d) return s + T('DRUM HERO', 100, 56, 14, C.lime) + '</svg>';
    // the dial labels along the top
    const labels = d.mode === 'menu' ? ['SONG ◂▸  PUSH: START', '', '', '']
      : d.mode === 'results' ? ['PUSH: AGAIN', '', '', 'PUSH: SONGS']
      : ['SPEED ' + Math.round((d.rate || 1) * 100) + '%', 'PART: ' + String(d.partName || '—').slice(0, 14), 'NOTES ' + (d.ns || 1).toFixed(1) + '×' + (d.drums ? ' · DRUMS ON' : ''), d.mode === 'pause' ? 'PUSH: RESUME' : 'PUSH: PAUSE'];
    s += '<rect width="200" height="18" fill="' + C.lime + '" fill-opacity="0.08"/>' + T(labels[i], 6, 13, 10.5, C.grey, 'start', 'normal');
    if (d.mode === 'menu') {
      if (i === 0) s += T('▶ ' + String(d.selName || '').slice(0, 26), 8, 52, 14, C.white, 'start');
      if (i === 1) s += T('SONG ' + (d.sel + 1) + ' OF ' + d.count, 100, 52, 12, C.grey);
      if (i === 2) s += T(String(d.selInfo || ''), 100, 52, 12, C.grey);
      if (i === 3) s += T('DRUM HERO', 100, 52, 15, C.lime);
      return s + scan(200, 100) + '</svg>';
    }
    if (d.mode === 'results') {
      if (i === 0) s += T('MISSION REPORT', 8, 52, 13, C.white, 'start');
      if (i === 1) s += T('RANK ' + (d.rank || '-'), 100, 56, 22, d.rank === 'D' ? C.red : C.lime);
      if (i === 2) s += T((d.acc || 0) + '% HIT', 100, 56, 18, C.white);
      if (i === 3) s += T(String(d.avg || ''), 100, 56, 13, C.amber);
      return s + scan(200, 100) + '</svg>';
    }
    // the highway: lanes as rows, notes coming from the right
    const h = songNow(d), span = (d.look || 1.6) * 1.6, top = 22, rowH = 15;
    let hw = '';
    for (let r = 0; r < 4; r++) hw += '<rect x="0" y="' + (top + r * rowH) + '" width="800" height="' + (rowH - 1) + '" fill="' + LANE[r + 1] + '" fill-opacity="0.06"/>';
    (d.beats || []).forEach(b => { const x = STRIKE + (b - h) / span * PX; if (x > 0 && x < 800) hw += '<rect x="' + x.toFixed(1) + '" y="' + top + '" width="1" height="' + (rowH * 4) + '" fill="' + C.lime + '" fill-opacity="0.18"/>'; });
    (d.sections || []).forEach(sec => { const x = STRIKE + (sec.t - h) / span * PX; if (x > STRIKE && x < 800) hw += '<rect x="' + x.toFixed(1) + '" y="18" width="2" height="66" fill="' + C.white + '" fill-opacity="0.5"/>' + T(sec.name, x + 4, 94, 9, C.white, 'start', 'normal'); });
    for (const n of d.notes || []) {
      const x = STRIKE + (n[0] - h) / span * PX; if (x < -10 || x > 810) continue;
      const lane = n[1], col = n[3] ? C.red : LANE[lane];
      if (lane === 0) hw += '<rect x="' + (x - 2).toFixed(1) + '" y="' + top + '" width="4" height="' + (rowH * 4 - 1) + '" fill="' + col + '" fill-opacity="0.85"/>';
      else { const y = top + (lane - 1) * rowH + rowH / 2 - 0.5;
        hw += n[2] ? '<circle cx="' + x.toFixed(1) + '" cy="' + y + '" r="6" fill="' + col + '"/>' : '<rect x="' + (x - 7).toFixed(1) + '" y="' + (y - 5) + '" width="14" height="10" rx="2" fill="#0b0f08" stroke="' + col + '" stroke-width="2.5"/>'; }
    }
    hw += '<rect x="' + (STRIKE - 1.5) + '" y="' + (top - 3) + '" width="3" height="' + (rowH * 4 + 6) + '" fill="' + C.white + '"/>';
    s += g(hw);
    if (i === 0) s += T(String(d.sect || '').slice(0, 16), 6, 96, 10, C.lime, 'start');
    if (i === 3) s += T((d.over ? 'OVERDRIVE ' : 'STREAK ') + (d.combo || 0), 194, 96, 11, d.over ? C.amber : C.lime, 'end');
    if (d.mode === 'pause') s += '<rect width="200" height="100" fill="#000" fill-opacity="0.55"/>' + T(i === 1 ? 'PAUSED' : '', 100, 58, 18, C.amber);
    if (d.loop && i === 2) s += T('LOOP · PASS ' + d.loop.pass, 100, 96, 10, C.amber);
    return s + scan(200, 100) + '</svg>';
  }

  return { active, keyDown, keyUp, dialRotate, dialPush, describeKey, describeDial };
}

module.exports = { createDhDeck };
