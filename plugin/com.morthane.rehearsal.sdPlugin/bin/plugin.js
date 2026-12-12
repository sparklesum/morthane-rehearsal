/* =====================================================================
   MORTHANE REHEARSAL – STREAM DECK PLUGIN
   ---------------------------------------------------------------------
   Two jobs:
   1. The Stream Deck side: "Rehearsal Key" on all 8 keys, "Rehearsal Dial"
      on all 4 dials. What they do is in core.js.
   2. A small local web server (http://127.0.0.1:7780) for the Mac app:
        /            the app (app/index.html)
        /songs/…     the song folders (~/Music/Morthane Rehearsal/Songs)
        /voice/…     the robot voice clips
        /events      commands from the deck to the app (live stream)
        /state       the app tells the deck what it's doing
        /save        the app saves moved song parts into song.json
   Only one app window is the player: if a second one opens, the older one
   is told to stand by, so the sound never plays twice.
   ===================================================================== */

'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const ws = require('./ws');
const { createCore } = require('./core');
const { createFun } = require('./fun');
const R = require('./render');
const sys = require('./system');
const { createReaper } = require('./reaper');

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^-/, '')] = process.argv[i + 1];

const ROOT = path.join(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const home = p => String(p || '').replace(/^~(?=\/|$)/, os.homedir());
const SONGS_DIR = process.env.MORTHANE_SONGS || home(CFG.songsDir);
const VOICE_DIR = process.env.MORTHANE_VOICE || home(CFG.voiceDir);
const PORT = Number(process.env.MORTHANE_PORT || CFG.port || 7780);
const URL_APP = 'http://127.0.0.1:' + PORT + '/';

/* ---------- Commands to the app (Server-Sent Events) ---------- */
let clients = [];            // open app windows; the newest one is the player
let appSeen = 0;             // last report from the rehearsal app
function command(c) {
  if (reaperMode()) { daw().command(c).then(() => reaperTick()); return; }      // the deck is driving REAPER
  const player = clients[clients.length - 1];
  if (player) player.write('data: ' + JSON.stringify(c) + '\n\n');
}

/* ---------- The fun page (fun.js): sounds, games, robot voice, scores ---------- */
const BASE = path.dirname(SONGS_DIR);
const CHARTS = require('./charts')(BASE);
const BUILD = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'build.json'), 'utf8')).build || 0; } catch (e) { return 0; } })();   // which release this is              // Drum Hero songs (Clone Hero style folders)
const FUN_FILE = path.join(BASE, 'fun.json'), OWN_DIR = path.join(BASE, 'Fun Sounds');
try { fs.mkdirSync(OWN_DIR, { recursive: true }); } catch (e) {}
let lyricCache = null;
const FUNX = createFun({
  R, stats: sys.stats,
  store: { load: () => { try { return JSON.parse(fs.readFileSync(FUN_FILE, 'utf8')); } catch (e) { return null; } },
           save: d => { try { fs.writeFileSync(FUN_FILE, JSON.stringify(d, null, 1)); } catch (e) {} } },
  play: name => sys.playFile(path.join(ROOT, 'fun', name + '.wav')),
  say: text => sys.say(text, FUNX.data().voice),
  ownSounds: () => { try { return fs.readdirSync(OWN_DIR).filter(f => /\.(wav|mp3|m4a|aiff?|caf)$/i.test(f)).sort(); } catch (e) { return []; } },
  playOwn: f => sys.playFile(path.join(OWN_DIR, f)),
  lyrics: () => {
    if (lyricCache) return lyricCache;
    lyricCache = [];
    try { for (const f of JSON.parse(fs.readFileSync(path.join(SONGS_DIR, 'setlist.json'), 'utf8')).order) {
      const s = JSON.parse(fs.readFileSync(path.join(SONGS_DIR, f, 'song.json'), 'utf8'));
      for (const p of s.parts) for (const l of p.lyrics || []) if (l.length > 6 && !/^[<(]/.test(l)) lyricCache.push(l);
    } } catch (e) {}
    return lyricCache;
  },
});
setTimeout(() => { lyricCache = null; }, 30000);   // songs may arrive just after start-up

// Drum Hero on the deck (dhdeck.js): reads what the app reports through CORE
const DHD = require('./dhdeck').createDhDeck({ app: () => CORE.S.app, online: () => CORE.online(), command: c => command(c) });
const CORE = createCore(CFG, R, {
  dh: DHD,
  command, stats: sys.stats, readStats: sys.readStats, fun: FUNX,
  openApp: alreadyOpen => sys.openApp(URL_APP, alreadyOpen),
});

/* ---------- REAPER: when the rehearsal app is closed, or the app's engine is set to REAPER, the deck drives REAPER ---------- */
const RP = createReaper({ port: Number(process.env.MORTHANE_REAPER_PORT || CFG.reaperPort || 8080) });
const HOST = require('./reaperhost');
const REAPER_SCRIPTS = path.join(ROOT, 'reaper');                 // the Morthane scripts + theme that go into REAPER
const appOpen = () => Date.now() - appSeen < 3000;
const daw = () => appOpen() ? null : RP.up() ? RP : null;
const reaperMode = () => !!daw();
let rpBusy = false, seenAt = 0, seenState = null;
const rpUp = () => Date.now() - seenAt < 2000;
async function reaperTick() {
  if (rpBusy) return;                              // always look, so the app can switch to REAPER any time
  rpBusy = true;
  try {
    const st = await RP.poll();
    if (st) { seenAt = Date.now(); seenState = st; }
    if (st && !appOpen()) { CORE.update(st); draw(); }
  } finally { rpBusy = false; }
}
setInterval(reaperTick, 150);

const { S, KEYS } = CORE;

/* ---------- New songs from the installer ----------
   The installer puts new song folders in "Songs-new". Here they replace the old
   ones, but the song parts you already moved in the app are kept (matched by
   song name and part name). */
function installNewSongs() {
  const incoming = path.join(path.dirname(SONGS_DIR), 'Songs-new');
  if (!fs.existsSync(path.join(incoming, 'setlist.json'))) return;
  try {
    const old = {};
    if (fs.existsSync(SONGS_DIR)) for (const f of fs.readdirSync(SONGS_DIR)) {
      try { const s = JSON.parse(fs.readFileSync(path.join(SONGS_DIR, f, 'song.json'), 'utf8')); s._folder = f; old[s.name] = s; } catch (e) {}
    }
    for (const f of fs.readdirSync(incoming)) {
      const file = path.join(incoming, f, 'song.json'); if (!fs.existsSync(file)) continue;
      const s = JSON.parse(fs.readFileSync(file, 'utf8')), o = old[s.name];
      if (o) s.parts.forEach(p => { const q = (o.parts || []).find(x => x.name === p.name); if (q && q.lyrics) p.lyrics = q.lyrics; if (q && q.cue) p.cue = q.cue; if (q && q.notes) p.notes = q.notes; });   // lyrics fixed on the Mac, your cue words and part notes stay
      if (o && o.bible) s.bible = o.bible;
      if (o && o.partsChecked) { s.parts.forEach(p => { const q = o.parts.find(x => x.name === p.name); if (q) p.bar = q.bar; }); s.partsChecked = true; }
      if (o) for (const [k, t] of Object.entries(o.tracks || {})) {      // stems you added yourself come along
        if (!t.added) continue;
        const src = path.join(SONGS_DIR, o._folder, t.file);
        if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(incoming, f, t.file)); s.tracks[k] = t; }
      }
      fs.writeFileSync(file, JSON.stringify(s, null, 1));
    }
    if (fs.existsSync(SONGS_DIR)) fs.rmSync(SONGS_DIR, { recursive: true, force: true });
    fs.renameSync(incoming, SONGS_DIR);
  } catch (e) { console.error('new songs', e.message); }
}
installNewSongs();

