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
    if (!tr) { const has = m.tracks.map(t => t.name.trim()).filter(n => /^PART /i.test(n)).map(n => n.replace(/^PART /i, '').toLowerCase());
      throw new Error('this chart has no drums' + (has.length ? ', only ' + has.join(', ') : '') + '. Look for a version of the song with a drum icon.'); }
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
    if (!part) { const has = [['Single', 'guitar'], ['DoubleBass', 'bass'], ['DoubleRhythm', 'rhythm guitar'], ['Keyboard', 'keys'], ['GHLGuitar', 'guitar']].filter(([k]) => Object.keys(sec).some(x => x.endsWith(k))).map(x => x[1]);
      throw new Error('this chart has no drums' + (has.length ? ', only ' + [...new Set(has)].join(' and ') : '') + '. Look for a version of the song with a drum icon.'); }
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
#dh-touch[hidden]{display:none!important}
#dh-touch{position:absolute;left:0;right:0;bottom:0;z-index:5;padding:6px;display:flex;flex-direction:column;gap:6px}
#dh-touch .tp4{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
#dh-touch button{height:64px;border:1px dashed color-mix(in srgb,var(--c) 45%,transparent);background:color-mix(in srgb,var(--c) 5%,transparent);color:color-mix(in srgb,var(--c) 70%,transparent);display:flex;align-items:flex-end;justify-content:center;padding-bottom:3px;font-size:10px!important;font:700 12px var(--mono,monospace);letter-spacing:.1em;touch-action:none;-webkit-user-select:none;user-select:none}
#dh-touch button.on{background:color-mix(in srgb,var(--c) 55%,transparent);color:#000}
#dh-touch .tk{height:44px}
@media (max-width:900px),(max-height:520px){#dhpop .dh-box.rd,#dhpop .dh-box.lg,#dhpop .dh-box.st{display:none!important}#dhpop .dh-box{transform:scale(.85);transform-origin:top left}}
#dhpop{position:fixed;inset:0;z-index:70;background:radial-gradient(ellipse at 50% 40%,rgba(10,16,6,.78),rgba(2,3,1,.94) 70%);font-family:var(--mono,monospace);color:#cfe8a8;overflow:hidden;overflow:clip}
#dhpop[hidden]{display:none}
body.dh-open main,body.dh-open header,body.dh-open #syncbar,body.dh-open .toast:not(.show){visibility:hidden}
#dh-cv{position:absolute;inset:0;width:100%;height:100%}
/* the CRT: scanlines, grain, flicker, vignette */
#dh-crt{position:absolute;inset:0;pointer-events:none;z-index:5;
  background:repeating-linear-gradient(0deg,rgba(0,0,0,.22) 0 1px,transparent 1px 3px);mix-blend-mode:multiply;animation:dhflick 6s infinite}
