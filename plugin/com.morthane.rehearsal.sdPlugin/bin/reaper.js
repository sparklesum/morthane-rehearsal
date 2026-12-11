'use strict';
/* =====================================================================
   MORTHANE DECK -> REAPER
   When the rehearsal app is closed and REAPER is open, the Stream Deck
   controls REAPER instead, with the same keys and the same look.
   It talks to REAPER's built-in web remote (Preferences > Control/OSC/web
   > Add > Web browser interface, port 8080).
   REAPER's regions are the songs, the markers inside them the parts,
   the tracks the layers (mute = layer off, fader = layer level).
   ===================================================================== */
const http = require('http');

function createReaper(opts) {
  const PORT = opts.port || 8080;
  const R = { up: false, regions: [], markers: [], tracks: [], play: 0, pos: 0, bpm: {}, loop: -1, lastOk: 0, probing: false };

  function call(path) {
    return new Promise(res => {
      const req = http.get({ host: '127.0.0.1', port: PORT, path: '/_/' + path, timeout: 600 }, r => {
        let b = ''; r.setEncoding('utf8'); r.on('data', d => b += d); r.on('end', () => res(r.statusCode === 200 ? b : null));
      });
      req.on('timeout', () => req.destroy()); req.on('error', () => res(null));
    });
  }
  const lines = txt => (txt || '').split('\n').map(l => l.split('\t'));
  const clean = n => String(n || '').replace(/\s*\(WIP\)\s*/i, '').trim();

  // track name -> the layer it plays in the deck (same names as the app)
  function layerOf(name) {
    const n = String(name).toUpperCase();
    if (n.includes('FULL')) return 'FULL';
    if (n.includes('NO VOCAL') || n.includes('INSTRUMENTAL') || n.includes('BAND')) return 'INSTRUMENTAL';
    if (n.includes('VOC') || n.includes('VOX')) return 'VOCALS';
    if (n.includes('DRUM')) return 'DRUMS';
    if (n.includes('GUIT')) return 'GUITARS';
    if (n.includes('BASS')) return 'BASS';
    if (n.includes('SYNTH')) return 'SYNTHS';
    if (n.includes('PIANO') || n.includes('KEYS')) return 'PIANO';
    if (n.includes('CLICK')) return 'CLICK';
    return 'OTHER';
  }

  function songIndex(pos) {
    const r = R.regions; if (!r.length) return 0;
    let i = 0; for (let k = 0; k < r.length; k++) if (r[k].start <= pos + 0.01) i = k;
    return i;
  }
  const regionOf = i => R.regions[i] || { name: 'REAPER', start: 0, end: 1e9 };

  // the tempo of each song: REAPER's web remote tells the beat position at the cursor, so measure it once per song
  async function probeTempo() {
    if (R.probing || R.play === 1 || !R.regions.length) return;
    const todo = R.regions.filter(g => !R.bpm[g.start]); if (!todo.length) return;
    R.probing = true;
    const back = R.pos;
    try {
      for (const g of todo) {
        await call('SET/POS/' + g.start);
        const a = lines(await call('BEATPOS'))[0];
        await call('SET/POS/' + (g.start + 2));
        const b = lines(await call('BEATPOS'))[0];
        const ba = a && a[0] === 'BEATPOS' ? +a[3] : NaN, bb = b && b[0] === 'BEATPOS' ? +b[3] : NaN;
        if (isFinite(ba) && isFinite(bb) && bb > ba) R.bpm[g.start] = Math.round((bb - ba) * 30 * 100) / 100;
      }
    } finally { await call('SET/POS/' + back); R.probing = false; }
  }

  async function poll() {
    const txt = await call('TRANSPORT;REGION;MARKER;TRACK;GET/40364');
    if (!txt) { if (Date.now() - R.lastOk > 3000) R.up = false; return null; }
    R.lastOk = Date.now(); R.up = true;
    const regions = [], markers = [], tracks = [];
    for (const f of lines(txt)) {
      if (f[0] === 'TRANSPORT') { R.play = +f[1]; R.pos = +f[2]; }
      else if (f[0] === 'CMDSTATE' && f[1] === '40364') { R.click = f[2] === '1'; R.clickKnown = true; }
      else if (f[0] === 'REGION') regions.push({ name: f[1], start: +f[3], end: +f[4] });
      else if (f[0] === 'MARKER') markers.push({ name: f[1], pos: +f[3] });
      else if (f[0] === 'TRACK' && +f[1] > 0) tracks.push({ idx: +f[1], name: f[2], muted: (+f[3] & 8) > 0, solo: (+f[3] & 16) > 0, vol: +f[4] });
    }
    regions.sort((a, b) => a.start - b.start); markers.sort((a, b) => a.pos - b.pos);
    R.regions = regions; R.markers = markers; R.tracks = tracks;
    if (R.play !== 1) probeTempo();
    await keepLoop();
    return state();
  }

  function partsOf(g, bpm) {
    const barLen = bpm ? 4 * 60 / bpm : 0;
    const ps = R.markers.filter(m => m.pos >= g.start - 0.01 && m.pos < g.end);
    return ps.map((m, i) => ({ name: m.name || 'PART ' + (i + 1), pos: m.pos, bar: barLen ? Math.round((m.pos - g.start) / barLen) + 1 : i + 1 }));
  }

  function state() {
    const si = songIndex(R.pos), g = regionOf(si), bpm = R.bpm[g.start] || 0;
    const parts = partsOf(g, bpm), t = Math.max(0, R.pos - g.start);
    let part = -1; parts.forEach((p, i) => { if (p.pos <= R.pos + 0.02) part = i; });
    const beat = bpm ? 60 / bpm : 0;
    const used = {};
    const layers = R.tracks.map(tr => {
      let name = layerOf(tr.name); if (used[name]) name = tr.name.toUpperCase(); used[name] = 1;
      const full = name === 'FULL';
      return { name, label: tr.name.toUpperCase(), on: full ? (tr.solo && !tr.muted) : !tr.muted,
               db: tr.vol > 0 ? Math.round(20 * Math.log10(tr.vol) * 10) / 10 : -60, idx: tr.idx };
    });
    return {
      ready: true, loading: false, engine: true, reaper: true,
      song: si, songs: R.regions.length ? R.regions.map(r => clean(r.name)) : ['REAPER'],
      bpms: R.regions.map(r => R.bpm[r.start] || 0), unfin: R.regions.map(r => /\(WIP\)/i.test(r.name)),
      name: clean(g.name), bpm, baseBpm: bpm, tempo: 1, length: Math.max(0, g.end - g.start), t,
      playing: R.play === 1, waiting: false, counting: false, countN: 0, countDone: 0,
      loop: R.loop, run: false, split: false, click: !!R.click, clickKnown: !!R.clickKnown,
      bar: beat ? Math.floor(t / (beat * 4)) + 1 : 0, beat: beat ? Math.floor(t / beat) % 4 + 1 : 0,
      part, parts: parts.map(p => ({ name: p.name, bar: p.bar })), layers,
    };
  }

  // loop a part: when the play position reaches the next part, jump back
  async function keepLoop() {
    if (R.loop < 0 || R.play !== 1) return;
    const g = regionOf(songIndex(R.pos)), parts = partsOf(g, R.bpm[g.start]);
    const p = parts[R.loop]; if (!p) { R.loop = -1; return; }
    const end = parts[R.loop + 1] ? parts[R.loop + 1].pos : g.end;
    if (R.pos >= end - 0.03 || R.pos < p.pos - 0.5) await call('SET/POS/' + p.pos);
  }

  async function command(c) {
    const si = songIndex(R.pos), g = regionOf(si), parts = partsOf(g, R.bpm[g.start]);
    const cur = parts.reduce((k, p, i) => p.pos <= R.pos + 0.02 ? i : k, 0);
    const track = name => { const st = state(); const l = st.layers.find(x => x.name === name); return l ? l.idx : null; };
    switch (c.cmd) {
      case 'play': await call(R.play === 1 ? '1008' : '1007'); break;                          // play / pause
      case 'restart': await call('1016;SET/POS/' + g.start + ';1007'); break;
      case 'stop': await call('1016;SET/POS/' + g.start); R.loop = -1; break;
      case 'again': if (parts[cur]) await call('SET/POS/' + parts[cur].pos + (R.play === 1 ? '' : ';1007')); break;
      case 'part': if (parts[c.i]) await call('SET/POS/' + parts[c.i].pos); break;
      case 'song': { const r = R.regions[c.i]; if (r) await call('1016;SET/POS/' + r.start); R.loop = -1; break; }
      case 'seek': await call('SET/POS/' + (g.start + Math.max(0, +c.t || 0)) + (R.play === 1 ? '' : '')); break;
      case 'click': { const on = c.on === undefined ? !R.click : !!c.on; if (on !== !!R.click) { await call('40364'); R.click = on; } break; }
      case 'loop': R.loop = (c.on === undefined ? R.loop < 0 : c.on) ? cur : -1; break;
      case 'layer': {
        const i = track(c.name); if (i === null) break;
        if (c.name === 'FULL') await call(`SET/TRACK/${i}/MUTE/${c.on ? 0 : 1};SET/TRACK/${i}/SOLO/${c.on ? 1 : 0}`);
        else await call(`SET/TRACK/${i}/MUTE/${c.on ? 0 : 1}`);
        break;
      }
      case 'gain': { const i = track(c.name); if (i !== null) await call(`SET/TRACK/${i}/VOL/${Math.pow(10, (+c.db || 0) / 20).toFixed(5)}`); break; }
    }
  }

  return { poll, command, up: () => R.up, layerOf, _R: R };
}

if (typeof module !== 'undefined') module.exports = { createReaper };