/* ---------- Song fixes shipped with an update (song-fixes/fixes.json) ---------- */
function applyFixes() {
  try { if (JSON.parse(fs.readFileSync(path.join(SONGS_DIR, 'setlist.json'), 'utf8')).fromReaper) return; } catch (e) {}   // REAPER's songs are the truth
  let fx; try { fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'song-fixes', 'fixes.json'), 'utf8')); } catch (e) { return; }
  let order = []; try { order = JSON.parse(fs.readFileSync(path.join(SONGS_DIR, 'setlist.json'), 'utf8')).order; } catch (e) { return; }
  for (const f of order) {
    const file = path.join(SONGS_DIR, f, 'song.json');
    try {
      const s = JSON.parse(fs.readFileSync(file, 'utf8')), fix = fx[s.name]; if (!fix) continue;
      for (const [from, to] of Object.entries(fix.copy || {})) {
        const dst = path.join(SONGS_DIR, f, to);
        if (!fs.existsSync(dst) || fs.statSync(dst).size !== fs.statSync(path.join(ROOT, 'song-fixes', from)).size) {
          try { fs.unlinkSync(dst); } catch (e) {}                 // the old file may be read-only
          fs.copyFileSync(path.join(ROOT, 'song-fixes', from), dst);
        }
      }
      if (fix.tracksExact) {                                               // the right layers, whatever an old song file said
        const has = t => fs.existsSync(path.join(SONGS_DIR, f, t.file)), old = s.tracks || {}, next = {};
        for (const [k, t] of Object.entries(fix.tracksExact)) { if (has(t)) next[k] = t; else if (old[k] && has(old[k])) next[k] = old[k]; }
        for (const [k, t] of Object.entries(old)) if (t.added && !next[k]) next[k] = t;     // stems you added yourself stay
        if (Object.keys(next).length) s.tracks = next;
      }
      for (const [k, t] of Object.entries(fix.tracks || {})) s.tracks[k] = { ...(s.tracks[k] || {}), ...t };
      for (const [k, v] of Object.entries(fix.song || {})) s[k] = v;        // e.g. musicBeat: where the music starts
      if (fix.lyrics) for (const part of s.parts || []) {                   // [from, to] text fixes; '\n' in 'to' = a new line
        part.lyrics = (part.lyrics || []).flatMap(l => { let t = l; for (const [f, r] of fix.lyrics) t = t.split(f).join(r); return t.split('\n'); });
      }
      fs.writeFileSync(file, JSON.stringify(s, null, 1));
    } catch (e) { console.error('fix', f, e.message); }
  }
}
applyFixes();

