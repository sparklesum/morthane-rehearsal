/* =====================================================================
   NEON DECK – STREAM DECK + PLUGIN FOR WILLEM'S PC
   ---------------------------------------------------------------------
   "Neon Key" goes on all 8 keys, "Neon Dial" on all 4 dials. The plugin
   decides what they show. The home page has 8 sections; opening one
   changes the keys AND the 4 dials. Settings live in %APPDATA%\NeonDeck
   (they survive updates); the setup page is http://127.0.0.1:7790
   ===================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const ws = require('./ws');
const R = require('./render');
const W = require('./win');
const { createPrinter } = require('./bambu');
const { createUpdater } = require('./update');
const { createCouch } = require('./couch');

const ROOT = path.join(__dirname, '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).Version.split('.').slice(0, 3).join('.');
const PORT = 7790;

/* ---------- Settings (kept outside the plugin folder) ---------- */
const SETTINGS = path.join(W.DATA, 'settings.json');
const DEFAULTS = {
  roles: { headphones: '', soundbar: '', tv: '' },        // which Windows sound device is which
  deskSound: '',                                        // the sound device you used before couch mode
  slots: ['', '', ''],                                  // apps on the home dials 2, 3, 4 (empty = automatic)
  couch: { sound: true, mouse: true, open: 'none' },    // what couch mode does besides the screens
  layouts: { desk: null, couch: null, shared: null },   // names of the screens that are on in each layout
  shared: { sound: 'tv', hub: true },                   // shared mode (monitors + TV side by side): sound to the TV, Neon Couch on the TV
  printer: { ip: '', serial: '', code: '' },
  fps: false,
  labels: {},                                           // your own text for any key
  look: { style: 'balanced', accent: '#00d8ff', scan: true },  // the look switch on the setup page
  apps: { studio: '%ProgramFiles%\\Bambu Studio\\bambu-studio.exe', reaper: '%ProgramFiles%\\REAPER (x64)\\reaper.exe',
          vlc: '%ProgramFiles%\\VideoLAN\\VLC\\vlc.exe', gog: '%ProgramFiles(x86)%\\GOG Galaxy\\GalaxyClient.exe' },
  library: 'E:\\Torrents',                             // films and series for the couch hub
  watched: [],
};
let S = load();
function load() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch (e) {}
  const out = JSON.parse(JSON.stringify(DEFAULTS));
  for (const k of Object.keys(s)) out[k] = s[k] && typeof s[k] === 'object' && !Array.isArray(s[k]) ? Object.assign(out[k] || {}, s[k]) : s[k];
  return out;
}
function save() { try { fs.writeFileSync(SETTINGS, JSON.stringify(S, null, 1)); } catch (e) { console.error('save', e.message); } }
const LAYOUT = w => path.join(W.DATA, w + '.layout');
if (S.look.style === 'calm' && !S.look.chosen) S.look.style = 'balanced';   // new default, unless you picked calm yourself
R.setLook(S.look);

/* ---------- Live state ---------- */
const X = {
  page: 'home', autoFrom: null,
  audio: { mv: 0, mm: false, iv: 0, im: false, apps: [] }, devices: { out: [], in: [] },
  screens: { on: [], all: [] }, fg: {}, pad: { on: false }, media: {}, bright: [], dark: false,
  helper: { ok: false }, flash: {}, pressedAt: {}, outPick: null, outPickAt: 0,
  game: null, gameSince: 0, noGameSince: 0, games: [],
  mouse: false, mouseManual: null,
};
const printer = createPrinter();
printer.configure(S.printer);
const updater = createUpdater(VERSION, f => W.open(f));
// bring a window whose title contains `part` to the front; otherwise run `orElse`
async function focusOr(part, orElse, max) { const wait = waitFor('focus', 2000); W.send((max ? 'focusmax ' : 'focus ') + part); const r = await wait; if (!r || !r.ok) orElse(); }
const couch = createCouch({ W, settings: () => S, save: () => save(), focusOr: (p, f, m) => focusOr(p, f, m), bring: (t, f) => bring(t, f) });
// The couch hub: bring its window to the front, or open it
// the TV's screen name (the screen in the couch layout)
const tvScreen = () => (S.layouts.couch || [])[0] || '';
// bring an app's window forward (Windows blocks new windows from jumping over the full-screen hub);
// in shared mode put it on the TV
function bring(title, fullscreen) {
  for (const t of [1200, 3000, 6000]) setTimeout(() => {
    if (modeNow() !== 'desk' && tvScreen()) W.send('place ' + title + '|' + tvScreen() + '|' + (fullscreen ? 1 : 0));
    else W.send('focus ' + title);
  }, t);
}
async function openHub() {
  const wait = waitFor('focus', 2000);
  W.send('focus Neon Couch');
  const r = await wait;
  if (!r || !r.ok) couch.open('hub');
  bring('Neon Couch', true);                                       // pull it forward and make sure it's full screen
}

