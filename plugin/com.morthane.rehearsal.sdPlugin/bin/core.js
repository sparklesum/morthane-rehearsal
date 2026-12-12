/* =====================================================================
   MORTHANE REHEARSAL – THE BRAIN  (Stream Deck +: 8 keys, 4 dials, touch strip)
   ---------------------------------------------------------------------
   The Mac app does the playing. This file turns key presses and dial
   turns into commands for the app, and draws what the app reports back
   (time, bar, part, layers, the waveform), so both always show the same.

   The deck
     KEYS, top row:     PLAY/PAUSE · RESTART (from the top, count-in) · STOP · NEXT PART
     KEYS, bottom row:  TIME · AGAIN (this part again) · APP (open / is it on) · MORE
     MORE (bottom row): FUN (the fun page, see fun.js) · MAC (battery/cpu) · DRUM HERO (opens the play-along game in the app) · BACK
     DIALS, left to right (tapping the strip above a dial = pushing it):
       1 SONG   turn = pick a song        push = load it         (while playing: seconds + waveform)
       2 PART   turn = pick a part        push = play from that part (with the count-in clicks)
       3 LAYER  turn = pick a layer       push = on / off
       4 LEVEL  turn = volume of the layer picked on dial 3   push = back to normal
   ===================================================================== */

'use strict';