/* ---------- Songs from the shared Google Drive folder (what REAPER synced last) ---------- */
const { createDriveSync } = require('./drivesync');
const DRIVE = createDriveSync({
  songsDir: SONGS_DIR,
  config: () => ({ ...(CFG.drive || {}), ...(process.env.MORTHANE_DRIVE_ROOT ? { rootId: process.env.MORTHANE_DRIVE_ROOT } : {}) }),
  onUpdated: info => {
    lyricCache = null;
    try { sys.makeVoice(voicePhrases(), VOICE_DIR, cueVoices()); } catch (e) {}      // voice clips for new part names
    for (const c of clients) c.write('data: ' + JSON.stringify({ cmd: 'reload', info }) + '\n\n');
  },
});
// Words edited in this app (lyrics, cue words, notes, song info) also go into the shared
// "Morthane text.json" when Google Drive is on this computer, so REAPER's next sync sends them to everyone.
function shareText(s) {
  try {
    const dir = HOST.findDriveFolder(); if (!dir) return false;
    const file = path.join(dir, 'Morthane text.json');
    let t = {}; try { t = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {}
    t.songs = t.songs || {};
    const e = { parts: {} }; if (s.bible) e.bible = s.bible;
    for (const p of s.parts || []) { const x = {}; for (const k of ['lyrics', 'cue', 'notes']) if (p[k] && (!Array.isArray(p[k]) || p[k].length)) x[k] = p[k]; if (Object.keys(x).length) e.parts[p.name] = x; }
    t.songs[s.name] = e;
    fs.writeFileSync(file, JSON.stringify(t, null, 1));
    return true;
  } catch (e) { return false; }
}
// inside the desktop app (no Stream Deck connection) this server steps aside when the Stream Deck plugin starts
const EMBEDDED = !args.port;
let yielded = false;
setTimeout(() => { if (!yielded) DRIVE.run(false); }, 4000);
setInterval(() => { if (!yielded) DRIVE.run(false); }, 10 * 60 * 1000);

/* ---------- Stems you add yourself ----------
   Put exported stems in Music › Morthane Rehearsal › Add Stems, with the song name and the
   part in the file name, e.g. "Fake World VOCALS.wav" or "My Demon - bass.mp3".
   They were split from that song's FULL file (Logic's Stem Splitter), so they start where FULL
   starts and get the same level. Done files move to "Add Stems/added". */
const STEM_WORDS = [[/vocals?|vox|zang|singing/i, 'VOCALS'], [/bass/i, 'BASS'], [/guitars?|gitaar/i, 'GUITARS'], [/piano|keys/i, 'PIANO'], [/other|rest/i, 'OTHER']];
function addStems() {
  const dir = path.join(path.dirname(SONGS_DIR), 'Add Stems');
  try { fs.mkdirSync(path.join(dir, 'added'), { recursive: true }); } catch (e) { return; }
  let songs = [];
  try { songs = JSON.parse(fs.readFileSync(path.join(SONGS_DIR, 'setlist.json'), 'utf8')).order.map(f => ({ f, s: JSON.parse(fs.readFileSync(path.join(SONGS_DIR, f, 'song.json'), 'utf8')) })); } catch (e) { return; }
  const flat = x => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  // files right in Add Stems (song name in the file name), or in a folder per song ("Add Stems/Fake World/Vocals.wav")
  const items = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile()) items.push({ file: e.name, rel: e.name, hint: e.name });
    else if (e.isDirectory() && e.name !== 'added') for (const g of fs.readdirSync(path.join(dir, e.name))) items.push({ file: g, rel: path.join(e.name, g), hint: e.name + ' ' + g });
  }
  for (const { file, rel, hint } of items) {
    if (!/\.(wav|mp3|m4a|aiff?|flac)$/i.test(file)) continue;
    const song = songs.slice().sort((a, b) => b.s.name.length - a.s.name.length).find(x => flat(hint).includes(flat(x.s.name)));
    const kind = STEM_WORDS.find(([re]) => re.test(file.replace(song ? new RegExp(song.s.name, 'i') : /$^/, '')));
    if (!song || !kind) { console.error('Add Stems: no song or part in the name:', rel); continue; }
    const full = song.s.tracks.FULL || song.s.tracks.INSTRUMENTAL;
    const name = kind[1] + path.extname(file).toLowerCase();
    try {
      fs.copyFileSync(path.join(dir, rel), path.join(SONGS_DIR, song.f, name));
      song.s.tracks[kind[1]] = { file: name, start: full ? full.start : 0, gain_db: full ? full.gain_db : 0, added: true };
      fs.writeFileSync(path.join(SONGS_DIR, song.f, 'song.json'), JSON.stringify(song.s, null, 1));
      fs.renameSync(path.join(dir, rel), path.join(dir, 'added', song.s.name + ' ' + kind[1] + ' ' + Date.now() + path.extname(file)));
    } catch (e) { console.error('Add Stems:', e.message); }
  }
}
addStems();
setInterval(addStems, 15000);              // also picks up files dropped in while it runs (load the song again to hear them)