W.ev.on('helper', m => { X.helper = m; draw(); });
W.ev.on('audio', m => { X.audio = m; });
W.ev.on('devices', m => { X.devices = m; guessRoles(); });
W.ev.on('screens', m => { X.screens = m; });
W.ev.on('bright', m => { X.bright = m.mons || []; });
W.ev.on('dark', m => { X.dark = m.on; });
W.ev.on('pad', m => { X.pad = m; });
X.pads = [];
W.ev.on('pads', m => { X.pads = (m.list || []).map(p => ({ n: p.slot + 1, usb: p.type === 1, pct: p.type === 1 || p.type === 255 || p.type === 0 ? null : [10, 35, 70, 100][p.level] })); });
// What's playing; if Windows has no cover for the song, look the album cover up online (Apple's iTunes search)
const coverCache = {};
W.ev.on('media', m => {
  X.media = m;
  const key = (m.artist || '') + '|' + (m.title || '');
  if (!m.title || (m.art >= 0)) return;
  if (coverCache[key] !== undefined) { X.media.artUrl = coverCache[key]; return; }
  coverCache[key] = null;
  require('https').get('https://itunes.apple.com/search?media=music&entity=song&limit=3&term=' + encodeURIComponent(m.artist + ' ' + m.title), { headers: { 'User-Agent': 'NeonDeck' }, timeout: 8000 }, r => {
    const c = []; r.on('data', d => c.push(d)); r.on('end', () => {
      try { const x = (JSON.parse(Buffer.concat(c)).results || [])[0]; if (x && x.artworkUrl100) { coverCache[key] = x.artworkUrl100.replace('100x100bb', '300x300bb'); if (((X.media.artist || '') + '|' + (X.media.title || '')) === key) X.media.artUrl = coverCache[key]; } } catch (e) {}
    });
  }).on('error', () => {}).on('timeout', function () { this.destroy(); });
});
W.ev.on('fg', m => { X.fg = m; watchGame(); });
W.ev.on('combo', m => combo(m.name));
// Open windows (for the Neon Couch taskbar), and games that open behind Neon get pulled to the front
X.windows = []; const seenGames = new Set();
W.ev.on('windows', m => {
  X.windows = m.list || [];
  for (const w of X.windows) {
    if (!isGame({ exe: w.exe }) || seenGames.has(w.h)) continue;
    seenGames.add(w.h);
    if (modeNow() !== 'desk' && X.windowsReady) { W.send('focushwnd ' + w.h); setTimeout(() => W.send('focushwnd ' + w.h), 1500); }
  }
  X.windowsReady = true;                                   // games already open when Neon started are left alone
});
setInterval(() => { if (modeNow() !== 'desk') W.send('windows'); }, 2500);
// little pictures of the open windows, for the taskbar in Neon Couch
const SNAPS = path.join(W.CACHE, 'snaps'); try { fs.mkdirSync(SNAPS, { recursive: true }); } catch (e) {}
X.snapAt = {};
setInterval(() => {
  if (modeNow() === 'desk') return;
  for (const w of taskbar()) if (!w.min) { W.send('snap ' + w.h + ' ' + path.join(SNAPS, w.h + '.jpg')); X.snapAt[w.h] = Date.now(); }
}, 5000);
const SKIP_WIN = /\\(explorer|textinputhost|applicationframehost|streamdeck|neondeckhelper[^\\]*|searchhost|startmenuexperiencehost|shellexperiencehost|systemsettings|lockapp|nvcontainer|gamebar[^\\]*)\.exe$/i;
const APPNAME = { 'brave.exe': 'Brave', 'msedge.exe': 'Edge', 'chrome.exe': 'Chrome', 'vlc.exe': 'VLC', 'steamwebhelper.exe': 'Steam', 'steam.exe': 'Steam', 'discord.exe': 'Discord', 'spotify.exe': 'Spotify', 'galaxyclient.exe': 'GOG Galaxy', 'bambu-studio.exe': 'Bambu Studio', 'reaper.exe': 'REAPER' };
function taskbar() {
  return X.windows.filter(w => !/Neon Couch/.test(w.title) && !SKIP_WIN.test(w.exe || '') || /\\explorer\.exe$/i.test(w.exe || '') && /Torrents|\\/.test(w.title))
    .slice(0, 12).map(w => {
      const exe = path.win32.basename(w.exe || '').toLowerCase(), game = isGame({ exe: w.exe });
      const snap = fs.existsSync(path.join(SNAPS || '', w.h + '.jpg')) ? (X.snapAt[w.h] || 1) : 0;
      return { h: w.h, snap, kind: game ? 'game' : exe.replace(/\.exe$/, ''), name: game ? gameName({ exe: w.exe, title: w.title }) : (APPNAME[exe] || w.title), title: w.title, min: w.min };
    });
}
W.ev.on('err', m => console.error('helper error', m.what, m.msg));
printer.ev.on('change', () => {});

/* ---------- Helpers ---------- */
const pct = v => Math.round((v || 0) * 100);
const clamp = v => Math.max(0, Math.min(1, v));
const label = (id, dflt) => (S.labels && S.labels[id]) || dflt;
function flash(id, text, sub, ms = 1500) { X.flash[id] = { text, sub, until: Date.now() + ms }; }
const short = n => String(n || '').replace(/\s*\((.*)\)\s*$/, (m, inner) => '').trim() || n;   // "Speakers (Realtek Audio)" -> "Speakers"
const devName = id => (X.devices.out.find(d => d.id === id) || {}).name || '';
const defOut = () => X.devices.out.find(d => d.def) || {};
const roleOf = id => Object.keys(S.roles).find(r => S.roles[r] && S.roles[r] === id);
const ROLE = { headphones: ['HEADPHONES', 'headphones'], soundbar: ['SOUNDBAR', 'soundbar'], tv: ['TV SOUND', 'tv'] };
const sameSet = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every(x => b.includes(x));
const isCouch = () => !!S.layouts.couch && sameSet(X.screens.on, S.layouts.couch);
const modeNow = () => ['couch', 'shared', 'desk'].find(m => S.layouts[m] && sameSet(X.screens.on, S.layouts[m])) || 'desk';
const MODE = { desk: 'Desk', shared: 'Shared', couch: 'Couch' };
const fmtTime = min => min >= 60 ? Math.floor(min / 60) + 'h ' + String(min % 60).padStart(2, '0') + 'm' : min + ' min';

// First start: guess which sound device is the headphones, the soundbar/speakers and the TV
function guessRoles() {
  let changed = false;
  const outs = X.devices.out;
  const pick = re => (outs.find(d => re.test(d.name) && !Object.values(S.roles).includes(d.id)) || {}).id || '';
  if (!S.roles.headphones) { S.roles.headphones = pick(/headphone|headset|hoofdtelefoon|koptelefoon|arctis|hyperx|airpods|buds|wh-|kraken|blackshark/i); changed = changed || !!S.roles.headphones; }
  if (!S.roles.tv) { S.roles.tv = pick(/\btv\b|lg |samsung|sony|philips|bravia|hisense|tcl/i); changed = changed || !!S.roles.tv; }
  if (!S.roles.soundbar) { S.roles.soundbar = pick(/soundbar|speaker|luidspreker|realtek|logitech|creative|edifier|bose/i); changed = changed || !!S.roles.soundbar; }
  if (changed) save();
}

/* ---------- Couch mode / desk mode ---------- */
let switching = false;
function waitFor(event, ms) { return new Promise(res => { const t = setTimeout(() => { W.ev.off(event, f); res(null); }, ms); const f = m => { clearTimeout(t); W.ev.off(event, f); res(m); }; W.ev.on(event, f); }); }
// Three screen modes: desk (monitors), shared (monitors + the TV showing a copy), couch (TV only)
async function goMode(m) {
  if (!S.layouts[m]) { W.open('http://127.0.0.1:' + PORT + '/#screens'); flash('m-' + m, 'SET UP', 'teach me first'); flash('couch', 'SET UP', 'teach ' + m + ' first'); return; }
  if (switching) return; switching = true;
  const from = modeNow();
  flash('m-' + m, MODE[m].toUpperCase(), 'switching…', 4000);
  if (from === 'desk' && m !== 'desk') S.deskSound = defOut().id || S.deskSound;   // remember the desk sound
  save();
  const wait = waitFor('loaded', 8000);
  W.send('loadlayout ' + LAYOUT(m));
  const r = await wait;
  switching = false;
  if (!r || !r.ok) { flash('m-' + m, m === 'desk' ? 'FAILED' : 'TV OFF?', m === 'desk' ? 'code ' + (r ? r.code : '?') : 'turn the TV on', 3000); return; }
  if (m === 'desk') W.send('close Neon Couch');                                            // desk: no TV screen
  const toTv = (m === 'couch' && S.couch.sound) || (m === 'shared' && S.shared.sound === 'tv');
  const back = S.deskSound && S.deskSound !== S.roles.tv ? S.deskSound : S.roles.headphones || S.roles.soundbar;
  if (toTv && S.roles.tv) setTimeout(() => W.send('setdev ' + S.roles.tv), 1500);         // the TV's sound appears a moment after its picture
  else if (m === 'desk' && S.couch.sound && back) setTimeout(() => W.send('setdev ' + back), 800);
  X.mouseManual = null;
  if (m === 'couch') {
    if (S.couch.open === 'bigpicture') setTimeout(() => couch.open('bigpicture'), 2500);
    if (S.couch.open === 'xboxmode') setTimeout(() => W.send('key win+f11'), 2500);
    if (S.couch.open === 'hub') setTimeout(openHub, 2500);
  }
  if (m === 'shared' && S.shared.hub !== false) setTimeout(openHub, 2500);
  flash('m-' + m, MODE[m].toUpperCase(), 'done', 1500);
}
const goCouch = () => goMode('couch'), goDesk = () => goMode('desk'), goShared = () => goMode('shared');

