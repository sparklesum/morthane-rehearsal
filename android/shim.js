/* =====================================================================
   MORTHANE REHEARSAL – ANDROID BRIDGE
   On the Mac a Node plugin sits between the Stream Deck and this page.
   On Android there is no Node: this file does its job inside the page.
   - the page's calls to the plugin (/state, /save, /bible, /fun/…, the
     /events stream) are answered here;
   - the deck logic is the plugin's own core.js / fun.js / render.js
     (bundled in /android/deck-lib.js), unchanged;
   - key and strip pictures are drawn here (SVG -> JPEG) and sent to the
     Stream Deck + by the Android side (AndroidDeck).
   ===================================================================== */
(function () {
  'use strict';
  const A = window.AndroidDeck;
  // one-click update (Updater.java): same interface as the desktop app, so the page's version button works here too
  if (A && A.updStatus) {
    const st = () => { try { return JSON.parse(A.updStatus()); } catch (e) { return {}; } };
    window.MORTHANE_UPDATER = {
      status: async () => st(),
      check: async () => { const before = st().checked || 0; A.updCheck();
        for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 250)); const s = st(); if ((s.checked || 0) !== before) return s; } return st(); },
      install: async () => { A.updInstall(); return st(); },
    };
  }
  if (!A) return;

  /* ---------- Commands to the page: a stand-in for EventSource('/events') ---------- */
  const streams = [];
  const RealES = window.EventSource;
  window.EventSource = function (url) {
    if (!/\/events$/.test(String(url).split('?')[0])) return new RealES(url);
    const es = { onopen: null, onmessage: null, onerror: null, readyState: 1, close() { this.readyState = 2; const i = streams.indexOf(es); if (i >= 0) streams.splice(i, 1); } };
    streams.push(es);
    setTimeout(() => { if (es.onopen) es.onopen({}); }, 30);
    return es;
  };
  function command(c) { const data = JSON.stringify(c); for (const es of streams.slice()) if (es.onmessage) es.onmessage({ data }); }

  /* ---------- Storage of the fun page (names, phrases, scores, voice) ---------- */
  const store = {
    load: () => { try { return JSON.parse(localStorage.getItem('morthane-fun')); } catch (e) { return null; } },
    save: d => { try { localStorage.setItem('morthane-fun', JSON.stringify(d)); } catch (e) {} },
  };

  /* ---------- Short sounds (soundboard, games) ---------- */
  let sfxCtx = null; const sfx = new Map(); let playing = [];
  async function playUrl(url) {
    try {
      sfxCtx = sfxCtx || new AudioContext(); if (sfxCtx.state !== 'running') sfxCtx.resume();
      if (!sfx.has(url)) sfx.set(url, fetch(url).then(r => r.arrayBuffer()).then(b => sfxCtx.decodeAudioData(b)));
      const buf = await sfx.get(url), s = sfxCtx.createBufferSource(); s.buffer = buf; s.connect(sfxCtx.destination); s.start();
      playing.push(s); s.onended = () => { playing = playing.filter(x => x !== s); };
    } catch (e) { sfx.delete(url); }
  }
  function stopSounds() { for (const s of playing) try { s.stop(); } catch (e) {} playing = []; try { A.stopSay(); } catch (e) {} }

  const stats = { battery: null, charging: false, cpu: 0 };
  function readStats() { try { Object.assign(stats, JSON.parse(A.stats())); } catch (e) {} }
  readStats(); setInterval(readStats, 5000);

  const realFetch = window.fetch.bind(window);
  const getJSON = async u => (await realFetch(u, { cache: 'no-store' })).json();

  /* ---------- Song data: lyrics for the fun page, phrases for the robot voice ---------- */
  let SONGS = [];                     // [{ folder, s }]
  async function loadSongs() {
    try {
      const set = await getJSON('/songs/setlist.json');
      SONGS = await Promise.all(set.order.map(async f => ({ folder: f, s: await getJSON('/songs/' + encodeURIComponent(f) + '/song.json') })));
    } catch (e) { SONGS = []; }
  }
  function voicePhrases() {
    const out = ['one', 'two', 'three', 'four'];
    for (const { s } of SONGS) out.push(s.name, ...s.parts.map(p => p.name), ...s.parts.map(p => p.cue).filter(Boolean));
    return out;
  }
  let lyricCache = null;
  function lyrics() {
    if (lyricCache) return lyricCache;
    lyricCache = [];
    for (const { s } of SONGS) for (const p of s.parts) for (const l of p.lyrics || []) if (l.length > 6 && !/^[<(]/.test(l)) lyricCache.push(l);
    return lyricCache;
  }
  function makeVoice(redo) { try { A.makeVoice(JSON.stringify(voicePhrases()), !!redo); } catch (e) {} }

  const CLASSICS = [['badum', 'BA-DUM TSS', 'the rimshot'], ['drumroll', 'DRUM ROLL', 'and… crash'], ['horn', 'AIR HORN', ''], ['sadtrombone', 'SAD TROMBONE', 'wah wah waaah'],
    ['dundun', 'DUN DUN DUNNN', 'drama'], ['tada', 'TA-DA', 'fanfare'], ['crickets', 'CRICKETS', 'awkward silence'], ['scratch', 'RECORD SCRATCH', 'wait, what'],
    ['gong', 'GONG', ''], ['braam', 'BRAAAM', 'trailer'], ['crowd', 'CROWD', 'cheering'], ['win', 'WIN', ''], ['lose', 'WRONG', 'buzzer'], ['glitch', 'GLITCH', '']];

  /* ---------- The deck logic (the plugin's own code) ---------- */
  let CORE = null, FUNX = null, R = null;
  const say = (text, v) => { v = v || (FUNX && FUNX.data().voice) || {}; try { A.say(String(text), v.name || '', +v.rate || 190, +v.pitch || 0); } catch (e) {} };
  function startDeck() {
    const lib = window.__MORTHANE_LIB; if (!lib) { console.error('deck-lib missing'); return; }
    R = lib.R;
    const CFG = lib.CFG;
    FUNX = lib.createFun({
      R, stats, store,
      play: name => playUrl('/funwav/' + name + '.wav'),
      say: text => say(text),
      ownSounds: () => [], playOwn: () => {},
      lyrics,
    });
    CORE = lib.createCore(CFG, R, { command, stats, readStats, fun: FUNX, openApp: () => {} });
    window.__MORTHANE_CORE = CORE;                            // for testing
    for (let i = 0; i < 8; i++) CORE.KEYS.set('k' + i, { index: i });
    for (let i = 0; i < 4; i++) CORE.KEYS.set('d' + i, { index: i, dial: true });
    setInterval(draw, 100);
  }

  /* ---------- Pictures for the deck: SVG -> JPEG ---------- */
  const LAST = new Map();
  let drawing = false, deckOn = false;
  const cv = document.createElement('canvas'), g = cv.getContext('2d');
  function toJpeg(svg, w, h) {
    return new Promise(res => {
      const img = new Image();
      img.onload = () => { cv.width = w; cv.height = h; g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h); res(cv.toDataURL('image/jpeg', 0.9).split(',')[1]); };
      img.onerror = () => res(null);
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
  }
  async function draw() {
    if (!CORE || drawing) return;
    CORE.tick();
    if (!deckOn) return;
    drawing = true;
    try {
      for (const [ctx, svg, kind] of CORE.images()) {
        if (LAST.get(ctx) === svg) continue;
        const b64 = kind === 'dial' ? await toJpeg(svg, 200, 100) : await toJpeg(svg, 120, 120);
        if (!b64) continue;
        LAST.set(ctx, svg);
        const i = +ctx.slice(1);
        if (kind === 'dial') A.setStrip(i * 200, 200, 100, b64); else A.setKey(i, b64);
      }
    } finally { drawing = false; }
  }

  /* ---------- What the deck does ---------- */
  let keys = [false, false, false, false, false, false, false, false], dials = [false, false, false, false];
  window.__deckStatus = st => {
    const was = deckOn; deckOn = st === 'connected';
    if (deckOn && !was) LAST.clear();                         // a deck plugged in: draw everything
    const b = document.getElementById('b-deck'); if (b) b.className = 'badge ' + (deckOn ? 'ok' : 'bad');
    window.MORTHANE_DECK = st;
  };
  window.__deckKeys = k => {
    if (!CORE) return;
    k.forEach((d, i) => { if (d && !keys[i]) CORE.keyDown('k' + i); if (!d && keys[i]) CORE.keyUp('k' + i); });
    keys = k; wake(); draw();
  };
  window.__deckTurn = t => { if (!CORE) return; t.forEach((n, i) => { if (n) CORE.dialRotate('d' + i, n); }); wake(); draw(); };
  window.__deckPush = d => {
    if (!CORE) return;
    d.forEach((p, i) => { if (p && !dials[i]) CORE.dialDown('d' + i); if (!p && dials[i]) CORE.dialUp('d' + i); });
    dials = d; wake(); draw();
  };
  window.__deckTouch = (type, x) => {                         // tapping the strip above a dial = pushing it
    if (!CORE) return;
    if (type === 3) return;                                    // swipes: nothing (yet)
    CORE.touchTap('d' + Math.max(0, Math.min(3, Math.floor(x / 200)))); wake(); draw();
  };
  function wake() { try { const c = window.ctx; if (c && c.state !== 'running') c.resume(); } catch (e) {} }

  /* ---------- The page's calls to the plugin ---------- */
  const ok = (body, status) => new Response(body === undefined ? null : JSON.stringify(body), { status: status || (body === undefined ? 204 : 200), headers: { 'content-type': 'application/json' } });
  async function songFile(folder) { return getJSON('/songs/' + encodeURIComponent(folder) + '/song.json'); }
  const clip = (v, n) => String(v || '').slice(0, n);

  async function post(path, b) {
    switch (path) {
      case '/state': if (b && CORE) { CORE.update(b); draw(); } return ok();
      case '/save': {
        const folder = String(b.folder || '').split('/').pop(), s = await songFile(folder);
        b.parts.forEach((p, i) => { if (s.parts[i] && s.parts[i].name === p.name) { s.parts[i].bar = Math.max(1, Math.round(p.bar)); if (typeof p.cue === 'string') { if (p.cue.trim()) s.parts[i].cue = p.cue.trim().slice(0, 40); else delete s.parts[i].cue; } } });
        s.partsChecked = true;
        if (!A.saveSong(folder, JSON.stringify(s, null, 1))) return ok({ error: 'save failed' }, 500);
        await loadSongs(); lyricCache = null; makeVoice(false);       // a new cue word gets its voice clip
        return ok();
      }
      case '/bible': {
        const folder = String(b.folder || '').split('/').pop(), s = await songFile(folder), bi = b.bible || {};
        s.bible = { key: clip(bi.key, 30), tuning: clip(bi.tuning, 30), start: clip(bi.start, 60), end: clip(bi.end, 60), notes: clip(bi.notes, 2000) };
        (b.parts || []).forEach((p, i) => { if (s.parts[i] && s.parts[i].name === p.name) { if (p.notes) s.parts[i].notes = clip(p.notes, 1000); else delete s.parts[i].notes; if (Array.isArray(p.lyrics)) s.parts[i].lyrics = p.lyrics.slice(0, 60).map(l => clip(l, 200)); } });
        if (!A.saveSong(folder, JSON.stringify(s, null, 1))) return ok({ error: 'save failed' }, 500);
        await loadSongs(); lyricCache = null;
        return ok();
      }
      case '/fun/phrase': if (b && b.text) { FUNX.addPhrase(b.text); if (b.sayNow) say(b.text); } draw(); return ok();
      case '/fun/members': if (b) FUNX.setMembers(b.members); draw(); return ok();
      case '/fun/voice': {
        const d = FUNX.data();
        if (b && b.voice) d.voice = { name: String(b.voice.name || ''), rate: Math.max(90, Math.min(400, +b.voice.rate || 190)), pitch: Math.max(0, Math.min(100, +b.voice.pitch || 0)) };
        if (b && b.test) say(b.test, d.voice);
        if (b && (b.useForCues || b.cueVoice)) {                     // make the song cues again with this voice
          d.cueVoice = String(b.cueVoice || (d.voice && d.voice.name) || '');
          A.setCueVoice(d.cueVoice); makeVoice(true);
        }
        FUNX.setMembers(d.members); return ok();
      }
      case '/fun/play':
        if (b && b.id && CLASSICS.some(c => c[0] === b.id)) playUrl('/funwav/' + b.id + '.wav');
        return ok();
      case '/fun/say': if (b && b.text) say(String(b.text).slice(0, 300)); return ok();
      case '/fun/line': if (b && b.text) FUNX.addPhrase(b.text); if (b && b.del) FUNX.delPhrase(b.del); draw(); return ok();
      case '/fun/stop': stopSounds(); return ok();
    }
    return ok({ error: 'unknown' }, 404);
  }
  function get(path) {
    if (path === '/fun/state') {
      const d = FUNX.data(); let vs = {}; try { vs = JSON.parse(A.voiceState()); } catch (e) {}
      let voices = []; try { voices = JSON.parse(A.voices()); } catch (e) {}
      return ok({ phrases: d.phrases, members: d.members, scores: d.scores, voice: d.voice || { name: '', rate: 190, pitch: 0 }, cueVoice: d.cueVoice || '', voices,
        cueVersion: vs.version || 0, cueBusy: !!vs.busy, cueProgress: vs.total ? { done: vs.done, total: vs.total } : null });
    }
    if (path === '/fun/board') return ok({ classics: CLASSICS.map(([id, label, sub]) => ({ id, label, sub })), own: [], lines: FUNX.data().phrases });
    return null;
  }
  window.fetch = async function (input, opt) {
    opt = opt || {};
    const url = typeof input === 'string' ? input : input.url;
    const path = url.replace(location.origin, '').split('?')[0];
    if ((opt.method || 'GET').toUpperCase() === 'POST' && /^\/(state|save|bible|fun\/)/.test(path)) {
      if (!CORE && path !== '/state') await ready;
      let b = null; try { b = JSON.parse(opt.body || '{}'); } catch (e) {}
      try { return await post(path, b || {}); } catch (e) { console.error(path, e); return ok({ error: String(e) }, 500); }
    }
    if (/^\/fun\/(state|board)$/.test(path)) { await ready; return get(path); }
    // songs from the band's Google Drive (DriveSync.java); no REAPER on a phone
    if (path === '/sync/status') { let s = {}; try { s = JSON.parse(A.syncStatus()); } catch (e) {} return ok(s); }
    if (/^\/sync\/(now|check|backup)$/.test(path)) { A.syncRun(path.split('/')[2]); return ok(undefined, 202); }
    if (path === '/daw') return ok({ up: false, name: 'REAPER' });
    if (path === '/setlist/order') return ok({ ok: false, error: 'Change the order on a computer with Google Drive, or in REAPER' });
    if (path === '/setup/check') {                     // CHECK MY SETUP on the phone
      let s = {}; try { s = JSON.parse(A.syncStatus()); } catch (e) {}
      const r = [];
      r.push(s.error ? { name: 'Google Drive', state: 'bad', detail: s.error } : { name: 'Google Drive', state: s.lastCheck ? 'ok' : 'warn', detail: s.lastCheck ? 'the Morthane folder answers' : 'not checked yet – tap UPDATE NOW' });
      const src = A.songSource();
      r.push(src === 'none' ? { name: 'Songs', state: 'bad', detail: 'no songs yet – tap UPDATE NOW (needs internet once)' } : { name: 'Songs', state: 'ok', detail: 'on this phone' + (s.local && s.local.exported ? ' (version of ' + new Date(s.local.exported).toLocaleString() + ')' : '') });
      const d = A.deckStatus();
      r.push(/ok|ready|connected/i.test(d) ? { name: 'Stream Deck', state: 'ok', detail: 'connected over USB' } : { name: 'Stream Deck', state: 'warn', detail: 'not connected – only needed for the deck (USB, allow access when asked)' });
      return ok(r);
    }
    if (path.startsWith('/reaper/')) return ok({ ok: false, error: 'REAPER runs on a computer' });
    // Drum Hero songs on the phone (Charts.java); list and files come straight from the phone's storage
    if (path === '/charts/delete') { let b = {}; try { b = JSON.parse(opt.body || '{}'); } catch (e) {} return ok({ ok: A.chartDelete(String(b.id || '')) }); }
    if (path === '/charts/scan') return ok({ added: [], failed: [] });
    return realFetch(input, opt);
  };

  /* ---------- Songs: from the band's Google Drive (REAPER saves land there); a zip by hand as a backup plan ---------- */
  function songsPanel() {
    const side = document.querySelector('.side'); if (!side) return;
    const box = document.createElement('div');
    box.className = 'songsrc';
    box.innerHTML = '<h2>SONGS</h2>' +
      '<div class="srcnow" id="sync-live">From the band\'s Google Drive: what REAPER saved last.</div>' +
      '<button class="tbtn" id="sync-now">UPDATE NOW</button>' +
      '<button class="tbtn" id="sync-details">WHAT IS IT DOING? (DETAILS)</button>' +
      '<button class="tbtn" id="sync-backup">LOAD THE BACKUP VERSION</button>' +
      '<button class="tbtn" id="imp-zip">IMPORT A ZIP BY HAND</button>' +
      '<div class="srchelp">No internet? The songs you have keep working. Lyrics, cue words and notes come with REAPER\'s version.</div>';
    side.appendChild(box);
    box.querySelector('#sync-now').onclick = () => (typeof SYNC !== 'undefined' ? SYNC.now() : A.syncRun('now'));
    box.querySelector('#sync-backup').onclick = () => (typeof SYNC !== 'undefined' ? SYNC.backup() : A.syncRun('backup'));
    box.querySelector('#imp-zip').onclick = () => A.importZip();
    box.querySelector('#sync-details').onclick = () => { try { PANEL.show(true); } catch (e) {} };
  }
  let impEl = null;
  window.__importStatus = (text, done) => {
    if (!impEl) { impEl = document.createElement('div'); impEl.className = 'impstatus'; document.body.appendChild(impEl); }
    impEl.textContent = text; impEl.classList.add('on'); impEl.classList.toggle('done', !!done);
    clearTimeout(impEl._t);
    if (done || /failed/i.test(text)) impEl._t = setTimeout(() => impEl.classList.remove('on'), 6000);
  };

  /* ---------- MIDI: Android reads the drum module (Midi.java) and hands each note here, as Web MIDI for Drum Hero ---------- */
  (function () {
    const inputs = new Map(), access = { inputs, outputs: new Map(), onstatechange: null, sysexEnabled: false };
    function sync() {
      let list = []; try { list = JSON.parse(A.midiDevices()); } catch (e) {}
      const ids = new Set(list.map(d => String(d.id)));
      for (const k of [...inputs.keys()]) if (!ids.has(k)) inputs.delete(k);
      for (const d of list) if (!inputs.has(String(d.id))) inputs.set(String(d.id), { id: String(d.id), name: d.name, type: 'input', state: 'connected', onmidimessage: null });
    }
    window.__midiMsg = (id, st, note, vel) => {
      const i = inputs.get(String(id)) || (sync(), inputs.get(String(id)));
      if (i && i.onmidimessage) i.onmidimessage({ data: new Uint8Array([st, note, vel]), timeStamp: performance.now(), target: i });
    };
    window.__midiState = () => { sync(); if (access.onstatechange) access.onstatechange({}); if (window.__drumsChanged) window.__drumsChanged(); };
    try { if (A.midiSupported()) navigator.requestMIDIAccess = async () => { sync(); return access; }; } catch (e) {}
  })();

  /* ---------- Drum sounds: the phone's own drum engine (DrumEngine.java), for every hit, game or not ---------- */
  function drumsPanel() {
    const side = document.querySelector('.side'); if (!side) return;
    const box = document.createElement('div');
    box.className = 'songsrc drums';
    box.innerHTML = '<h2>DRUM SOUNDS</h2>' +
      '<div class="srcnow" id="dr-mod">…</div>' +
      '<label class="drrow"><input type="checkbox" id="dr-on"> play drum sounds when I hit the pads</label>' +
      '<label class="drrow">volume <input type="range" id="dr-vol" min="0" max="1.5" step="0.05"></label>' +
      '<label class="drrow">kit <select id="dr-kit"></select></label>' +
      '<div class="srchelp" id="dr-lat"></div>' +
      '<button class="tbtn" id="dr-test">TEST SOUND</button>' +
      '<button class="tbtn" id="dr-add">ADD MY OWN KIT (A FOLDER OF WAVS)</button>' +
      '<div class="srchelp">Own kit: name the files kick, snare, snare_rim, hh_closed, hh_open, hh_pedal, tom1, tom2, tom3, crash, ride, ride_bell, china (.wav). Missing ones stay built-in.</div>';
    side.appendChild(box);
    const st = () => { try { return JSON.parse(A.drumState()); } catch (e) { return {}; } };
    function draw() {
      const s = st(); const devs = s.devices || [];
      box.querySelector('#dr-mod').innerHTML = devs.length ? '● Drum module: <b>' + devs.map(d => d.name).join(', ') + '</b>'
        : '○ No drum module. Plug the TD-02 into the phone with a USB-C (OTG) adapter and switch it on.';
      box.querySelector('#dr-on').checked = !!s.on;
      box.querySelector('#dr-vol').value = s.volume;
      const k = box.querySelector('#dr-kit');
      k.innerHTML = (s.kits || ['default']).map(n => '<option' + (n === s.kit ? ' selected' : '') + '>' + n + '</option>').join('');
      box.querySelector('#dr-lat').textContent = (s.error ? s.error + ' · ' : '') +
        (s.latency != null ? 'Delay last hit: about ' + s.latency + ' ms (pad → sound)' : 'Delay: hit a pad to measure') + ' · audio buffer ' + s.buffer + ' ms';
    }
    window.__drumsChanged = draw;
    box.querySelector('#dr-on').onchange = e => { A.drumOn(e.target.checked); draw(); };
    box.querySelector('#dr-vol').oninput = e => A.drumVolume(+e.target.value);
    box.querySelector('#dr-kit').onchange = e => { A.drumKit(e.target.value); setTimeout(draw, 600); };
    box.querySelector('#dr-add').onclick = () => A.drumImportKit();
    let ti = 0; const test = [36, 38, 42, 42, 36, 38, 46, 49];
    box.querySelector('#dr-test').onclick = () => { const n = test[ti++ % test.length]; A.drumHit(n, 110); };
    draw(); setInterval(() => { if (!document.hidden && box.offsetParent) draw(); }, 1500);
  }

  /* ---------- Start ---------- */
  let readyResolve; const ready = new Promise(r => { readyResolve = r; });
  document.write('<script src="/android/deck-lib.js"><\/script>');
  window.addEventListener('DOMContentLoaded', async () => {
    document.body.classList.add('android');
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/android/phone.css';   // the phone layout
    document.head.appendChild(css);
    startDeck(); readyResolve();
    songsPanel(); drumsPanel();
    await loadSongs(); makeVoice(false);
    window.__deckStatus(A.deckStatus());
    A.findDeck();
  });
})();