/* ---------- The robot voice: a clip for every song name, part name and count ---------- */
function voicePhrases() {
  const out = ['one', 'two', 'three', 'four'];
  try {
    const set = JSON.parse(fs.readFileSync(path.join(SONGS_DIR, 'setlist.json'), 'utf8'));
    for (const f of set.order) {
      try { const s = JSON.parse(fs.readFileSync(path.join(SONGS_DIR, f, 'song.json'), 'utf8')); out.push(s.name, ...s.parts.map(p => p.name), ...s.parts.map(p => p.cue).filter(Boolean)); } catch (e) {}
    }
  } catch (e) {}
  return out;
}
const cueVoices = () => [FUNX.data().cueVoice, ...(CFG.voices || [])].filter(Boolean);
// The classic sounds on the soundboard (fun/<id>.wav)
const CLASSICS = [['badum', 'BA-DUM TSS', 'the rimshot'], ['drumroll', 'DRUM ROLL', 'and… crash'], ['horn', 'AIR HORN', ''], ['sadtrombone', 'SAD TROMBONE', 'wah wah waaah'],
  ['dundun', 'DUN DUN DUNNN', 'drama'], ['tada', 'TA-DA', 'fanfare'], ['crickets', 'CRICKETS', 'awkward silence'], ['scratch', 'RECORD SCRATCH', 'wait, what'],
  ['gong', 'GONG', ''], ['braam', 'BRAAAM', 'trailer'], ['crowd', 'CROWD', 'cheering'], ['win', 'WIN', ''], ['lose', 'WRONG', 'buzzer'], ['glitch', 'GLITCH', '']];
const FUNX_OWN = () => { try { return fs.readdirSync(OWN_DIR).filter(f => /\.(wav|mp3|m4a|aiff?|caf)$/i.test(f)).sort(); } catch (e) { return []; } };
sys.makeVoice(voicePhrases(), VOICE_DIR, cueVoices());

