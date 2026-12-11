/* =====================================================================
   DRUM HERO — play along on your e-drums (TD-02 over USB/MIDI, or the keyboard to try it out).
   Notes come at you on a highway; every hit is judged early/late in milliseconds, per part.
   Songs:
   - Morthane songs: the drum notes come from REAPER (song.json "drums": [[time, midiNote, velocity], …]).
     You hear the band without the drum stem (switchable), with the click if you like.
   - Clone Hero / Rock Band song folders (notes.chart or notes.mid + song.ogg/drums.ogg …), imported
     by dropping a zip or a folder.
   Lanes (like Clone Hero): KICK (the bar across), RED snare, YELLOW hi-hat/tom 1, BLUE ride/tom 2,
   GREEN crash/floor tom. Round gems are cymbals, square ones toms.
   Uses the page's globals: ctx, fetchSong, toast, esc, $, transport, clickBuf.
   ===================================================================== */
(() => {
  'use strict';
  const LANES = [
    { key: 'KICK', col: '#ff9a2e', dark: '#4a2a08' },
    { key: 'SNARE', col: '#ff4d3d', dark: '#4a1410' },
    { key: 'HI-HAT · TOM 1', col: '#ffd23d', dark: '#4a3c0c' },
    { key: 'RIDE · TOM 2', col: '#3db8ff', dark: '#0c3448' },
    { key: 'CRASH · FLOOR', col: '#a6e22e', dark: '#2a3a0c' },
  ];
  // General MIDI drum notes (TD-02 and most modules/plugins) -> [lane, cymbal?]
  const GM = { 35: [0, 0], 36: [0, 0], 37: [1, 0], 38: [1, 0], 39: [1, 0], 40: [1, 0],
    42: [2, 1], 44: [2, 1], 46: [2, 1], 22: [2, 1], 26: [2, 1], 48: [2, 0], 50: [2, 0],
    51: [3, 1], 53: [3, 1], 59: [3, 1], 45: [3, 0], 47: [3, 0],
    49: [4, 1], 55: [4, 1], 57: [4, 1], 52: [4, 1], 43: [4, 0], 58: [4, 0], 41: [4, 0] };
  const WIN = 0.075, GREAT = 0.035;                       // hit window and "great" window, in real seconds
  const KEYS = { Space: 0, KeyV: 0, KeyF: 1, KeyJ: 2, KeyK: 3, KeyL: 4 };

  /* ---------- settings (per computer) ---------- */
  const DEF = { speed: 1, ns: 1, drumsAudio: false, click: true, offset: 0, map: {} };
  let CFG = DEF;
  try { CFG = Object.assign({}, DEF, JSON.parse(localStorage.getItem('dh-cfg') || '{}')); } catch (e) {}
  const saveCfg = () => { try { localStorage.setItem('dh-cfg', JSON.stringify(CFG)); } catch (e) {} };
  const padOf = note => { const m = CFG.map[note]; if (m != null) return [m, GM[note] ? GM[note][1] : null]; return GM[note] || null; };

  /* ---------- reading charts ---------- */
  const dec = u8 => new TextDecoder().decode(u8);
  function tempoMap(list, div) {                          // [{tick, tempo(µs per quarter)}] -> tick to seconds
    const tm = list.slice().sort((a, b) => a.tick - b.tick);
    if (!tm.length || tm[0].tick > 0) tm.unshift({ tick: 0, tempo: 500000 });
    let sec = 0; for (let i = 0; i < tm.length; i++) { if (i) sec += (tm[i].tick - tm[i - 1].tick) * tm[i - 1].tempo / 1e6 / div; tm[i].sec = sec; }
    return tick => { let i = tm.length - 1; while (i > 0 && tm[i].tick > tick) i--; return tm[i].sec + (tick - tm[i].tick) * tm[i].tempo / 1e6 / div; };
  }
  function beatsFrom(secOf, div, endTick) { const out = []; for (let t = 0; t <= endTick + div; t += div) out.push(secOf(t)); return out; }
  const sectionName = s => s.replace(/^\[?(section |prc_)/i, '').replace(/\]$/, '').replace(/_/g, ' ').trim().toUpperCase();

  function parseMidi(buf) {
    const d = new DataView(buf); let p = 0;
    const str = n => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p + i)); p += n; return s; };
    if (str(4) !== 'MThd') throw new Error('not a MIDI file');
    const hl = d.getUint32(p); p += 4; const ntr = d.getUint16(p + 2), div = d.getUint16(p + 4); p += hl;
    const tracks = [];
    for (let t = 0; t < ntr && p + 8 <= d.byteLength; t++) {
      const id = str(4), len = d.getUint32(p); p += 4; const end = Math.min(d.byteLength, p + len);
      if (id !== 'MTrk') { p = end; continue; }
      let tick = 0, run = 0, name = ''; const ev = [];
      const vlq = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 127); } while (b & 128 && p < end); return v; };
      while (p < end) {
        tick += vlq(); let st = d.getUint8(p);
        if (st < 0x80) st = run; else { p++; if (st < 0xf0) run = st; }
        if (st === 0xff) { const ty = d.getUint8(p++), l = vlq(), data = new Uint8Array(buf, p, l); p += l;
          if (ty === 0x51) ev.push({ tick, tempo: (data[0] << 16) | (data[1] << 8) | data[2] });
          else if (ty === 0x03) name = dec(data); else if (ty === 0x01 || ty === 0x05 || ty === 0x06) ev.push({ tick, text: dec(data) }); }
        else if (st === 0xf0 || st === 0xf7) { p += vlq(); }
        else { const hi = st & 0xf0, a = d.getUint8(p++), b = (hi === 0xc0 || hi === 0xd0) ? 0 : d.getUint8(p++);
          if (hi === 0x90 && b > 0) ev.push({ tick, on: a, vel: b }); else if (hi === 0x80 || (hi === 0x90 && b === 0)) ev.push({ tick, off: a }); }
      }
      p = end; tracks.push({ name, ev });
    }
    return { div, tracks };
  }

  // Rock Band / Clone Hero notes.mid: track "PART DRUMS", expert 96-100 (95 = 2x kick), tom markers 110-112
  function chartFromMid(buf, info) {
    const m = parseMidi(buf), secOf = tempoMap([].concat(...m.tracks.map(t => t.ev.filter(e => e.tempo))), m.div);
    const tr = m.tracks.find(t => /^PART DRUMS?$/i.test(t.name.trim())) || m.tracks.find(t => /PART DRUM/i.test(t.name));
    if (!tr) throw new Error('this song has no drum part');
    const base = [96, 84, 72, 60].find(b => tr.ev.some(e => e.on >= b && e.on <= b + 4)) || 96;
    // tom markers: from note-on to note-off, yellow/blue/green are toms
    const toms = { 110: [], 111: [], 112: [] }, open = {};
    for (const e of tr.ev) { if (toms[e.on] && open[e.on] == null) open[e.on] = e.tick; else if (toms[e.off] && open[e.off] != null) { toms[e.off].push([open[e.off], e.tick]); delete open[e.off]; } }
    const pro = info.proDrums || Object.values(toms).some(a => a.length);
    const inTom = (mk, tick) => toms[mk].some(([a, b]) => tick >= a && tick < b);
    const notes = [];
    for (const e of tr.ev) {
      if (e.on == null) continue;
      let lane = e.on === 95 ? 0 : e.on - base; if (lane < 0 || lane > 5) continue;
      if (lane === 5) lane = 4;                                // five-lane green -> green
      let cym = null;
      if (pro && lane >= 2) cym = !inTom(108 + lane, e.tick);
      notes.push({ t: secOf(e.tick), lane, cym });
    }
    const evTrack = m.tracks.find(t => /^EVENTS$/i.test(t.name.trim())) || m.tracks[0];
    const sections = evTrack.ev.filter(e => e.text && /^\[?(section |prc_)/i.test(e.text)).map(e => ({ t: secOf(e.tick), name: sectionName(e.text) }));
    const endTick = Math.max(0, ...tr.ev.map(e => e.tick));
    return { notes, sections, beats: beatsFrom(secOf, m.div, endTick) };
  }

  // Clone Hero notes.chart (text)
  function chartFromText(text) {
    const sec = {}; let cur = null;
    for (const raw of text.split(/\r?\n/)) { const line = raw.trim(); const h = /^\[(.+)\]$/.exec(line); if (h) { cur = h[1]; sec[cur] = []; continue; } if (cur && line.includes('=')) sec[cur].push(line); }
    const kv = {}; for (const l of sec.Song || []) { const m = /^(\w+)\s*=\s*"?(.*?)"?$/.exec(l); if (m) kv[m[1]] = m[2]; }
    const res = +kv.Resolution || 192, offset = +kv.Offset || 0;
    const tempos = []; for (const l of sec.SyncTrack || []) { const m = /^(\d+)\s*=\s*B\s+(\d+)/.exec(l); if (m && +m[2] > 0) tempos.push({ tick: +m[1], tempo: 6e10 / +m[2] }); }
    const secOf = tempoMap(tempos, res);
    const part = ['ExpertDrums', 'HardDrums', 'MediumDrums', 'EasyDrums'].find(k => sec[k] && sec[k].some(l => / N /.test(l)));
    if (!part) throw new Error('this song has no drum part');
    const raw = sec[part].map(l => /^(\d+)\s*=\s*N\s+(\d+)\s+(\d+)/.exec(l)).filter(Boolean).map(m => ({ tick: +m[1], n: +m[2] }));
    const five = raw.some(r => r.n === 5), cymAt = new Set(raw.filter(r => r.n >= 66 && r.n <= 68).map(r => r.tick + ':' + (r.n - 64)));
    const pro = !five && cymAt.size > 0;
    const notes = [];
    for (const r of raw) {
      let lane, cym = null;
      if (r.n === 0 || r.n === 32) lane = 0;
      else if (r.n >= 1 && r.n <= 5) {
        if (five) { lane = [0, 1, 2, 3, 4, 4][r.n]; cym = r.n === 2 || r.n === 4; }
        else { lane = r.n; if (pro && lane >= 2) cym = cymAt.has(r.tick + ':' + lane); }
      } else continue;
      notes.push({ t: secOf(r.tick) + offset, lane, cym });
    }
    const sections = (sec.Events || []).map(l => /^(\d+)\s*=\s*E\s+"?(.*?)"?$/.exec(l)).filter(m => m && /^section /i.test(m[2])).map(m => ({ t: secOf(+m[1]) + offset, name: sectionName(m[2]) }));
    const endTick = Math.max(0, ...raw.map(r => r.tick));
    return { notes, sections, beats: beatsFrom(secOf, res, endTick).map(b => b + offset) };
  }

  // a Morthane song: drums [[time, note, velocity]] from REAPER; parts from the markers
  function chartFromSong(s) {
    const notes = [];
    for (const [t, note] of s.drums || []) { const p = (s.drumMap && s.drumMap[note] != null) ? [s.drumMap[note], GM[note] ? GM[note][1] : null] : GM[note]; if (p) notes.push({ t: +t, lane: p[0], cym: p[1] == null ? null : !!p[1] }); }
    const beat = 60 / s.bpm, bar = beat * (s.beatsPerBar || 4), beats = [];
    for (let t = 0; t <= (s.length || 0) + 1; t += beat) beats.push(t);
    return { notes, sections: (s.parts || []).map(p => ({ t: (p.bar - 1) * bar, name: p.name })), beats };
  }

  /* ---------- the screen ---------- */
  const css = `
#dhpop{position:fixed;inset:0;z-index:70;background:rgba(3,4,2,.86);font-family:var(--mono,monospace);color:#e8ede0}
#dhpop[hidden]{display:none}
body.dh-open main,body.dh-open header,body.dh-open #syncbar,body.dh-open .toast:not(.show){visibility:hidden}
#dh-cv{position:absolute;inset:0;width:100%;height:100%}
#dh-hud{position:absolute;inset:0;pointer-events:none}
#dh-hud .tl{position:absolute;left:24px;top:18px;display:grid;gap:2px}
#dh-hud .tl b{font:800 22px var(--head,inherit);letter-spacing:.04em} #dh-hud .tl small{color:#8a9580;font-size:12px}
#dh-hud .tr{position:absolute;right:24px;top:18px;text-align:right;display:grid;gap:2px}
#dh-hud .score{font:800 34px var(--head,inherit);color:#fff} #dh-hud .acc{color:#a6e22e;font-size:13px}
#dh-hud .combo{position:absolute;right:24px;bottom:120px;text-align:right}
#dh-hud .combo b{display:block;font:800 42px var(--head,inherit);color:#a6e22e} #dh-hud .combo span{font-size:12px;color:#8a9580;letter-spacing:.2em}
#dh-hud .mult{font:800 26px var(--head,inherit);color:#ffd23d}
#dh-hud .sect{position:absolute;left:24px;bottom:120px;font:800 20px var(--head,inherit);letter-spacing:.12em;color:#a6e22e}
#dh-hud .timing{position:absolute;left:50%;top:22%;transform:translateX(-50%);font:800 22px var(--head,inherit);letter-spacing:.14em;opacity:0;transition:opacity .25s}
#dh-hud .timing.show{opacity:1}
#dh-hud .count{position:absolute;left:50%;top:38%;transform:translate(-50%,-50%);font:800 120px var(--head,inherit);color:#a6e22e;text-shadow:0 0 30px #a6e22e88}
#dh-hud .prog{position:absolute;left:0;right:0;top:0;height:3px;background:#a6e22e33} #dh-hud .prog i{display:block;height:100%;background:#a6e22e;width:0}
#dh-hud .esc{position:absolute;left:24px;bottom:18px;color:#6b7563;font-size:11px;letter-spacing:.12em}
.dh-panel{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(860px,calc(100% - 32px));max-height:calc(100% - 40px);overflow:auto;
  background:#0b0e08ee;border:1px solid #3d4f1c;border-radius:16px;padding:22px 24px;display:grid;gap:16px;box-shadow:0 30px 80px #000c}
.dh-panel[hidden]{display:none}
.dh-panel h1{margin:0;font:800 30px var(--head,inherit);letter-spacing:.06em} .dh-panel h1 b{color:#a6e22e}
.dh-panel h2{margin:0;font-size:12px;letter-spacing:.2em;color:#8a9580;font-weight:700}
.dh-panel .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.dh-panel button{background:#141a0e;border:1px solid #3d4f1c;color:#e8ede0;border-radius:10px;padding:9px 14px;font:700 12px var(--mono,monospace);letter-spacing:.1em;cursor:pointer}
.dh-panel button:hover{border-color:#a6e22e;color:#a6e22e} .dh-panel button.go{background:#a6e22e;color:#071000;border-color:#a6e22e}
.dh-panel button:disabled{opacity:.35;cursor:default}
.dh-list{display:grid;gap:6px}
.dh-song{display:grid;grid-template-columns:1fr auto;gap:4px 12px;align-items:center;text-align:left;padding:10px 14px!important}
.dh-song b{font-size:14px;letter-spacing:.04em} .dh-song small{color:#8a9580;font-weight:400;letter-spacing:0}
.dh-song.off{opacity:.45}
.dh-set{display:grid;grid-template-columns:150px 1fr auto;gap:10px 14px;align-items:center;font-size:13px}
.dh-set input[type=range]{width:100%;accent-color:#a6e22e}
.dh-note{color:#8a9580;font-size:12px;line-height:1.5}
.dh-pads{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}
.dh-pads button{display:grid;gap:4px;padding:10px 6px!important;font-size:10px!important}
.dh-pads button i{display:block;height:6px;border-radius:3px}
.dh-pads button.learn{border-color:#ffd23d!important;color:#ffd23d!important;animation:sbpulse 1s infinite}
.dh-res{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.dh-res div{background:#141a0e;border:1px solid #2a3518;border-radius:12px;padding:12px;display:grid;gap:4px}
.dh-res b{font:800 26px var(--head,inherit)} .dh-res small{color:#8a9580;font-size:11px;letter-spacing:.14em}
.dh-parts{display:grid;gap:4px;font-size:13px}
.dh-parts div{display:grid;grid-template-columns:1fr 70px 150px;gap:10px;padding:6px 10px;border-radius:8px;background:#10140b}
.dh-parts .bad{color:#ff8a7d} .dh-parts .ok{color:#ffd23d} .dh-parts .good{color:#a6e22e}
#dh-drop{position:absolute;inset:0;border:3px dashed #a6e22e;background:#a6e22e14;display:grid;place-items:center;font:800 28px var(--head,inherit);letter-spacing:.1em;color:#a6e22e;pointer-events:none}
#dh-drop[hidden]{display:none}`;
  const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
  const root = document.createElement('div'); root.id = 'dhpop'; root.hidden = true;
  root.innerHTML = `
<canvas id="dh-cv"></canvas>
<div id="dh-hud" hidden>
  <div class="prog"><i id="dh-prog"></i></div>
  <div class="tl"><b id="dh-title"></b><small id="dh-sub"></small></div>
  <div class="tr"><span class="score" id="dh-score">0</span><span class="acc" id="dh-acc"></span></div>
  <div class="sect" id="dh-sect"></div>
  <div class="combo"><span class="mult" id="dh-mult"></span><b id="dh-combo"></b><span>COMBO</span></div>
  <div class="timing" id="dh-timing"></div>
  <div class="count" id="dh-count"></div>
  <div class="esc">ESC: PAUSE</div>
</div>
<div class="dh-panel" id="dh-menu">
  <div class="row" style="justify-content:space-between"><h1>DRUM <b>HERO</b></h1><button id="dh-close">✕ CLOSE</button></div>
  <div class="dh-note" id="dh-midi">Looking for your drum module…</div>
  <h2>WARM-UPS</h2><div class="dh-list" id="dh-warm"></div>
  <h2>MORTHANE</h2><div class="dh-list" id="dh-mor"></div>
  <h2>OTHER SONGS (CLONE HERO)</h2><div class="dh-list" id="dh-ch"></div>
  <div class="row"><button id="dh-zip">+ ADD A SONG (ZIP)</button><button id="dh-dir">+ ADD A SONG FOLDER</button><button id="dh-folder">OPEN THE SONGS FOLDER</button>
    <span class="dh-note">or drop a song zip or folder on this window, or put zips in the songs folder (added when Drum Hero opens)</span></div>
  <h2>SETTINGS</h2>
  <div class="dh-set">
    <span>Speed</span><input type="range" id="dh-speed" min="0.5" max="1" step="0.05"><span id="dh-speed-v"></span>
    <span>Note speed</span><input type="range" id="dh-look" min="0.6" max="2.5" step="0.1"><span id="dh-look-v"></span>
    <span>Timing offset</span><input type="range" id="dh-off" min="-200" max="200" step="5"><span id="dh-off-v"></span>
    <span>Drums in the mix</span><span class="dh-note">Off: you are the drummer. On: play along with the recorded drums.</span><button id="dh-drums"></button>
    <span>Click (Morthane)</span><span class="dh-note">The metronome under the song.</span><button id="dh-click"></button>
  </div>
  <h2>PADS</h2>
  <div class="dh-note">Hit a pad: its lane lights up. A pad in the wrong lane? Click LEARN on the right lane, then hit the pad. Keyboard: SPACE kick · F snare · J yellow · K blue · L green.</div>
  <div class="dh-pads" id="dh-pads"></div>
  <div class="row"><button id="dh-resetmap">RESET PADS</button><span class="dh-note" id="dh-last"></span></div>
</div>
<div class="dh-panel" id="dh-pause" hidden>
  <h1>PAUSED</h1>
  <div class="row"><button class="go" id="dh-resume">RESUME</button><button id="dh-restart">RESTART</button><button id="dh-quit">BACK TO SONGS</button></div>
  <h2>START FROM A PART</h2><div class="row" id="dh-parts-pick"></div>
</div>
<div class="dh-panel" id="dh-results" hidden>
  <h1 id="dh-r-title">RESULTS</h1>
  <div class="dh-res" id="dh-r-big"></div>
  <h2>PER PART</h2><div class="dh-parts" id="dh-r-parts"></div>
  <div class="row"><button class="go" id="dh-again">PLAY AGAIN</button><button id="dh-back">BACK TO SONGS</button></div>
</div>
<div id="dh-drop" hidden>DROP THE SONG HERE</div>
<input type="file" id="dh-zipin" accept=".zip" hidden><input type="file" id="dh-dirin" webkitdirectory hidden>`;
  document.body.appendChild(root);
  const Q = id => document.getElementById(id);
  const cv = Q('dh-cv'), g = cv.getContext('2d');

  /* ---------- MIDI (the drum module) ---------- */
  let midi = null, padFlash = [0, 0, 0, 0, 0], learn = null;
  function midiStatus() {
    const el = Q('dh-midi'); if (!el) return;
    if (!navigator.requestMIDIAccess) { el.textContent = 'MIDI is not available here: use the Morthane app on your computer (or the keyboard).'; return; }
    if (!midi) { el.textContent = 'Looking for your drum module…'; return; }
    const ins = [...midi.inputs.values()];
    el.innerHTML = ins.length ? '● Drum module: <b style="color:#a6e22e">' + ins.map(i => esc(i.name)).join(', ') + '</b> — hit a pad to check.'
      : '○ No drum module found. Plug your TD-02 into the computer with USB (and switch it on). The keyboard works too.';
  }
  function bindMidi() { if (!midi) return; for (const i of midi.inputs.values()) i.onmidimessage = onMidi; midiStatus(); }
  async function startMidi() {
    if (midi || !navigator.requestMIDIAccess) return midiStatus();
    try { midi = await navigator.requestMIDIAccess({ sysex: false }); midi.onstatechange = bindMidi; bindMidi(); }
    catch (e) { Q('dh-midi').textContent = /not granted|denied/i.test(e.message) ? 'The computer did not allow access to the drum module (MIDI). The keyboard still works.' : 'MIDI could not start on this computer (' + e.message + '). The keyboard still works.'; }
  }
  function onMidi(e) {
    const [st, note, vel] = e.data; if ((st & 0xf0) !== 0x90 || !vel) return;
    if (learn != null) { CFG.map[note] = learn; saveCfg(); learn = null; drawPads(); Q('dh-last').textContent = 'Pad (note ' + note + ') now plays ' + LANES[CFG.map[note]].key; return; }
    const p = padOf(note);
    Q('dh-last').textContent = 'Last hit: note ' + note + ', strength ' + vel + (p ? ' → ' + LANES[p[0]].key : ' → not used');
    if (!p) return;
    hit(p[0], (performance.now() - e.timeStamp) / 1000);
  }
  function drawPads() {
    Q('dh-pads').innerHTML = LANES.map((l, i) => '<button data-l="' + i + '" class="' + (learn === i ? 'learn' : '') + '"><i style="background:' + l.col + ';opacity:' + (0.35 + 0.65 * padFlash[i]) + '"></i>' + l.key + '<small>' + (learn === i ? 'HIT A PAD…' : 'LEARN') + '</small></button>').join('');
  }
  Q('dh-pads').addEventListener('click', e => { const b = e.target.closest('button[data-l]'); if (!b) return; learn = learn === +b.dataset.l ? null : +b.dataset.l; drawPads(); });
  Q('dh-resetmap').addEventListener('click', () => { CFG.map = {}; saveCfg(); learn = null; drawPads(); toast('Pads back to the standard layout'); });

  /* ---------- the song list ---------- */
  let MOR = [], CH = [], WARM = [];
  async function loadLists() {
    try { WARM = (await (await fetch('/app/warmups/index.json', { cache: 'no-store' })).json()).songs || []; } catch (e) { WARM = []; }
    Q('dh-warm').innerHTML = WARM.map((w, i) => '<button class="dh-song" data-warm="' + i + '"><b>' + esc(w.name) + '</b><small>' + esc(w.artist) + ' · ' + w.notes + ' notes</small></button>').join('') || '<span class="dh-note">No warm-ups in this version.</span>';
    Q('dh-mor').innerHTML = '<span class="dh-note">Loading…</span>';
    try {
      const set = await (await fetch('/songs/setlist.json', { cache: 'no-store' })).json();
      MOR = await Promise.all((set.order || []).map(async f => { try { const s = await (await fetch('/songs/' + encodeURIComponent(f) + '/song.json', { cache: 'no-store' })).json(); return { folder: f, name: s.name || f, notes: (s.drums || []).length, bpm: s.bpm }; } catch (e) { return { folder: f, name: f, notes: 0 }; } }));
    } catch (e) { MOR = []; }
    Q('dh-mor').innerHTML = MOR.length ? MOR.map((m, i) => '<button class="dh-song' + (m.notes ? '' : ' off') + '" data-mor="' + i + '"' + (m.notes ? '' : ' disabled') + '><b>' + esc(m.name) + '</b><small>' + (m.notes ? m.notes + ' notes · ' + m.bpm + ' BPM' : 'no drum notes yet') + '</small></button>').join('')
      + (MOR.some(m => m.notes) ? '' : '<span class="dh-note">The drum notes for the Morthane songs come from REAPER, once the producer\'s drum MIDI is in.</span>') : '<span class="dh-note">No Morthane songs on this computer yet.</span>';
    try { CH = (await (await fetch('/charts/list', { cache: 'no-store' })).json()).songs || []; } catch (e) { CH = []; }
    Q('dh-ch').innerHTML = CH.length ? CH.map((c, i) => '<div class="row" style="gap:6px"><button class="dh-song" style="flex:1" data-ch="' + i + '"><b>' + esc(c.name) + '</b><small>' + esc(c.artist || '') + (c.charter ? ' · chart by ' + esc(c.charter) : '') + '</small></button><button data-del="' + i + '" title="Remove this song">✕</button></div>').join('')
      : '<span class="dh-note">None yet. Add Clone Hero songs (a zip, or a folder with notes.chart or notes.mid and the audio).</span>';
  }
  Q('dh-warm').addEventListener('click', e => { const b = e.target.closest('[data-warm]'); if (b) startClone(WARM[+b.dataset.warm], '/app/warmups/'); });
  Q('dh-mor').addEventListener('click', e => { const b = e.target.closest('[data-mor]'); if (b) startMorthane(MOR[+b.dataset.mor]); });
  Q('dh-ch').addEventListener('click', async e => {
    const d = e.target.closest('[data-del]');
    if (d) { const c = CH[+d.dataset.del]; if (confirm('Remove "' + c.name + '" from Drum Hero?')) { await fetch('/charts/delete', { method: 'POST', body: JSON.stringify({ id: c.id }) }); loadLists(); } return; }
    const b = e.target.closest('[data-ch]'); if (b) startClone(CH[+b.dataset.ch]);
  });

  /* ---------- adding Clone Hero songs ---------- */
  async function addZip(file) {
    toast('Adding ' + file.name + '…');
    const r = await (await fetch('/charts/zip?name=' + encodeURIComponent(file.name.replace(/\.zip$/i, '')), { method: 'POST', body: file })).json();
    if (r.ok) toast('Added: ' + r.added.join(', ')); else alert('Could not add this song: ' + r.error + (/\.sng$/i.test(file.name) ? '' : ''));
    loadLists();
  }
  async function addFiles(files) {                        // a dropped or picked folder: every file of it
    const list = [...files].filter(f => !/(^|\/)\./.test(f.webkitRelativePath || f.name));
    if (!list.some(f => /\.(chart|mid)$/i.test(f.name))) { alert('No drum chart (notes.chart or notes.mid) in that folder.'); return; }
    const dir = ((list[0].webkitRelativePath || '').split('/')[0] || 'song');
    toast('Adding ' + dir + '…');
    for (const f of list) await fetch('/charts/file?dir=' + encodeURIComponent(dir) + '&name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
    toast('Added: ' + dir); loadLists();
  }
  Q('dh-zip').addEventListener('click', async () => {
    if (!window.MORTHANE_PICKZIPS) return Q('dh-zipin').click();          // in a browser: the browser's own file window
    const paths = await window.MORTHANE_PICKZIPS(); if (!paths.length) return;
    const added = [], failed = [];
    for (const p of paths) { toast('Adding ' + p.split(/[\\/]/).pop() + '…');
      const r = await (await fetch('/charts/import-path', { method: 'POST', body: JSON.stringify({ path: p }) })).json();
      if (r.ok) added.push(...r.added); else failed.push(p.split(/[\\/]/).pop() + ': ' + r.error); }
    if (added.length) toast('Added: ' + added.join(', ')); if (failed.length) alert('Could not add:\n' + failed.join('\n'));
    loadLists();
  });
  Q('dh-folder').addEventListener('click', async () => { await fetch('/charts/folder', { method: 'POST' }); toast('Put song zips in this folder, then reopen Drum Hero'); });
  Q('dh-dir').addEventListener('click', () => Q('dh-dirin').click());
  Q('dh-zipin').addEventListener('change', e => { if (e.target.files[0]) addZip(e.target.files[0]); e.target.value = ''; });
  Q('dh-dirin').addEventListener('change', e => { if (e.target.files.length) addFiles(e.target.files); e.target.value = ''; });
  // drag and drop: a zip, .sng, or a folder (read via webkitGetAsEntry)
  root.addEventListener('dragover', e => { e.preventDefault(); Q('dh-drop').hidden = false; });
  root.addEventListener('dragleave', e => { if (e.target === root || e.target.id === 'dh-drop') Q('dh-drop').hidden = true; });
  root.addEventListener('drop', async e => {
    e.preventDefault(); Q('dh-drop').hidden = true;
    const items = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    for (const it of items) {
      if (it.isFile) { const f = await new Promise(r => it.file(r)); if (/\.zip$/i.test(f.name)) await addZip(f); else if (/\.sng$/i.test(f.name)) alert('.sng songs aren\'t supported yet: use the zip or folder version of the song.'); }
      else if (it.isDirectory) {
        const files = []; const walk = async (dirEntry, prefix) => { const rd = dirEntry.createReader(); let batch;
          do { batch = await new Promise(r => rd.readEntries(r)); for (const en of batch) { if (en.isFile) { const f = await new Promise(r => en.file(r)); Object.defineProperty(f, 'webkitRelativePath', { value: prefix + '/' + f.name }); files.push(f); } } } while (batch.length); };
        await walk(it, it.name); await addFiles(files);
      }
    }
  });

  /* ---------- playing ---------- */
  let G = null, raf = 0;
  const lat = () => (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
  const songTime = () => G ? (ctx.currentTime - G.t0) * G.rate : 0;
  const heard = () => songTime() - lat() * G.rate - CFG.offset / 1000 * G.rate;   // song time you hear right now

  async function startMorthane(m) {
    Q('dh-menu').hidden = true; showLoading(m.name);
    try {
      const c = await fetchSong(m.folder), s = c.s, chart = chartFromSong(s);
      if (!chart.notes.length) throw new Error('no drum notes in this song yet');
      const stems = Object.entries(c.bufs).map(([name, buf]) => ({ buf, pos: (s.tracks[name] && s.tracks[name].start) || 0, gain: s.tracks[name] ? Math.pow(10, (s.tracks[name].gain_db || 0) / 20) : 1, drums: name === 'DRUMS', skip: name === 'CUES' || name === 'CLICK' }));
      begin({ title: s.name, sub: s.bpm + ' BPM · MORTHANE', chart, stems, bpm: s.bpm, bpb: s.beatsPerBar || 4, morthane: true, length: s.length, again: () => startMorthane(m) });
    } catch (e) { failed(e); }
  }
  async function startClone(c, base) {
    Q('dh-menu').hidden = true; showLoading(c.name);
    try {
      const url = f => (base || '/charts/f/') + encodeURIComponent(c.id) + '/' + encodeURIComponent(f);
      const raw = await fetch(url(c.chart));
      const chart = /\.mid$/i.test(c.chart) ? chartFromMid(await raw.arrayBuffer(), c) : chartFromText(await raw.text());
      if (c.delay) { for (const n of chart.notes) n.t += c.delay / 1000; for (const s of chart.sections) s.t += c.delay / 1000; chart.beats = chart.beats.map(b => b + c.delay / 1000); }
      const files = c.audio.filter(f => !/^preview/i.test(f));
      const stems = await Promise.all(files.map(async f => ({ buf: await ctx.decodeAudioData(await (await fetch(url(f))).arrayBuffer()), pos: 0, gain: 1, drums: /^drums/i.test(f) })));
      const noDrumStem = !stems.some(s => s.drums);
      begin({ title: c.name, sub: (c.artist || '') + (noDrumStem ? ' · the recorded drums are in the song' : ''), chart, stems, again: () => startClone(c, base) });
    } catch (e) { failed(e); }
  }
  function showLoading(name) { Q('dh-hud').hidden = false; Q('dh-title').textContent = name; Q('dh-sub').textContent = 'Loading…'; Q('dh-count').textContent = ''; }
  function failed(e) { Q('dh-hud').hidden = true; Q('dh-menu').hidden = false; alert('Could not start this song: ' + (e.message || e)); }

  function begin(o, from) {
    try { if (typeof transport !== 'undefined' && playing) transport.stop(); } catch (e) {}
    if (ctx.state !== 'running') ctx.resume();
    const chart = o.chart; chart.notes.sort((a, b) => a.t - b.t);
    const end = Math.max(chart.notes[chart.notes.length - 1].t + 2.5, o.length || 0);
    G = Object.assign({}, o, { rate: CFG.speed, end, sources: [], notes: chart.notes.map(n => Object.assign({}, n, { st: 0 })), score: 0, combo: 0, maxCombo: 0, hits: 0, great: 0, misses: 0, over: 0,
      errs: [], bySect: {}, lastJudge: 0, from: from || 0, paused: false, particles: [] });
    // notes before the start point don't count
    for (const n of G.notes) if (n.t < G.from - 0.05) n.st = 3;
    play(G.from);
    Q('dh-hud').hidden = false; Q('dh-title').textContent = o.title; Q('dh-sub').textContent = (o.sub || '') + (CFG.speed < 1 ? ' · ' + Math.round(CFG.speed * 100) + '% SPEED' : '');
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }
  function play(from) {
    stopAudio();
    const lead = 2.2;                                      // seconds before the first beat you play: a count-in
    const startAt = from - lead * G.rate, when = ctx.currentTime + 0.1;
    G.t0 = when - startAt / G.rate;
    const out = ctx.createGain(); out.connect(ctx.destination); G.out = out;
    for (const s of G.stems) {
      if (s.skip || (s.drums && !CFG.drumsAudio)) continue;
      const src = ctx.createBufferSource(); src.buffer = s.buf; src.playbackRate.value = G.rate;
      const gn = ctx.createGain(); gn.gain.value = s.gain; src.connect(gn).connect(out);
      const fp = s.pos + startAt;
      if (fp >= 0) { if (fp < s.buf.duration) src.start(when, fp); } else src.start(when - fp / G.rate, 0);
      G.sources.push(src);
    }
    // count-in clicks (and the click under a Morthane song, if on)
    const beats = G.chart.beats.length ? G.chart.beats : [];
    const firstBeat = beats.find(b => b >= from - 0.01) != null ? beats.find(b => b >= from - 0.01) : from;
    const bl = beats.length > 1 ? beats[1] - beats[0] : 0.5;
    G.count = [3, 2, 1].map((n, k) => ({ n, t: firstBeat - (3 - k) * bl }));
    const clickTimes = beats.filter(b => b >= startAt && (G.morthane && CFG.click ? true : b < firstBeat));
    for (const [k, t] of [[0, firstBeat - 4 * bl], [1, firstBeat - 3 * bl], [2, firstBeat - 2 * bl], [3, firstBeat - bl]]) if (t >= startAt - 0.01 && !clickTimes.some(c => Math.abs(c - t) < 0.01)) clickTimes.push(t);
    for (const t of clickTimes) {
      const at = G.t0 + t / G.rate; if (at < ctx.currentTime) continue;
      const acc = G.morthane ? Math.round((t / (60 / G.bpm))) % (G.bpb || 4) === 0 : false;
      const b = (typeof clickBuf !== 'undefined' && clickBuf) ? (acc ? clickBuf.acc : clickBuf.norm) : null;
      if (b) { const src = ctx.createBufferSource(); src.buffer = b; const gn = ctx.createGain(); gn.gain.value = 0.8; src.connect(gn).connect(out); src.start(at); G.sources.push(src); }
      else { const o = ctx.createOscillator(), gn = ctx.createGain(); o.frequency.value = acc ? 1600 : 1100; gn.gain.setValueAtTime(0.25, at); gn.gain.exponentialRampToValueAtTime(0.001, at + 0.05); o.connect(gn).connect(out); o.start(at); o.stop(at + 0.06); G.sources.push(o); }
    }
  }
  function stopAudio() { if (!G) return; for (const s of G.sources) { try { s.stop(); } catch (e) {} } G.sources = []; if (G.out) { try { G.out.disconnect(); } catch (e) {} } }

  function sectAt(t) { let n = 'SONG'; for (const s of G.chart.sections) if (s.t <= t + 0.01) n = s.name; return n; }
  function stat(t) { const k = sectAt(t); return G.bySect[k] || (G.bySect[k] = { name: k, t: (G.chart.sections.find(s => s.name === k) || { t: 0 }).t, notes: 0, hits: 0, err: 0 }); }

  function hit(lane, ago) {
    padFlash[lane] = 1;
    if (learn == null && !Q('dh-menu').hidden) drawPads();
    if (!G || G.paused || Q('dh-hud').hidden) return;
    const t = heard() - (ago || 0) * G.rate, win = WIN * G.rate;
    let best = null;
    for (const n of G.notes) { if (n.st || n.lane !== lane) continue; const d = Math.abs(n.t - t); if (d <= win && (!best || d < Math.abs(best.t - t))) best = n; if (n.t > t + win) break; }
    if (!best) { G.over++; G.flashBad = 1; return; }
    best.st = 1; const err = (t - best.t) / G.rate;       // + = late, in real seconds
    G.hits++; if (Math.abs(err) <= GREAT) G.great++;
    G.combo++; G.maxCombo = Math.max(G.maxCombo, G.combo);
    const mult = Math.min(4, 1 + Math.floor(G.combo / 10));
    G.score += (Math.abs(err) <= GREAT ? 60 : 40) * mult;
    G.errs.push(err); const st = stat(best.t); st.hits++; st.err += err;
    G.lastErr = err; G.lastJudge = performance.now();
    G.particles.push({ lane, t: performance.now(), cym: best.cym });
  }

  /* ---------- drawing ---------- */
  function size() { const d = Math.min(2, devicePixelRatio || 1); cv.width = Math.round(innerWidth * d); cv.height = Math.round(innerHeight * d); }
  function frame() {
    raf = requestAnimationFrame(frame);
    for (let i = 0; i < 5; i++) padFlash[i] *= 0.88;
    const W = cv.width, H = cv.height; g.clearRect(0, 0, W, H);
    if (!G) return;
    const h = G.paused ? G.pauseAt : heard(), rate = G.rate;
    // misses and section counts
    if (!G.paused) for (const n of G.notes) {
      if (n.st === 0 && n.t < h - WIN * rate) { n.st = 2; G.misses++; G.combo = 0; stat(n.t); }
      if (n.st !== 3 && !n.counted && n.t < h - WIN * rate) { n.counted = true; stat(n.t).notes++; }
      if (n.t > h) break;
    }
    // highway geometry (perspective)
    const cx = W / 2, sy = H * 0.84, hy = H * 0.1, K = 3.2, laneW = Math.min(W * 0.11, H * 0.13, 170 * (W / innerWidth));
    const look = (1.6 / (CFG.ns || 1)) * rate;              // song seconds shown ahead (faster note speed = less)
    const proj = dt => { const z = Math.max(-0.12, dt / look); const dep = 1 + z * K, s = 1 / dep, n = (s - 1 / (1 + K)) / (1 - 1 / (1 + K)); return { y: hy + (sy - hy) * n, s }; };
    const xOf = (lane, s) => cx + (lane - 2.5) * laneW * s;
    // the road
    const far = proj(look), near = proj(-0.12 * look);
    g.beginPath(); g.moveTo(xOf(0.5, far.s), far.y); g.lineTo(xOf(4.5, far.s), far.y); g.lineTo(xOf(4.5, near.s), near.y); g.lineTo(xOf(0.5, near.s), near.y); g.closePath();
    const road = g.createLinearGradient(0, far.y, 0, near.y); road.addColorStop(0, 'rgba(14,18,10,0.2)'); road.addColorStop(1, 'rgba(14,18,10,0.95)'); g.fillStyle = road; g.fill();
    for (let l = 1; l <= 4; l++) { const fl = padFlash[l]; if (fl > 0.05) { g.beginPath(); g.moveTo(xOf(l - 0.5, far.s), far.y); g.lineTo(xOf(l + 0.5, far.s), far.y); g.lineTo(xOf(l + 0.5, near.s), near.y); g.lineTo(xOf(l - 0.5, near.s), near.y); g.closePath();
      const lg = g.createLinearGradient(0, far.y, 0, sy); lg.addColorStop(0, 'rgba(0,0,0,0)'); lg.addColorStop(1, LANES[l].col + Math.round(fl * 70).toString(16).padStart(2, '0')); g.fillStyle = lg; g.fill(); } }
    g.strokeStyle = 'rgba(166,226,46,0.25)'; g.lineWidth = 1.5;
    for (let l = 0.5; l <= 4.5; l++) { g.beginPath(); g.moveTo(xOf(l, far.s), far.y); g.lineTo(xOf(l, near.s), near.y); g.stroke(); }
    // beat lines
    for (const b of G.chart.beats) { const dt = b - h; if (dt < -0.12 * look || dt > look) continue; const p = proj(dt);
      g.strokeStyle = 'rgba(166,226,46,' + (0.12 + 0.2 * p.s) + ')'; g.lineWidth = 1 + p.s; g.beginPath(); g.moveTo(xOf(0.5, p.s), p.y); g.lineTo(xOf(4.5, p.s), p.y); g.stroke(); }
    // strike line and pads
    g.strokeStyle = '#e8ede0'; g.lineWidth = 3; g.beginPath(); g.moveTo(xOf(0.5, 1), sy); g.lineTo(xOf(4.5, 1), sy); g.stroke();
    if (padFlash[0] > 0.05) { g.fillStyle = 'rgba(255,154,46,' + (0.5 * padFlash[0]) + ')'; g.fillRect(xOf(0.5, 1), sy - 8, laneW * 4, 16); }
    for (let l = 1; l <= 4; l++) { const x = xOf(l, 1), r = laneW * 0.36;
      g.lineWidth = 4; g.strokeStyle = LANES[l].col; g.fillStyle = LANES[l].dark; g.beginPath(); g.ellipse(x, sy, r, r * 0.42, 0, 0, 6.283); g.fill(); g.stroke();
      if (padFlash[l] > 0.05) { g.fillStyle = LANES[l].col + Math.round(padFlash[l] * 200).toString(16).padStart(2, '0'); g.beginPath(); g.ellipse(x, sy, r, r * 0.42, 0, 0, 6.283); g.fill(); } }
    // gems (far ones first)
    const vis = [];
    for (const n of G.notes) { if (n.st === 1 || n.st === 3) continue; const dt = n.t - h; if (dt > look) break; if (dt < -0.12 * look) continue; vis.push(n); }
    for (let i = vis.length - 1; i >= 0; i--) {
      const n = vis[i], p = proj(n.t - h), miss = n.st === 2, a = miss ? 0.35 : 1;
      g.globalAlpha = a;
      if (n.lane === 0) { const x0 = xOf(0.6, p.s), x1 = xOf(4.4, p.s), th = Math.max(3, laneW * 0.09 * p.s);
        g.fillStyle = LANES[0].col; g.fillRect(x0, p.y - th / 2, x1 - x0, th); g.fillStyle = '#fff3'; g.fillRect(x0, p.y - th / 2, x1 - x0, th * 0.35); }
      else { const x = xOf(n.lane, p.s), w = laneW * 0.7 * p.s, hh = w * 0.38, L = LANES[n.lane];
        if (n.cym) { g.fillStyle = L.col; g.beginPath(); g.ellipse(x, p.y, w * 0.55, hh * 0.75, 0, 0, 6.283); g.fill(); g.fillStyle = '#ffffffaa'; g.beginPath(); g.ellipse(x, p.y - hh * 0.12, w * 0.18, hh * 0.22, 0, 0, 6.283); g.fill(); }
        else { const rr = hh * 0.45; g.fillStyle = L.dark; g.strokeStyle = L.col; g.lineWidth = Math.max(2, 4 * p.s);
          g.beginPath(); g.roundRect ? g.roundRect(x - w / 2, p.y - hh / 2, w, hh, rr) : g.rect(x - w / 2, p.y - hh / 2, w, hh); g.fill(); g.stroke();
          g.fillStyle = L.col; g.fillRect(x - w * 0.3, p.y - hh * 0.12, w * 0.6, hh * 0.24); }
      }
      g.globalAlpha = 1;
    }
    // hit sparks
    const now = performance.now(); G.particles = G.particles.filter(pt => now - pt.t < 350);
    for (const pt of G.particles) { const k = (now - pt.t) / 350, x = pt.lane ? xOf(pt.lane, 1) : cx, r = laneW * (0.4 + k * 0.8);
      g.strokeStyle = (LANES[pt.lane].col) + Math.round((1 - k) * 255).toString(16).padStart(2, '0'); g.lineWidth = 4 * (1 - k) + 1;
      g.beginPath(); g.ellipse(x, sy, pt.lane ? r : laneW * 2.2 * (0.5 + k), (pt.lane ? r : laneW * 0.6) * 0.42, 0, 0, 6.283); g.stroke(); }
    if (G.flashBad > 0.05) { g.fillStyle = 'rgba(255,77,61,' + (0.12 * G.flashBad) + ')'; g.fillRect(0, 0, W, H); G.flashBad *= 0.85; }
    hud(h);
    if (!G.paused && h > G.end) finish();
  }
  function hud(h) {
    const total = G.notes.filter(n => n.st !== 3).length, judged = G.notes.filter(n => n.st === 1 || n.st === 2).length;
    Q('dh-score').textContent = G.score.toLocaleString();
    Q('dh-acc').textContent = judged ? Math.round(100 * G.hits / judged) + '% · ' + G.hits + '/' + total : total + ' notes';
    Q('dh-combo').textContent = G.combo || ''; Q('dh-mult').textContent = G.combo >= 10 ? '×' + Math.min(4, 1 + Math.floor(G.combo / 10)) : '';
    Q('dh-sect').textContent = h > 0 ? sectAt(h) : '';
    Q('dh-prog').style.width = Math.max(0, Math.min(100, 100 * h / G.end)) + '%';
    const c = G.count && G.count.find(k => h >= k.t && h < k.t + (G.count[1] ? G.count[1].t - G.count[0].t : 0.5));
    Q('dh-count').textContent = c ? c.n : '';
    const tm = Q('dh-timing');
    if (performance.now() - G.lastJudge < 700 && G.lastErr != null) {
      const ms = Math.round(G.lastErr * 1000), great = Math.abs(G.lastErr) <= GREAT;
      tm.textContent = great ? 'GREAT' + (Math.abs(ms) > 8 ? ' · ' + Math.abs(ms) + ' MS ' + (ms > 0 ? 'LATE' : 'EARLY') : '') : Math.abs(ms) + ' MS ' + (ms > 0 ? 'LATE' : 'EARLY');
      tm.style.color = great ? '#a6e22e' : ms > 0 ? '#3db8ff' : '#ffd23d'; tm.classList.add('show');
    } else tm.classList.remove('show');
  }

  /* ---------- pause / results ---------- */
  function pause() {
    if (!G || G.paused) return; G.pauseAt = heard(); G.paused = true; stopAudio();
    Q('dh-parts-pick').innerHTML = G.chart.sections.map((s, i) => '<button data-sec="' + i + '">' + esc(s.name) + '</button>').join('') || '<span class="dh-note">This song has no parts marked.</span>';
    Q('dh-pause').hidden = false;
  }
  function resume(from) { Q('dh-pause').hidden = true; if (!G) return; const at = from != null ? from : Math.max(0, G.pauseAt - 1);
    for (const n of G.notes) { if (n.t >= at - 0.05 && n.st !== 1 && n.st !== 2) n.st = 0; else if (n.t < at - 0.05 && n.st === 0) n.st = 3; }
    G.paused = false; play(at); }
  Q('dh-resume').addEventListener('click', () => resume());
  Q('dh-restart').addEventListener('click', () => { Q('dh-pause').hidden = true; const o = G; stopAudio(); G = null; o.again(); });
  Q('dh-quit').addEventListener('click', () => { Q('dh-pause').hidden = true; toMenu(); });
  Q('dh-parts-pick').addEventListener('click', e => { const b = e.target.closest('[data-sec]'); if (!b) return; const s = G.chart.sections[+b.dataset.sec]; Q('dh-pause').hidden = true; const o = G; stopAudio(); G = null; begin(o, s.t); });

  function finish() {
    stopAudio(); const o = G; G.paused = true; G.pauseAt = G.end;
    const judged = o.notes.filter(n => n.st === 1 || n.st === 2).length, acc = judged ? Math.round(100 * o.hits / judged) : 0;
    const avg = o.errs.length ? o.errs.reduce((a, b) => a + b, 0) / o.errs.length * 1000 : 0;
    Q('dh-r-title').textContent = o.title + (o.rate < 1 ? ' · ' + Math.round(o.rate * 100) + '%' : '');
    Q('dh-r-big').innerHTML = [[acc + '%', 'HIT'], [o.score.toLocaleString(), 'SCORE'], [o.maxCombo, 'BEST COMBO'], [(Math.abs(avg) < 3 ? 'SPOT ON' : Math.round(Math.abs(avg)) + ' ms ' + (avg > 0 ? 'late' : 'early')), 'ON AVERAGE']]
      .map(([b, s]) => '<div><b>' + b + '</b><small>' + s + '</small></div>').join('');
    const rows = Object.values(o.bySect).filter(s => s.notes).sort((a, b) => a.t - b.t);
    Q('dh-r-parts').innerHTML = rows.map(s => { const p = Math.round(100 * s.hits / s.notes), e = s.hits ? Math.round(s.err / s.hits * 1000) : 0;
      return '<div><b>' + esc(s.name) + '</b><span class="' + (p >= 90 ? 'good' : p >= 70 ? 'ok' : 'bad') + '">' + p + '%</span><span>' + (s.hits ? (Math.abs(e) < 6 ? 'spot on' : Math.abs(e) + ' ms ' + (e > 0 ? 'late' : 'early')) : '—') + '</span></div>'; }).join('') || '<span class="dh-note">No parts marked in this song.</span>';
    Q('dh-results').hidden = false; G.done = true;
  }
  Q('dh-again').addEventListener('click', () => { Q('dh-results').hidden = true; const o = G; G = null; o.again(); });
  Q('dh-back').addEventListener('click', () => { Q('dh-results').hidden = true; toMenu(); });

  function toMenu() { stopAudio(); G = null; Q('dh-hud').hidden = true; Q('dh-menu').hidden = false; Q('dh-pause').hidden = true; Q('dh-results').hidden = true; loadLists(); }

  /* ---------- settings ---------- */
  function drawSettings() {
    Q('dh-speed').value = CFG.speed; Q('dh-speed-v').textContent = Math.round(CFG.speed * 100) + '%';
    Q('dh-look').value = CFG.ns || 1; Q('dh-look-v').textContent = (CFG.ns || 1).toFixed(1) + '×';
    Q('dh-off').value = CFG.offset; Q('dh-off-v').textContent = (CFG.offset > 0 ? '+' : '') + CFG.offset + ' ms';
    Q('dh-drums').textContent = CFG.drumsAudio ? 'ON' : 'OFF'; Q('dh-click').textContent = CFG.click ? 'ON' : 'OFF';
  }
  Q('dh-speed').addEventListener('input', e => { CFG.speed = +e.target.value; saveCfg(); drawSettings(); });
  Q('dh-look').addEventListener('input', e => { CFG.ns = +e.target.value; saveCfg(); drawSettings(); });
  Q('dh-off').addEventListener('input', e => { CFG.offset = +e.target.value; saveCfg(); drawSettings(); });
  Q('dh-drums').addEventListener('click', () => { CFG.drumsAudio = !CFG.drumsAudio; saveCfg(); drawSettings(); });
  Q('dh-click').addEventListener('click', () => { CFG.click = !CFG.click; saveCfg(); drawSettings(); });

  /* ---------- open / close, keys ---------- */
  const told = () => { try { if (typeof post === 'function') post(true); } catch (e) {} };   // the Stream Deck key lights up / goes dark
  function open() { root.hidden = false; document.body.classList.add('dh-open'); size(); startMidi(); drawSettings(); drawPads(); toMenu(); told(); fromFolder(); }
  // zips in Drum Hero's own "Add songs here" folder are added (only that folder is looked at)
  async function fromFolder() {
    try { const r = await (await fetch('/charts/scan', { method: 'POST' })).json();
      if (r.added && r.added.length) { toast('Added: ' + r.added.join(', ')); loadLists(); }
      if (r.failed && r.failed.length) alert('Could not add:\n' + r.failed.join('\n')); } catch (e) {}
  }
  function close() { stopAudio(); G = null; cancelAnimationFrame(raf); root.hidden = true; document.body.classList.remove('dh-open'); told(); }
  Q('dh-close').addEventListener('click', close);
  addEventListener('resize', () => { if (!root.hidden) size(); });
  addEventListener('keydown', e => {
    if (root.hidden) return;
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range') return;
    e.stopPropagation();
    if (e.code === 'Escape') { e.preventDefault(); if (G && !G.paused) pause(); else if (G && !Q('dh-pause').hidden) resume(); else if (!G) close(); return; }
    if (e.repeat) return;
    if (KEYS[e.code] != null) { e.preventDefault(); hit(KEYS[e.code], 0); }
  }, true);
  window.DRUMHERO = { open, close, isOpen: () => !root.hidden, parseMidi, chartFromMid, chartFromText, chartFromSong, _state: () => G, _heard: () => (G ? heard() : 0), _hit: hit };
})();