function createCore(CFG, R, deps) {
  const now = deps.now || (() => Date.now());
  const DIAL = CFG.dials || { songTicks: 3, partTicks: 2, layerTicks: 1, levelStepDb: 1 };

  // What the app last told us (see app/index.html, post())
  const S = {
    app: null, seen: 0, peaks: [],
    pick: { song: null, part: null }, pickAt: { song: 0, part: 0 },
    turns: {},                           // dial -> { n, at } clicks counted (less sensitive dials)
    layer: 0,                            // which layer dials 3 and 4 point at
    dialDown: null, glitch: {}, alert: {}, page: 'main',
    loaded: { n: 0, until: 0 },          // a song was just loaded: flash the SONG strip
  };
  const KEYS = new Map();                // ctx -> { index, dial, pedal }
  const TOP = ['play', 'restart', 'stop', 'nextpart'];
  const BOTTOM = ['time', 'again', 'app', 'more'];
  const MORE = ['fun', 'mac', 'drumhero', 'back'];          // MORE swaps the bottom row
  const FUN = deps.fun;
  const DH = deps.dh;                    // Drum Hero (dhdeck.js): while it is open in the app, it gets every key and dial
  const dhOn = () => DH && DH.active();                  // the fun page (fun.js): when it's on, it gets every key and dial
  const DIALS = ['song', 'part', 'layer', 'level'];
  const PEDAL = ['restart', 'play', 'again'];

  const online = () => S.app && now() - S.seen < 2500;
  const A = () => S.app || { songs: [], parts: [], layers: [], t: 0, playing: false };

  function update(st) {                  // a report from the app
    if (st.peaks) S.peaks = st.peaks;
    if (st.announce && S.app && st.announce !== S.app.announce) S.loaded = { n: st.announce, until: now() + 1800 };
    S.app = { ...(S.app || {}), ...st }; S.seen = now();
    const n = (S.app.layers || []).length; if (n && S.layer >= n) S.layer = n - 1;
  }
  function keyId(k) {
    if (k.dial) return DIALS[k.index] || 'blank';
    if (k.pedal) return PEDAL[k.index] || 'blank';
    return k.index < 4 ? TOP[k.index] : (S.page === 'more' ? MORE : BOTTOM)[k.index - 4] || 'blank';
  }
  function notAllowed(ctx) { S.alert[ctx] = now() + 700; S.glitch[ctx] = now() + 300; }
  function cmd(c) { deps.command(c); }

  /* ---------- Keys ---------- */
  function keyDown(ctx) {
    const k = KEYS.get(ctx); if (!k || k.dial) return;
    if (dhOn() && !k.pedal) return DH.keyDown(k.index);
    if (FUN && FUN.F.active && !k.pedal) return FUN.keyDown(k.index);
    const id = keyId(k); S.glitch[ctx] = now() + 160;
    if (id === 'more') { S.page = 'more'; if (deps.readStats) deps.readStats(); return; }
    if (id === 'back') { S.page = 'main'; return; }
    if (id === 'mac') { if (deps.readStats) deps.readStats(); return; }
    if (id === 'blank') return;
    if (id === 'app') { deps.openApp(online()); return; }
    if (id === 'fun') { if (online() && A().playing) return notAllowed(ctx); S.page = 'main'; if (FUN) FUN.enter(); return; }   // not during a song
    if (!online()) { notAllowed(ctx); deps.openApp(false); return; }   // no app = no sound: open it
    const a = A();
    if (id === 'play') cmd({ cmd: 'play' });
    if (id === 'restart') cmd({ cmd: 'restart' });
    if (id === 'stop') cmd({ cmd: 'stop' });
    if (id === 'nextpart') { const j = (a.part === undefined || a.part === null ? -1 : a.part) + 1; if (!a.ready || !a.parts[j]) return notAllowed(ctx); cmd({ cmd: 'part', i: j }); }
    if (id === 'drumhero') { cmd({ cmd: 'drumhero' }); return; }
    if (id === 'again') { if (k.pedal) cmd({ cmd: 'again' }); else S.againDown = { ctx, at: now() }; }   // decided on release: tap = again, hold = loop
  }
  function keyUp(ctx) {
    const k = KEYS.get(ctx); if (k && !k.dial && !k.pedal && dhOn()) return;
    if (k && !k.dial && !k.pedal && FUN && FUN.F.active) return FUN.keyUp(k.index);
    const d = S.againDown; if (!d || d.ctx !== ctx) return; S.againDown = null;
    const a = A();
    if (now() - d.at >= 600) cmd({ cmd: 'loop', on: !(a.loop >= 0) }); else if (a.loop >= 0) cmd({ cmd: 'loop', on: false }); else cmd({ cmd: 'again' });
  }

  /* ---------- Dials ---------- */
  // Count clicks; only every 'need' clicks moves one step. Starts over after 1.5 s or when turning back.
  function steps(id, ticks, need) {
    const t = S.turns[id] || { n: 0, at: 0 };
    if (now() - t.at > 1500 || Math.sign(ticks) !== Math.sign(t.n)) t.n = 0;
    t.n += ticks; t.at = now();
    const st = Math.trunc(t.n / Math.max(1, need)); t.n -= st * Math.max(1, need); S.turns[id] = t; return st;
  }
  function dialRotate(ctx, ticks) {
    const k = KEYS.get(ctx); if (!k || !k.dial) return;
    if (S.dialDown && S.dialDown.ctx === ctx) S.dialDown.turned = true;
    if (dhOn()) return DH.dialRotate(k.index, ticks);
    if (FUN && FUN.F.active) return FUN.dialRotate(k.index, ticks);
    const id = keyId(k), a = A(); S.glitch[ctx] = now() + 120;
    if (!online()) return notAllowed(ctx);
    if (id === 'song') {
      if (a.playing) return notAllowed(ctx);
      const st = steps(id, ticks, DIAL.songTicks); S.pickAt.song = now(); if (!st) return;
      const from = S.pick.song === null ? a.song : S.pick.song;
      S.pick.song = Math.max(0, Math.min(a.songs.length - 1, from + st)); if (S.pick.song === a.song) S.pick.song = null;
    } else if (id === 'part') {
      if (!a.parts.length) return;
      const st = steps(id, ticks, DIAL.partTicks); S.pickAt.part = now(); if (!st) return;
      const from = S.pick.part === null ? Math.max(0, a.part) : S.pick.part;
      S.pick.part = Math.max(0, Math.min(a.parts.length - 1, from + st));
    } else if (id === 'layer') {
      const n = a.layers.length; if (!n) return;
      const st = steps(id, ticks, DIAL.layerTicks); if (!st) return;
      S.layer = ((S.layer + st) % n + n) % n;
    } else if (id === 'level') {
      const l = a.layers[S.layer]; if (!l) return;
      const db = Math.max(-30, Math.min(12, l.db + ticks * (DIAL.levelStepDb || 1)));
      l.db = db; cmd({ cmd: 'gain', name: l.name, db });
    }
  }
  function dialDown(ctx) { S.dialDown = { ctx, turned: false }; }
  function dialUp(ctx) { const d = S.dialDown; S.dialDown = null; if (d && d.ctx === ctx && !d.turned) push(ctx); }
  function touchTap(ctx) { push(ctx); }
  function push(ctx) {
    const k = KEYS.get(ctx); if (!k || !k.dial) return;
    if (dhOn()) return DH.dialPush(k.index);
    if (FUN && FUN.F.active) return FUN.dialPush(k.index);
    const id = keyId(k), a = A(); S.glitch[ctx] = now() + 220;
    if (!online()) { notAllowed(ctx); deps.openApp(false); return; }
    if (id === 'song') {
      if (S.pick.song === null || a.playing) return notAllowed(ctx);
      cmd({ cmd: 'song', i: S.pick.song }); S.pick.song = null;
    } else if (id === 'part') {
      const j = S.pick.part === null ? Math.max(0, a.part) : S.pick.part;
      cmd({ cmd: 'part', i: j }); S.pick.part = null;
    } else if (id === 'layer') {
      const l = a.layers[S.layer]; if (!l) return;
      l.on = !l.on; cmd({ cmd: 'layer', name: l.name, on: l.on });
    } else if (id === 'level') {
      const l = a.layers[S.layer]; if (!l) return; l.db = 0; cmd({ cmd: 'gain', name: l.name, db: 0 });
    }
  }

  /* ---------- Drawing ---------- */
  const mmss = t => { const s = Math.max(0, Math.floor(t)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
  let rollPos = 0;
  function describe(ctx, k, t) {
    const id = keyId(k), a = A(), on = online();
    const glitch = S.glitch[ctx] > t ? (Math.floor(t / 40) % 97) + k.index * 7 + 1 : 0;
    const alert = S.alert[ctx] > t;
    const base = { glitch, rollY: k.pedal ? null : rollPos - Math.floor(k.index / 4) * 150 };
    if (dhOn() && !k.pedal) return k.dial ? DH.describeDial(k.index, t) : DH.describeKey(k.index, t);
    if (FUN && FUN.F.active && !k.pedal) return k.dial ? FUN.describeDial(k.index, t, {}) : FUN.describeKey(k.index, t, base);
    if (k.dial) return describeDial(id, a, on, t, glitch, alert);
    if (id === 'more') return R.gridKey({ ...base, label: 'MORE' });
    if (id === 'back') return R.button({ ...base, icon: 'back', label: 'BACK', tone: 'white' });
    if (id === 'blank') return R.blank(base);
    if (id === 'fun') return R.button({ ...base, icon: 'fun', label: 'FUN', sub: on && a.playing ? 'after the song' : alert ? 'not now' : 'tap: play', tone: alert ? 'red' : 'amber' });
    const count = a.counting !== undefined ? a.counting && a.playing : a.t < 0;
    if (id === 'mac') {
      const st = deps.stats, low = st.battery !== null && st.battery < 20 && !st.charging;
      return R.batteryKey({ ...base, level: st.battery, charging: st.charging, big: st.battery === null ? '--' : st.battery + '%', sub: 'cpu ' + st.cpu + '%', tone: low || st.cpu > 85 ? 'red' : 'lime' });
    }
    if (!on && id !== 'app') {
      if (id === 'play') return R.button({ ...base, icon: 'logo', label: 'NO APP', sub: 'tap: open it', tone: 'red', lit: true });
      return R.button({ ...base, icon: { restart: 'restart', stop: 'stop', nextpart: 'next', time: 'timer', again: 'restart', drumhero: 'drum' }[id] || 'fx', label: id === 'nextpart' ? 'NEXT PART' : id.toUpperCase(), sub: 'app closed', tone: 'grey' });
    }
    switch (id) {
      case 'play':    return R.playKey({ ...base, playing: a.playing, waiting: a.waiting, t });
      case 'drumhero': return R.button({ ...base, icon: 'drum', label: 'DRUM HERO', sub: a.drumhero ? 'open · tap: close' : 'play along', tone: 'amber', lit: !!a.drumhero });
      case 'restart': return R.restartKey(base);
      case 'stop':    return R.stopKey({ ...base, sub: 'to the top' });
      case 'nextpart': {
        const nx = a.parts[a.part + 1];
        return R.readout({ ...base, icon: 'next', label: 'NEXT', big: nx ? short(nx.name) : '—', sub: alert ? 'no next part' : nx ? 'next part' : 'last part', tone: alert ? 'red' : nx ? 'lime' : 'grey' });
      }
      case 'time':    return R.lcdKey({ ...base, label: a.tempo && a.tempo !== 1 ? '⚠ TEMPO ' + Math.round(a.tempo * 100) + '%' : a.waiting ? 'COUNT ∞' : count ? 'COUNT-IN' : a.playing ? 'PLAYING' : a.t > 0 ? 'PAUSED' : 'READY',
                        big: a.waiting ? 'GO?' : (count && a.t < 0 ? '-' : '') + mmss(Math.abs(a.t)), total: a.waiting ? 'PLAY = start' : count ? 'count ' + (a.countDone || 0) + '/' + (a.countN || 0) : 'bar ' + a.bar + '.' + a.beat,
                        progress: a.length ? Math.max(0, a.t) / a.length : 0, warn: !!(a.tempo && a.tempo !== 1), blink: true, idle: !a.playing && a.t <= 0 });
      case 'again': {
        const p = a.parts[a.part], lp = a.loop >= 0 ? a.parts[a.loop] : null, held = S.againDown && t - S.againDown.at > 600;
        if (lp) return R.readout({ ...base, icon: 'restart', label: 'LOOP', big: short(lp.name), sub: 'tap: stop loop', tone: 'amber' });
        return R.readout({ ...base, icon: 'restart', label: 'AGAIN', big: p ? short(p.name) : '—', sub: held ? 'let go: LOOP' : 'hold: loop', tone: held ? 'amber' : 'lime' });
      }
      case 'app':     return on ? R.button({ ...base, icon: 'logo', label: a.reaper ? (a.daw || 'REAPER') : 'APP ON', sub: a.reaper ? 'tap: app' : a.loading ? 'loading…' : 'tap: show', tone: a.reaper ? 'amber' : 'lime', lit: false })
                               : R.button({ ...base, icon: 'logo', label: 'APP OFF', sub: 'tap: open', tone: 'red', lit: true });
      case 'mac': {
        const st = deps.stats, low = st.battery !== null && st.battery < 20 && !st.charging;
        return R.batteryKey({ ...base, level: st.battery, charging: st.charging, big: st.battery === null ? '--' : st.battery + '%', sub: 'cpu ' + st.cpu + '%', tone: low || st.cpu > 85 ? 'red' : 'lime' });
      }
      default: return R.blank(base);
    }
  }
  function short(n) { return String(n).replace('PRE-CHORUS', 'PRE-CH').replace('BREAKDOWN', 'BREAK').replace('CHORUS', 'CHOR').replace('VERSE', 'VERSE'); }

  function describeDial(id, a, on, t, glitch, alert) {
    const base = { glitch, alert, index: DIALS.indexOf(id), blink: Math.floor(t / 450) % 2 === 0, scan: Math.floor(t / 120) % 25 };
    if (!on) return R.strip({ ...base, tone: 'grey', icon: { song: 'setlist', part: 'marker', layer: 'layers', level: 'output' }[id] || 'fx', label: id.toUpperCase(), value: 'APP OFF', sub: 'tap: open the app', subTone: 'red', turn: '', push: 'open' });
    if (id === 'song') {
      const picking = S.pick.song !== null, i = picking ? S.pick.song : a.song, name = a.songs[i] || '—';
      if (a.playing && !picking) {
        const bars = a.length ? a.parts.map(p => ((p.bar - 1) * 240 / (a.bpm || 120)) / a.length).filter(x => x > 0 && x < 1) : [];
        const cnt = !!a.counting;
        return R.strip({ ...base, tone: 'lime', icon: 'setlist', label: 'SONG ' + (i + 1), corner: 'of ' + a.songs.length,
          wave: { peaks: S.peaks.length ? S.peaks : [0], pos: a.length ? Math.max(0, a.t) / a.length : 0, time: (a.t < 0 ? '-' : '') + mmss(Math.abs(a.t)), sub: cnt ? 'count-in' : 'bar ' + a.bar, counting: cnt, marks: bars },
          turn: 'pick', push: 'load' });
      }
      if (!picking && S.loaded.until > t) return R.strip({ ...base, tone: 'lime', icon: 'setlist', label: 'SONG', corner: 'of ' + a.songs.length, num: a.song + 1, value: name, solid: Math.floor((S.loaded.until - t) / 220) % 2 === 0,
        sub: 'LOADED ✓', subTone: 'lime', turn: 'pick', push: 'load' });
      const unf = !!(a.unfin && a.unfin[i]);                  // unfinished song: old demo tracks, marked in amber
      return R.strip({ ...base, tone: 'lime', icon: 'setlist', label: 'SONG', corner: unf ? 'UNFINISHED' : 'of ' + a.songs.length, cornerTone: unf ? 'amber' : null, num: a.songs.length ? i + 1 : null, value: name, flash: picking,
        sub: alert ? (a.playing ? 'STOP FIRST' : 'TURN TO PICK') : picking ? (unf ? 'UNFINISHED · PUSH TO LOAD' : 'PUSH TO LOAD') : a.loading ? 'loading…' : !picking && a.tempo && a.tempo !== 1 ? '⚠ ' + a.bpm + ' BPM (real ' + a.baseBpm + ')' : (a.bpms && a.bpms[i] ? a.bpms[i] + ' BPM' : ''),
        subTone: alert || (!picking && a.tempo && a.tempo !== 1) ? 'red' : picking ? 'lime' : null, turn: 'pick', push: 'load' });
    }
    if (id === 'part') {
      const picking = S.pick.part !== null, j = picking ? S.pick.part : Math.max(0, a.part), p = a.parts[j], nx = a.parts[j + 1];
      return R.strip({ ...base, tone: 'amber', icon: 'marker', label: 'PART', corner: a.parts.length ? (j + 1) + '/' + a.parts.length : '',
        value: p ? p.name : '—', flash: picking,
        sub: picking ? 'PUSH: PLAY FROM HERE' : p ? 'bar ' + p.bar + (nx ? ' · next ' + nx.name : '') : '', subTone: picking ? 'amber' : null,
        turn: 'pick', push: 'start' });
    }
    const l = a.layers[S.layer];
    if (id === 'layer') {
      const isFull = false;
      return R.strip({ ...base, tone: isFull ? 'amber' : 'cyan', icon: 'layers', label: 'LAYER', corner: l ? (l.on ? '● ON' : '○ OFF') : '', cornerTone: l ? (isFull ? 'amber' : l.on ? 'lime' : 'red') : null,
        value: l ? (l.label || l.name) : '—', dim: l && !l.on,
        dots: a.layers.map((x, n) => ({ letter: x.name === 'CUES' ? 'Q' : x.name[0], muted: !x.on, tone: null, here: n === S.layer })),
        turn: 'pick', push: l && l.on ? 'off' : 'on' });
    }
    if (id === 'level') {
      return R.strip({ ...base, tone: 'white', icon: 'output', label: 'LEVEL', corner: l ? (l.label || l.name) : '',
        value: l ? (l.db > 0 ? '+' : '') + l.db + ' dB' : '—', meter: l ? (l.db + 30) / 42 : 0, home: 30 / 42, dim: l && !l.on,
        turn: 'volume', push: 'reset' });
    }
    return R.strip({ ...base, tone: 'grey', icon: 'fx', label: '', value: '', turn: '', push: '' });
  }

  function tick() {
    const t = now();
    if (S.pick.song !== null && t - S.pickAt.song > 8000) S.pick.song = null;
    if (S.pick.part !== null && t - S.pickAt.part > 8000) S.pick.part = null;
    rollPos = Math.floor(((t / 7000) % 1) * 380 / 6) * 6 - 40;
    if (FUN) FUN.tick();
  }
  function images() { const t = now(), out = []; for (const [ctx, k] of KEYS) out.push([ctx, describe(ctx, k, t), k.dial ? 'dial' : 'key']); return out; }

  return { S, KEYS, keyDown, keyUp, dialRotate, dialDown, dialUp, touchTap, tick, images, describe, update, keyId, online };
}

if (typeof module !== 'undefined') module.exports = { createCore };