/* ---------- Xbox controller ---------- */
function combo(name) {
  if (name === 'couch') goCouch();
  else if (name === 'desk') goDesk();
  else if (name === 'shared') goShared();
  else if (name === 'mouse') { X.mouseManual = !X.mouse; }
  else if (name === 'bigpicture') { if (isBigPicture()) W.open('steam://close/bigpicture'); else if (modeNow() !== 'desk') couch.open('bigpicture'); }
  else if (name === 'xboxmode') W.send('key win+f11');
  else if (name === 'hub') openHub();
  else if (name === 'guide') { if (modeNow() !== 'desk' && !(X.fg.full && isGame(X.fg))) openHub(); }   // Xbox button: Neon Couch (not at the desk, not in a game)
  draw();
}
const isBigPicture = () => /big picture/i.test(X.fg.title || '') && /steamwebhelper/i.test(X.fg.exe || '');
// The couch mouse is on in couch mode (if you want), never while a game, Big Picture or Xbox mode is in front
// What the controller does outside games: 1 = mouse, 2 = TV remote (couch hub, YouTube), 3 = VLC remote
function mouseTick() {
  const wanted = X.mouseManual != null ? X.mouseManual : (modeNow() !== 'desk' && S.couch.mouse);   // couch and shared mode
  const inGame = X.fg.full && (isGame(X.fg) || isBigPicture() || /xbox/i.test(X.fg.title || ''));
  const exe = String(X.fg.exe || '').toLowerCase(), title = String(X.fg.title || '');
  let mode = 0;
  if (X.pad.on && !inGame) {
    if (/\\vlc\.exe$/.test(exe)) mode = 3;
    else if (/Neon Couch/.test(title)) mode = 2;
    else if (wanted) mode = 1;
  }
  X.mouse = mode === 1;
  if (mode !== X.padMode) { X.padMode = mode; W.send('padmode ' + mode); }
}
function padText() {
  const p = X.pad;
  if (!p.on) return 'not connected';
  if (p.type === 1) return 'on cable';
  if (p.type === 255 || p.type === 0) return 'connected';
  return ['empty', 'low', 'half', 'full'][p.level] || 'connected';
}

/* ---------- Games: the gaming page opens by itself when a game is in front ---------- */
const GAME_PATH = /\\steamapps\\common\\|\\Epic Games\\|\\XboxGames\\|\\GOG Galaxy\\Games\\|\\Riot Games\\|\\EA Games\\|\\Ubisoft Game Launcher\\games\\|\\Battle\.net\\/i;
const NOT_GAME = /steamwebhelper|steam\.exe|launcher|crashreport|unitycrash|easyanticheat|battleye/i;
function isGame(fg) { return !!fg && GAME_PATH.test(fg.exe || '') && !NOT_GAME.test(fg.exe || ''); }
function watchGame() {
  const now = Date.now();
  if (isGame(X.fg)) {
    X.noGameSince = 0;
    if (!X.game || X.game.pid !== X.fg.pid) { X.game = { pid: X.fg.pid, exe: X.fg.exe, name: gameName(X.fg) }; X.gameSince = now; }
    W.stats.fpsFor = X.fg.pid;
    if (now - X.gameSince > 3000 && X.page !== 'gaming' && !X.autoFrom && !X.gameShown) { X.autoFrom = X.page; X.page = 'gaming'; X.gameShown = true; }
  } else if (X.game) {
    if (!X.noGameSince) X.noGameSince = now;
    if (now - X.noGameSince > 5000) {                 // the game is closed or in the background
      if (X.autoFrom && X.page === 'gaming') X.page = X.autoFrom;
      X.autoFrom = null; X.game = null; X.gameShown = false; W.stats.fpsFor = 0;
    }
  }
}
function gameName(fg) {
  const m = (fg.exe || '').match(/\\common\\([^\\]+)\\/i);
  const folder = m ? m[1] : '';
  const g = X.games.find(x => folder && x.name.toLowerCase().replace(/[^a-z0-9]/g, '').startsWith(folder.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)));
  return g ? g.name : folder || fg.title || path.win32.basename(fg.exe || '', '.exe');
}
async function refreshGames() { X.games = await W.steamGames(); }
refreshGames(); setInterval(refreshGames, 60000);

/* ---------- Volume helpers ---------- */
function setMaster(v) { X.audio.mv = clamp(v); if (v > 0) X.audio.mm = false; W.send('mvol ' + X.audio.mv.toFixed(3)); }
function setMic(v) { X.audio.iv = clamp(v); if (v > 0) X.audio.im = false; W.send('ivol ' + X.audio.iv.toFixed(3)); }
function appByExe(exe) { return (X.audio.apps || []).find(a => a.exe === exe); }
function setApp(exe, v) { const a = appByExe(exe); if (a) { a.v = clamp(v); a.m = false; } W.send('avol ' + exe + ' ' + clamp(v).toFixed(3)); }
const PREFER = ['discord.exe', 'chrome.exe', 'msedge.exe', 'firefox.exe', 'opera.exe', 'brave.exe', 'spotify.exe', 'vlc.exe'];
function slotExe(i) {
  if (S.slots[i]) return S.slots[i];
  // automatic: the apps playing sound now, your usual ones first, not already on another dial
  const taken = S.slots.filter(Boolean);
  const apps = (X.audio.apps || []).map(a => a.exe).filter(e => !taken.includes(e))
    .sort((a, b) => ((PREFER.indexOf(a) + 1 || 99) - (PREFER.indexOf(b) + 1 || 99)));
  let n = 0;
  for (let j = 0; j < i; j++) if (!S.slots[j]) n++;
  return apps[n] || '';
}
function nextSlotApp(i) {
  const apps = (X.audio.apps || []).map(a => a.exe);
  if (!apps.length) return;
  const cur = slotExe(i), k = apps.indexOf(cur);
  S.slots[i] = apps[(k + 1) % apps.length]; save();
}
const mediaExe = () => { const a = String(X.media.app || '').toLowerCase(); const m = a.match(/([a-z0-9_.-]+\.exe)/); return m ? m[1] : /spotify/.test(a) ? 'spotify.exe' : /chrome/.test(a) ? 'chrome.exe' : /edge/.test(a) ? 'msedge.exe' : /firefox/.test(a) ? 'firefox.exe' : ''; };