#dh-grain{position:absolute;inset:-50%;pointer-events:none;z-index:5;opacity:.07;animation:dhgrain .6s steps(4) infinite}
#dh-vig{position:absolute;inset:0;pointer-events:none;z-index:5;background:radial-gradient(ellipse at center,transparent 55%,rgba(0,0,0,.7) 100%);box-shadow:inset 0 0 120px rgba(166,226,46,.06)}
@keyframes dhflick{0%,100%{opacity:1}47%{opacity:1}48%{opacity:.82}49%{opacity:1}82%{opacity:.93}83%{opacity:1}}
@keyframes dhgrain{0%{transform:translate(0,0)}25%{transform:translate(-7%,4%)}50%{transform:translate(5%,-6%)}75%{transform:translate(-3%,8%)}100%{transform:translate(0,0)}}
.dh-glow{text-shadow:0 0 6px rgba(166,226,46,.55),1px 0 0 rgba(255,77,61,.35),-1px 0 0 rgba(62,230,230,.3)}
/* terminal boxes with bracket corners */
.dh-box{position:absolute;border:1px solid rgba(166,226,46,.28);background:rgba(4,7,2,.62);padding:10px 12px;font-size:12px;letter-spacing:.06em}
.dh-box::before,.dh-box::after{content:'';position:absolute;width:10px;height:10px;border:2px solid #a6e22e}
.dh-box::before{left:-2px;top:-2px;border-right:0;border-bottom:0} .dh-box::after{right:-2px;bottom:-2px;border-left:0;border-top:0}
.dh-box .lbl{color:#6f8a4a;font-size:10px;letter-spacing:.22em;display:block;margin-bottom:6px}
#dh-hud{position:absolute;inset:0;pointer-events:none;z-index:4}
#dh-hud .id{left:22px;top:18px;width:300px}
#dh-hud .id b{display:block;font-size:17px;color:#e8ffc8;letter-spacing:.06em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#dh-hud .id small{color:#8fae62}
#dh-hud .sc{right:22px;top:18px;width:290px;text-align:right}
#dh-hud .sc .score{display:block;font:800 32px var(--mono,monospace);color:#e8ffc8;letter-spacing:.04em}
#dh-hud .sc .acc{color:#a6e22e;white-space:pre}
#dh-hud .rd{left:22px;top:150px;width:250px;padding:10px}
#dh-radar{width:226px;height:226px;display:block}
#dh-hud .lg{right:22px;top:150px;width:290px;height:300px;overflow:hidden}
#dh-log{font-size:11.5px;line-height:1.55;white-space:pre;color:#a6e22e}
#dh-log .m{color:#ff6a5a} #dh-log .s{color:#e8ffc8} #dh-log .d{color:#5d7640} #dh-log .y{color:#ffd23d}
#dh-hud .st{left:22px;bottom:22px;width:250px}
#dh-rad{width:226px;height:125px;display:block}
#dh-hud .radv{font-size:12px;letter-spacing:.2em;color:#a6e22e;text-align:center;margin-top:-4px}
#dh-hud .flash{position:absolute;left:50%;top:28%;transform:translateX(-50%);font:800 30px var(--mono,monospace);letter-spacing:.18em;color:#e8ffc8;white-space:nowrap;
  text-shadow:0 0 18px #a6e22e,3px 0 #ff4d3d88,-3px 0 #3ee6e688;opacity:0;transition:opacity .3s;background:rgba(4,7,2,.55);padding:6px 18px;border:1px solid rgba(166,226,46,.4)}
#dh-hud .flash.show{opacity:1}
#dhpop.poweron #dh-cv,#dhpop.poweron #dh-hud{animation:dhpowon .7s ease-out}
@keyframes dhpowon{0%{transform:scale(1,.004);filter:brightness(6)}40%{transform:scale(1,.004);filter:brightness(4)}70%{transform:scale(1,1.04);filter:brightness(1.6)}100%{transform:scale(1,1);filter:none}}
#dhpop.poweroff #dh-cv,#dhpop.poweroff #dh-hud{animation:dhpowoff .6s ease-in forwards}
@keyframes dhpowoff{0%{transform:scale(1,1)}50%{transform:scale(1,.004);filter:brightness(5)}100%{transform:scale(0,.004);filter:brightness(8)}}
#dhpop.overdrive #dh-vig{box-shadow:inset 0 0 160px rgba(255,210,61,.18);animation:dhod 0.5s infinite alternate}
@keyframes dhod{from{opacity:.7}to{opacity:1}}
#dhpop.overdrive .dh-box{border-color:rgba(255,210,61,.6)}
#dh-hud .st .sect{font-size:18px;color:#e8ffc8;letter-spacing:.14em}
#dh-hud .cb{right:22px;bottom:22px;width:290px;text-align:right}
#dh-hud .cb b{font:800 40px var(--mono,monospace);color:#a6e22e} #dh-hud .cb .mult{font:800 22px var(--mono,monospace);color:#ffd23d;margin-right:10px}
#dh-hud .timing{position:absolute;left:50%;top:15%;transform:translateX(-50%);font:800 20px var(--mono,monospace);letter-spacing:.2em;opacity:0;transition:opacity .2s;white-space:nowrap}
#dh-hud .timing.show{opacity:1}
#dh-hud .count{position:absolute;left:50%;top:36%;transform:translate(-50%,-50%);font:800 130px var(--mono,monospace);color:#a6e22e;text-shadow:0 0 30px #a6e22e99,3px 0 #ff4d3d66,-3px 0 #3ee6e666}
#dh-hud .armed{position:absolute;left:50%;top:50%;transform:translateX(-50%);font-size:13px;letter-spacing:.4em;color:#a6e22e}
#dh-hud .prog{position:absolute;left:0;right:0;top:0;height:3px;background:rgba(166,226,46,.15)} #dh-hud .prog i{display:block;height:100%;background:#a6e22e;width:0;box-shadow:0 0 10px #a6e22e}
#dh-hud .esc{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);color:#5d7640;font-size:10px;letter-spacing:.3em}
#dhpop.shake{animation:dhshake .25s}
@keyframes dhshake{25%{transform:translate(3px,-2px)}50%{transform:translate(-3px,2px)}75%{transform:translate(2px,1px)}}
@media (max-width:1100px){#dh-hud .rd,#dh-hud .lg{display:none}}
/* the menus: a terminal */
.dh-panel{position:absolute;z-index:6;left:50%;top:50%;transform:translate(-50%,-50%);width:min(900px,calc(100% - 32px));max-height:calc(100% - 40px);overflow:auto;
  background:rgba(4,7,2,.93);border:1px solid rgba(166,226,46,.45);padding:22px 26px;display:grid;gap:14px;box-shadow:0 0 0 1px #000,0 0 40px rgba(166,226,46,.12),0 30px 80px #000c}
.dh-panel::before,.dh-panel::after{content:'';position:absolute;width:18px;height:18px;border:2px solid #a6e22e}
.dh-panel::before{left:-2px;top:-2px;border-right:0;border-bottom:0} .dh-panel::after{right:-2px;bottom:-2px;border-left:0;border-top:0}
.dh-panel[hidden]{display:none}
.dh-panel h1{margin:0;font:800 24px var(--mono,monospace);letter-spacing:.08em;color:#e8ffc8} .dh-panel h1 b{color:#a6e22e}
.dh-panel h1 .cur{display:inline-block;width:.6em;height:1em;background:#a6e22e;vertical-align:-2px;margin-left:6px;animation:blink 1s steps(1) infinite}
.dh-panel .boot{font-size:11px;color:#6f8a4a;line-height:1.6;white-space:pre}
.dh-panel h2{margin:4px 0 0;font-size:11px;letter-spacing:.3em;color:#8fae62;font-weight:700} .dh-panel h2::before{content:'// '}
.dh-panel .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.dh-panel button{background:transparent;border:1px solid rgba(166,226,46,.4);color:#cfe8a8;padding:8px 14px;font:700 12px var(--mono,monospace);letter-spacing:.12em;cursor:pointer;border-radius:0}
.dh-panel button:hover{background:#a6e22e;color:#061000;border-color:#a6e22e}
.dh-panel button.go{background:#a6e22e;color:#061000;border-color:#a6e22e} .dh-panel button.go:hover{background:#e8ffc8}
.dh-panel button:disabled{opacity:.35;cursor:default} .dh-panel button:disabled:hover{background:transparent;color:#cfe8a8}
.dh-list{display:grid;gap:2px}
.dh-song{display:grid!important;grid-template-columns:1fr auto;gap:12px;align-items:center;text-align:left;padding:8px 12px!important;border-color:transparent!important;border-left:2px solid rgba(166,226,46,.25)!important}
.dh-song b{font-size:13px;letter-spacing:.05em} .dh-song b::before{content:'> ';color:#6f8a4a} .dh-song:hover b::before{color:#061000}
.dh-song small{color:#8fae62;font-weight:400;letter-spacing:.04em} .dh-song:hover small{color:#061000}
.dh-song.off{opacity:.4}
.dh-set{display:grid;grid-template-columns:160px 1fr auto;gap:10px 14px;align-items:center;font-size:12px}
.dh-set input[type=range]{width:100%;accent-color:#a6e22e}
.dh-note{color:#7f9a5a;font-size:11.5px;line-height:1.55}
.calbig{font:800 90px var(--mono,monospace);color:#a6e22e;text-align:center;text-shadow:0 0 24px #a6e22e88;padding:10px 0}
.dh-tips{display:grid;gap:4px;font-size:12.5px;white-space:pre-wrap} .dh-tips div{padding:6px 10px;border-left:2px solid #a6e22e;background:rgba(166,226,46,.05)}
.dh-tips .t{color:#8fae62;font-size:11px}
#dh-hud .tempo{position:absolute;left:50%;bottom:58px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;padding:4px 8px;border:1px solid rgba(166,226,46,.25);background:rgba(4,8,3,.75);font:11px var(--mono,monospace);letter-spacing:.12em;color:#a6e22e;z-index:6;pointer-events:auto}
#dh-hud .tempo .lbl{opacity:.6;font-size:10px}
#dh-hud .tempo button{width:26px;height:22px;border:1px solid rgba(166,226,46,.4);background:transparent;color:#a6e22e;font:700 13px var(--mono,monospace);cursor:pointer;padding:0}
#dh-hud .tempo button:hover{background:rgba(166,226,46,.15)}
#dh-hud .tempo input{width:150px;accent-color:#a6e22e}
#dh-hud .tempo b{min-width:42px;text-align:right}
#dh-hud .tempo.off1 b{color:#ffd23d;text-shadow:0 0 8px #ffd23d88}
body.android #dh-hud .tempo{bottom:auto;top:62px}
#dh-hud .loop{position:absolute;left:50%;top:9%;transform:translateX(-50%);font-size:13px;letter-spacing:.2em;color:#ffd23d;white-space:nowrap;text-shadow:0 0 10px #ffd23d88}
.dh-pads{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}
.dh-pads button{display:grid;gap:5px;padding:10px 6px!important;font-size:10px!important}
.dh-pads button i{display:block;height:5px}
.dh-pads button.learn{border-color:#ffd23d!important;color:#ffd23d!important;animation:sbpulse 1s infinite}
.dh-rank{display:flex;gap:22px;align-items:center}
.dh-rank .stamp{font:900 96px var(--mono,monospace);line-height:1;color:#a6e22e;border:4px solid #a6e22e;padding:4px 22px;transform:rotate(-6deg);text-shadow:0 0 20px #a6e22e88}
.dh-rank .stamp.bad{color:#ff6a5a;border-color:#ff6a5a;text-shadow:0 0 20px #ff4d3d88}
.dh-res{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;flex:1}
.dh-res div{border:1px solid rgba(166,226,46,.25);padding:10px 12px;display:grid;gap:2px}
.dh-res b{font:800 22px var(--mono,monospace);color:#e8ffc8} .dh-res small{color:#8fae62;font-size:10px;letter-spacing:.2em}
.dh-parts{display:grid;gap:3px;font-size:12px;white-space:pre}
.dh-parts div{display:grid;grid-template-columns:160px 1fr 70px 140px;gap:10px;padding:5px 10px;background:rgba(166,226,46,.04)}
.dh-parts .bad{color:#ff6a5a} .dh-parts .ok{color:#ffd23d} .dh-parts .good{color:#a6e22e}
#dh-drop{position:absolute;inset:0;z-index:7;border:3px dashed #a6e22e;background:rgba(166,226,46,.08);display:grid;place-items:center;font:800 26px var(--mono,monospace);letter-spacing:.2em;color:#a6e22e;pointer-events:none}
#dh-drop[hidden]{display:none}`;
  const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
  const root = document.createElement('div'); root.id = 'dhpop'; root.hidden = true;
  root.innerHTML = `
<canvas id="dh-cv"></canvas>
<div id="dh-touch" hidden><div class="tp4"><button data-l="1" style="--c:#ff4d3d">SNARE</button><button data-l="2" style="--c:#ffd23d">HAT</button><button data-l="3" style="--c:#3d9bff">RIDE</button><button data-l="4" style="--c:#4dff6a">CRASH</button></div><button data-l="0" class="tk" style="--c:#ff9a1f">KICK</button></div>
<div id="dh-hud" hidden>
  <div class="prog"><i id="dh-prog"></i></div>
  <div class="dh-box id"><span class="lbl">MORTHANE://DRUM_HERO</span><b id="dh-title" class="dh-glow"></b><small id="dh-sub"></small></div>
  <div class="dh-box sc"><span class="lbl">SCORE</span><span class="score dh-glow" id="dh-score">0</span><span class="acc" id="dh-acc"></span></div>
  <div class="dh-box rd"><span class="lbl">PROXIMITY SCAN</span><canvas id="dh-radar" width="452" height="452"></canvas></div>
  <div class="dh-box lg"><span class="lbl">COMBAT LOG</span><div id="dh-log"></div></div>
  <div class="dh-box st"><span class="lbl">RAD METER</span><canvas id="dh-rad" width="452" height="250"></canvas><div class="radv" id="dh-radv">0 RADS</div><span class="lbl" style="margin-top:8px">SECTOR</span><span class="sect dh-glow" id="dh-sect">—</span></div>
  <div class="flash" id="dh-flash"></div>
  <div class="dh-box cb"><span class="lbl">STREAK</span><span class="mult" id="dh-mult"></span><b id="dh-combo" class="dh-glow">0</b></div>
  <div class="timing" id="dh-timing"></div><div class="loop" id="dh-loop"></div>
  <div class="tempo" id="dh-tempo"><span class="lbl">TEMPO</span><button id="dh-tempo-m" title="Slower ( - )">−</button><input type="range" id="dh-tempo-r" min="0.5" max="1.5" step="0.05" list="dh-tempo-ticks"><button id="dh-tempo-p" title="Faster ( + )">+</button><b id="dh-tempo-v">100%</b><button id="dh-tempo-0" title="Back to 100%">1×</button></div>
  <datalist id="dh-tempo-ticks"><option value="1"></option></datalist>
  <div class="count" id="dh-count"></div><div class="armed" id="dh-armed"></div>
  <div class="esc">[ESC] PAUSE</div>
</div>
<div class="dh-panel" id="dh-menu">
  <div class="row" style="justify-content:space-between"><h1>MORTHANE://DRUM_<b>HERO</b><span class="cur"></span></h1>
    <div class="row"><button id="dh-set-open">SETTINGS</button><button id="dh-close">[X]</button></div></div>
  <div class="boot" id="dh-boot"></div>
  <div class="dh-note" id="dh-midi">Looking for your drum module…</div>
  <h2>WARM-UPS</h2><div class="dh-list" id="dh-warm"></div>
  <h2>MORTHANE</h2><div class="dh-list" id="dh-mor"></div>
  <h2>OTHER SONGS</h2><div class="dh-list" id="dh-ch"></div>
  <div class="row"><button id="dh-zip">+ ADD SONG</button><span class="dh-note">a Clone Hero zip (or drop it on this window)</span></div>
</div>
<div class="dh-panel" id="dh-settings" hidden>
  <div class="row" style="justify-content:space-between"><h1>// SETTINGS<span class="cur"></span></h1><button class="go" id="dh-set-done">DONE</button></div>
  <div class="dh-set">
    <span>Speed</span><input type="range" id="dh-speed" min="0.5" max="1.5" step="0.05"><span id="dh-speed-v"></span>
    <span>Note speed</span><input type="range" id="dh-look" min="0.6" max="2.5" step="0.1"><span id="dh-look-v"></span>
    <span>Drums in the mix</span><span class="dh-note">On: play along with the recorded drums.</span><button id="dh-drums"></button>
    <span>Click (Morthane)</span><span class="dh-note">The metronome under the song.</span><button id="dh-click"></button>
    <span>Timing</span><span class="dh-note" id="dh-off-v"></span><button id="dh-cal-go">CALIBRATE</button>
  </div>
  <h2>PADS</h2>
  <div class="dh-note">Hit a pad: its lane lights up. Wrong lane? Click LEARN on the right lane, then hit the pad. Keyboard: SPACE kick · F snare · J yellow · K blue · L green.</div>
  <div class="dh-pads" id="dh-pads"></div>
  <div class="row"><button id="dh-resetmap">RESET PADS</button><span class="dh-note" id="dh-last"></span></div>
</div>
<div class="dh-panel" id="dh-cal" hidden>
  <h1>// CALIBRATION<span class="cur"></span></h1>
  <div class="dh-note">Hit any pad (or SPACE) exactly on every click. 16 clicks; the app measures the delay of your computer and drum module, so the timing it shows you is right.</div>
  <div class="calbig" id="dh-cal-n">READY</div>
  <div class="dh-note" id="dh-cal-r"></div>
  <div class="row"><button class="go" id="dh-cal-start">START</button><button id="dh-cal-back">BACK</button></div>
</div>
<div class="dh-panel" id="dh-pause" hidden>
  <h1>// SYSTEM PAUSED<span class="cur"></span></h1>
  <div class="row"><button class="go" id="dh-resume">RESUME</button><button id="dh-restart">RESTART</button><button id="dh-quit">BACK TO SONGS</button></div>
  <h2>PRACTICE A PART</h2>
  <div class="dh-note">The part loops. It starts slower and speeds up every time you play it clean (90%+); a rough pass slows it down a bit.</div>
  <div class="row" id="dh-parts-pick"></div>
</div>
<div class="dh-panel" id="dh-results" hidden>
  <h1>MISSION REPORT<span class="cur"></span></h1><div class="dh-note" id="dh-r-title"></div>
  <div class="dh-rank"><div class="stamp" id="dh-r-rank">A</div><div class="dh-res" id="dh-r-big"></div></div>
  <h2>PER PART</h2><div class="dh-parts" id="dh-r-parts"></div>
  <h2>WHAT TO WORK ON</h2><div class="dh-tips" id="dh-r-tips"></div>
  <div class="row"><button class="go" id="dh-again">PLAY AGAIN</button><button id="dh-back">BACK TO SONGS</button></div>
</div>
<div id="dh-crt"></div><div id="dh-grain"></div><div id="dh-vig"></div>
<div id="dh-drop" hidden>&gt; DROP THE SONG HERE_</div>
<input type="file" id="dh-zipin" accept=".zip" hidden><input type="file" id="dh-dirin" webkitdirectory hidden>`;
  document.body.appendChild(root);
  const Q = id => document.getElementById(id);
  const cv = Q('dh-cv'), g = cv.getContext('2d');

  /* ---------- MIDI (the drum module) ---------- */
  let midi = null, padFlash = [0, 0, 0, 0, 0], learn = null;
  const padFx = [null, null, null, null, null];        // per pad: { kind: perfect|good|miss|ghost, err, t } for the feedback on the pads
  function midiStatus() {
    const el = Q('dh-midi'); if (!el) return;
    if (!navigator.requestMIDIAccess) { el.textContent = 'MIDI is not available here: use the Morthane app on your computer (or the keyboard).'; return; }
    if (!midi) { el.textContent = 'Looking for your drum module…'; return; }
    const ins = [...midi.inputs.values()];
    el.innerHTML = ins.length ? '● Drum module: <b style="color:#a6e22e">' + ins.map(i => esc(i.name)).join(', ') + '</b> — hit a pad to check.'
      : (window.MORTHANE_ANDROID ? '○ No drum module found. Plug your TD-02 into the phone with a USB-C (OTG) adapter and switch it on. Or tap the pads on screen.' : '○ No drum module found. Plug your TD-02 into the computer with USB (and switch it on). The keyboard works too.');
    touchPads();
  }
  // on-screen pads for a phone/tablet without the drum module (they also play the phone's drum sounds)
  const TOUCH_NOTE = [36, 38, 42, 51, 49];
  function touchPads() {
    const coarse = !!window.MORTHANE_ANDROID, hasMod = midi && [...midi.inputs.values()].length;
    Q('dh-touch').hidden = !(coarse && !hasMod && !Q('dh-hud').hidden);
  }
  Q('dh-touch').addEventListener('pointerdown', e => {
    const b = e.target.closest('[data-l]'); if (!b) return; e.preventDefault();
    const l = +b.dataset.l; b.classList.add('on'); setTimeout(() => b.classList.remove('on'), 90);
    try { if (window.AndroidDeck && AndroidDeck.drumHit) AndroidDeck.drumHit(TOUCH_NOTE[l], 100); } catch (err) {}
    hit(l, 0);
  });
  setInterval(() => { if (!root.hidden) touchPads(); }, 400);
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
    const ready = MOR.map((m, i) => [m, i]).filter(([m]) => m.notes), waiting = MOR.length - ready.length;
    Q('dh-mor').innerHTML = ready.map(([m, i]) => '<button class="dh-song" data-mor="' + i + '"><b>' + esc(m.name) + '</b><small>' + m.bpm + ' BPM · ' + m.notes + ' notes</small></button>').join('')
      + (waiting ? '<span class="dh-note">' + waiting + ' song' + (waiting === 1 ? '' : 's') + ' waiting for drum notes (they come from REAPER once the producer\'s drum MIDI is in).</span>' : '')
      + (MOR.length ? '' : '<span class="dh-note">No Morthane songs on this computer yet.</span>');
    try { CH = (await (await fetch('/charts/list', { cache: 'no-store' })).json()).songs || []; } catch (e) { CH = []; }
    Q('dh-ch').innerHTML = CH.length ? CH.map((c, i) => '<div class="row" style="gap:6px"><button class="dh-song" style="flex:1" data-ch="' + i + '"><b>' + esc(c.name) + '</b><small>' + esc(c.artist || '') + (c.charter ? ' · chart by ' + esc(c.charter) : '') + '</small></button><button data-del="' + i + '" title="Remove this song">✕</button></div>').join('')
      : '<span class="dh-note">None yet.</span>';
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
    if (window.MORTHANE_ANDROID && window.AndroidDeck && AndroidDeck.chartPick) return AndroidDeck.chartPick();   // the phone's own file picker
    if (!window.MORTHANE_PICKZIPS) return Q('dh-zipin').click();          // in a browser: the browser's own file window
    const paths = await window.MORTHANE_PICKZIPS(); if (!paths.length) return;
    const added = [], failed = [];
    for (const p of paths) { toast('Adding ' + p.split(/[\\/]/).pop() + '…');
      const r = await (await fetch('/charts/import-path', { method: 'POST', body: JSON.stringify({ path: p }) })).json();
      if (r.ok) added.push(...r.added); else failed.push(p.split(/[\\/]/).pop() + ': ' + r.error); }
    if (added.length) toast('Added: ' + added.join(', ')); if (failed.length) alert('Could not add:\n' + failed.join('\n'));
    loadLists();
  });
  Q('dh-tempo-r').addEventListener('input', e => { Q('dh-tempo-v').textContent = Math.round(e.target.value * 100) + '%'; });
  Q('dh-tempo-r').addEventListener('change', e => setTempo(+e.target.value));          // applied on release: no stutter while dragging
  Q('dh-tempo-m').addEventListener('click', () => setTempo((G && !G.done ? G.rate : CFG.speed) - 0.05));
  Q('dh-tempo-p').addEventListener('click', () => setTempo((G && !G.done ? G.rate : CFG.speed) + 0.05));
  Q('dh-tempo-0').addEventListener('click', () => setTempo(1));
  Q('dh-tempo').addEventListener('pointerup', () => setTimeout(() => { document.activeElement && document.activeElement.blur(); root.scrollTop = 0; }, 0));
  window.__chartsChanged = (msg, bad) => { if (bad) alert(msg); else toast(msg); loadLists(); };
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

  function begin(o, from, loop) {
    try { if (typeof transport !== 'undefined' && playing) transport.stop(); } catch (e) {}
    if (ctx.state !== 'running') ctx.resume();
    const chart = o.chart; chart.notes.sort((a, b) => a.t - b.t);
    const end = Math.max(chart.notes[chart.notes.length - 1].t + 2.5, o.length || 0);
    G = Object.assign({}, o, { rate: loop ? loop.rate : CFG.speed, loop: loop || null, end, sources: [], notes: chart.notes.map(n => Object.assign({}, n, { st: 0 })), score: 0, combo: 0, maxCombo: 0, hits: 0, great: 0, misses: 0, over: 0,
      errs: [], bySect: {}, lastJudge: 0, from: from || 0, paused: false, particles: [], lastSect: null, hitLog: [] });
    logLines = []; Q('dh-log').innerHTML = ''; VIS.reset();
    root.classList.remove('poweron', 'overdrive'); void root.offsetWidth; root.classList.add('poweron');
    // notes before the start point don't count
    for (const n of G.notes) if (n.t < G.from - 0.05 || (loop && n.t >= loop.to - 0.02)) n.st = 3;
    play(G.from);
    Q('dh-hud').hidden = false; setTimeout(drawTempo, 0); Q('dh-title').textContent = o.title; Q('dh-sub').textContent = (o.sub || '') + (CFG.speed !== 1 ? ' · ' + Math.round(CFG.speed * 100) + '% TEMPO' : '');
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }
  /* tempo: 50% to 150%, changed live while playing (HUD slider, − / + keys, Stream Deck dial, settings) */
  const TMIN = 0.5, TMAX = 1.5;
  function setTempo(r) {
    r = Math.max(TMIN, Math.min(TMAX, Math.round(r * 100) / 100));
    CFG.speed = r; saveCfg(); drawSettings();
    if (G && !G.done) { if (G.loop) G.loop.rate = r;
      if (G.paused) G.rate = r; else if (G.rate !== r) { G.pauseAt = heard(); G.paused = true; stopAudio(); G.rate = r; resume(); } }
    drawTempo();
  }
  function drawTempo() { const r = G && !G.done ? G.rate : CFG.speed, el = Q('dh-tempo'); if (!el) return;
    Q('dh-tempo-r').value = r; Q('dh-tempo-v').textContent = Math.round(r * 100) + '%'; el.classList.toggle('off1', Math.abs(r - 1) > 0.001); }
  function play(from) {
    stopAudio();
    const lead = 2.2;                                      // seconds before the first beat you play: a count-in
    const startAt = from - lead * G.rate, when = ctx.currentTime + 0.1;
    G.t0 = when - startAt / G.rate;
    const out = ctx.createGain(); out.connect(ctx.destination); G.out = out;
    const an = ctx.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0.75; out.connect(an); G.an = an;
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
    if (learn == null && !Q('dh-settings').hidden) drawPads();
    if (CAL.on) { CAL.hit(ago || 0); return; }
    if (!G || G.paused || Q('dh-hud').hidden) return;
    const t = heard() - (ago || 0) * G.rate, win = WIN * G.rate;
    let best = null;
    for (const n of G.notes) { if (n.st || n.lane !== lane) continue; const d = Math.abs(n.t - t); if (d <= win && (!best || d < Math.abs(best.t - t))) best = n; if (n.t > t + win) break; }
    if (!best) { G.over++; G.flashBad = 0.5; padFx[lane] = { kind: 'ghost', t: performance.now() }; log('GHOST  ' + LNAME(lane, null) + ' (no note)', 'd'); return; }
    best.st = 1; const err = (t - best.t) / G.rate;       // + = late, in real seconds
    G.hits++; if (Math.abs(err) <= GREAT) G.great++;
    G.combo++; G.maxCombo = Math.max(G.maxCombo, G.combo);
    const mult = Math.min(4, 1 + Math.floor(G.combo / 10));
    G.score += (Math.abs(err) <= GREAT ? 60 : 40) * mult;
    G.errs.push(err); G.hitLog.push({ lane: best.lane, cym: best.cym, err, t: best.t }); const st = stat(best.t); st.hits++; st.err += err;
    G.lastErr = err; G.lastJudge = performance.now(); VIS.onHit(best.lane, best.cym);
    padFx[best.lane] = { kind: Math.abs(err) <= GREAT ? 'perfect' : 'good', err, t: performance.now() };
    (G.errBar = G.errBar || []).push({ err, lane: best.lane, t: performance.now() }); if (G.errBar.length > 40) G.errBar.shift();
    const CH = '#*+/\\%=x';
    G.particles.push({ lane, t: performance.now(), cym: best.cym, chars: Array.from({ length: 6 }, (_, i) => ({ ch: CH[Math.floor(Math.random() * CH.length)], vx: Math.cos(i * 1.05 + Math.random()) * (lane ? 0.7 : 1.6), vy: -0.4 - Math.random() * 0.9 })) });
    const ms = Math.round(err * 1000);
    log('HIT    ' + LNAME(best.lane, best.cym).padEnd(7) + (ms >= 0 ? '+' : '-') + String(Math.abs(ms)).padStart(3, '0') + 'MS', Math.abs(err) <= GREAT ? '' : 'y');
    if (G.combo % 25 === 0) { log('STREAK ' + G.combo + ' :: MULTIPLIER x' + Math.min(4, 1 + Math.floor(G.combo / 10)), 's'); root.classList.remove('shake'); void root.offsetWidth; root.classList.add('shake'); }
  }

  /* ---------- drawing: a Morthane terminal ---------- */
  const LNAME = (lane, cym) => lane === 0 ? 'KICK' : lane === 1 ? 'SNARE' : lane === 2 ? (cym === false ? 'TOM 1' : cym ? 'HI-HAT' : 'YELLOW') : lane === 3 ? (cym === false ? 'TOM 2' : cym ? 'RIDE' : 'BLUE') : (cym === false ? 'FLOOR' : cym ? 'CRASH' : 'GREEN');
  const pad2 = (n, w) => String(n).padStart(w, ' ');
  const stamp = t => { const s = Math.max(0, t); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + (s % 60).toFixed(2).padStart(5, '0'); };
  // the combat log on the right
  let logLines = [];
  function log(text, cls) {
    if (!G) return; logLines.push('<span class="' + (cls || '') + '">' + esc('[' + stamp(heard()) + '] ' + text) + '</span>'); if (logLines.length > 17) logLines.shift();
    Q('dh-log').innerHTML = logLines.join('\n');
  }
  // film grain for the CRT (made once)
  (() => { const n = document.createElement('canvas'); n.width = n.height = 160; const x = n.getContext('2d'), im = x.createImageData(160, 160);
    for (let i = 0; i < im.data.length; i += 4) { const v = Math.random() * 255; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
    x.putImageData(im, 0, 0); Q('dh-grain').style.backgroundImage = 'url(' + n.toDataURL() + ')'; })();
  // the menu's boot text
  function boot() {
    const lines = ['MORTHANE INDUSTRIES (TM) TERMLINK PROTOCOL', 'EXCLUSION ZONE // DRUM COMBAT SIMULATION v1.0', '> INITIALIZING SENSOR ARRAY ........ OK', '> LOADING RHYTHM DATABASE .......... OK', '> AWAITING OPERATOR INPUT_'];
    const el = Q('dh-boot'); el.textContent = ''; let i = 0;
    clearInterval(boot.t); boot.t = setInterval(() => { el.textContent = lines.slice(0, ++i).join('\n'); if (i >= lines.length) clearInterval(boot.t); }, 120);
  }

  function size() { const d = Math.min(2, devicePixelRatio || 1); cv.width = Math.round(innerWidth * d); cv.height = Math.round(innerHeight * d); }
  const rad = Q('dh-radar'), rg = rad.getContext('2d');
  function barLen(h) { const b = G.chart.beats; let i = 0; while (i < b.length - 2 && b[i + 1] <= h) i++; return ((b[i + 1] || b[i] + 0.5) - b[i]) * 4 || 2; }
  function radar(h) {
    const R = rad.width / 2, c = R; rg.clearRect(0, 0, rad.width, rad.height);
    rg.save(); rg.translate(c, c);
    rg.strokeStyle = 'rgba(166,226,46,.22)'; rg.lineWidth = 2;
    for (let k = 1; k <= 4; k++) { rg.beginPath(); rg.arc(0, 0, R * 0.95 * k / 4, 0, 6.283); rg.stroke(); }
    rg.beginPath(); rg.moveTo(-R, 0); rg.lineTo(R, 0); rg.moveTo(0, -R); rg.lineTo(0, R); rg.stroke();
    for (let a = 0; a < 72; a++) { const an = a / 72 * 6.283, r0 = R * (a % 6 ? 0.92 : 0.88); rg.beginPath(); rg.moveTo(Math.cos(an) * r0, Math.sin(an) * r0); rg.lineTo(Math.cos(an) * R * 0.95, Math.sin(an) * R * 0.95); rg.stroke(); }
    // the sweep: one turn per bar
    const bl = barLen(h), ang = ((h / bl) % 1) * 6.283 - 1.571;
    for (let k = 0; k < 24; k++) { rg.fillStyle = 'rgba(166,226,46,' + (0.16 * (1 - k / 24)) + ')'; rg.beginPath(); rg.moveTo(0, 0); rg.arc(0, 0, R * 0.95, ang - (k + 1) * 0.035, ang - k * 0.035); rg.closePath(); rg.fill(); }
    rg.strokeStyle = '#a6e22e'; rg.lineWidth = 3; rg.beginPath(); rg.moveTo(0, 0); rg.lineTo(Math.cos(ang) * R * 0.95, Math.sin(ang) * R * 0.95); rg.stroke();
    // blips: what is coming in the next two bars (closer to the middle = sooner)
    const span = bl * 2, LA = [1.571, 3.67, 4.19, 5.24, 5.76];
    for (const n of G.notes) { if (n.st === 1 || n.st === 3) continue; const dt = n.t - h; if (dt < -0.1) continue; if (dt > span) break;
      const r = R * 0.12 + R * 0.83 * (dt / span), an = LA[n.lane] + ((n.t * 7.3) % 0.5 - 0.25), x = Math.cos(an) * r, y = Math.sin(an) * r;
      let d = (an - ang) % 6.283; if (d < 0) d += 6.283; const lit = d < 0.6 ? 1 - d / 0.6 : 0;
      rg.fillStyle = n.st === 2 ? '#ff4d3d' : LANES[n.lane].col; rg.globalAlpha = 0.45 + 0.55 * lit;
      rg.beginPath(); rg.arc(x, y, (n.lane ? 6 : 8) + lit * 4, 0, 6.283); rg.fill(); }
    rg.globalAlpha = 1;
    // the radiation symbol in the middle
    rg.fillStyle = '#a6e22e'; rg.beginPath(); rg.arc(0, 0, R * 0.035, 0, 6.283); rg.fill();
    for (let k = 0; k < 3; k++) { const a0 = -1.571 + k * 2.094 - 0.52; rg.beginPath(); rg.arc(0, 0, R * 0.1, a0, a0 + 1.047); rg.arc(0, 0, R * 0.05, a0 + 1.047, a0, true); rg.closePath(); rg.fill(); }
    rg.restore();
  }

  /* ---------- VISUALIZER: changing scenes behind the highway, random events, the RAD meter ----------
     Like the old media-player visualizers: it reacts to the music (an analyser on the song) and to the
     beat, picks a random new scene at every new part, and now and then something unexpected happens. */
  const VIS = (() => {
    const SCENES = ['squares', 'bars', 'scope', 'tunnel', 'rain', 'rings', 'floor', 'stars', 'plasma', 'lasers', 'hex', 'eqring', 'terrain'];
    // which scenes fit which part of the song
    const POOLS = { calm: ['floor', 'scope', 'stars', 'terrain', 'plasma'], mid: ['squares', 'rain', 'tunnel', 'plasma', 'hex', 'eqring', 'terrain', 'scope'],
      high: ['bars', 'rings', 'tunnel', 'lasers', 'squares', 'eqring', 'stars', 'hex'], heavy: ['rings', 'lasers', 'bars', 'tunnel', 'hex'], glitch: ['rain', 'scope', 'plasma', 'squares'] };
    function moodOf(name) { const n = String(name || '').toUpperCase();
      if (/INTRO|OUTRO|START|END|AMBIENT/.test(n)) return { m: 'calm', lvl: 0.25 };
      if (/BREAK ?DOWN|HEAVY|DROP/.test(n)) return { m: 'heavy', lvl: 1 };
      if (/CHORUS|REFRAIN|HOOK|CLIMAX/.test(n)) return { m: 'high', lvl: 0.9 };
      if (/FILL|BRIDGE|SOLO|SPEED|BURST|FULL SPEED/.test(n)) return { m: 'glitch', lvl: 0.7 };
      return { m: 'mid', lvl: 0.55 }; }
    let mood = { m: 'mid', lvl: 0.55 }, I = 0.5, lastBar = -1, shake = 0, P = {};
    const TINTS = [[166, 226, 46], [166, 226, 46], [166, 226, 46], [166, 226, 46], [62, 230, 230], [255, 190, 60]];
    function rollP() { P = { dir: Math.random() < 0.5 ? -1 : 1, spd: 0.6 + Math.random() * 1.1, dens: 0.6 + Math.random() * 0.8, tint: TINTS[Math.floor(Math.random() * TINTS.length)], seed: Math.random() * 100 }; }
    rollP();
    let scene = 'floor', prev = null, sceneT = 0, trans = 0, nextEvent = 0, ev = null, rads = 0, over = false, shock = [], rain = null, spark = [];
    const freq = new Uint8Array(128), wave = new Uint8Array(512);
    const MSGS = ['SIGNAL ACQUIRED', 'RADIATION SPIKE DETECTED', 'KEEP THE BEAT, OPERATOR', 'MORTHANE TRANSMISSION 0x3F', 'SECTOR STABLE', 'GEIGER COUNTER CALIBRATED',
      'DO NOT TOUCH THE GREEN GLOW', 'HARBINGER ONLINE', 'EXCLUSION ZONE: HOLD THE LINE', 'TEMPO LOCK ENGAGED', 'WARNING: GROOVE LEVELS RISING', 'COOLANT LOW. PLAY HARDER.'];
    const LOGS = ['RAD LEVEL NOMINAL', 'SCANNING FREQUENCIES…', 'MORTHANE-NET UPLINK 99.2%', 'FILTER INTEGRITY 87%', 'CORE TEMP 312 K', 'PACKET LOSS 0.0%', 'GEIGER: 14 CPM', 'BACKUP POWER STANDBY'];
    const pick = a => a[Math.floor(Math.random() * a.length)];
    function newScene() { prev = scene; const pool = POOLS[mood.m] || SCENES; let s, k = 0; do s = pick(pool); while (s === scene && k++ < 9); scene = s; trans = 1; sceneT = 0; rollP(); }
    function reset() { mood = { m: 'calm', lvl: 0.3 }; scene = pick(POOLS.calm); prev = null; trans = 1; rads = 0; over = false; shock = []; lastBar = -1; rollP(); nextEvent = performance.now() + 12000 + Math.random() * 15000; ev = null; }
    // a new part: its mood decides the scenes and the big moments
    function onSection(name) {
      const was = mood.m; mood = moodOf(name); newScene();
      if (mood.m === 'high' && was !== 'high') { if (Math.random() < 0.25) ENV.nuke(); shock.push({ t: performance.now(), big: true }); G.crashFlash = 1.4; flashMsg('== ' + name + ' =='); }
      else if (mood.m === 'heavy') { flashMsg('!! ' + name + ' !!'); G.crashFlash = 1; }
      else if (mood.m === 'glitch') ev = { k: 'tear', t: performance.now(), dur: 380 };
    }
    function beatInfo(h) { const B = G.chart.beats; if (B.length < 2) return { i: 0, ph: 0, len: 0.5 };
      let lo = 0, hi = B.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (B[m] <= h) lo = m; else hi = m - 1; }
      const len = B[lo + 1] - B[lo] || 0.5; return { i: lo, ph: Math.max(0, Math.min(1, (h - B[lo]) / len)), len }; }
    // a kick or a crash makes a shockwave; the streak fills the RAD meter
    function onHit(lane, cym) { if (lane === 0 || (lane === 4 && cym)) shock.push({ t: performance.now(), big: lane === 4 }); if (lane === 4 && cym) G.crashFlash = 0.6 + I * 0.6;
      if (lane === 0 && mood.m === 'heavy') shake = Math.min(14, shake + 7); }
    function onMiss() { if (over) { over = false; log('!! OVERDRIVE LOST !!', 'm'); root.classList.remove('overdrive'); } }
    function update(h, dt) {
      const target = Math.min(1, G.combo / 40); rads += (target - rads) * Math.min(1, dt * 3);
      if (!over && G.combo >= 40) { over = true; log('!! OVERDRIVE ENGAGED !!', 's'); root.classList.add('overdrive'); flashMsg('>>> OVERDRIVE <<<'); }
      const now = performance.now();
      if (!G.paused && now > nextEvent) { const k = pick(['tear', 'static', 'roll', 'msg', 'msg', 'log', 'tear']);
        ev = { k, t: now, dur: k === 'roll' ? 1400 : k === 'msg' ? 2200 : k === 'log' ? 0 : 320 };
        if (k === 'msg') flashMsg(pick(MSGS)); if (k === 'log') log(pick(LOGS), 'd');
        nextEvent = now + 15000 + Math.random() * 30000; }
      if (ev && now - ev.t > ev.dur) ev = null;
      sceneT += dt; trans = Math.max(0, trans - dt * 2.5);
      const tI = Math.min(1, mood.lvl * 0.7 + Math.min(1, G.energy || 0) * 0.3 + (over ? 0.15 : 0)); I += (tI - I) * Math.min(1, dt * 2);
      const b = beatInfo(h), bar = Math.floor(b.i / 4);
      if (bar !== lastBar) { if (lastBar >= 0 && bar % 8 === 0 && sceneT > 6) newScene(); lastBar = bar; }
      shake *= Math.pow(0.02, dt);
      cv.style.transform = shake > 0.3 ? 'translate(' + ((Math.random() - 0.5) * shake).toFixed(1) + 'px,' + ((Math.random() - 0.5) * shake).toFixed(1) + 'px)' : '';
    }
    let msgT = 0;
    function flashMsg(text) { const el = Q('dh-flash'); el.textContent = ''; el.classList.add('show'); let i = 0; clearInterval(msgT);
      msgT = setInterval(() => { el.textContent = text.slice(0, ++i) + (i < text.length ? '█' : ''); if (i >= text.length) { clearInterval(msgT); setTimeout(() => el.classList.remove('show'), 1500); } }, 35); }

    // ---- the scenes (drawn behind the highway, faint enough to keep the notes readable) ----
    const lime = a => 'rgba(166,226,46,' + a.toFixed(3) + ')';
    function drawScene(name, g, W, H, D, h, b, e, alpha) {
      const T = P.tint || TINTS[0], lime = a => 'rgba(' + T[0] + ',' + T[1] + ',' + T[2] + ',' + Math.max(0, Math.min(1, a)).toFixed(3) + ')';
      g.save(); g.globalAlpha = alpha;
      const pulse = 1 - b.ph, bass = e.bass, sp = (over ? 2 : 1) * (P.spd || 1) * (0.7 + I * 0.6), dir = P.dir || 1;
      if (name === 'squares') {                                   // the green squares: a matrix lit by the music
        const c = 26 * D, cols = Math.ceil(W / c), rows = Math.ceil(H / c);
        for (let x = 0; x < cols; x++) { const f = freq[Math.floor(x / cols * 80)] / 255, col = Math.floor(f * rows * 0.7 + bass * 4);
          for (let y = 0; y < rows; y++) { const fromBottom = rows - y; let a = fromBottom <= col ? 0.12 + 0.5 * (fromBottom / Math.max(1, col)) : 0;
            const r = Math.sin(x * 12.9 + y * 78.2 + Math.floor(h * 4 * sp) * 3.1); if (r > 0.985) a = Math.max(a, 0.6 * pulse + 0.2);
            if (a > 0.01) { g.fillStyle = lime(a); g.fillRect(x * c + 2 * D, y * c + 2 * D, c - 4 * D, c - 4 * D); } } }
      } else if (name === 'bars') {                               // the old stereo: chunky LED bars, mirrored
        const n = 48, bw = W / n, seg = 10 * D;
        for (let i = 0; i < n; i++) { const f = freq[Math.floor(i * 1.6)] / 255, hgt = f * H * 0.42 + bass * 30 * D;
          for (let y = 0; y < hgt; y += seg) { const k = y / (H * 0.42); g.fillStyle = k > 0.8 ? 'rgba(255,77,61,.7)' : k > 0.6 ? 'rgba(255,210,61,.6)' : lime(0.55);
            g.fillRect(i * bw + 2 * D, H - y - seg, bw - 4 * D, seg - 3 * D); g.globalAlpha = alpha * 0.35; g.fillRect(i * bw + 2 * D, y, bw - 4 * D, seg - 3 * D); g.globalAlpha = alpha; } }
      } else if (name === 'scope') {                              // the radio's oscilloscope, with afterglow
        for (let k = 3; k >= 0; k--) { g.strokeStyle = lime(k ? 0.12 : 0.85); g.lineWidth = (k ? 6 : 2.5) * D; g.beginPath();
          for (let i = 0; i < wave.length; i++) { const x = i / (wave.length - 1) * W, y = H * 0.5 + ((wave[i] - 128) / 128) * H * (0.28 + bass * 0.2) + Math.sin(i * 0.05 + h * 3 + k) * k * 6 * D; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
        g.strokeStyle = lime(0.12); g.lineWidth = 1 * D; for (let x = 0; x < W; x += 60 * D) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
        for (let y = 0; y < H; y += 60 * D) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      } else if (name === 'tunnel') {                             // squares rushing at you, a flash on every beat
        const cx = W / 2, cy = H * 0.42;
        for (let k = 0; k < 14; k++) { const z = ((k / 14 + h * 0.35 * sp) % 1), s = Math.pow(z, 2.2) * Math.max(W, H) * 1.2;
          g.save(); g.translate(cx, cy); g.rotate(h * 0.2 + z * 0.8); g.strokeStyle = lime((0.1 + 0.6 * z) * (0.6 + 0.4 * pulse)); g.lineWidth = (1 + 4 * z) * D; g.strokeRect(-s / 2, -s / 2, s, s); g.restore(); }
      } else if (name === 'rain') {                               // terminal rain: falling code
        const c = 16 * D, cols = Math.ceil(W / c);
        if (!rain || rain.length !== cols) rain = Array.from({ length: cols }, () => ({ y: Math.random() * H, v: 0.4 + Math.random() }));
        g.font = 'bold ' + (13 * D) + 'px monospace'; g.textAlign = 'center';
        for (let i = 0; i < cols; i++) { const r = rain[i]; r.y += r.v * (2 + bass * 8) * D * sp; if (r.y > H + 200 * D) { r.y = -Math.random() * 300 * D; r.v = 0.4 + Math.random(); }
          for (let k = 0; k < 12; k++) { const ch = '01ABCDEF#$%M>'[(i * 7 + k * 3 + Math.floor(h * 8)) % 13]; g.fillStyle = k === 0 ? 'rgba(230,255,200,.9)' : lime(0.6 * (1 - k / 12)); g.fillText(ch, i * c + c / 2, r.y - k * c); } }
      } else if (name === 'rings') {                              // shockwaves from the kicks and crashes
        const cx = W / 2, cy = H * 0.5, now = performance.now();
        shock = shock.filter(s => now - s.t < 1200);
        for (const s of shock) { const k = (now - s.t) / 1200, r = k * Math.max(W, H) * (s.big ? 0.9 : 0.6); g.strokeStyle = lime((1 - k) * (s.big ? 0.8 : 0.5)); g.lineWidth = (s.big ? 10 : 5) * (1 - k) * D + 1; g.beginPath(); g.arc(cx, cy, r, 0, 6.283); g.stroke(); }
        g.fillStyle = lime(0.12 + 0.3 * pulse); const RR = (110 + bass * 60) * D;
        g.save(); g.translate(cx, cy); g.rotate(h * 0.3);
        for (let k = 0; k < 3; k++) { const a0 = -1.571 + k * 2.094 - 0.52; g.beginPath(); g.arc(0, 0, RR, a0, a0 + 1.047); g.arc(0, 0, RR * 0.3, a0 + 1.047, a0, true); g.closePath(); g.fill(); } g.restore();
      } else if (name === 'stars') {                              // warp: stars flying at you, faster when it's loud
        if (!P.stars) P.stars = Array.from({ length: Math.round(260 * (P.dens || 1)) }, () => ({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random() }));
        const cx = W / 2, cy = H * 0.42;
        for (const st of P.stars) { const z0 = st.z; st.z -= (0.004 + bass * 0.03 + I * 0.01) * sp; if (st.z <= 0.02) { st.z = 1; st.x = Math.random() * 2 - 1; st.y = Math.random() * 2 - 1; }
          const x = cx + st.x / st.z * W * 0.3, y = cy + st.y / st.z * H * 0.3, x0 = cx + st.x / z0 * W * 0.3, y0 = cy + st.y / z0 * H * 0.3;
          g.strokeStyle = lime(0.25 + (1 - st.z) * 0.7); g.lineWidth = (1 + (1 - st.z) * 2.5) * D; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x, y); g.stroke(); }
      } else if (name === 'plasma') {                             // the old media player's liquid plasma, in blocks
        const c = 30 * D, cols = Math.ceil(W / c), rows = Math.ceil(H / c), t = h * 0.8 * sp + (P.seed || 0);
        for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) {
          const v = Math.sin(x * 0.21 + t) + Math.sin(y * 0.17 - t * 1.3) + Math.sin((x + y) * 0.13 + t * 0.7) + Math.sin(Math.hypot(x - cols / 2, y - rows / 2) * 0.3 - t * 2 * dir);
          const a = Math.max(0, v / 4 + 0.5) ** 2 * (0.2 + bass * 0.3 + pulse * 0.06); if (a > 0.04) { g.fillStyle = lime(a); g.fillRect(x * c, y * c, c - 2 * D, c - 2 * D); } }
      } else if (name === 'lasers') {                             // laser beams sweeping from the bottom corners
        const n = Math.round(6 + 6 * I);
        for (const side of [0, 1]) { const ox = side ? W : 0, oy = H;
          for (let k = 0; k < n; k++) { const a = -Math.PI / 2 + (side ? -1 : 1) * (0.25 + 0.9 * ((k / n + Math.sin(h * 0.9 * sp * dir + k) * 0.15 + 1) % 1));
            g.strokeStyle = lime((0.15 + 0.5 * pulse) * (0.5 + I * 0.5)); g.lineWidth = (2 + 3 * pulse) * D; g.beginPath(); g.moveTo(ox, oy); g.lineTo(ox + Math.cos(a) * W * 1.4, oy + Math.sin(a) * W * 1.4); g.stroke(); } }
      } else if (name === 'hex') {                                // honeycomb lighting up in ripples from every kick
        const r = 26 * D, w = r * Math.sqrt(3), cx = W / 2, cy = H * 0.5, now = performance.now();
        for (let row = -1; row * r * 1.5 < H + r; row++) for (let col = -1; col * w < W + w; col++) {
          const x = col * w + (row % 2 ? w / 2 : 0), y = row * r * 1.5, d = Math.hypot(x - cx, y - cy) / (Math.max(W, H) * 0.7);
          let a = 0.06 + 0.1 * Math.sin(d * 12 - h * 3 * sp * dir) ** 2;
          for (const sh of shock) { const k = (now - sh.t) / 1200; a += Math.max(0, 0.6 - Math.abs(d - k) * 6) * (1 - k); }
          if (a > 0.05) { g.strokeStyle = lime(Math.min(0.8, a)); g.lineWidth = 1.5 * D; g.beginPath(); for (let i = 0; i < 6; i++) { const an = Math.PI / 6 + i * Math.PI / 3; g.lineTo(x + Math.cos(an) * r * 0.9, y + Math.sin(an) * r * 0.9); } g.closePath(); g.stroke(); } }
        shock = shock.filter(sh => now - sh.t < 1200);
      } else if (name === 'spiral') {                             // spiral arms turning with the bass
        const cx = W / 2, cy = H * 0.42, arms = 3 + Math.round((P.dens || 1) * 3);
        for (let a = 0; a < arms; a++) { g.strokeStyle = lime(0.35 + 0.3 * pulse); g.lineWidth = (2 + bass * 6) * D; g.beginPath();
          for (let k = 0; k < 120; k++) { const r = k * Math.max(W, H) / 160, an = a / arms * 6.283 + k * 0.09 + h * 0.8 * sp * dir; const x = cx + Math.cos(an) * r, y = cy + Math.sin(an) * r * 0.75; k ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
      } else if (name === 'eqring') {                             // a worn radar/scope dial: broken phosphor blocks, a shaky trace, a sweep
        const cx = W / 2, cy = H * 0.45, R0 = Math.min(W, H) * (0.15 + 0.03 * pulse), n = 48, seg = 7 * D, gap = 3 * D, jit = () => (Math.random() - 0.5) * 2 * D;
        g.save(); g.translate(cx + jit(), cy + jit());
        // the dial: rough tick marks and a few dim rings, like a scratched gauge face
        g.strokeStyle = lime(0.22); g.lineWidth = 1 * D;
        for (const rr of [0.7, 1, 1.9]) { g.setLineDash([2 * D, 5 * D]); g.beginPath(); g.arc(0, 0, R0 * rr, 0, 6.283); g.stroke(); }
        g.setLineDash([]);
        for (let i = 0; i < 72; i++) { const an = i / 72 * 6.283, l = i % 6 ? 4 * D : 10 * D; g.strokeStyle = lime(i % 6 ? 0.18 : 0.45);
          g.beginPath(); g.moveTo(Math.cos(an) * (R0 * 1.9 - l), Math.sin(an) * (R0 * 1.9 - l)); g.lineTo(Math.cos(an) * R0 * 1.9, Math.sin(an) * R0 * 1.9); g.stroke(); }
        g.font = (9 * D) + 'px "JetBrains Mono", monospace'; g.fillStyle = lime(0.35); g.textAlign = 'center';
        for (let i = 0; i < 12; i++) { const an = i / 12 * 6.283 - 1.5708; g.fillText(String(i * 30).padStart(3, '0'), Math.cos(an) * R0 * 2.05, Math.sin(an) * R0 * 2.05 + 3 * D); }
        // the spectrum as chunky blocks (stepped, some dead), not smooth bars
        g.rotate(Math.floor(h * 2 * dir) * 6.283 / n);              // turns in steps, like a stepper motor
        for (let i = 0; i < n; i++) { const f = freq[Math.floor((i < n / 2 ? i : n - i) * 2.6)] / 255, an = i / n * 6.283, blocks = Math.round(f * 7);
          if ((i * 7 + Math.floor(h * 3)) % 23 === 0) continue;       // a dead channel now and then
          for (let k = 0; k < blocks; k++) { const r = R0 + k * (seg + gap), hot = k >= 5;
            g.fillStyle = hot ? 'rgba(255,77,61,' + (0.5 + 0.4 * Math.random()).toFixed(2) + ')' : lime(0.25 + 0.5 * f * (Math.random() * 0.4 + 0.6));
            g.save(); g.rotate(an); g.fillRect(r, -2.6 * D, seg, 5.2 * D); g.restore(); } }
        g.rotate(-Math.floor(h * 2 * dir) * 6.283 / n);
        // the song's waveform bent round into a shaky phosphor trace, with a dim ghost of itself
        for (const [off, al, lw] of [[3 * D, 0.15, 3], [0, 0.7, 1.4]]) { g.strokeStyle = lime(al); g.lineWidth = lw * D; g.beginPath();
          for (let i = 0; i <= 128; i++) { const v = (wave[(i * 4) % wave.length] - 128) / 128, an = i / 128 * 6.283, r = R0 * 0.7 + v * R0 * 0.45 + off + jit() * 0.5;
            i ? g.lineTo(Math.cos(an) * r, Math.sin(an) * r) : g.moveTo(Math.cos(an) * r, Math.sin(an) * r); } g.stroke(); }
        // radar sweep with a fading wedge
        const sw = (h * 1.2 * dir) % 6.283;
        for (let k = 0; k < 14; k++) { g.strokeStyle = lime(0.4 * (1 - k / 14)); g.lineWidth = 2 * D; const an = sw - k * 0.035 * dir;
          g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(an) * R0 * 1.9, Math.sin(an) * R0 * 1.9); g.stroke(); }
        // the centre: a tiny readout
        g.fillStyle = lime(0.75); g.font = 'bold ' + (11 * D) + 'px "JetBrains Mono", monospace';
        g.fillText('SIG ' + String(Math.round(e.all * 99)).padStart(2, '0'), 0, 4 * D);
        g.restore();
      } else if (name === 'terrain') {                            // a wireframe landscape scrolling at you, shaped by the music
        const hz = H * 0.45, rows = 22, cols = 32, off = (h * 0.6 * sp) % 1;
        for (let r = rows; r >= 0; r--) { const z = (r - off) / rows; if (z <= 0) continue; const y0 = hz + (H - hz) * (1 - z) ** 2, sc = 1 - z * 0.85;
          g.strokeStyle = lime(0.12 + 0.5 * (1 - z)); g.lineWidth = (1 + (1 - z) * 1.5) * D; g.beginPath();
          for (let c = 0; c <= cols; c++) { const u = c / cols - 0.5, f = freq[Math.floor(Math.abs(u) * 2 * 60)] / 255, hgt = (Math.sin(c * 0.7 + r * 0.9 + (P.seed || 0) + Math.floor(h * 0.6 * sp)) * 0.5 + 0.5) * f * 160 * D * (1 - z);
            const x = W / 2 + u * W * 2.2 * sc, y = y0 - hgt; c ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
      } else if (name === 'floor') {                              // the main screen's world: mountains and a grid floor
        const hz = H * 0.55;
        g.fillStyle = lime(0.08); g.beginPath(); g.moveTo(0, hz); for (let x = 0; x <= W; x += 20 * D) g.lineTo(x, hz - (Math.sin(x * 0.004) * 0.5 + Math.sin(x * 0.013 + 2) * 0.3 + 0.6) * 90 * D); g.lineTo(W, hz); g.fill();
        g.strokeStyle = lime(0.35 + 0.3 * pulse); g.lineWidth = 1.3 * D;
        for (let k = 0; k < 16; k++) { const z = (k + (h * sp / b.len) % 1) / 16, y = hz + (H - hz) * z * z; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
        for (let k = -16; k <= 16; k++) { g.beginPath(); g.moveTo(W / 2 + k * W * 0.02, hz); g.lineTo(W / 2 + k * W * 0.18, H); g.stroke(); }
      }
      g.restore();
    }
    function draw(g, W, H, D, h) {
      const b = beatInfo(h); let bass = 0, all = 0;
      if (G.an) { G.an.getByteFrequencyData(freq); G.an.getByteTimeDomainData(wave); for (let i = 0; i < 8; i++) bass += freq[i]; bass /= 8 * 255; for (let i = 0; i < 128; i++) all += freq[i]; all /= 128 * 255; }
      const e = { bass, all };
      G.energy = (G.energy || 0) * 0.92 + all * 0.08 * 1.6;
      const base = (over ? 0.75 : 0.32 + 0.38 * I);
      ENV.draw(g, W, H, D, h, e, mood.m, I);
      if (trans > 0 && prev) drawScene(prev, g, W, H, D, h, b, e, base * trans);
      drawScene(scene, g, W, H, D, h, b, e, base * (1 - trans * 0.6));
      if (scene !== 'floor' && Math.random() < 1) drawScene('floor', g, W, H, D, h, b, e, 0.18);   // the floor always faintly there
      // a flash of white-green on every bar's one, stronger in overdrive
      if (b.i % 4 === 0 && b.ph < 0.15) { g.fillStyle = lime((over ? 0.12 : 0.03 + 0.06 * I) * (1 - b.ph / 0.15)); g.fillRect(0, 0, W, H); }
      if ((mood.m === 'heavy' || mood.m === 'glitch') && b.ph < 0.07) { g.fillStyle = mood.m === 'heavy' ? 'rgba(230,255,200,' + (0.07 * I) + ')' : lime(0.06); g.fillRect(0, 0, W, H); }
      if (G.crashFlash > 0.02) { const rg2 = g.createRadialGradient(W / 2, H * 0.84, 0, W / 2, H * 0.84, W * 0.6); rg2.addColorStop(0, lime(0.35 * G.crashFlash)); rg2.addColorStop(1, lime(0)); g.fillStyle = rg2; g.fillRect(0, 0, W, H); G.crashFlash *= 0.86; }
    }
    // after the highway: the random disturbances
    function after(g, W, H, D) {
      if (trans > 0.05) { for (let k = 0; k < 18; k++) { g.fillStyle = 'rgba(200,255,170,' + (Math.random() * 0.25 * trans) + ')'; g.fillRect(0, Math.random() * H, W, Math.random() * 4 * D + 1); } }
      if (!ev) return; const k = (performance.now() - ev.t) / ev.dur;
      if (ev.k === 'tear') { for (let i = 0; i < 6; i++) { const y = Math.random() * H, hh = (10 + Math.random() * 50) * D, dx = (Math.random() - 0.5) * 80 * D; g.drawImage(cv, 0, y, W, hh, dx, y, W, hh); }
        g.fillStyle = 'rgba(255,77,61,.08)'; g.fillRect(4 * D, 0, W, H); g.fillStyle = 'rgba(62,230,230,.06)'; g.fillRect(-4 * D, 0, W, H); }
      if (ev.k === 'static') { g.globalAlpha = 0.25; for (let i = 0; i < 40; i++) { g.fillStyle = Math.random() < 0.5 ? '#fff' : '#a6e22e'; g.fillRect(Math.random() * W, Math.random() * H, Math.random() * 120 * D, 2 * D); } g.globalAlpha = 1; }
      if (ev.k === 'roll') { const y = (k * 1.3 % 1) * H; const gr = g.createLinearGradient(0, y - 80 * D, 0, y + 80 * D); gr.addColorStop(0, 'rgba(166,226,46,0)'); gr.addColorStop(0.5, 'rgba(166,226,46,.13)'); gr.addColorStop(1, 'rgba(166,226,46,0)'); g.fillStyle = gr; g.fillRect(0, y - 80 * D, W, 160 * D); }
    }

    /* ---------- the wasteland behind it all: ruined city, ash, fires, now and then a nuke or the masked soldier walking past ---------- */
    const ENV = (() => {
      let key = '', sprites = [], ash = [], nuke = null, walker = null, bld = [], lastT = 0, nextSpawn = 0;
      let city = { on: false, until: performance.now() + 8000 };                                    // ruins come in stretches, then open wasteland
      let nextNuke = performance.now() + 45000 + Math.random() * 60000, nextWalk = performance.now() + 20000 + Math.random() * 30000;
      const rnd = Math.random;
      // one ruined building, drawn once into its own little canvas; scaled as it comes closer
      function sprite(D) {
        const Wc = Math.round(90 * D), Hc = Math.round(260 * D), c = document.createElement('canvas'); c.width = Wc; c.height = Hc; const g = c.getContext('2d');
        const w = Wc * (0.55 + rnd() * 0.4), x = (Wc - w) / 2, h = Hc * (0.35 + rnd() * 0.62), top = Hc - h, lean = (rnd() - 0.5) * 0.08;
        const pts = [[x, Hc], [x + lean * h, top + rnd() * 14 * D]], steps = 3 + Math.floor(rnd() * 4);
        for (let k = 1; k < steps; k++) pts.push([x + w * k / steps + lean * h, top + (rnd() < 0.5 ? rnd() * h * 0.3 : rnd() * 6 * D)]);
        if (rnd() < 0.5) { const by = top + h * (0.15 + rnd() * 0.3); pts.push([x + w + lean * h * 0.6, by], [x + w * (0.65 + rnd() * 0.15), by + h * 0.1], [x + w, by + h * 0.22]); }
        pts.push([x + w, top + rnd() * 24 * D], [x + w, Hc]);
        g.fillStyle = '#040703'; g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(166,226,46,.3)'; g.lineWidth = 1.2 * D; g.stroke();
        for (let k = 0; k < 2 + rnd() * 4; k++) { const px = x + rnd() * w, py = top + rnd() * 20 * D; g.beginPath(); g.moveTo(px, py + 5 * D); g.lineTo(px + (rnd() - 0.5) * 8 * D, py - (3 + rnd() * 10) * D); g.stroke(); }   // rebar
        const lit = [], cols = Math.max(1, Math.floor(w / (12 * D))), rows = Math.floor(h / (15 * D));
        for (let r = 1; r < rows; r++) for (let q = 0; q < cols; q++) { if (rnd() < 0.4) continue;
          const wx = x + 5 * D + q * (w - 9 * D) / cols, wy = Hc - r * 15 * D; if (wy < top + h * 0.25) continue;
          g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(wx, wy, 5 * D, 7 * D);
          if (rnd() < 0.06) lit.push({ x: wx / Wc, y: wy / Hc, w: 5 * D / Wc, h: 7 * D / Hc, ph: rnd() * 9, sp: 0.5 + rnd() * 3, amber: rnd() < 0.4 }); }
        return { c, lit, fire: rnd() < 0.3 ? { x: (x + w * rnd()) / Wc, r: 0.5 + rnd() * 0.5 } : null };
      }
      function build(W, H, D) {
        key = W + 'x' + H; sprites = Array.from({ length: 16 }, () => sprite(D)); bld = [];
        ash = Array.from({ length: 140 }, () => ({ x: Math.random() * W, y: Math.random() * H, s: (0.6 + Math.random() * 1.8) * D, v: 8 + Math.random() * 26, w: Math.random() * 6 }));
      }
      // the masked soldier from War Inside Me: hood, military faceplate, two filters, long coat; a silhouette with lime rim light
      function soldier(g, x, y, s, step, dir) {
        g.save(); g.translate(x, y); g.scale(s * dir, s);
        const leg = Math.sin(step) * 0.38, arm = Math.sin(step + Math.PI) * 0.22, bob = Math.abs(Math.cos(step)) * 1.2;
        g.translate(0, -bob);
        g.fillStyle = '#010201'; g.strokeStyle = 'rgba(166,226,46,.32)'; g.lineWidth = 1 / s; g.lineJoin = 'round';
        const limb = (px, py, a, len, wd) => { g.save(); g.translate(px, py); g.rotate(a); g.beginPath(); g.moveTo(-wd / 2, 0); g.lineTo(wd / 2, 0); g.lineTo(wd * 0.4, len); g.lineTo(-wd * 0.6, len); g.closePath(); g.fill(); g.stroke(); g.restore(); };
        limb(-2, -30, leg, 30, 7); limb(2, -30, -leg, 30, 7);                                 // legs
        limb(-6, -57, arm, 25, 5);                                                             // back arm
        g.beginPath(); g.moveTo(-9, -56); g.lineTo(-14, -48); g.lineTo(-14, -34); g.lineTo(-8, -32); g.closePath(); g.fill(); g.stroke();        // pack
        g.beginPath(); g.moveTo(-8, -60); g.lineTo(8, -60); g.lineTo(10, -40); g.lineTo(7, -22); g.lineTo(-1, -25); g.lineTo(-8, -21); g.lineTo(-10, -40); g.closePath(); g.fill(); g.stroke();   // trench coat, torn hem
        g.beginPath(); g.moveTo(-7, -64); g.quadraticCurveTo(-7, -79, 2, -79); g.quadraticCurveTo(9, -78, 8, -68); g.lineTo(7, -60); g.lineTo(-6, -60); g.closePath(); g.fill(); g.stroke();     // hood
        g.beginPath(); g.moveTo(3, -75); g.lineTo(9, -72); g.lineTo(9, -63); g.lineTo(4, -61); g.closePath(); g.fill(); g.stroke();             // faceplate
        g.beginPath(); g.ellipse(9.5, -61, 2.4, 3.4, 0.6, 0, 6.283); g.fill(); g.stroke();                                                 // filters
        g.beginPath(); g.ellipse(4.5, -59.5, 2.4, 3.4, -0.2, 0, 6.283); g.fill(); g.stroke();
        limb(6, -57, -arm, 25, 5);                                                             // front arm
        g.restore();
      }
      function drawNuke(g, W, H, D, hz, now) {
        const t = (now - nuke.t) / 1000, x = nuke.x;
        if (t > 9) { nuke = null; return; }
        const fade = t < 7 ? 1 : 1 - (t - 7) / 2;
        if (t < 0.5) { g.fillStyle = 'rgba(235,255,215,' + (0.55 * (1 - t / 0.5)) + ')'; g.fillRect(0, 0, W, H); }          // the flash
        // shockwave racing along the ground
        const sr = t * W * 0.25; g.strokeStyle = 'rgba(255,200,140,' + Math.max(0, 0.5 - t * 0.1) * fade + ')'; g.lineWidth = 3 * D;
        g.beginPath(); g.ellipse(x, hz, sr, sr * 0.06, 0, Math.PI, 2 * Math.PI); g.stroke();
        // stem and cap rising: hundreds of small smoke blobs, hot orange inside early, then dirty grey-green
        if (!nuke.bl) { nuke.bl = Array.from({ length: 320 }, (_, i) => ({ a: Math.random() * 6.283, r: Math.sqrt(Math.random()), s: 0.5 + Math.random(), z: Math.random(), stem: i < 110, u: Math.random() })); }
        const rise = 1 - Math.pow(1 - Math.min(1, t / 4), 2), capY = hz - rise * H * 0.36, capR = (25 + rise * 85) * D, heat = Math.max(0, 1 - t / 4.5);
        g.save(); g.globalAlpha = fade;
        for (const p of nuke.bl) {
          let px, py, sz, shade;
          if (p.stem) { const v = p.u; py = hz - v * (hz - capY - capR * 0.15); px = x + (p.r - 0.5) * capR * (0.22 + 0.25 * (1 - v)) + Math.sin(v * 9 + t * 1.5) * 4 * D; sz = capR * 0.06 * p.s; shade = 0.35 + 0.3 * v; }
          else { const an = p.a + t * 0.25 * (p.z - 0.5); px = x + Math.cos(an) * p.r * capR; py = capY + Math.sin(an) * p.r * capR * 0.38 - (1 - p.r) * capR * 0.12 + (p.z - 0.5) * 6 * D; sz = capR * (0.07 + 0.06 * (1 - p.r)) * p.s; shade = 0.45 + 0.4 * (0.5 - Math.sin(an) * 0.5) * (1 - p.r * 0.5); }
          const hot = heat * (p.stem ? 0.8 : (1 - p.r)) * (0.7 + 0.3 * p.z);
          const rr = Math.round(40 + 70 * shade + 200 * hot), gg = Math.round(46 + 70 * shade + 110 * hot), bb = Math.round(34 + 40 * shade + 30 * hot);
          g.fillStyle = 'rgba(' + rr + ',' + gg + ',' + bb + ',' + (0.22 + 0.2 * p.z) + ')';
          g.fillRect(px - sz / 2 + (Math.random() - 0.5) * D, py - sz / 2, sz, sz * 0.8);         // squarish blobs: reads as pixel smoke, not cartoon puffs
        }
        // condensation ring around the stem
        if (rise > 0.4) { g.strokeStyle = 'rgba(190,205,170,' + 0.18 * fade + ')'; g.lineWidth = 2 * D; g.beginPath(); g.ellipse(x, capY + capR * 0.9, capR * 0.75, capR * 0.12, 0, 0, 6.283); g.stroke(); }
        if (heat > 0) { const rg = g.createRadialGradient(x, capY, 0, x, capY, capR * 2.6); rg.addColorStop(0, 'rgba(255,170,90,' + 0.3 * heat + ')'); rg.addColorStop(1, 'rgba(255,120,60,0)'); g.fillStyle = rg; g.fillRect(0, 0, W, H); }
        g.restore();
      }
      function draw(g, W, H, D, h, e, mood, I) {
        if (key !== W + 'x' + H) build(W, H, D);
        const now = performance.now(), hz = H * 0.55, t = now / 1000;
        // events
        if (!G.paused && !nuke && now > nextNuke) { nuke = { t: now, x: W * (Math.random() < 0.5 ? 0.25 + Math.random() * 0.08 : 0.67 + Math.random() * 0.08) }; nextNuke = now + 70000 + Math.random() * 90000; shake = Math.min(18, shake + 14); log('!! DETONATION DETECTED // SECTOR ' + (1 + Math.floor(Math.random() * 9)) + ' !!', 'm'); }
        if (!G.paused && !walker && now > nextWalk) { const dir = Math.random() < 0.5 ? 1 : -1; walker = { t: now, dir, dur: 16000 + Math.random() * 8000 }; nextWalk = now + 35000 + Math.random() * 50000; }
        // smoky sky glow behind the city, redder when it's heavy
        const sky = g.createLinearGradient(0, hz - H * 0.4, 0, hz);
        sky.addColorStop(0, 'rgba(0,0,0,0)'); sky.addColorStop(1, mood === 'heavy' ? 'rgba(120,30,10,' + (0.12 + 0.15 * I) + ')' : 'rgba(80,110,30,' + (0.06 + 0.08 * I) + ')');
        g.fillStyle = sky; g.fillRect(0, hz - H * 0.4, W, H * 0.4);
        if (nuke) drawNuke(g, W, H, D, hz, now);
        // the ruins along the highway: same perspective as the road, coming at you while you play
        const dt = Math.min(0.1, lastT ? (now - lastT) / 1000 : 0); lastT = now;
        if (now > city.until) { city.on = !city.on; city.until = now + (city.on ? 18000 + Math.random() * 17000 : 15000 + Math.random() * 25000); }
        const moving = !G.paused && !G.done;
        if (moving && city.on && now > nextSpawn) {
          bld.push({ z: 1.05, side: Math.random() < 0.5 ? -1 : 1, off: 2.6 + Math.random() * 3.5, sc: 0.8 + Math.random() * 0.7, sp: sprites[Math.floor(Math.random() * sprites.length)], flip: Math.random() < 0.5 });
          if (Math.random() < 0.35) bld.push({ z: 1.08, side: -bld[bld.length - 1].side, off: 2.6 + Math.random() * 3.5, sc: 0.8 + Math.random() * 0.7, sp: sprites[Math.floor(Math.random() * sprites.length)], flip: Math.random() < 0.5 });
          nextSpawn = now + 500 + Math.random() * 1100;
        }
        const vx = W / 2, sy = H * 0.84, hy = H * 0.12, K = 3.2, lw = Math.min(W * 0.1, H * 0.12, 160 * D), s1 = 1 / (1 + K);
        if (moving) for (const o of bld) o.z -= dt * 0.16 * (G.rate || 1);
        bld = bld.filter(o => o.z > -0.22);
        bld.sort((p, q) => q.z - p.z);
        for (const o of bld) {
          const sc = 1 / (1 + o.z * K), n = (sc - s1) / (1 - s1), y = hz + (H * 1.02 - hz) * n;   // feet on the ground grid
          const bw = o.sp.c.width / D * lw / 18 * n * o.sc, bh = o.sp.c.height / D * lw / 18 * n * o.sc, x = vx + o.side * (o.off * lw * n * 1.6) - (o.side < 0 ? bw : 0);
          const a = Math.min(1, (1.05 - o.z) * 5) * Math.min(1, (o.z + 0.22) * 6);         // fade in out of the haze, out at the bottom
          if (a <= 0 || bw < 1) continue;
          g.globalAlpha = a * (0.8 + 0.2 * n);
          if (o.sp.fire) { const fl = 0.5 + 0.5 * Math.sin(t * 9 + o.z * 40) * Math.sin(t * 13.7), fx = x + (o.flip ? 1 - o.sp.fire.x : o.sp.fire.x) * bw, fr = bh * 0.35 * o.sp.fire.r;
            const rg = g.createRadialGradient(fx, y, 0, fx, y, fr); rg.addColorStop(0, 'rgba(255,140,50,' + ((mood === 'heavy' ? 0.4 : 0.18) * (0.6 + 0.4 * fl) + e.bass * 0.15) + ')'); rg.addColorStop(1, 'rgba(255,60,20,0)');
            g.fillStyle = rg; g.fillRect(fx - fr, y - fr, fr * 2, fr * 2); }
          g.save(); if (o.flip) { g.translate(x + bw, 0); g.scale(-1, 1); g.drawImage(o.sp.c, 0, y - bh, bw, bh); } else g.drawImage(o.sp.c, x, y - bh, bw, bh); g.restore();
          for (const w of o.sp.lit) if (Math.sin(t * w.sp + w.ph) > 0.2 && Math.random() > 0.04) {
            const wx = x + (o.flip ? 1 - w.x - w.w : w.x) * bw; g.fillStyle = w.amber ? 'rgba(255,170,80,.6)' : 'rgba(166,226,46,.5)'; g.fillRect(wx, y - bh + w.y * bh, w.w * bw, w.h * bh); }
        }
        g.globalAlpha = 1;
        // the soldier walking along the ridge of rubble
        if (walker) { const k = (now - walker.t) / walker.dur; if (k > 1) walker = null; else {
          const x = walker.dir > 0 ? -40 * D + k * (W + 80 * D) : W + 40 * D - k * (W + 80 * D);
          g.globalAlpha = Math.min(1, k * 8, (1 - k) * 8); soldier(g, x, hz + 3 * D, H / 900 * 0.62, now / 300, walker.dir); g.globalAlpha = 1; } }
        // ash falling (embers rising too when it's heavy)
        const wind = 10 + 30 * I;
        for (const p of ash) { p.y += p.v * (0.6 + I) / 60 * D; p.x += (Math.sin(t + p.w) * 6 + wind) / 60 * D;
          if (p.y > H) { p.y = -5; p.x = Math.random() * W; } if (p.x > W) p.x = 0;
          g.fillStyle = 'rgba(200,210,180,' + (0.12 + 0.2 * (p.s / D / 2.4)) + ')'; g.fillRect(p.x, p.y, p.s, p.s); }
        if (mood === 'heavy') for (let k = 0; k < 10; k++) { g.fillStyle = 'rgba(255,' + (90 + Math.random() * 90) + ',40,' + (0.3 + Math.random() * 0.4) + ')'; g.fillRect(Math.random() * W, hz - Math.random() * H * 0.3, 2 * D, 2 * D); }
      }
      return { draw, nuke: () => { nextNuke = 0; }, walker: () => { nextWalk = 0; }, city: () => { city = { on: true, until: performance.now() + 25000 }; } };
    })();
    // the RAD meter: a Geiger needle that rises with your streak
    const rm = Q('dh-rad'), rx = rm.getContext('2d');
    function meter(h) {
      const w = rm.width, hh = rm.height; rx.clearRect(0, 0, w, hh);
      const cx = w / 2, cy = hh * 0.92, R = w * 0.42, a0 = Math.PI * 1.1, a1 = Math.PI * 1.9;
      rx.lineWidth = 14; rx.strokeStyle = 'rgba(166,226,46,.15)'; rx.beginPath(); rx.arc(cx, cy, R, a0, a1); rx.stroke();
      rx.strokeStyle = 'rgba(166,226,46,.75)'; rx.beginPath(); rx.arc(cx, cy, R, a0, a0 + (a1 - a0) * 0.6); rx.stroke();
      rx.strokeStyle = 'rgba(255,210,61,.8)'; rx.beginPath(); rx.arc(cx, cy, R, a0 + (a1 - a0) * 0.6, a0 + (a1 - a0) * 0.85); rx.stroke();
      rx.strokeStyle = 'rgba(255,77,61,.85)'; rx.beginPath(); rx.arc(cx, cy, R, a0 + (a1 - a0) * 0.85, a1); rx.stroke();
      rx.fillStyle = 'rgba(207,232,168,.7)'; rx.font = '18px monospace'; rx.textAlign = 'center';
      for (let k = 0; k <= 4; k++) { const a = a0 + (a1 - a0) * k / 4; rx.fillText(String(k * 25), cx + Math.cos(a) * (R - 30), cy + Math.sin(a) * (R - 30) + 6); }
      const jitter = (Math.random() - 0.5) * 0.04 * (0.3 + rads), a = a0 + (a1 - a0) * Math.min(1, rads + jitter);
      rx.strokeStyle = over ? '#ff4d3d' : '#e8ffc8'; rx.lineWidth = 5; rx.beginPath(); rx.moveTo(cx, cy); rx.lineTo(cx + Math.cos(a) * R * 1.05, cy + Math.sin(a) * R * 1.05); rx.stroke();
      rx.fillStyle = '#a6e22e'; rx.beginPath(); rx.arc(cx, cy, 10, 0, 6.283); rx.fill();
      Q('dh-radv').textContent = over ? '!! OVERDRIVE !!' : Math.round(rads * 100) + ' RADS';
      Q('dh-radv').style.color = over ? '#ff6a5a' : '';
    }
    return { reset, update, draw, after, meter, newScene, onHit, onMiss, flashMsg, onSection, mood: () => mood, intensity: () => I, set: n => { prev = scene; scene = n; trans = 1; }, event: k => { if (k === 'nuke') return ENV.nuke(); if (k === 'walker') return ENV.walker(); if (k === 'city') return ENV.city(); ev = { k, t: performance.now(), dur: k === 'roll' ? 1400 : 320 }; } };
  })();

  let lastFrame = performance.now();
  function frame() {
    raf = requestAnimationFrame(frame);
    for (let i = 0; i < 5; i++) padFlash[i] *= 0.88;
    const W = cv.width, H = cv.height, D = W / innerWidth; g.clearRect(0, 0, W, H);
    if (!G) return;
    const h = G.paused ? G.pauseAt : heard(), rate = G.rate;
    const nowF = performance.now(), dt = Math.min(0.1, (nowF - lastFrame) / 1000); lastFrame = nowF;
    VIS.update(h, dt); VIS.draw(g, W, H, D, h);
    // misses and section counts
    if (!G.paused) for (const n of G.notes) {
      if (n.st === 0 && n.t < h - WIN * rate) { n.st = 2; G.misses++; VIS.onMiss(); padFx[n.lane] = { kind: 'miss', t: performance.now() }; if (G.combo >= 10) log('STREAK LOST (' + G.combo + ')', 'm'); G.combo = 0; stat(n.t); log('MISS   ' + LNAME(n.lane, n.cym), 'm'); }
      if (n.st !== 3 && !n.counted && n.t < h - WIN * rate) { n.counted = true; stat(n.t).notes++; }
      if (n.t > h) break;
    }
    const sec = h > 0 ? sectAt(h) : ''; if (sec !== G.lastSect) { if (sec) VIS.onSection(sec); G.lastSect = sec; if (sec) log('== ENTERING: ' + sec + ' ==', 's'); }
    // highway geometry (perspective)
    const cx = W / 2, sy = H * 0.84, hy = H * 0.12, K = 3.2, laneW = Math.min(W * 0.1, H * 0.12, 160 * D);
    const look = (1.6 / (CFG.ns || 1)) * rate;
    const proj = dt => { const z = Math.max(-0.12, dt / look); const dep = 1 + z * K, s = 1 / dep, n = (s - 1 / (1 + K)) / (1 - 1 / (1 + K)); return { y: hy + (sy - hy) * n, s }; };
    const xOf = (lane, s) => cx + (lane - 2.5) * laneW * s;
    const far = proj(look), near = proj(-0.12 * look);
    // the radiation symbol at the vanishing point, slowly turning
    g.save(); g.translate(cx, hy - 40 * D); g.rotate(h * 0.15); g.fillStyle = 'rgba(166,226,46,0.07)';
    const RR = 70 * D; for (let k = 0; k < 3; k++) { const a0 = -1.571 + k * 2.094 - 0.52; g.beginPath(); g.arc(0, 0, RR, a0, a0 + 1.047); g.arc(0, 0, RR * 0.32, a0 + 1.047, a0, true); g.closePath(); g.fill(); }
    g.beginPath(); g.arc(0, 0, RR * 0.2, 0, 6.283); g.fill(); g.restore();
    // the road
    g.beginPath(); g.moveTo(xOf(0.5, far.s), far.y); g.lineTo(xOf(4.5, far.s), far.y); g.lineTo(xOf(4.5, near.s), near.y); g.lineTo(xOf(0.5, near.s), near.y); g.closePath();
    const road = g.createLinearGradient(0, far.y, 0, near.y); road.addColorStop(0, 'rgba(6,10,3,0.1)'); road.addColorStop(1, 'rgba(6,10,3,0.92)'); g.fillStyle = road; g.fill();
    for (let l = 1; l <= 4; l++) { const fl = padFlash[l]; if (fl > 0.05) { g.beginPath(); g.moveTo(xOf(l - 0.5, far.s), far.y); g.lineTo(xOf(l + 0.5, far.s), far.y); g.lineTo(xOf(l + 0.5, near.s), near.y); g.lineTo(xOf(l - 0.5, near.s), near.y); g.closePath();
      const lg = g.createLinearGradient(0, far.y, 0, sy); lg.addColorStop(0, 'rgba(0,0,0,0)'); lg.addColorStop(1, LANES[l].col + Math.round(fl * 80).toString(16).padStart(2, '0')); g.fillStyle = lg; g.fill(); } }
    // lane lines (thin) and the two glowing rails
    g.strokeStyle = 'rgba(166,226,46,0.16)'; g.lineWidth = 1 * D;
    for (let l = 1.5; l <= 3.5; l++) { g.beginPath(); g.moveTo(xOf(l, far.s), far.y); g.lineTo(xOf(l, near.s), near.y); g.stroke(); }
    const od = root.classList.contains('overdrive'), railCol = od ? '#ffd23d' : '#a6e22e';
    g.save(); g.shadowColor = railCol; g.shadowBlur = (od ? 26 : 14) * D; g.strokeStyle = od ? 'rgba(255,210,61,0.95)' : 'rgba(166,226,46,0.85)'; g.lineWidth = (od ? 4 : 2.5) * D;
    for (const l of [0.5, 4.5]) { g.beginPath(); g.moveTo(xOf(l, far.s), far.y); g.lineTo(xOf(l, near.s), near.y); g.stroke(); }
    g.restore();
    // beat lines: dashed, bar lines brighter; little ruler numbers on the left rail
    g.setLineDash([8 * D, 6 * D]);
    G.chart.beats.forEach((b, i) => { const dt = b - h; if (dt < -0.12 * look || dt > look) return; const p = proj(dt), bar = i % 4 === 0;
      g.strokeStyle = 'rgba(166,226,46,' + ((bar ? 0.3 : 0.12) + 0.25 * p.s) + ')'; g.lineWidth = (bar ? 2 : 1) * D * (0.5 + p.s);
      g.beginPath(); g.moveTo(xOf(0.5, p.s), p.y); g.lineTo(xOf(4.5, p.s), p.y); g.stroke();
      if (bar && p.s > 0.35) { g.fillStyle = 'rgba(166,226,46,' + (0.5 * p.s) + ')'; g.font = (10 * D * (0.6 + p.s)) + 'px monospace'; g.textAlign = 'right'; g.fillText(String(i / 4 + 1).padStart(3, '0'), xOf(0.5, p.s) - 10 * D, p.y + 4 * D); } });
    g.setLineDash([]);
    // the strike line: a laser
    g.save(); g.shadowColor = '#a6e22e'; g.shadowBlur = 18 * D; g.strokeStyle = '#d9ff9a'; g.lineWidth = 3 * D;
    g.beginPath(); g.moveTo(xOf(0.5, 1), sy); g.lineTo(xOf(4.5, 1), sy); g.stroke(); g.restore();
    if (padFlash[0] > 0.05) { g.fillStyle = 'rgba(255,154,46,' + (0.55 * padFlash[0]) + ')'; g.fillRect(xOf(0.5, 1), sy - 9 * D, laneW * 4, 18 * D); }
    // the pads: crosshair targets (the Morthane logo)
    const nowP = performance.now();
    // the kick: the whole strike line answers
    { const fx = padFx[0], age = fx ? nowP - fx.t : 1e9;
      if (age < 450) { const k = 1 - age / 450, col = fx.kind === 'perfect' ? '230,255,200' : fx.kind === 'good' ? '255,210,61' : '255,77,61';
        g.fillStyle = 'rgba(' + col + ',' + (0.55 * k) + ')'; g.fillRect(xOf(0.5, 1), sy - 10 * D, laneW * 4, 20 * D); } }
    for (let l = 1; l <= 4; l++) { const fx = padFx[l], age = fx ? nowP - fx.t : 1e9, k = Math.max(0, 1 - age / 450);
      const shakeX = fx && fx.kind === 'miss' && age < 250 ? Math.sin(age * 0.12) * 6 * D * (1 - age / 250) : 0;
      const x = xOf(l, 1) + shakeX, r = laneW * 0.34 * (fx && fx.kind === 'perfect' ? 1 + 0.25 * k : 1), L = LANES[l], f = padFlash[l];
      g.save(); g.translate(x, sy); g.scale(1, 0.45);
      g.fillStyle = L.dark + 'cc'; g.beginPath(); g.arc(0, 0, r, 0, 6.283); g.fill();
      g.strokeStyle = L.col; g.lineWidth = 3 * D; g.beginPath(); g.arc(0, 0, r, 0, 6.283); g.stroke();
      g.lineWidth = 1.5 * D; g.beginPath(); g.arc(0, 0, r * 0.55, 0, 6.283); g.stroke();
      g.beginPath(); for (const [a, b] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) { g.moveTo(a * r * 0.75, b * r * 0.75); g.lineTo(a * r * 1.25, b * r * 1.25); } g.stroke();
      if (f > 0.05) { g.fillStyle = L.col + Math.round(f * 220).toString(16).padStart(2, '0'); g.beginPath(); g.arc(0, 0, r, 0, 6.283); g.fill(); }
      if (k > 0) {
        if (fx.kind === 'perfect') { g.fillStyle = 'rgba(240,255,220,' + (0.85 * k) + ')'; g.beginPath(); g.arc(0, 0, r * 0.7, 0, 6.283); g.fill();
          g.strokeStyle = 'rgba(166,226,46,' + k + ')'; g.lineWidth = 5 * D; g.beginPath(); g.arc(0, 0, r * (1 + (1 - k) * 0.9), 0, 6.283); g.stroke(); }
        else if (fx.kind === 'good') { g.strokeStyle = 'rgba(255,210,61,' + k + ')'; g.lineWidth = 6 * D; g.beginPath(); g.arc(0, 0, r * 1.05, 0, 6.283); g.stroke(); }
        else if (fx.kind === 'miss') { g.fillStyle = 'rgba(255,77,61,' + (0.7 * k) + ')'; g.beginPath(); g.arc(0, 0, r, 0, 6.283); g.fill();
          g.strokeStyle = 'rgba(255,230,225,' + k + ')'; g.lineWidth = 6 * D; g.beginPath(); g.moveTo(-r * 0.5, -r * 0.5); g.lineTo(r * 0.5, r * 0.5); g.moveTo(r * 0.5, -r * 0.5); g.lineTo(-r * 0.5, r * 0.5); g.stroke(); }
        else if (fx.kind === 'ghost' && Math.floor(age / 60) % 2 === 0) { g.strokeStyle = 'rgba(255,77,61,' + k + ')'; g.lineWidth = 4 * D; g.beginPath(); g.arc(0, 0, r * 0.9, 0, 6.283); g.stroke(); }
      }
      g.restore();
      // the word above the pad, floating up
      if (fx && age < 700) { const kk = 1 - age / 700, ms = fx.err != null ? Math.round(Math.abs(fx.err) * 1000) : 0;
        const txt = fx.kind === 'perfect' ? 'PERFECT' : fx.kind === 'good' ? (fx.err < 0 ? '◂ EARLY ' + ms : 'LATE ' + ms + ' ▸') : fx.kind === 'miss' ? 'MISS' : '✕';
        g.fillStyle = (fx.kind === 'perfect' ? 'rgba(220,255,180,' : fx.kind === 'good' ? 'rgba(255,210,61,' : 'rgba(255,90,70,') + kk + ')';
        g.font = 'bold ' + (13 * D) + 'px monospace'; g.textAlign = 'center'; g.fillText(txt, x, sy - laneW * 0.32 - (1 - kk) * 26 * D); }
      g.fillStyle = 'rgba(207,232,168,0.55)'; g.font = (10 * D) + 'px monospace'; g.textAlign = 'center'; g.fillText(['', 'SNR', 'HH/T1', 'RD/T2', 'CR/FT'][l], x, sy + r * 0.45 + 18 * D); }
    // the timing bar: every hit a tick (left early, right late), the green zone is perfect
    { const bw = laneW * 3.2, bx = cx - bw / 2, by = H - 40 * D, win = WIN * 1000, px = ms => bx + bw / 2 + Math.max(-1, Math.min(1, ms / win)) * bw / 2;
      g.fillStyle = 'rgba(255,210,61,0.12)'; g.fillRect(bx, by - 5 * D, bw, 10 * D);
      g.fillStyle = 'rgba(166,226,46,0.22)'; g.fillRect(px(-GREAT * 1000), by - 5 * D, px(GREAT * 1000) - px(-GREAT * 1000), 10 * D);
      g.fillStyle = 'rgba(232,255,200,0.8)'; g.fillRect(bx + bw / 2 - 1 * D, by - 9 * D, 2 * D, 18 * D);
      for (const e of G.errBar || []) { const a = Math.max(0.15, 1 - (nowP - e.t) / 8000); g.fillStyle = LANES[e.lane].col + Math.round(a * 255).toString(16).padStart(2, '0'); g.fillRect(px(e.err * 1000) - 1.5 * D, by - 7 * D, 3 * D, 14 * D); }
      const rec = (G.errBar || []).slice(-12); if (rec.length) { const avg = rec.reduce((a, b) => a + b.err, 0) / rec.length * 1000;
        g.fillStyle = '#e8ffc8'; g.beginPath(); g.moveTo(px(avg), by - 10 * D); g.lineTo(px(avg) - 6 * D, by - 18 * D); g.lineTo(px(avg) + 6 * D, by - 18 * D); g.closePath(); g.fill(); }
      g.fillStyle = 'rgba(207,232,168,0.5)'; g.font = (9 * D) + 'px monospace'; g.textAlign = 'right'; g.fillText('EARLY', bx - 8 * D, by + 3 * D); g.textAlign = 'left'; g.fillText('LATE', bx + bw + 8 * D, by + 3 * D); }
    // gems (far ones first), glowing as they come close
    const vis = [];
    for (const n of G.notes) { if (n.st === 1 || n.st === 3) continue; const dt = n.t - h; if (dt > look) break; if (dt < -0.12 * look) continue; vis.push(n); }
    for (let i = vis.length - 1; i >= 0; i--) {
      const n = vis[i], p = proj(n.t - h), miss = n.st === 2;
      g.save(); g.globalAlpha = miss ? 0.3 : 1;
      if (p.s > 0.45 && !miss) { g.shadowColor = LANES[n.lane].col; g.shadowBlur = 16 * D * p.s; }
      if (n.lane === 0) { const x0 = xOf(0.6, p.s), x1 = xOf(4.4, p.s), th = Math.max(3, laneW * 0.09 * p.s);
        g.fillStyle = miss ? '#ff4d3d' : LANES[0].col; g.fillRect(x0, p.y - th / 2, x1 - x0, th); g.shadowBlur = 0; g.fillStyle = '#ffffff55'; g.fillRect(x0, p.y - th / 2, x1 - x0, th * 0.35); }
      else { const x = xOf(n.lane, p.s), w = laneW * 0.7 * p.s, hh = w * 0.38, L = LANES[n.lane];
        if (n.cym) { g.fillStyle = miss ? '#ff4d3d' : L.col; g.beginPath(); g.ellipse(x, p.y, w * 0.55, hh * 0.75, 0, 0, 6.283); g.fill(); g.shadowBlur = 0;
          g.strokeStyle = '#00000088'; g.lineWidth = 1.5 * D; g.beginPath(); g.ellipse(x, p.y, w * 0.32, hh * 0.42, 0, 0, 6.283); g.stroke();
          g.fillStyle = '#ffffffaa'; g.beginPath(); g.ellipse(x, p.y - hh * 0.12, w * 0.12, hh * 0.18, 0, 0, 6.283); g.fill(); }
        else { g.fillStyle = L.dark; g.strokeStyle = miss ? '#ff4d3d' : L.col; g.lineWidth = Math.max(2, 4 * p.s * D);
          g.beginPath(); g.moveTo(x - w / 2 + hh * 0.3, p.y - hh / 2); g.lineTo(x + w / 2 - hh * 0.3, p.y - hh / 2); g.lineTo(x + w / 2, p.y); g.lineTo(x + w / 2 - hh * 0.3, p.y + hh / 2); g.lineTo(x - w / 2 + hh * 0.3, p.y + hh / 2); g.lineTo(x - w / 2, p.y); g.closePath(); g.fill(); g.stroke();
          g.shadowBlur = 0; g.fillStyle = L.col; g.fillRect(x - w * 0.28, p.y - hh * 0.1, w * 0.56, hh * 0.2); }
      }
      g.restore();
    }
    // hits: a ring + characters flying off
    const now = performance.now(); G.particles = G.particles.filter(pt => now - pt.t < 600);
    g.textAlign = 'center';
    for (const pt of G.particles) { const k = (now - pt.t) / 600, x = pt.lane ? xOf(pt.lane, 1) : cx, col = LANES[pt.lane].col, al = Math.round((1 - k) * 255).toString(16).padStart(2, '0');
      if (k < 0.5) { const kk = k * 2, r = laneW * (0.4 + kk * 0.7); g.strokeStyle = col + Math.round((1 - kk) * 255).toString(16).padStart(2, '0'); g.lineWidth = (4 * (1 - kk) + 1) * D;
        g.beginPath(); g.ellipse(x, sy, pt.lane ? r : laneW * 2.2 * (0.5 + kk), (pt.lane ? r : laneW * 0.6) * 0.42, 0, 0, 6.283); g.stroke(); }
      g.fillStyle = col + al; g.font = 'bold ' + (14 * D) + 'px monospace';
      for (const c of pt.chars) g.fillText(c.ch, x + c.vx * k * 120 * D, sy + c.vy * k * 120 * D + k * k * 60 * D); }
    VIS.after(g, W, H, D);
    if (G.flashBad > 0.05) { g.fillStyle = 'rgba(255,77,61,' + (0.1 * G.flashBad) + ')'; g.fillRect(0, 0, W, H); G.flashBad *= 0.85; }
    if (Q('dh-radar').offsetParent) radar(h);
    VIS.meter(h);
    if (nowF - (G.deckAt || 0) > 140) { G.deckAt = nowF; told(); }
    hud(h);
    if (G.loop) { if (!G.paused && h >= G.loop.to) loopPass(); }
    else if (!G.paused && h > G.end) finish();
  }
  function hud(h) {
    const total = G.notes.filter(n => n.st !== 3).length, judged = G.notes.filter(n => n.st === 1 || n.st === 2).length, hitNow = G.notes.filter(n => n.st === 1).length;
    Q('dh-score').textContent = String(G.score).padStart(7, '0');
    const acc = judged ? Math.min(1, hitNow / judged) : 0, bars = Math.max(0, Math.min(14, Math.round(acc * 14)));
    Q('dh-acc').textContent = '[' + '█'.repeat(bars) + '░'.repeat(14 - bars) + '] ' + pad2(Math.round(acc * 100), 3) + '%\n' + hitNow + ' / ' + total + ' HITS';
    Q('dh-combo').textContent = G.combo; Q('dh-mult').textContent = G.combo >= 10 ? '×' + Math.min(4, 1 + Math.floor(G.combo / 10)) : '';
    Q('dh-sect').textContent = h > 0 ? sectAt(h) : 'STANDBY';
    Q('dh-loop').textContent = G.loop ? 'LOOP: ' + G.loop.name + '  //  ' + Math.round(G.rate * 100) + '% SPEED  //  PASS ' + G.loop.pass + (G.loop.last != null ? '  //  LAST ' + G.loop.last + '%' : '') : '';
    Q('dh-prog').style.width = Math.max(0, Math.min(100, 100 * h / G.end)) + '%';
    const c = G.count && G.count.find(k => h >= k.t && h < k.t + (G.count[1] ? G.count[1].t - G.count[0].t : 0.5));
    Q('dh-count').textContent = c ? c.n : '';
    Q('dh-armed').textContent = c ? 'SYSTEM ARMED' : (h < (G.count && G.count[0] ? G.count[0].t : 0) ? 'STAND BY' : '');
    const tm = Q('dh-timing');
    if (performance.now() - G.lastJudge < 700 && G.lastErr != null) {
      const ms = Math.round(G.lastErr * 1000), great = Math.abs(G.lastErr) <= GREAT;
      tm.textContent = great ? '>> PERFECT <<' + (Math.abs(ms) > 8 ? ' ' + (ms > 0 ? '+' : '') + ms + 'MS' : '') : (ms > 0 ? 'LATE +' : 'EARLY ') + ms + 'MS';
      tm.style.color = great ? '#a6e22e' : ms > 0 ? '#3db8ff' : '#ffd23d'; tm.style.textShadow = '0 0 12px ' + tm.style.color; tm.classList.add('show');
    } else tm.classList.remove('show');
  }

  /* ---------- pause / results ---------- */
  function pause() {
    if (!G || G.paused) return; G.pauseAt = heard(); G.paused = true; stopAudio();
    Q('dh-parts-pick').innerHTML = G.chart.sections.map((s, i) => '<button data-sec="' + i + '">' + esc(s.name) + '</button>').join('') || '<span class="dh-note">This song has no parts marked.</span>';
    Q('dh-pause').hidden = false; told();
  }
  function resume(from) { Q('dh-pause').hidden = true; if (!G) return; const at = from != null ? from : Math.max(0, G.pauseAt - 1);
    for (const n of G.notes) { if (n.t >= at - 0.05 && n.st !== 1 && n.st !== 2) n.st = 0; else if (n.t < at - 0.05 && n.st === 0) n.st = 3; }
    G.paused = false; play(at); told(); }
  Q('dh-resume').addEventListener('click', () => resume());
  Q('dh-restart').addEventListener('click', () => { Q('dh-pause').hidden = true; const o = G; stopAudio(); G = null; o.loop ? begin(o, o.loop.from, Object.assign({}, o.loop, { pass: 1, last: null })) : o.again(); });
  Q('dh-quit').addEventListener('click', () => { Q('dh-pause').hidden = true; toMenu(); });
  Q('dh-parts-pick').addEventListener('click', e => { const b = e.target.closest('[data-sec]'); if (b) startLoop(+b.dataset.sec); });
  function startLoop(i) {
    const secs = G.chart.sections, s0 = secs[i], s1 = secs[i + 1];
    const loop = { i, from: s0.t, to: s1 ? s1.t : G.end - 2, name: s0.name, pass: 1, rate: Math.min(CFG.speed, 0.7), clean: 0, last: null };
    Q('dh-pause').hidden = true; const o = G; stopAudio(); G = null; begin(o, loop.from, loop);
    log('LOOP ' + loop.name + ' @ ' + Math.round(loop.rate * 100) + '% SPEED', 's');
  }
  // the end of a pass: faster when it was clean, a bit slower when it was rough, then go again
  function loopPass() {
    const L = G.loop, inside = G.notes.filter(n => n.t >= L.from - 0.05 && n.t < L.to - 0.02);
    const judged = inside.filter(n => n.st === 1 || n.st === 2).length, acc = judged ? inside.filter(n => n.st === 1).length / judged : 0;
    L.last = Math.round(acc * 100);
    if (acc >= 0.9) { if (L.rate >= 1) log('PART MASTERED AT FULL SPEED (' + L.last + '%)', 's'); L.rate = Math.min(1, Math.round((L.rate + 0.05) * 100) / 100); L.clean++; log('PASS ' + L.pass + ': ' + L.last + '% CLEAN :: SPEED UP TO ' + Math.round(L.rate * 100) + '%', 's'); }
    else if (acc < 0.7) { L.rate = Math.max(0.5, Math.round((L.rate - 0.05) * 100) / 100); log('PASS ' + L.pass + ': ' + L.last + '% :: SLOWING TO ' + Math.round(L.rate * 100) + '%', 'm'); }
    else log('PASS ' + L.pass + ': ' + L.last + '% :: SAME SPEED, AGAIN', 'y');
    L.pass++;
    for (const n of inside) { n.st = 0; n.counted = false; n.auto = 0; }
    G.rate = L.rate; play(L.from); drawTempo();
  }

  // the analysis: per pad how early/late and how steady, offbeats vs the beat, where the misses are
  function tips(o) {
    const out = [], L = o.hitLog, ms = x => Math.round(x * 1000);
    if (L.length < 12) return [['Play a little longer for an analysis.', '']];
    const stats = arr => { const m = arr.reduce((a, b) => a + b, 0) / arr.length, sd = Math.sqrt(arr.reduce((a, b) => a + (b - m) * (b - m), 0) / arr.length); return { m, sd, n: arr.length }; };
    const lanes = [0, 1, 2, 3, 4].map(l => { const e = L.filter(x => x.lane === l).map(x => x.err); const hs = L.filter(x => x.lane === l), cy = hs.filter(x => x.cym === true).length, tm = hs.filter(x => x.cym === false).length;
      return e.length >= 4 ? Object.assign(stats(e), { l, name: cy || tm ? LNAME(l, cy >= tm) : LANES[l].key }) : null; }).filter(Boolean);
    const bias = lanes.slice().sort((a, b) => Math.abs(b.m) - Math.abs(a.m))[0];
    if (bias && Math.abs(bias.m) >= 0.008) out.push([bias.name + (bias.m < 0 ? ' rushes ' : ' drags ') + Math.abs(ms(bias.m)) + ' ms on average.', bias.m < 0 ? 'You play it ahead of the beat: relax into it, let it land a hair later.' : 'You play it behind the beat: anticipate it a little.']);
    const loose = lanes.slice().sort((a, b) => b.sd - a.sd)[0];
    if (loose && loose.sd >= 0.015) out.push([loose.name + ' is the least steady: ±' + ms(loose.sd) + ' ms spread.', 'Slow it down (Speed in settings) and aim for every hit landing the same.']);
    // where in the beat: on the beat, the "and", the e/a
    const B = o.chart.beats, pos = t => { let lo = 0, hi = B.length - 2; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (B[mid] <= t) lo = mid; else hi = mid - 1; } const len = (B[lo + 1] || B[lo] + 0.5) - B[lo]; return ((t - B[lo]) / len + 1) % 1; };
    const cls = p => p < 0.12 || p > 0.88 ? 'on' : p > 0.38 && p < 0.62 ? 'and' : 'ea';
    const by = { on: [], and: [], ea: [] }; for (const x of L) if (B.length > 1) by[cls(pos(x.t))].push(x.err);
    if (by.on.length >= 6 && by.and.length >= 6) { const d = stats(by.and).m - stats(by.on).m;
      if (Math.abs(d) >= 0.008) out.push(['Your offbeats ("and") are ' + Math.abs(ms(d)) + ' ms ' + (d > 0 ? 'later' : 'earlier') + ' than your downbeats.', 'Count the "and" out loud while you play; keep the hi-hat even.']); }
    if (by.ea.length >= 6 && by.on.length >= 6) { const d = stats(by.ea).m - stats(by.on).m;
      if (Math.abs(d) >= 0.01) out.push(['Your 16ths ("e" and "a") are ' + Math.abs(ms(d)) + ' ms ' + (d > 0 ? 'late' : 'early') + '.', 'Practise the 16th warm-up slowly with the click.']); }
    // misses per pad
    const missBy = [0, 1, 2, 3, 4].map(l => ({ l, miss: o.notes.filter(n => n.lane === l && n.st === 2).length, all: o.notes.filter(n => n.lane === l && (n.st === 1 || n.st === 2)).length })).filter(x => x.all >= 5).sort((a, b) => b.miss / b.all - a.miss / a.all)[0];
    if (missBy && missBy.miss / missBy.all >= 0.15) out.push(['Most misses on ' + LANES[missBy.l].key.replace(' · ', '/') + ': ' + missBy.miss + ' of ' + missBy.all + '.', 'Use PRACTICE A PART (pause menu) on the part where it happens.']);
    if (!out.length) out.push(['Tight: no clear weak spot.', 'Try it 5% faster, or the next warm-up.']);
    out.push(['', lanes.map(x => x.name.split(' ')[0] + ' ' + (x.m >= 0 ? '+' : '') + ms(x.m) + 'ms ±' + ms(x.sd)).join('   ·   ')]);
    return out.slice(0, 5);
  }
  function finish() {
    stopAudio(); const o = G; G.paused = true; G.pauseAt = G.end;
    root.classList.remove('overdrive'); root.classList.add('poweroff'); setTimeout(() => root.classList.remove('poweroff'), 700);
    const judged = o.notes.filter(n => n.st === 1 || n.st === 2).length, acc = judged ? Math.round(100 * o.hits / judged) : 0;
    const avg = o.errs.length ? o.errs.reduce((a, b) => a + b, 0) / o.errs.length * 1000 : 0;
    Q('dh-r-title').textContent = '> TARGET: ' + o.title.toUpperCase() + (o.rate < 1 ? ' @ ' + Math.round(o.rate * 100) + '% SPEED' : '') + '  // STATUS: ' + (acc >= 70 ? 'ZONE CLEARED' : 'MORE TRAINING REQUIRED');
    const rank = acc >= 97 ? 'S' : acc >= 90 ? 'A' : acc >= 80 ? 'B' : acc >= 65 ? 'C' : 'D';
    lastResult = { rank, acc, score: o.score, best: o.maxCombo, avg: Math.abs(avg) < 3 ? 'SPOT ON' : (avg > 0 ? '+' : '-') + Math.round(Math.abs(avg)) + 'MS ' + (avg > 0 ? 'LATE' : 'EARLY') };
    setTimeout(told, 50);
    Q('dh-r-rank').textContent = rank; Q('dh-r-rank').className = 'stamp' + (rank === 'D' ? ' bad' : '');
    Q('dh-r-big').innerHTML = [[acc + '%', 'HIT RATE'], [String(o.score).padStart(7, '0'), 'SCORE'], [o.maxCombo, 'BEST STREAK'], [(Math.abs(avg) < 3 ? 'SPOT ON' : (avg > 0 ? '+' : '-') + Math.round(Math.abs(avg)) + 'MS ' + (avg > 0 ? 'LATE' : 'EARLY')), 'AVERAGE TIMING']]
      .map(([b, s]) => '<div><b>' + b + '</b><small>' + s + '</small></div>').join('');
    const rows = Object.values(o.bySect).filter(s => s.notes).sort((a, b) => a.t - b.t);
    Q('dh-r-parts').innerHTML = rows.map(s => { const p = Math.round(100 * s.hits / s.notes), e = s.hits ? Math.round(s.err / s.hits * 1000) : 0;
      const cls = p >= 90 ? 'good' : p >= 70 ? 'ok' : 'bad', n = Math.round(p / 5);
      return '<div><b>' + esc(s.name) + '</b><span class="' + cls + '">[' + '█'.repeat(n) + '░'.repeat(20 - n) + ']</span><span class="' + cls + '">' + p + '%</span><span>' + (s.hits ? (Math.abs(e) < 6 ? 'SPOT ON' : (e > 0 ? 'LATE +' : 'EARLY ') + e + 'MS') : '—') + '</span></div>'; }).join('') || '<span class="dh-note">No parts marked in this song.</span>';
    Q('dh-r-tips').innerHTML = tips(o).map(t => '<div>' + esc(t[0]) + (t[1] ? '<br><span class="t">' + esc(t[1]) + '</span>' : '') + '</div>').join('');
    Q('dh-results').hidden = false; G.done = true;
  }
  Q('dh-again').addEventListener('click', () => { Q('dh-results').hidden = true; const o = G; G = null; o.again(); });
  Q('dh-back').addEventListener('click', () => { Q('dh-results').hidden = true; toMenu(); });

  function toMenu() { boot(); stopAudio(); G = null; Q('dh-settings').hidden = true; Q('dh-cal').hidden = true; Q('dh-hud').hidden = true; Q('dh-menu').hidden = false; Q('dh-pause').hidden = true; Q('dh-results').hidden = true; loadLists(); }

  /* ---------- settings ---------- */
  function drawSettings() {
    Q('dh-speed').value = CFG.speed; Q('dh-speed-v').textContent = Math.round(CFG.speed * 100) + '%';
    Q('dh-look').value = CFG.ns || 1; Q('dh-look-v').textContent = (CFG.ns || 1).toFixed(1) + '×';
    Q('dh-off-v').textContent = CFG.calibrated ? 'Calibrated: ' + (CFG.offset > 0 ? '+' : '') + CFG.offset + ' ms delay is taken off every hit.' : 'Not calibrated yet: do it once, it takes 20 seconds.';
    Q('dh-drums').textContent = CFG.drumsAudio ? 'ON' : 'OFF'; Q('dh-click').textContent = CFG.click ? 'ON' : 'OFF';
  }
  Q('dh-speed').addEventListener('input', e => { CFG.speed = +e.target.value; saveCfg(); drawSettings(); drawTempo(); });
  Q('dh-look').addEventListener('input', e => { CFG.ns = +e.target.value; saveCfg(); drawSettings(); });
  Q('dh-set-open').addEventListener('click', () => { Q('dh-menu').hidden = true; Q('dh-settings').hidden = false; drawSettings(); drawPads(); });
  Q('dh-set-done').addEventListener('click', () => { Q('dh-settings').hidden = true; learn = null; Q('dh-menu').hidden = false; });
  Q('dh-drums').addEventListener('click', () => { CFG.drumsAudio = !CFG.drumsAudio; saveCfg(); drawSettings(); });
  Q('dh-click').addEventListener('click', () => { CFG.click = !CFG.click; saveCfg(); drawSettings(); });

  /* ---------- calibration: hit along with 16 clicks, the median delay becomes the timing offset ---------- */
  const CAL = { on: false };
  (() => {
    const N = 16, BEAT = 0.6; let t0 = 0, errs = [], timer = 0;
    CAL.start = () => {
      if (ctx.state !== 'running') ctx.resume();
      errs = []; CAL.on = true; Q('dh-cal-r').textContent = ''; Q('dh-cal-start').disabled = true;
      const out = ctx.createGain(); out.connect(ctx.destination); t0 = ctx.currentTime + 1.5;
      for (let k = 0; k < N; k++) { const at = t0 + k * BEAT, o = ctx.createOscillator(), gn = ctx.createGain(); o.frequency.value = k % 4 ? 1100 : 1700;
        gn.gain.setValueAtTime(0.35, at); gn.gain.exponentialRampToValueAtTime(0.001, at + 0.05); o.connect(gn).connect(out); o.start(at); o.stop(at + 0.06); }
      clearInterval(timer); timer = setInterval(() => { const k = Math.floor((ctx.currentTime - lat() - t0) / BEAT + 0.001);
        Q('dh-cal-n').textContent = k < 0 ? 'GET READY' : k < 2 ? 'LISTEN ' + (k + 1) : k < N ? String((k % 4) + 1) : '…';
        if (ctx.currentTime - t0 > N * BEAT + 0.6) CAL.done(); }, 25);
    };
    CAL.hit = ago => { const t = ctx.currentTime - lat() - ago, k = Math.round((t - t0) / BEAT); if (k < 2 || k >= N) return; const e = t - (t0 + k * BEAT); if (Math.abs(e) < 0.25) errs.push(e); };
    CAL.stop = () => { clearInterval(timer); CAL.on = false; Q('dh-cal-start').disabled = false; };
    CAL.done = () => {
      CAL.stop();
      if (errs.length < 8) { Q('dh-cal-n').textContent = 'AGAIN?'; Q('dh-cal-r').textContent = 'Only ' + errs.length + ' hits came in. Is the drum module connected? Try again.'; return; }
      const s = errs.slice().sort((a, b) => a - b), med = s[s.length >> 1], spread = s[Math.floor(s.length * 0.8)] - s[Math.floor(s.length * 0.2)];
      CFG.offset = Math.round(med * 1000); CFG.calibrated = true; saveCfg();
      Q('dh-cal-n').textContent = (CFG.offset >= 0 ? '+' : '') + CFG.offset + ' MS';
      Q('dh-cal-r').textContent = 'Saved: your setup has ' + Math.abs(CFG.offset) + ' ms ' + (CFG.offset >= 0 ? 'delay' : 'lead') + ', and every hit is corrected by that from now on.' + (spread > 0.04 ? ' Your hits were quite spread out; run it again calmly if you like.' : '');
    };
  })();
  Q('dh-cal-go').addEventListener('click', () => { Q('dh-settings').hidden = true; Q('dh-cal').hidden = false; Q('dh-cal-n').textContent = 'READY'; Q('dh-cal-r').textContent = ''; });
  Q('dh-cal-start').addEventListener('click', () => CAL.start());
  Q('dh-cal-back').addEventListener('click', () => { CAL.stop(); Q('dh-cal').hidden = true; Q('dh-settings').hidden = false; drawSettings(); });

  /* ---------- the Stream Deck: what it shows (deckState) and what it asks (deck) ---------- */
  let deckSel = 0, deckPart = 0, lastResult = null;
  function deckList() { return [...WARM.map(w => ({ k: 'w', o: w, name: w.name, info: w.artist })), ...MOR.filter(m => m.notes).map(m => ({ k: 'm', o: m, name: m.name, info: m.bpm + ' BPM' })), ...CH.map(c => ({ k: 'c', o: c, name: c.name, info: c.artist || '' }))]; }
  function deckState() {
    const list = deckList(); deckSel = Math.max(0, Math.min(list.length - 1, deckSel));
    if (!G) { const it = list[deckSel] || {}; return { mode: 'menu', sel: deckSel, count: list.length, selName: it.name || 'No songs', selInfo: it.info || '' }; }
    if (G.done && lastResult) return Object.assign({ mode: 'results' }, lastResult);
    const h = G.paused ? G.pauseAt : heard(), look = 1.6 / (CFG.ns || 1) * G.rate, span = look * 1.6 + 1;
    const notes = []; for (const n of G.notes) { if (n.t < h - 0.3) continue; if (n.t > h + span) break; if (n.st === 1 || n.st === 3) continue; notes.push([+n.t.toFixed(3), n.lane, n.cym ? 1 : 0, n.st === 2 ? 1 : 0]); if (notes.length > 90) break; }
    const judged = G.notes.filter(n => n.st === 1 || n.st === 2).length, hitNow = G.notes.filter(n => n.st === 1).length, secs = G.chart.sections;
    deckPart = Math.max(0, Math.min(secs.length - 1, deckPart));
    return { mode: G.paused ? 'pause' : 'play', h: +h.toFixed(3), at: Date.now(), rate: G.rate, look: 1.6 / (CFG.ns || 1), ns: CFG.ns || 1, drums: !!CFG.drumsAudio, notes,
      beats: G.chart.beats.filter(b => b > h - 0.2 && b < h + span).map(b => +b.toFixed(3)), sections: secs.filter(x => x.t > h && x.t < h + span).map(x => ({ t: x.t, name: x.name })),
      sect: h > 0 ? sectAt(h) : '', combo: G.combo, mult: Math.min(4, 1 + Math.floor(G.combo / 10)), over: root.classList.contains('overdrive'), score: G.score,
      acc: judged ? Math.round(100 * hitNow / judged) : 0, err: G.lastErr != null ? Math.round(G.lastErr * 1000) : null, errAt: Date.now() - (performance.now() - G.lastJudge),
      partName: secs[deckPart] ? secs[deckPart].name : '', loop: G.loop ? { pass: G.loop.pass } : null };
  }
  function deck(a, v) {
    const list = deckList();
    if (a === 'exit') return close();
    if (a === 'sel') { deckSel = Math.max(0, Math.min(list.length - 1, deckSel + v)); return; }
    if (a === 'start') { const it = list[deckSel]; if (!it) return; Q('dh-settings').hidden = true; Q('dh-cal').hidden = true; if (it.k === 'w') startClone(it.o, '/app/warmups/'); else if (it.k === 'm') startMorthane(it.o); else startClone(it.o); return; }
    if (a === 'ns') { CFG.ns = Math.max(0.6, Math.min(2.5, Math.round(((CFG.ns || 1) + v) * 10) / 10)); saveCfg(); drawSettings(); return; }
    if (a === 'drums') { CFG.drumsAudio = !CFG.drumsAudio; saveCfg(); drawSettings(); if (G && !G.paused && !G.done) { G.pauseAt = heard(); G.paused = true; stopAudio(); resume(); } toast('Drums in the mix: ' + (CFG.drumsAudio ? 'ON' : 'OFF')); return; }
    if (a === 'speed') { setTempo((G && !G.done ? G.rate : CFG.speed) + v); toast('Tempo ' + Math.round((G ? G.rate : CFG.speed) * 100) + '%'); return; }
    if (!G) return;
    if (a === 'pause') return pause();
    if (a === 'resume') return resume();
    if (a === 'restart') return Q('dh-restart').click();
    if (a === 'part') { deckPart = Math.max(0, Math.min(G.chart.sections.length - 1, deckPart + v)); return; }
    if (a === 'loop') { if (G.chart.sections.length) { Q('dh-pause').hidden = true; startLoop(deckPart); } return; }
    if (a === 'again') return Q('dh-again').click();
    if (a === 'back') return Q('dh-back').click();
  }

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
    if (e.code === 'Escape') { e.preventDefault();
      if (!Q('dh-cal').hidden) { CAL.stop(); Q('dh-cal').hidden = true; Q('dh-settings').hidden = false; drawSettings(); }
      else if (!Q('dh-settings').hidden) { Q('dh-settings').hidden = true; learn = null; Q('dh-menu').hidden = false; }
      else if (G && !G.paused) pause(); else if (G && !Q('dh-pause').hidden) resume(); else if (!G) close(); return; }
    if (e.repeat) return;
    if (G && !G.done && (e.code === 'Minus' || e.code === 'NumpadSubtract')) { e.preventDefault(); return setTempo(G.rate - 0.05); }
    if (G && !G.done && (e.code === 'Equal' || e.code === 'NumpadAdd')) { e.preventDefault(); return setTempo(G.rate + 0.05); }
    if (KEYS[e.code] != null) { e.preventDefault(); hit(KEYS[e.code], 0); }
  }, true);
  window.DRUMHERO = { open, close, deckState, deck, isOpen: () => !root.hidden, _cal: CAL, _vis: VIS, _cfg: () => CFG, parseMidi, chartFromMid, chartFromText, chartFromSong, _state: () => G, _heard: () => (G ? heard() : 0), _hit: hit };
})();
