/* =====================================================================
   MORTHANE – THE FUN PAGE  (shared by the Rehearsal and the Live plugin)
   ---------------------------------------------------------------------
   Tap FUN (only while no song plays) and the whole deck turns into a toy.

   KEYS  HORN · BA-DUM · CROWD · GLITCH          (soundboard)
         TAP · WHACK · SIMON · BACK (+ Mac battery)  (games, way out)
   DIALS PLAYER  turn = who's playing            push = leaderboards
         LYRIC   turn = another random line      push = the robot says it
         SOUNDS  turn = pick one of your own recordings   push = play it
         SAY     turn = pick something typed in the Mac app   push = say it
   GAMES TAP    tap any key in time: BPM and how steady you are (± ms)
         WHACK  20 seconds: hit the lit key, as many as you can
         SIMON  watch the 4 top keys light up, play the pattern back
   Scores are kept per band member.  (And hold BACK for 2 seconds… careful.)
   ===================================================================== */

'use strict';

function createFun(o) {
  const now = o.now || (() => Date.now());
  const R = o.R;
  const F = {
    active: false, game: null, glitch: {}, flash: {}, msg: null,
    player: 0, board: -1, lyric: null, lyricAt: 0, own: 0, phrase: 0,
    holdBack: 0, melt: 0,
  };
  let data = o.store.load() || {};
  data.members = data.members && data.members.length ? data.members : ['Willem', 'Thomas', 'Jonas', 'Ronny', 'Sven'];
  data.scores = data.scores || {};                  // game -> { name: best }
  data.phrases = data.phrases || [];
  const save = () => o.store.save(data);
  const SOUND = ['horn', 'badum', 'crowd', 'glitch'];
  const GAMES = { tap: 'TAP', whack: 'WHACK', simon: 'SIMON' };
  const better = (g, a, b) => g === 'tap' ? a < b : a > b;          // tap: fewer ms wobble wins
  const fmt = (g, v) => g === 'tap' ? '±' + v + 'ms' : String(v);

  function enter() { F.active = true; F.game = null; F.msg = { text: 'FUN MODE', until: now() + 1200 }; }   // silent: nobody hears that you opened it
  function exit() { F.active = false; F.game = null; F.melt = 0; }
  function who() { return data.members[F.player] || 'Player'; }
  function record(g, v) {
    const s = data.scores[g] = data.scores[g] || {}, me = who();
    const best = s[me] === undefined || better(g, v, s[me]);
    if (best) { s[me] = v; save(); }
    const top = Object.values(s).every(x => !better(g, x, v) || x === v);
    o.play(best ? 'win' : 'lose');
    F.msg = { text: (top && best ? 'RECORD! ' : best ? 'BEST! ' : '') + GAMES[g] + ' ' + fmt(g, v), until: now() + 4000 };
  }

  /* ---------- Games ---------- */
  function start(g) {
    const t = now();
    if (g === 'tap') F.game = { g, taps: [], at: t };
    if (g === 'whack') F.game = { g, score: 0, end: t + 20000, target: pick(-1), at: t };
    if (g === 'simon') { F.game = { g, seq: [], input: 0, showing: true, at: t }; grow(); }
    F.msg = { text: who() + ': ' + GAMES[g], until: t + 1500 };
  }
  function pick(not) { let k; do k = Math.floor(Math.random() * 7); while (k === not); return k; }
  function grow() { const s = F.game; s.seq.push(Math.floor(Math.random() * 4)); s.input = 0; s.showing = true; s.showAt = now() + 600; }
  function gameKey(i) {
    const s = F.game, t = now();
    if (s.g === 'tap') {
      s.taps.push(t); s.at = t; o.play('tick'); F.flash[i] = t + 120;
    } else if (s.g === 'whack') {
      if (i === s.target) { s.score++; o.play('hit'); F.flash[i] = t + 150; s.target = pick(i); }
      else { s.score = Math.max(0, s.score - 1); o.play('miss'); F.glitch[i] = t + 250; }
    } else if (s.g === 'simon') {
      if (s.showing || i > 3) return;
      o.play('simon' + i); F.flash[i] = t + 220;
      if (s.seq[s.input] === i) { s.input++; if (s.input === s.seq.length) { s.showAt = t + 700; s.next = true; } }
      else { const lvl = s.seq.length - 1; F.game = null; o.play('miss'); setTimeout(() => record('simon', lvl), 400); }
    }
  }
  function tapResult() {
    const s = F.game, iv = []; for (let k = 1; k < s.taps.length; k++) iv.push(s.taps[k] - s.taps[k - 1]);
    const use = iv.slice(-12); if (!use.length) return null;
    const mean = use.reduce((a, b) => a + b, 0) / use.length;
    const sd = Math.sqrt(use.reduce((a, b) => a + (b - mean) ** 2, 0) / use.length);
    return { bpm: Math.round(60000 / mean), wobble: Math.round(sd), n: s.taps.length };
  }

  /* ---------- Input ---------- */
  function keyDown(i) {
    const t = now();
    if (F.melt) return;
    if (i === 7) { F.holdBack = t; return; }               // BACK: decided on release (or a long hold…)
    F.glitch[i] = t + 160;
    if (F.game) return gameKey(i);
    if (i < 4) { o.play(SOUND[i], { pa: i === 0 || i === 2 }); F.flash[i] = t + 400; return; }
    start(['tap', 'whack', 'simon'][i - 4]);
  }
  function keyUp(i) {
    if (i !== 7 || !F.holdBack) return;
    F.holdBack = 0;
    if (F.melt) return;
    if (F.game) { if (F.game.g === 'tap') { const r = tapResult(); if (r && r.n >= 8) record('tap', r.wobble); } F.game = null; }
    else exit();
  }
  function dialRotate(d, ticks) {
    if (F.melt) return;
    if (d === 0) { F.player = ((F.player + ticks) % data.members.length + data.members.length) % data.members.length; F.board = -1; }
    if (d === 1) { F.lyric = randomLyric(); F.lyricAt = now(); }
    if (d === 2) { const n = o.ownSounds().length; if (n) F.own = ((F.own + ticks) % n + n) % n; }
    if (d === 3) { const n = data.phrases.length; if (n) F.phrase = ((F.phrase + ticks) % n + n) % n; }
  }
  function dialPush(d) {
    if (F.melt) return;
    if (d === 0) F.board = (F.board + 1) % 3;
    if (d === 1) { if (!F.lyric) F.lyric = randomLyric(); F.lyricAt = now(); if (F.lyric) o.say(F.lyric); }
    if (d === 2) { const s = o.ownSounds()[F.own]; if (s) o.playOwn(s); }
    if (d === 3) { const p = data.phrases[F.phrase]; if (p) o.say(p); }
  }
  function randomLyric() { const l = o.lyrics(); return l.length ? l[Math.floor(Math.random() * l.length)] : null; }

  // Things typed in the Mac app (newest first, max 12)
  function addPhrase(text) {
    text = String(text || '').trim().slice(0, 140); if (!text) return;
    data.phrases = [text, ...data.phrases.filter(p => p !== text)].slice(0, 40); F.phrase = 0; save();
  }
  function delPhrase(text) { data.phrases = data.phrases.filter(p => p !== text); F.phrase = 0; save(); }
  function setMembers(list) { if (Array.isArray(list) && list.length) { data.members = list.slice(0, 8); save(); } }

  /* ---------- Every 100 ms ---------- */
  function tick() {
    const t = now(), s = F.game;
    if (F.holdBack && !F.melt && t - F.holdBack > 2000) { F.melt = t; F.holdBack = 0; F.game = null; o.play('meltdown', { pa: false }); }
    if (F.melt && t - F.melt > 7000) { F.melt = 0; F.msg = { text: 'JUST KIDDING', until: t + 2500 }; o.play('badum'); }
    if (!s) return;
    if (s.g === 'whack' && t >= s.end) { const v = s.score; F.game = null; record('whack', v); }
    if (s.g === 'tap' && s.taps.length && t - s.at > 2500) { const r = tapResult(); F.game = null; if (r && r.n >= 8) record('tap', r.wobble); else F.msg = { text: 'TAP 8+ TIMES', until: t + 2000 }; }
    if (s.g === 'simon') {
      if (s.next && t >= s.showAt) { s.next = false; grow(); }
      if (s.showing && t >= s.showAt) {
        const step = Math.floor((t - s.showAt) / 550), inStep = (t - s.showAt) % 550;
        if (step >= s.seq.length) { s.showing = false; s.lit = -1; }
        else { const k = s.seq[step]; if (inStep < 380) { if (s.lit !== step) { s.lit = step; o.play('simon' + k); } } }
      }
    }
  }

  /* ---------- Drawing ---------- */
  const SIMON = ['lime', 'red', 'cyan', 'amber'];
  function describeKey(i, t, base) {
    const g = F.glitch[i] > t ? (Math.floor(t / 40) % 97) + i * 7 + 1 : 0, b = { ...base, glitch: g };
    if (F.melt) {
      const left = Math.max(0, 5 - Math.floor((t - F.melt) / 1000));
      return R.hazardKey({ ...b, label: left > 0 ? 'MELTDOWN' : 'BOOM', big: left > 0 ? String(left) : '☢', flash: Math.floor(t / 250 + i) % 2 === 0, glitch: left === 0 ? (t % 97) + i : b.glitch });
    }
    const s = F.game, fl = F.flash[i] > t;
    if (s && s.g === 'whack' && i < 7) return i === s.target ? R.button({ ...b, icon: 'target', label: 'HIT!', tone: 'lime', lit: true, solid: true }) : R.blank(b);
    if (s && s.g === 'simon' && i < 4) {
      const showLit = s.showing && t >= s.showAt && s.seq[Math.floor((t - s.showAt) / 550)] === i && (t - s.showAt) % 550 < 380;
      return R.button({ ...b, icon: 'brain', label: SIMON[i].toUpperCase(), tone: SIMON[i], lit: showLit || fl, solid: showLit || fl });
    }
    if (s && s.g === 'simon' && i < 7) return R.button({ ...b, icon: 'brain', label: i === 5 ? 'LEVEL ' + s.seq.length : '', sub: i === 5 ? (s.showing ? 'watch…' : 'your turn') : '', tone: 'grey' });
    if (s && s.g === 'tap' && i < 7) {
      const r = tapResult();
      if (i === 4) return R.readout({ ...b, icon: 'tap', label: 'BPM', big: r ? String(r.bpm) : '--', sub: r ? '±' + r.wobble + ' ms' : 'tap in time', tone: 'lime' });
      return R.button({ ...b, icon: 'tap', label: 'TAP', tone: fl ? 'lime' : 'grey', lit: fl, solid: fl });
    }
    switch (i) {
      case 0: return R.button({ ...b, icon: 'horn', label: 'HORN', sub: o.paHint ? 'PA too' : '', tone: 'amber', lit: fl, solid: fl });
      case 1: return R.button({ ...b, icon: 'drum', label: 'BA-DUM', sub: 'tss', tone: 'white', lit: fl, solid: fl });
      case 2: return R.button({ ...b, icon: 'crowd', label: 'CROWD', sub: o.paHint ? 'PA too' : '', tone: 'lime', lit: fl, solid: fl });
      case 3: return R.button({ ...b, icon: 'glitchy', label: 'GLITCH', tone: 'red', lit: fl, solid: fl });
      case 4: return R.button({ ...b, icon: 'tap', label: 'TAP', sub: best('tap'), tone: 'lime' });
      case 5: return R.button({ ...b, icon: 'target', label: 'WHACK', sub: best('whack'), tone: 'cyan' });
      case 6: return R.button({ ...b, icon: 'brain', label: 'SIMON', sub: best('simon'), tone: 'amber' });
      case 7: {
        const st = o.stats || {}, bat = st.battery === null || st.battery === undefined ? '' : 'mac ' + st.battery + '%';
        const hold = F.holdBack ? Math.min(1, (t - F.holdBack) / 2000) : 0;
        return R.button({ ...b, icon: 'back', label: F.game ? 'STOP' : 'BACK', sub: hold > 0.25 ? '…keep holding?' : bat, tone: hold > 0.5 ? 'red' : 'white', hold });
      }
    }
    return R.blank(b);
  }
  function best(g) { const v = (data.scores[g] || {})[who()]; return v === undefined ? who() : 'best ' + fmt(g, v); }

  function describeDial(d, t, base) {
    const b = { ...base, index: d, blink: Math.floor(t / 450) % 2 === 0, scan: Math.floor(t / 120) % 25 };
    if (F.melt) return R.strip({ ...b, tone: 'red', icon: 'alert', label: 'REACTOR', corner: 'CRITICAL', value: ['EVACUATE', 'RUN', 'TORHOUT', 'GONE'][d], flash: true, sub: 'core temp ' + (3000 + (t % 9000)) + '°', subTone: 'red', alert: Math.floor(t / 300) % 2 === 0, turn: '', push: '' });
    const s = F.game;
    if (d === 0) {
      if (s) {
        let v = '', sub = '';
        if (s.g === 'whack') { v = s.score + ' HITS'; sub = Math.max(0, Math.ceil((s.end - t) / 1000)) + ' s left'; }
        if (s.g === 'tap') { const r = tapResult(); v = r ? r.bpm + ' BPM' : 'TAP!'; sub = r ? '±' + r.wobble + ' ms · ' + r.n + ' taps' : 'any key, in time'; }
        if (s.g === 'simon') { v = 'LEVEL ' + s.seq.length; sub = s.showing ? 'watch the top keys' : 'your turn: ' + s.input + '/' + s.seq.length; }
        return R.strip({ ...b, tone: 'lime', icon: 'player', label: GAMES[s.g], corner: who(), value: v, sub: sub + ' · BACK = stop', flash: false, turn: '', push: '' });
      }
      if (F.msg && F.msg.until > t) return R.strip({ ...b, tone: 'amber', icon: 'player', label: 'PLAYER', corner: who(), value: F.msg.text, flash: true, turn: 'who', push: 'scores' });
      if (F.board >= 0) {
        const g = ['tap', 'whack', 'simon'][F.board], sc = Object.entries(data.scores[g] || {}).sort((x, y) => better(g, x[1], y[1]) ? -1 : 1).slice(0, 3);
        return R.strip({ ...b, tone: 'amber', icon: 'player', label: 'TOP ' + GAMES[g], corner: (F.board + 1) + '/3', value: sc[0] ? sc[0][0] + ' ' + fmt(g, sc[0][1]) : 'NO SCORES',
          sub: sc.slice(1).map(x => x[0] + ' ' + fmt(g, x[1])).join(' · '), turn: 'who', push: 'next' });
      }
      return R.strip({ ...b, tone: 'amber', icon: 'player', label: 'PLAYER', corner: (F.player + 1) + '/' + data.members.length, value: who(),
        sub: ['tap', 'whack', 'simon'].map(g => { const v = (data.scores[g] || {})[who()]; return v === undefined ? null : GAMES[g][0] + ' ' + fmt(g, v); }).filter(Boolean).join(' · ') || 'no scores yet', turn: 'who', push: 'scores' });
    }
    if (d === 1) {
      const fresh = F.lyric && t - F.lyricAt < 12000;
      return R.strip({ ...b, tone: 'lime', icon: 'lyrics', label: 'LYRIC', corner: 'random', value: fresh ? F.lyric : 'PUSH ME', small: fresh, glitchText: fresh && t - F.lyricAt < 500, turn: 'another', push: 'say it' });
    }
    if (d === 2) {
      const l = o.ownSounds();
      return R.strip({ ...b, tone: 'cyan', icon: 'mic', label: 'SOUNDS', corner: l.length ? (F.own + 1) + '/' + l.length : '', value: l.length ? l[F.own].replace(/\.[a-z0-9]+$/i, '') : 'NONE YET',
        sub: l.length ? '' : 'drop files in Fun Sounds', small: !l.length ? false : l[F.own].length > 12, turn: 'pick', push: 'play' });
    }
    const p = data.phrases[F.phrase];
    return R.strip({ ...b, tone: 'white', icon: 'voice', label: 'SAY', corner: data.phrases.length ? (F.phrase + 1) + '/' + data.phrases.length : '', value: p || 'TYPE IN THE APP', small: !!p,
      sub: p ? '' : 'Mac app › FUN › say something', turn: 'pick', push: 'say it' });
  }

  return { F, enter, exit, keyDown, keyUp, dialRotate, dialPush, tick, describeKey, describeDial, addPhrase, delPhrase, setMembers, data: () => data };
}

if (typeof module !== 'undefined') module.exports = { createFun };