/* ---------- Dials (one per type) ---------- */
const D = {
  master: () => ({
    draw: () => ({ icon: 'audio', label: 'Volume', value: pct(X.audio.mv) + '%', bar: X.audio.mv, peak: X.audio.pk, muted: X.audio.mm, sub: short(defOut().name) || 'no sound device', accent: 'cyan' }),
    turn: t => setMaster(X.audio.mv + t * 0.02), push: () => W.send('mmute t'),
  }),
  mic: () => ({
    draw: () => ({ icon: X.audio.im ? 'micoff' : 'mic', label: 'Mic', value: X.audio.ion === false ? 'NONE' : pct(X.audio.iv) + '%', bar: X.audio.iv, muted: X.audio.im, sub: short(((X.devices.in || []).find(d => d.def) || {}).name), accent: 'pink' }),
    turn: t => setMic(X.audio.iv + t * 0.02), push: () => { X.audio.im = !X.audio.im; W.send('imute t'); },
  }),
  app: i => ({
    draw: () => {
      const exe = slotExe(i), a = appByExe(exe);
      if (!exe) return { icon: 'layers', label: 'App ' + (i + 1), value: '—', sub: 'tap: pick an app', dim: true, accent: 'cyan' };
      if (!a) return { icon: 'layers', label: exe.replace(/\.exe$/, ''), value: 'OFF', sub: 'not playing · tap: next', dim: true, accent: 'cyan' };
      return { icon: 'layers', label: a.name, value: pct(a.v) + '%', bar: a.v, peak: a.pk * a.v, muted: a.m, sub: 'tap: other app', accent: 'cyan' };
    },
    turn: t => { const exe = slotExe(i), a = appByExe(exe); if (a) setApp(exe, a.v + t * 0.03); },
    push: () => { const exe = slotExe(i), a = appByExe(exe); if (a) { a.m = !a.m; W.send('amute ' + exe + ' t'); } },
    tap: () => nextSlotApp(i),
  }),
  output: () => ({
    draw: () => {
      const outs = X.devices.out, cur = defOut();
      const pick = X.outPick && Date.now() - X.outPickAt < 4000 ? outs.find(d => d.id === X.outPick) : null;
      const d = pick || cur, r = roleOf(d.id);
      return { icon: r === 'tv' ? 'tv' : r === 'headphones' ? 'headphones' : 'speaker', label: pick ? 'Push to switch' : 'Output', value: r ? ROLE[r][0] : short(d.name) || '—', sub: pick ? short(d.name) : 'turn: choose', accent: pick ? 'yellow' : 'cyan', tag: pick ? '?' : '' };
    },
    turn: t => {
      const outs = X.devices.out; if (!outs.length) return;
      const from = X.outPick && Date.now() - X.outPickAt < 4000 ? X.outPick : defOut().id;
      const k = outs.findIndex(d => d.id === from);
      X.outPick = outs[((k + (t > 0 ? 1 : -1)) % outs.length + outs.length) % outs.length].id; X.outPickAt = Date.now();
    },
    push: () => { if (X.outPick && Date.now() - X.outPickAt < 4000) { W.send('setdev ' + X.outPick); X.outPick = null; } },
  }),
  bright: i => ({
    draw: () => {
      const m = X.bright[i];
      if (!m) return { icon: 'sun', label: 'Screen ' + (i + 1), value: '—', sub: 'no monitor here', dim: true, accent: 'yellow' };
      if (!m.ok) return { icon: 'sun', label: 'Screen ' + (i + 1), value: 'N/A', sub: 'turn on DDC/CI in its menu', dim: true, accent: 'yellow' };
      return { icon: 'sun', label: 'Brightness ' + (i + 1), value: pct(m.v) + '%', bar: m.v, sub: 'push: 100% / 30%', accent: 'yellow' };
    },
    turn: t => { const m = X.bright[i]; if (m && m.ok) { m.v = clamp(m.v + t * 0.05); queueBright(i, m.v); } },
    push: () => { const m = X.bright[i]; if (m && m.ok) { m.v = m.v > 0.6 ? 0.3 : 1; queueBright(i, m.v); } },
  }),
  fps: () => ({
    draw: () => {
      const f = W.fpsStatus();
      if (!S.fps) return { icon: 'gauge', label: 'FPS', value: 'OFF', sub: 'push: turn on in setup', dim: true, accent: 'green' };
      if (f.state === 'missing') return { icon: 'gauge', label: 'FPS', value: 'SETUP', sub: 'push: finish in setup', dim: true, accent: 'green' };
      if (f.state === 'denied') return { icon: 'gauge', label: 'FPS', value: 'SIGN OUT', sub: 'sign out + in once', dim: true, accent: 'green' };
      return { icon: 'gauge', label: X.game ? X.game.name : 'FPS', value: W.stats.fps != null ? String(W.stats.fps) : '—', sub: W.stats.fps != null ? 'frames per second' : 'no game running', bars: W.stats.fpsHist, accent: 'green' };
    },
    push: () => { if (!S.fps || W.fpsStatus().state !== 'running') W.open('http://127.0.0.1:' + PORT + '/#fps'); },
  }),
  cpu: () => ({
    draw: () => ({ icon: 'system', label: 'CPU', value: W.stats.cpu + '%', sub: 'RAM ' + W.stats.ram + '% · ' + (W.stats.ramUsed / 1073741824).toFixed(1) + ' GB', bars: W.stats.cpuHist, accent: 'cyan' }),
    push: () => W.send('key ctrl+shift+esc'),
  }),
  gpu: () => ({
    draw: () => W.stats.gpu == null
      ? { icon: 'activity', label: 'GPU', value: '—', sub: 'waiting for nvidia-smi', dim: true, accent: 'pink' }
      : { icon: 'activity', label: 'GPU · ' + W.stats.gpuTemp + '°C', value: W.stats.gpu + '%', sub: 'VRAM ' + (W.stats.vram / 1024).toFixed(1) + ' / ' + (W.stats.vramTotal / 1024).toFixed(0) + ' GB', bars: W.stats.gpuHist, accent: 'pink' },
  }),
  gameVol: () => ({
    draw: () => {
      const exe = X.game ? path.win32.basename(X.game.exe).toLowerCase() : '', a = appByExe(exe);
      if (!a) return { icon: 'pad', label: 'Game volume', value: '—', sub: X.game ? 'game makes no sound yet' : 'no game running', dim: true, accent: 'yellow' };
      return { icon: 'pad', label: 'Game volume', value: pct(a.v) + '%', bar: a.v, peak: a.pk * a.v, muted: a.m, sub: X.game.name, accent: 'yellow' };
    },
    turn: t => { const exe = X.game ? path.win32.basename(X.game.exe).toLowerCase() : '', a = appByExe(exe); if (a) setApp(exe, a.v + t * 0.03); },
    push: () => { const exe = X.game ? path.win32.basename(X.game.exe).toLowerCase() : '', a = appByExe(exe); if (a) { a.m = !a.m; W.send('amute ' + exe + ' t'); } },
  }),
  track: () => ({
    draw: () => {
      const m = X.media;
      if (!m.title) return { icon: 'media', label: 'Now playing', value: '—', sub: 'nothing playing', dim: true, accent: 'pink' };
      return { icon: m.playing ? 'play' : 'pause', label: m.artist || 'Now playing', value: m.title, sub: 'turn: skip · push: ' + (m.playing ? 'pause' : 'play'), bar: m.len ? m.pos / m.len : null, accent: 'pink' };
    },
    turn: t => { if (Date.now() - (X.lastSkip || 0) < 400) return; X.lastSkip = Date.now(); W.send('key ' + (t > 0 ? 'next' : 'prev')); },
    push: () => { X.media.playing = !X.media.playing; W.send('key playpause'); },
  }),
  mediaVol: () => ({
    draw: () => {
      const exe = mediaExe(), a = appByExe(exe);
      if (!a) return { icon: 'media', label: 'Music app', value: '—', sub: 'start music first', dim: true, accent: 'pink' };
      return { icon: 'media', label: a.name, value: pct(a.v) + '%', bar: a.v, peak: a.pk * a.v, muted: a.m, sub: 'only this app', accent: 'pink' };
    },
    turn: t => { const exe = mediaExe(), a = appByExe(exe); if (a) setApp(exe, a.v + t * 0.03); },
    push: () => { const exe = mediaExe(), a = appByExe(exe); if (a) { a.m = !a.m; W.send('amute ' + exe + ' t'); } },
  }),
  print: what => ({
    draw: () => {
      const p = printer.view();
      if (!printer.configured()) return { icon: 'printer', label: 'Printer', value: '—', sub: 'not linked yet', dim: true, accent: 'yellow' };
      if (!p.online) return { icon: 'printer', label: 'Printer', value: 'OFFLINE', sub: p.error || 'connecting…', dim: true, accent: 'yellow' };
      if (what === 'progress') return { icon: 'clock', label: p.name || p.state, value: p.state === 'RUNNING' || p.state === 'PAUSE' ? p.pct + '%' : p.state, sub: p.state === 'RUNNING' ? fmtTime(p.left) + ' left' : p.state === 'PAUSE' ? 'paused' : 'ready', bar: p.pct / 100, accent: 'yellow' };
      if (what === 'nozzle') return { icon: 'thermo', label: 'Nozzle', value: p.nozzle != null ? p.nozzle + '°' : '—', sub: p.nozzleT ? 'target ' + p.nozzleT + '°' : 'off', bar: p.nozzle != null ? p.nozzle / 300 : null, accent: 'pink' };
      if (what === 'bed') return { icon: 'plate', label: 'Bed', value: p.bed != null ? p.bed + '°' : '—', sub: p.bedT ? 'target ' + p.bedT + '°' : 'off', bar: p.bed != null ? p.bed / 110 : null, accent: 'pink' };
      return { icon: 'stack', label: 'Layer', value: p.layers ? p.layer + '/' + p.layers : '—', sub: p.layers ? Math.round(100 * p.layer / p.layers) + '% of layers' : '', bar: p.layers ? p.layer / p.layers : null, accent: 'cyan' };
    },
  }),
};
let brightQ = {}, brightT = null;
function queueBright(i, v) { brightQ[i] = v; if (!brightT) brightT = setTimeout(() => { for (const k of Object.keys(brightQ)) W.send('setbright ' + k + ' ' + brightQ[k].toFixed(2)); brightQ = {}; brightT = null; }, 120); }