/* ---------- The local web server ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.png': 'image/png', '.css': 'text/css', '.svg': 'image/svg+xml', '.js': 'text/javascript', '.opus': 'audio/ogg', '.mid': 'audio/midi', '.chart': 'text/plain; charset=utf-8', '.ini': 'text/plain; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
function sendFile(res, base, rel) {
  const file = path.normalize(path.join(base, decodeURIComponent(rel)));
  if (!file.startsWith(path.normalize(base))) { res.writeHead(403); return res.end(); }        // never outside the folder
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
}
function rawBody(req, max, done) { const parts = []; let n = 0; req.on('data', d => { n += d.length; if (n > max) { req.destroy(); return; } parts.push(d); }); req.on('end', () => done(Buffer.concat(parts))); }
function body(req, done) { let b = ''; req.on('data', d => { b += d; if (b.length > 2e6) req.destroy(); }); req.on('end', () => { try { done(JSON.parse(b || '{}')); } catch (e) { done(null); } }); }

const SERVER = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (req.headers.host && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host)) { res.writeHead(403); return res.end(); }   // only this Mac
  if (url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(': hello\n\n');
    for (const c of clients) c.write('data: {"cmd":"standby"}\n\n');              // an older window stops playing
    clients.push(res);
    req.on('close', () => { clients = clients.filter(c => c !== res); });
    return;
  }
  // the app with its engine on REAPER: REAPER's state, and the app's buttons to REAPER
  if (url === '/daw') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(rpUp() ? { up: true, name: 'REAPER', state: seenState } : { up: false, name: 'REAPER' })); }
  if (url === '/daw/cmd' && req.method === 'POST') return body(req, c => { if (c && RP.up()) RP.command(c).then(() => reaperTick()); res.writeHead(204); res.end(); });
  if (url === '/daw/launch' && req.method === 'POST')
    return HOST.openReaper({ hidden: true, scripts: REAPER_SCRIPTS }, err => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: !err, error: err })); });
  // OPEN IN REAPER: the setlist project, visible, with the Morthane scripts installed
  if (url === '/reaper/open' && req.method === 'POST')
    return HOST.openReaper({ hidden: false, scripts: REAPER_SCRIPTS }, (err, proj) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: !err, error: err, project: proj })); });
  if (url === '/reaper/info') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify({ ...HOST.info(), up: rpUp() })); }
  // songs from Google Drive: status, UPDATE now, load the backup
  if (url === '/sync/status') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify({ ...DRIVE.status(), canShare: !!HOST.findDriveFolder(), server: 2, embedded: EMBEDDED, build: BUILD })); }
  // the Stream Deck plugin wants this port: the desktop app's own server steps aside (the app then reloads from the plugin)
  if (url === '/server/yield' && req.method === 'POST') {
    if (!EMBEDDED) { res.writeHead(409); return res.end(); }
    res.writeHead(204); res.end();
    setTimeout(() => { yielded = true; for (const c of clients) { try { c.end(); } catch (e) {} } clients.length = 0;
      SERVER.close(); try { SERVER.closeAllConnections(); } catch (e) {} process.emit('morthane-yield'); }, 50);
    return;
  }
  // the setlist order from the SONGS panel: shared through Google Drive (Morthane text.json), REAPER's next save takes it
  if (url === '/setlist/order' && req.method === 'POST') return body(req, b => {
    const out = r => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(r)); };
    const names = (b && Array.isArray(b.order)) ? b.order.map(String) : null; if (!names) return out({ ok: false, error: 'no order' });
    const dir = HOST.findDriveFolder(); if (!dir) return out({ ok: false, error: 'No Google Drive for desktop on this computer – change the order in REAPER' });
    try {
      const file = path.join(dir, 'Morthane text.json'); let t = {}; try { t = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {}
      t.order = names; fs.writeFileSync(file, JSON.stringify(t, null, 1));
      // right away on this computer too
      const sl = path.join(SONGS_DIR, 'setlist.json'), cur = JSON.parse(fs.readFileSync(sl, 'utf8'));
      const nameOf = f => { try { return JSON.parse(fs.readFileSync(path.join(SONGS_DIR, f, 'song.json'), 'utf8')).name; } catch (e) { return f; } };
      const rank = f => { const i = names.indexOf(nameOf(f)); return i < 0 ? 1e6 : i; };
      cur.order = cur.order.slice().sort((x, y) => rank(x) - rank(y)); fs.writeFileSync(sl, JSON.stringify(cur, null, 1));
      out({ ok: true });
    } catch (e) { out({ ok: false, error: String(e.message || e) }); }
  });
  // CHECK MY SETUP: plain words for what works and what doesn't
  if (url === '/setup/check') {
    (async () => {
      const r = [], add = (name, state, detail) => r.push({ name, state, detail });
      const st = DRIVE.status();
      if (!st.configured) add('Google Drive', 'bad', 'no Drive folder set up in this app');
      else if (await DRIVE.reachable()) add('Google Drive', 'ok', 'the Morthane folder answers');
      else add('Google Drive', 'bad', 'can\'t reach the Morthane folder – internet? still shared by link?');
      let missing = [], songs = 0;
      try {
        const set = JSON.parse(fs.readFileSync(path.join(SONGS_DIR, 'setlist.json'), 'utf8'));
        for (const f of set.order) { songs++; const s = JSON.parse(fs.readFileSync(path.join(SONGS_DIR, f, 'song.json'), 'utf8'));
          for (const t of Object.values(s.tracks || {})) if (!fs.existsSync(path.join(SONGS_DIR, f, t.file))) missing.push(s.name + ' ' + t.file); }
        add('Songs', missing.length ? 'bad' : 'ok', missing.length ? 'missing: ' + missing.slice(0, 4).join(', ') + ' – click UPDATE NOW' : songs + ' songs, all stems there' + (st.local && st.local.exported ? ' (version of ' + new Date(st.local.exported).toLocaleString() + ')' : ''));
      } catch (e) { add('Songs', 'bad', 'no songs yet – click UPDATE NOW'); }
      const h = HOST.info();
      add('Google Drive on this computer', h.drive ? 'ok' : 'warn', h.drive ? 'found: ' + h.drive : 'not installed – only needed to change songs (REAPER) or the setlist order');
      add('REAPER', h.reaper ? 'ok' : 'warn', h.reaper ? (h.project ? 'installed, project found' : 'installed, but the setlist project isn\'t on this computer (Google Drive)') : 'not installed – only needed to change songs');
      if (h.reaper) add('REAPER web remote', rpUp() ? 'ok' : 'warn', rpUp() ? 'REAPER answers (ENGINE: REAPER and the deck work)' : 'off or REAPER closed – only needed for ENGINE: REAPER (REAPER › Settings › Control/OSC/web › Web browser interface, port 8080)');
      add('Stream Deck', socket ? 'ok' : 'warn', socket ? 'connected' : 'not connected – only needed for the deck (install the Morthane Stream Deck plugin)');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(r));
    })();
    return;
  }
  if (url === '/sync/now' && req.method === 'POST') { DRIVE.run(true); res.writeHead(202); return res.end(); }
  if (url === '/sync/check' && req.method === 'POST') { DRIVE.run(false); res.writeHead(202); return res.end(); }
  if (url === '/sync/backup' && req.method === 'POST') { DRIVE.run(true, 'backup'); res.writeHead(202); return res.end(); }
  if (url === '/state' && req.method === 'POST') return body(req, st => { if (st) { appSeen = Date.now(); if (st.playing || st.waiting) awake(); CORE.update(st); draw(); } res.writeHead(204); res.end(); });
  if (url === '/save' && req.method === 'POST') return body(req, b => {
    try {
      const file = path.join(SONGS_DIR, path.basename(b.folder), 'song.json');
      const s = JSON.parse(fs.readFileSync(file, 'utf8'));
      b.parts.forEach((p, i) => { if (s.parts[i] && s.parts[i].name === p.name) { s.parts[i].bar = Math.max(1, Math.round(p.bar)); if (typeof p.cue === 'string') { if (p.cue.trim()) s.parts[i].cue = p.cue.trim().slice(0, 40); else delete s.parts[i].cue; } } });
      s.partsChecked = true;                                   // keep these when new songs are installed
      fs.writeFileSync(file, JSON.stringify(s, null, 1));
      sys.makeVoice(voicePhrases(), VOICE_DIR, cueVoices());   // a new cue word gets its voice clip
      shareText(s);
      res.writeHead(204); res.end();
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  // Song bible: key, tuning, start, end, notes; a note per part
  if (url === '/bible' && req.method === 'POST') return body(req, b => {
    try {
      const file = path.join(SONGS_DIR, path.basename(b.folder), 'song.json');
      const s = JSON.parse(fs.readFileSync(file, 'utf8')), clip = (v, n) => String(v || '').slice(0, n);
      const bi = b.bible || {}; s.bible = { key: clip(bi.key, 30), tuning: clip(bi.tuning, 30), start: clip(bi.start, 60), end: clip(bi.end, 60), notes: clip(bi.notes, 2000) };
      (b.parts || []).forEach((p, i) => { if (s.parts[i] && s.parts[i].name === p.name) { if (p.notes) s.parts[i].notes = clip(p.notes, 1000); else delete s.parts[i].notes; if (Array.isArray(p.lyrics)) s.parts[i].lyrics = p.lyrics.slice(0, 60).map(l => clip(l, 200)); } });
      fs.writeFileSync(file, JSON.stringify(s, null, 1));
      shareText(s);
      res.writeHead(204); res.end();
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  // Fun page settings from the Mac app
  if (url === '/fun/state') { return sys.listVoices(voices => { const d = FUNX.data(); res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ phrases: d.phrases, members: d.members, scores: d.scores, voice: d.voice || { name: 'Fred', rate: 190, pitch: 0 }, cueVoice: d.cueVoice || '', voices, cueVersion: d.cueVersion || 0, cueBusy: sys.voiceBusy(), cueProgress: sys.voiceProgress() })); }); }
  if (url === '/fun/phrase' && req.method === 'POST') return body(req, b => { if (b && b.text) { FUNX.addPhrase(b.text); if (b.sayNow) sys.say(b.text, FUNX.data().voice); } draw(); res.writeHead(204); res.end(); });
  if (url === '/fun/members' && req.method === 'POST') return body(req, b => { if (b) FUNX.setMembers(b.members); draw(); res.writeHead(204); res.end(); });
  if (url === '/fun/voice' && req.method === 'POST') return body(req, b => {
    const d = FUNX.data();
    if (b && b.voice) { d.voice = { name: String(b.voice.name || ''), rate: Math.max(90, Math.min(400, +b.voice.rate || 190)), pitch: Math.max(0, Math.min(100, +b.voice.pitch || 0)) }; }
    if (b && b.test) sys.say(b.test, d.voice);
    if (b && (b.useForCues || b.cueVoice)) {                        // make the song cues again with this voice
      d.cueVoice = String(b.cueVoice || (d.voice && d.voice.name) || '');
      FUNX.setMembers(d.members);                                   // (saves fun.json)
      sys.resetVoice();
      sys.makeVoice(voicePhrases(), VOICE_DIR, cueVoices(), true).then(() => { const x = FUNX.data(); x.cueVersion = (x.cueVersion || 0) + 1; FUNX.setMembers(x.members); });
    }
    FUNX.setMembers(d.members); res.writeHead(204); res.end();
  });
  // The soundboard in the app
  if (url === '/fun/board') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ classics: CLASSICS.map(([id, label, sub]) => ({ id, label, sub })), own: FUNX_OWN(), lines: FUNX.data().phrases })); }
  if (url === '/fun/play' && req.method === 'POST') return body(req, b => {
    if (b && b.id && CLASSICS.some(c => c[0] === b.id)) sys.playFile(path.join(ROOT, 'fun', b.id + '.wav'));
    if (b && b.own && FUNX_OWN().includes(b.own)) sys.playFile(path.join(OWN_DIR, b.own));
    res.writeHead(204); res.end(); });
  if (url === '/fun/say' && req.method === 'POST') return body(req, b => { if (b && b.text) sys.say(String(b.text).slice(0, 300), FUNX.data().voice); res.writeHead(204); res.end(); });
  if (url === '/fun/line' && req.method === 'POST') return body(req, b => { if (b && b.text) FUNX.addPhrase(b.text); if (b && b.del) FUNX.delPhrase(b.del); draw(); res.writeHead(204); res.end(); });
  if (url === '/fun/stop' && req.method === 'POST') return body(req, () => { sys.stopSounds(); res.writeHead(204); res.end(); });
  // DRUM HERO: songs to play along with (Clone Hero / Rock Band song folders)
  if (url === '/charts/list') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify({ songs: CHARTS.list(), dir: CHARTS.DIR })); }
  if (url.startsWith('/charts/f/')) return sendFile(res, CHARTS.DIR, url.slice(10));
  if (url === '/charts/zip' && req.method === 'POST') return rawBody(req, 1.5e9, buf => {
    const q = new URL(req.url, 'http://x').searchParams;
    let out; try { out = { ok: true, added: CHARTS.importZip(buf, q.get('name') || 'song') }; } catch (e) { out = { ok: false, error: String(e.message || e) }; }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out)); });
  if (url === '/charts/file' && req.method === 'POST') return rawBody(req, 1.5e9, buf => {
    const q = new URL(req.url, 'http://x').searchParams;
    try { CHARTS.saveFile(q.get('dir'), q.get('name'), buf); res.writeHead(204); } catch (e) { res.writeHead(500); }
    res.end(); });
  // a zip picked on this computer: add it, then remove it from where it was (it is moved into Drum Hero)
  if (url === '/charts/import-path' && req.method === 'POST') return body(req, b => {
    let out; try { const f = String(b && b.path || ''); if (!/\.zip$/i.test(f)) throw new Error('not a zip file');
      out = { ok: true, added: CHARTS.importZip(fs.readFileSync(f), path.basename(f).replace(/\.zip$/i, '')) }; try { fs.rmSync(f); } catch (e) {} }
    catch (e) { out = { ok: false, error: String(e.message || e) }; }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out)); });
  if (url === '/charts/folder' && req.method === 'POST') {          // open Drum Hero's "Add songs here" folder
    fs.mkdirSync(CHARTS.DROP, { recursive: true });
    const { execFile } = require('child_process');
    if (process.platform === 'darwin') execFile('open', [CHARTS.DROP], () => {}); else if (process.platform === 'win32') execFile('explorer', [CHARTS.DROP], () => {}); else execFile('xdg-open', [CHARTS.DROP], () => {});
    res.writeHead(204); return res.end(); }
  if (url === '/charts/scan' && req.method === 'POST') { let r; try { r = CHARTS.scanDrop(); } catch (e) { r = { added: [], failed: [String(e.message || e)] }; } res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(r)); }
  if (url === '/charts/delete' && req.method === 'POST') return body(req, b => { if (b && b.id) CHARTS.remove(b.id); res.writeHead(204); res.end(); });
  if (url === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (url === '/' || url === '/index.html') return sendFile(res, path.join(ROOT, 'app'), 'index.html');
  if (url.startsWith('/app/')) return sendFile(res, path.join(ROOT, 'app'), url.slice(5));
  if (url.startsWith('/songs/')) return sendFile(res, SONGS_DIR, url.slice(7));
  if (url.startsWith('/voice/')) return sendFile(res, VOICE_DIR, url.slice(7));
  res.writeHead(404); res.end();
});
// Port taken? If it is the desktop app's own server, ask it to step aside and try again (the Stream Deck needs this
// process to be the server). Inside the desktop app: just report.
SERVER.on('error', e => {
  if (e.code !== 'EADDRINUSE' || EMBEDDED) return console.error('server', e.message);
  // ask only once per few seconds; try the port again quickly so there is hardly a gap
  if (Date.now() - (SERVER.askedAt || 0) > 4000) { SERVER.askedAt = Date.now();
    const r = http.request({ host: '127.0.0.1', port: PORT, path: '/server/yield', method: 'POST', timeout: 1500 }, x => x.resume());
    r.on('error', () => {}); r.on('timeout', () => r.destroy()); r.end(); }
  setTimeout(() => SERVER.listen(PORT, '127.0.0.1'), 250);
});
SERVER.listen(PORT, '127.0.0.1');
// the desktop app takes over again when the Stream Deck plugin is gone
process.on('morthane-resume', port => { if (!yielded) return; yielded = false; SERVER.listen(port || PORT, '127.0.0.1'); });
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 15000);

/* ---------- Drawing ---------- */
const LAST = new Map();
let socket = null;
function out(msg) { if (socket) socket.send(JSON.stringify(msg)); }
function draw() {
  CORE.tick();
  for (const [ctx, svg, kind] of CORE.images()) {
    if (LAST.get(ctx) === svg) continue;
    LAST.set(ctx, svg);
    if (kind === 'dial') out({ event: 'setFeedback', context: ctx, payload: { canvas: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') } });
    else out({ event: 'setImage', context: ctx, payload: { image: 'data:image/svg+xml;charset=utf8,' + encodeURIComponent(svg), target: 0 } });
  }
}

/* ---------- Connection to the Stream Deck app ---------- */
let devices = {};
try { for (const d of JSON.parse(args.info || '{}').devices || []) devices[d.id] = d; } catch (e) {}
const isPedal = id => { const d = devices[id]; return !!(d && d.size && d.size.rows === 1 && d.size.columns === 3); };

if (args.port) socket = ws.connect(args.port,
  () => { out({ event: args.registerEvent, uuid: args.pluginUUID }); command({ cmd: 'hello' }); },
  text => {
    let m; try { m = JSON.parse(text); } catch (e) { return; }
    const ctx = m.context;
    switch (m.event) {
      case 'deviceDidConnect': devices[m.device] = { id: m.device, ...(m.deviceInfo || {}) }; break;
      case 'willAppear': {
        const c = (m.payload && m.payload.coordinates) || { column: 0, row: 0 };
        const pedal = isPedal(m.device), dial = m.payload && m.payload.controller === 'Encoder';
        KEYS.set(ctx, { index: dial || pedal ? c.column : c.row * 4 + c.column, pedal, dial });
        LAST.delete(ctx); break;
      }
      case 'willDisappear': KEYS.delete(ctx); LAST.delete(ctx); break;
      case 'keyDown': awake(); CORE.keyDown(ctx); draw(); break;
      case 'keyUp': CORE.keyUp(ctx); draw(); break;
      case 'dialRotate': awake(); CORE.dialRotate(ctx, (m.payload && m.payload.ticks) || 0); draw(); break;
      case 'dialDown': CORE.dialDown(ctx); break;
      case 'dialUp': CORE.dialUp(ctx); draw(); break;
      case 'touchTap': CORE.touchTap(ctx); draw(); break;
    }
  },
  () => { sys.stopAll(); process.exit(0); });

sys.readStats(); setInterval(sys.readStats, 5000);
// Awake while you rehearse: a song playing, or the deck being used, keeps the Mac up for 20 more minutes.
const awake = () => { if (CFG.keepMacAwake !== false) sys.stayAwake(true, CFG.awakeMinutes || 20); };
setInterval(draw, 100);
setInterval(() => { if (DHD.active()) draw(); }, 55);   // Drum Hero's mini highway: smoother
module.exports = { CORE, command, PORT };