/* ---------- Keys ---------- */
const BACK = { id: 'back', draw: () => ({ icon: 'back', label: label('back', 'Back'), accent: 'grey', dim: true }), press: () => go('home') };
const EMPTY = { id: 'empty', draw: () => ({ dim: true }), press: () => {} };
const hot = (id, ic, text, combo, accent = 'cyan', sub) => ({ id, draw: () => ({ icon: ic, label: label(id, text), sub, accent }), press: () => W.send('key ' + combo) });
const link = (id, ic, text, url, accent = 'cyan', sub) => ({ id, draw: () => ({ icon: ic, label: label(id, text), sub, accent }), press: () => W.open(url) });
const section = (id, ic, text, accent, sub) => ({ id, draw: () => ({ icon: ic, label: label(id, text), sub: sub ? sub() : '', accent }), press: () => go(id) });
const app = (id, ic, text, file, url, accent = 'cyan') => ({
  id, draw: () => ({ icon: ic, label: label(id, text), accent }),
  press: () => { if (!W.run(file)) { if (url) W.open(url); else flash(id, 'NOT FOUND', 'set path in setup'); } },
});
function go(page) { X.page = page; X.autoFrom = null; if (page === 'system') W.send('bright'); if (page === 'audio') W.send('devices'); }

function outputKeys() {
  const list = [];
  for (const r of ['headphones', 'soundbar', 'tv']) if (S.roles[r] && X.devices.out.find(d => d.id === S.roles[r])) list.push({ id: S.roles[r], role: r });
  for (const d of X.devices.out) if (list.length < 4 && !list.find(x => x.id === d.id)) list.push({ id: d.id, role: null });
  const keys = list.slice(0, 4).map((o, i) => ({
    id: 'out' + i,
    draw: () => {
      const d = X.devices.out.find(x => x.id === o.id) || {};
      return { icon: o.role === 'tv' ? 'tv' : o.role === 'headphones' ? 'headphones' : o.role === 'soundbar' ? 'soundbar' : 'speaker', label: o.role ? label('role-' + o.role, ROLE[o.role][0]) : R.fit(short(d.name), 11), sub: o.role ? R.fit(short(d.name), 16) : '', lit: !!d.def, accent: 'cyan' };
    },
    press: () => { W.send('setdev ' + o.id); X.devices.out.forEach(x => x.def = x.id === o.id); },
  }));
  while (keys.length < 4) keys.push(EMPTY);
  return keys;
}

// "Resident Evil 4" -> ["Resident Evil", "4"]: the label line, then the rest on the small line
function split(name) {
  const n = String(name).replace(/[™®]/g, '').trim();
  if (n.length <= 11) return [n, ''];
  const w = n.split(' '); let a = '';
  while (w.length && (a + ' ' + w[0]).trim().length <= 13) a = (a + ' ' + w.shift()).trim();
  if (!a) return [R.fit(n, 12), ''];
  return [a, w.join(' ')];
}
function gameKeys() {
  const keys = X.games.slice(0, 4).map((g, i) => ({
    id: 'game' + i,
    draw: () => { const [a, b] = split(g.name); return { label: a, sub: b || (X.game && X.game.name === g.name ? 'playing' : 'play'), badge: X.game && X.game.name === g.name ? 'ON' : '', image: g.cover, icon: g.cover ? null : 'pad', accent: 'pink' }; },
    press: () => { W.open('steam://rungameid/' + g.id); flash('game' + i, 'STARTING', g.name, 3000); },
  }));
  while (keys.length < 4) keys.push({ id: 'game' + keys.length, draw: () => ({ icon: 'pad', label: 'No game', sub: 'play something in Steam', dim: true }), press: () => W.open('steam://open/games') });
  return keys;
}

function pages() {
  const couch = isCouch();
  const pv = printer.view();
  switch (X.page) {
    case 'screens': {
      const now = modeNow();
      const mk = (m, ic, sub) => ({ id: 'm-' + m, draw: () => ({ icon: ic, label: label('m-' + m, MODE[m]), sub: !S.layouts[m] ? 'press: set up' : now === m ? 'now' : sub, lit: now === m, accent: 'yellow' }), press: () => goMode(m) });
      return {
        keys: [mk('desk', 'desk', 'monitors'), mk('shared', 'layers', 'monitors + TV'), mk('couch', 'couch', 'TV only'),
          { id: 'hub', draw: () => ({ icon: 'tv', label: label('hub', 'Neon Couch'), sub: 'TV start screen', accent: 'cyan' }), press: () => openHub() },
          EMPTY, EMPTY, link('screensetup', 'setup', 'Teach', 'http://127.0.0.1:' + PORT + '/#screens', 'grey', 'screen layouts'), BACK],
        dials: [D.master(), D.output(), D.app(0), D.app(1)],
      };
    }
    case 'audio': return {
      keys: [...outputKeys(),
        { id: 'micmute', draw: () => ({ icon: X.audio.im ? 'micoff' : 'mic', label: label('micmute', X.audio.im ? 'Mic off' : 'Mic on'), lit: X.audio.im, accent: 'pink' }), press: () => { X.audio.im = !X.audio.im; W.send('imute t'); } },
        { id: 'muteall', draw: () => ({ icon: X.audio.mm ? 'mute' : 'audio', label: label('muteall', X.audio.mm ? 'Muted' : 'Mute all'), lit: X.audio.mm, accent: 'pink' }), press: () => { X.audio.mm = !X.audio.mm; W.send('mmute t'); } },
        link('soundsettings', 'settings', 'Sound', 'ms-settings:sound', 'grey', 'Windows settings'), BACK],
      dials: [D.master(), D.mic(), D.output(), D.app(0)],
    };
    case 'gaming': return {
      keys: [...gameKeys(),
        hot('gamebar', 'gamebar', 'Game Bar', 'win+g', 'pink'),
        hot('clip', 'record', 'Clip 30s', 'win+alt+g', 'pink', 'save last 30 s'),
        { id: 'pad', draw: () => ({ icon: 'pad', label: label('pad', X.mouse ? 'Pad mouse' : 'Controller'), sub: X.mouse ? 'mouse is ON' : padText(), lit: X.mouse, dim: !X.pad.on, accent: 'green' }), press: () => { X.mouseManual = !X.mouse; } },
        BACK],
      dials: [D.fps(), D.cpu(), D.gpu(), D.gameVol()],
    };
    case 'steam': return {
      keys: [
        { id: 'bigpicture', draw: () => ({ icon: 'bigpicture', label: label('bigpicture', 'Big Picture'), sub: isBigPicture() ? 'press to close' : 'controller mode', lit: isBigPicture(), accent: 'cyan' }), press: () => W.open(isBigPicture() ? 'steam://close/bigpicture' : 'steam://open/bigpicture') },
        link('library', 'library', 'Library', 'steam://open/games'),
        link('downloads', 'download', 'Downloads', 'steam://open/downloads'),
        link('friends', 'friends', 'Friends', 'steam://open/friends'),
        link('screenshots', 'camera', 'Screenshots', 'steam://open/screenshots'),
        hot('xboxmode', 'xbox', 'Xbox mode', 'win+f11', 'green', 'Win + F11'),
        link('store', 'store', 'Store', 'steam://store'),
        BACK],
      dials: [D.master(), D.app(0), D.app(1), D.app(2)],
    };
    case 'printer': return {
      keys: [
        { id: 'pstatus', draw: () => !printer.configured() ? { icon: 'printer', label: 'Link P2S', sub: 'press: setup', accent: 'yellow' }
            : !pv.online ? { icon: 'printer', label: 'Offline', sub: R.fit(pv.error || 'connecting…', 16), dim: true, accent: 'yellow' }
            : { value: pv.state === 'RUNNING' || pv.state === 'PAUSE' ? pv.pct + '%' : null, icon: 'printer', label: pv.state === 'RUNNING' ? fmtTime(pv.left) : pv.state === 'PAUSE' ? 'Paused' : pv.state === 'FINISH' ? 'Done' : 'Ready', sub: R.fit(pv.name, 16), bar: pv.pct / 100, accent: 'yellow', lit: pv.state === 'FINISH' },
          press: () => { if (!printer.configured()) W.open('http://127.0.0.1:' + PORT + '/#printer'); } },
        { id: 'ppause', hold: 1000,
          draw: () => ({ icon: pv.state === 'PAUSE' ? 'play' : 'pause', label: label('ppause', pv.state === 'PAUSE' ? 'Resume' : 'Pause'), sub: 'hold 1 s', dim: !(pv.online && (pv.state === 'RUNNING' || pv.state === 'PAUSE')), accent: 'pink' }),
          press: () => { if (pv.state === 'PAUSE') printer.resume(); else if (pv.state === 'RUNNING') printer.pause(); } },
        { id: 'plight', draw: () => ({ icon: 'light', label: label('plight', 'Light'), lit: pv.light, dim: !pv.online, accent: 'yellow' }), press: () => printer.light(!pv.light) },
        app('studio', 'cube', 'Studio', S.apps.studio, null, 'cyan'),
        EMPTY, EMPTY,
        link('psetup', 'setup', 'Printer set', 'http://127.0.0.1:' + PORT + '/#printer', 'grey'),
        BACK],
      dials: [D.print('progress'), D.print('nozzle'), D.print('bed'), D.print('layer')],
    };
    case 'media': return {
      keys: [
        hot('prev', 'prev', 'Prev', 'prev', 'pink'),
        { id: 'playpause', draw: () => ({ icon: X.media.playing ? 'pause' : 'play', label: label('playpause', X.media.playing ? 'Pause' : 'Play'), sub: R.fit(X.media.title || '', 16), lit: X.media.playing, accent: 'pink' }), press: () => { X.media.playing = !X.media.playing; W.send('key playpause'); } },
        hot('next', 'next', 'Next', 'next', 'pink'),
        link('spotify', 'media', 'Spotify', 'spotify:', 'green'),
        link('youtube', 'video', 'YouTube', 'https://www.youtube.com', 'pink'),
        app('reaper', 'wave', 'REAPER', S.apps.reaper, null, 'cyan'),
        link('morthane', 'm', 'Morthane', 'https://morthane.com', 'green'),
        BACK],
      dials: [D.track(), D.master(), D.mediaVol(), D.app(0)],
    };
    case 'system': return {
      keys: [
        hot('snip', 'snip', 'Snip', 'win+shift+s', 'cyan', 'screenshot'),
        hot('clipboard', 'clipboard', 'Clipboard', 'win+v', 'cyan', 'history'),
        hot('hdr', 'hdr', 'HDR', 'win+alt+b', 'yellow', 'on / off'),
        { id: 'dark', draw: () => ({ icon: X.dark ? 'moon' : 'sun', label: label('dark', X.dark ? 'Dark' : 'Light'), sub: 'Windows theme', lit: X.dark, accent: 'pink' }), press: () => W.send('dark t') },
        hot('taskmgr', 'activity', 'Task Mgr', 'ctrl+shift+esc', 'cyan'),
        { id: 'lock', draw: () => ({ icon: 'lock', label: label('lock', 'Lock'), accent: 'yellow' }), press: () => W.send('lock') },
        { id: 'sleep', hold: 1000, draw: () => ({ icon: 'sleep', label: label('sleep', 'Sleep'), sub: 'hold 1 s', accent: 'pink' }), press: () => W.send('sleep') },
        BACK],
      dials: [D.bright(0), D.bright(1), D.master(), D.mic()],
    };
    default: return {
      keys: [
        { id: 'couch', draw: () => { const m = modeNow(); return { icon: m === 'couch' ? 'couch' : m === 'shared' ? 'layers' : 'desk', label: label('couch', 'Screens'), sub: MODE[m].toLowerCase() + ' mode', lit: m !== 'desk', accent: 'yellow' }; },
          press: () => go('screens') },
        section('audio', 'audio', 'Audio', 'cyan', () => { const r = roleOf(defOut().id); return X.audio.mm ? 'muted' : r ? ROLE[r][1] : R.fit(short(defOut().name), 16); }),
        section('gaming', 'pad', 'Gaming', 'pink', () => X.game ? R.fit(X.game.name, 16) : X.pad.on ? 'pad: ' + padText() : ''),
        section('steam', 'steam', 'Steam', 'cyan', () => isBigPicture() ? 'Big Picture on' : ''),
        { id: 'printer', draw: () => ({ icon: 'printer', label: label('printer', 'Printer'), accent: 'yellow',
            value: printer.configured() && pv.online && (pv.state === 'RUNNING' || pv.state === 'PAUSE') ? pv.pct + '%' : null,
            sub: !printer.configured() ? 'not linked' : !pv.online ? 'offline' : pv.state === 'RUNNING' ? fmtTime(pv.left) + ' left' : pv.state === 'PAUSE' ? 'paused' : pv.state === 'FINISH' ? 'done!' : 'ready',
            bar: pv.online && pv.state === 'RUNNING' ? pv.pct / 100 : null, lit: pv.state === 'FINISH' }), press: () => go('printer') },
        section('media', 'media', 'Media', 'pink', () => R.fit(X.media.title || '', 16)),
        section('system', 'system', 'System', 'cyan'),
        { id: 'setup', draw: () => updater.st.available
            ? { icon: 'update', label: 'Update', sub: 'v' + updater.st.latest + ' ready', lit: true, accent: 'green' }
            : { icon: 'setup', label: label('setup', 'Setup'), sub: X.helper.ok ? 'v' + VERSION : 'helper: ' + R.fit(X.helper.error || 'starting', 9), accent: 'grey', alert: !X.helper.ok },
          press: () => { if (updater.st.available) { flash('setup', 'UPDATING', 'click Install', 6000); updater.install(); } else { updater.check(); W.open('http://127.0.0.1:' + PORT + '/'); } } },
      ],
      dials: [D.master(), D.app(0), D.app(1), D.app(2)],
    };
  }
}

/* ---------- Stream Deck connection ---------- */
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^-/, '')] = process.argv[i + 1];
const CTX = new Map();          // context -> { dial, index }
const LAST = new Map();
const HOLD = new Map();
let socket = null, current = null;
const out = msg => { if (socket) socket.send(JSON.stringify(msg)); };

function slot(ctx) {
  const c = CTX.get(ctx); if (!c) return null;
  current = pages();
  return c.dial ? current.dials[c.index] : current.keys[c.index];
}
function draw() {
  try {
    current = pages();
    mouseTick();
    const inGamingNow = X.page === 'gaming' || !!X.game;
    W.wantNumbers(inGamingNow, S.fps && inGamingNow);
    for (const [ctx, c] of CTX) {
      const def = c.dial ? current.dials[c.index] : current.keys[c.index];
      if (!def) continue;
      let o = def.draw();
      let svg;
      if (c.dial) svg = R.strip(o);
      else {
        const f = X.flash[def.id];
        if (f && f.until > Date.now()) o = { ...o, label: f.text, sub: f.sub, value: null, lit: true };
        const pressed = Date.now() - (X.pressedAt[ctx] || 0) < 160;
        const h = HOLD.get(ctx);
        if (h && !h.fired) o = { ...o, bar: Math.min(1, (Date.now() - h.at) / def.hold) };
        svg = R.key({ ...o, pressed, seed: (X.pressedAt[ctx] || 0) % 97 });
      }
      if (LAST.get(ctx) === svg) continue;
      LAST.set(ctx, svg);
      if (c.dial) out({ event: 'setFeedback', context: ctx, payload: { canvas: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') } });
      else out({ event: 'setImage', context: ctx, payload: { image: 'data:image/svg+xml;charset=utf8,' + encodeURIComponent(svg), target: 0 } });
    }
  } catch (e) { console.error('draw', e.stack); }
}

function keyDown(ctx) {
  const def = slot(ctx); if (!def) return;
  X.pressedAt[ctx] = Date.now();
  if (def.hold) { HOLD.set(ctx, { at: Date.now(), fired: false, t: setTimeout(() => { const h = HOLD.get(ctx); if (h) { h.fired = true; def.press(); draw(); } }, def.hold) }); }
  else def.press();
}
function keyUp(ctx) {
  const h = HOLD.get(ctx); if (!h) return;
  clearTimeout(h.t); HOLD.delete(ctx);
  const def = slot(ctx);
  if (!h.fired && def) flash(def.id, 'HOLD', 'keep it pressed', 1200);
}

function handle(m) {
  const ctx = m.context, p = m.payload || {};
  switch (m.event) {
    case 'willAppear': {
      const c = p.coordinates || { column: 0, row: 0 };
      const dial = p.controller === 'Encoder';
      CTX.set(ctx, { dial, index: dial ? c.column : c.row * 4 + c.column });
      LAST.delete(ctx); break;
    }
    case 'willDisappear': CTX.delete(ctx); LAST.delete(ctx); break;
    case 'keyDown': keyDown(ctx); break;
    case 'keyUp': keyUp(ctx); break;
    case 'dialRotate': { const d = slot(ctx); if (d && d.turn) d.turn(p.ticks || 0); break; }
    case 'dialDown': { const d = slot(ctx); if (d && d.push) d.push(); break; }
    case 'touchTap': { const d = slot(ctx); if (d) (d.tap || d.push || (() => {}))(); break; }
  }
  draw();
}

/* ---------- Setup page (http://127.0.0.1:7790) ---------- */
require('./server').start(PORT, {
  ROOT, VERSION, W, printer, updater,
  settings: () => S, couch, snapFile: h => /^\d+$/.test(h) ? path.join(SNAPS, h + '.jpg') : null, artFile: () => path.join(W.CACHE, 'nowplaying.jpg'),
  couchState: () => {
    const pv = printer.view();
    return {
      version: VERSION, sounds: (S.look || {}).sounds !== false, hubStyle: (S.look || {}).hub || 'cyber', accent: (S.look || {}).accent || '#00d8ff', vol: X.audio.mv, muted: X.audio.mm, out: roleOf(defOut().id) || '', outName: short(defOut().name),
      roles: Object.fromEntries(Object.entries(S.roles).filter(([, v]) => v && X.devices.out.find(d => d.id === v)).map(([k]) => [k, true])),
      media: X.media, pad: X.pad.on ? padText() : '', pads: X.pads, games: X.games.map(g => ({ id: g.id, name: g.name, cover: g.cover || g.web })),
      printer: printer.configured() ? { online: pv.online, state: pv.state, pct: pv.pct, left: pv.left ? fmtTime(pv.left) : '', name: pv.name, light: pv.light } : null,
      last: (S.watched || []).filter(w => couch.inside(w.path))[0] || null, library: S.library, open: taskbar(),
    };
  },
  state: () => ({
    version: VERSION, helper: X.helper, devices: X.devices, roles: S.roles, screens: X.screens, layouts: S.layouts, couch: S.couch, shared: S.shared, mode: modeNow(),
    printer: { ip: S.printer.ip, serial: S.printer.serial, hasCode: !!S.printer.code, view: printer.view() },
    fps: { on: S.fps, ...W.fpsStatus() }, pad: X.pad, update: updater.st, labels: S.labels, look: S.look, apps: S.apps, library: S.library, hasTmdb: !!S.tmdbKey, tmdbOk: couch.keyOk(),
    libraryCount: (() => { try { const l = couch.scan(); return { films: l.movies.length, series: l.shows.length, ok: l.ok, posters: l.posters, missing: l.missing.slice(0, 60) }; } catch (e) { return null; } })(),
    slots: S.slots, sessions: (X.audio.apps || []).map(a => ({ exe: a.exe, name: a.name })),
  }),
  async act(what, body) {
    if (what === 'roles') { S.roles = Object.assign(S.roles, body); save(); return { ok: true }; }
    if (what === 'couch') { S.couch = Object.assign(S.couch, body); save(); return { ok: true }; }
    if (what === 'library') { S.library = String(body.library || '').trim() || S.library; save(); return { ok: true, items: couch.scan().movies.length + couch.scan().shows.length }; }
    if (what === 'couch-open') { if (body.what === 'hub') { openHub(); return { ok: true }; } return { ok: couch.open(body.what) }; }
    if (what === 'couch-play') return couch.play(body.path);
    if (what === 'couch-switch') { if (/^\d+$/.test(String(body.h))) W.send('focushwnd ' + body.h); return { ok: true }; }
    if (what === 'couch-close') { if (/^\d+$/.test(String(body.h))) { W.send('closehwnd ' + body.h); setTimeout(() => { W.send('windows'); W.send('focus Neon Couch'); }, 800); } return { ok: true }; }
    if (what === 'couch-osk') { W.send('key win+ctrl+o'); return { ok: true }; }       // on-screen keyboard for the search box
    if (what === 'couch-letterboxd') { couch.letterboxd(body.title, body.year); return { ok: true }; }
    if (what === 'tmdb') { S.tmdbKey = String(body.key || '').trim(); save(); couch.forget(); couch.scan(); return { ok: true, msg: 'Saved. Posters and scores load in the background.' }; }
    if (what === 'titlefix') { S.titleFix = S.titleFix || {}; if (body.title) S.titleFix[body.key] = String(body.title).trim(); else delete S.titleFix[body.key]; save(); couch.forget(); couch.scan(); return { ok: true, msg: 'Looking it up…' }; }
    if (what === 'posters') { couch.forget(); couch.scan(); return { ok: true, msg: 'Looking up every poster again…' }; }
    if (what === 'couch-dev') { const id = S.roles[body.role]; if (id) W.send('setdev ' + id); return { ok: !!id }; }
    if (what === 'couch-vol') { setMaster(X.audio.mv + Number(body.d || 0)); return { ok: true }; }
    if (what === 'couch-mute') { W.send('mmute t'); return { ok: true }; }
    if (what === 'couch-media') { if (['playpause', 'next', 'prev'].includes(body.k)) W.send('key ' + body.k); return { ok: true }; }
    if (what === 'couch-game') { W.open('steam://rungameid/' + String(body.id).replace(/\D/g, '')); return { ok: true }; }
    if (what === 'couch-desk') { goDesk(); return { ok: true }; }
    if (what === 'couch-sleep') { W.send('sleep'); return { ok: true }; }
    if (what === 'couch-light') { printer.light(!printer.view().light); return { ok: true }; }
    if (what === 'look') { S.look = Object.assign(S.look, body, { chosen: true }); save(); if (S.look.style === 'calm' && !S.look.chosen) S.look.style = 'balanced';   // new default, unless you picked calm yourself
R.setLook(S.look); LAST.clear(); return { ok: true }; }
    if (what === 'labels') { S.labels = body || {}; save(); LAST.clear(); return { ok: true }; }
    if (what === 'apps') { S.apps = Object.assign(S.apps, body); save(); return { ok: true }; }
    if (what === 'slots') { S.slots = (body.slots || ['', '', '']).slice(0, 3); save(); return { ok: true }; }
    if (what === 'savelayout') {
      if (!['desk', 'couch', 'shared'].includes(body.which)) return { ok: false };
      const wait = waitFor('saved', 5000);
      W.send('savelayout ' + LAYOUT(body.which));
      const r = await wait;
      if (r && r.ok) { S.layouts[body.which] = r.on; save(); W.send('screens'); return { ok: true, on: r.on }; }
      return { ok: false, msg: 'Windows did not answer' };
    }
    if (what === 'test') { if (['desk', 'couch', 'shared'].includes(body.which)) await goMode(body.which); return { ok: true }; }
    if (what === 'shared') { S.shared = Object.assign(S.shared, body); save(); return { ok: true }; }
    if (what === 'couch-shared') { goShared(); return { ok: true }; }
    if (what === 'printer') {
      S.printer = { ip: body.ip || '', serial: body.serial || '', code: body.code || S.printer.code };
      if (body.clear) S.printer = { ip: '', serial: '', code: '' };
      save(); printer.configure(S.printer); return { ok: true };
    }
    if (what === 'fps') { const r = await W.enableFps(); if (r.ok) { S.fps = true; save(); } return r; }
    if (what === 'fpsoff') { S.fps = false; save(); return { ok: true }; }
    if (what === 'update') { await updater.check(); if (updater.st.available) await updater.install(); return { ok: true, update: updater.st }; }
    if (what === 'check') { await updater.check(); return { ok: true, update: updater.st }; }
    if (what === 'open') { if (/^(ms-settings:|steam:\/\/)/.test(String(body.url || ''))) W.open(body.url); return { ok: true }; }
    return { ok: false, msg: 'unknown' };
  },
});

if (args.port) socket = ws.connect(args.port,
  () => out({ event: args.registerEvent, uuid: args.pluginUUID }),
  text => { let m; try { m = JSON.parse(text); } catch (e) { return; } handle(m); },
  () => process.exit(0));

W.startHelper();
W.startMedia();
setInterval(() => { W.send('screens'); W.send('dark?'); }, 4000);
setInterval(() => W.send('devices'), 6000);
setInterval(draw, 120);
module.exports = { X, S, pages, handle, draw, CTX, LAST, goCouch, goDesk, combo };
