/* =====================================================================
   NEON DECK – WINDOWS SIDE
   ---------------------------------------------------------------------
   - starts the helper (helper/helper.cs, built on this PC the first time)
   - "what's playing" (helper/media.ps1)
   - CPU / RAM / GPU numbers, FPS through PresentMon (when switched on)
   - Steam: where it is, your recently played games and their covers
   - opening links, apps and Windows settings
   On a Mac or Linux (only for testing) everything is simulated.
   ===================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const EventEmitter = require('events');

const IS_WIN = process.platform === 'win32';
const ROOT = path.join(__dirname, '..');
const DATA = IS_WIN ? path.join(process.env.APPDATA || os.homedir(), 'NeonDeck') : path.join(os.homedir(), '.neondeck');
const CACHE = IS_WIN ? path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'NeonDeck') : path.join(os.tmpdir(), 'neondeck');
for (const d of [DATA, CACHE]) try { fs.mkdirSync(d, { recursive: true }); } catch (e) {}

const ev = new EventEmitter();
ev.setMaxListeners(50);
let helper = null, helperError = '';

/* ---------- 1. The helper ---------- */
function compileHelper() {
  const src = path.join(ROOT, 'helper', 'helper.cs');
  const code = fs.readFileSync(src);
  const exe = path.join(CACHE, 'NeonDeckHelper-' + crypto.createHash('sha1').update(code).digest('hex').slice(0, 10) + '.exe');
  if (fs.existsSync(exe)) return Promise.resolve(exe);
  const win = process.env.WINDIR || 'C:\\Windows';
  const csc = [path.join(win, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), path.join(win, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe')].find(f => fs.existsSync(f));
  const backup = path.join(ROOT, 'helper', 'NeonDeckHelper.exe');
  if (!csc) return Promise.resolve(fs.existsSync(backup) ? backup : null);
  return new Promise(res => {
    execFile(csc, ['/nologo', '/target:exe', '/platform:x64', '/optimize+', '/r:System.Drawing.dll', '/out:' + exe, src], { windowsHide: true }, (err, out) => {
      if (err || !fs.existsSync(exe)) { helperError = 'build: ' + String(out || err.message).slice(0, 300); console.error(helperError); res(fs.existsSync(backup) ? backup : null); }
      else {
        // remove helpers from older versions
        try { for (const f of fs.readdirSync(CACHE)) if (/^NeonDeckHelper-.*\.exe$/.test(f) && path.join(CACHE, f) !== exe) fs.rmSync(path.join(CACHE, f), { force: true }); } catch (e) {}
        res(exe);
      }
    });
  });
}

function lines(stream, cb) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) cb(l); } });
}

let restarts = 0;
async function startHelper() {
  if (!IS_WIN) return startFake();
  const exe = await compileHelper();
  if (!exe) { ev.emit('helper', { ok: false, error: helperError || 'no C# compiler found' }); return; }
  const p = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  helper = p;
  lines(p.stdout, l => { let m; try { m = JSON.parse(l); } catch (e) { return; } ev.emit(m.t, m); });
  p.stderr.on('data', d => console.error('helper:', String(d)));
  p.on('error', e => { helperError = e.message; });
  p.on('exit', code => {
    helper = null;
    ev.emit('helper', { ok: false, error: 'stopped (' + code + ')' });
    setTimeout(startHelper, Math.min(30000, 1000 * ++restarts));
  });
  ev.emit('helper', { ok: true });
  send('devices'); send('screens'); send('bright'); send('dark?');
}
function send(cmd) {
  if (!IS_WIN) return fakeCmd(cmd);
  if (helper && helper.stdin.writable) helper.stdin.write(cmd + '\n');
}

/* ---------- 2. What's playing ---------- */
let mediaProc = null;
function startMedia() {
  if (!IS_WIN) return;
  mediaProc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'helper', 'media.ps1'), '-Art', path.join(CACHE, 'nowplaying.jpg')], { windowsHide: true });
  lines(mediaProc.stdout, l => { try { ev.emit('media', JSON.parse(l)); } catch (e) {} });
  mediaProc.on('exit', () => { mediaProc = null; setTimeout(startMedia, 10000); });
}

/* ---------- 3. Numbers: CPU, RAM, GPU, FPS ---------- */
const stats = { cpu: 0, ram: 0, ramUsed: 0, ramTotal: 0, gpu: null, gpuTemp: null, vram: null, vramTotal: null, fps: null, fpsFor: 0, cpuHist: [], fpsHist: [], gpuHist: [] };
let lastCpu = os.cpus();
setInterval(() => {
  const now = os.cpus();
  let idle = 0, total = 0;
  now.forEach((c, i) => {
    const a = c.times, b = (lastCpu[i] || c).times;
    const t = (a.user - b.user) + (a.nice - b.nice) + (a.sys - b.sys) + (a.irq - b.irq) + (a.idle - b.idle);
    total += t; idle += a.idle - b.idle;
  });
  lastCpu = now;
  stats.cpu = total > 0 ? Math.round(100 * (1 - idle / total)) : 0;
  stats.ramTotal = os.totalmem(); stats.ramUsed = os.totalmem() - os.freemem();
  stats.ram = Math.round(100 * stats.ramUsed / stats.ramTotal);
  push(stats.cpuHist, stats.cpu / 100);
  if (gpuWanted && IS_WIN && !gpuProc) startGpu();
  if (!gpuWanted && gpuProc) { gpuProc.kill(); gpuProc = null; }
  if (!IS_WIN && gpuWanted) { stats.gpu = 40 + Math.round(Math.random() * 50); stats.gpuTemp = 62; stats.vram = 6100; stats.vramTotal = 12288; stats.fps = 110 + Math.round(Math.random() * 30); }
  push(stats.gpuHist, (stats.gpu || 0) / 100);
}, 1000);
const push = (arr, v) => { arr.push(v); if (arr.length > 24) arr.shift(); };

let gpuWanted = false, gpuProc = null;
function startGpu() {
  gpuProc = spawn('nvidia-smi', ['--query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total', '--format=csv,noheader,nounits', '-lms', '1000'], { windowsHide: true });
  lines(gpuProc.stdout, l => {
    const [u, t, m, mt] = l.split(',').map(x => Number(x.trim()));
    if (!isNaN(u)) Object.assign(stats, { gpu: u, gpuTemp: t, vram: m, vramTotal: mt });
  });
  gpuProc.on('error', () => { stats.gpu = null; });
  gpuProc.on('exit', () => { gpuProc = null; });
}

// FPS: PresentMon (free tool from Intel) watches every game's frames.
// It needs to be downloaded once and Windows has to allow it (setup page: "Turn on FPS").
const PM = path.join(CACHE, 'PresentMon.exe');
let pmProc = null, pmWanted = false, pmState = 'off';     // off | missing | running | denied
const frames = new Map();                               // pid -> frame times in the last second
function fpsTick() {
  if (!IS_WIN) return;
  if (pmWanted && !pmProc) startPresentMon();
  if (!pmWanted && pmProc) { pmProc.kill(); pmProc = null; }
}
function startPresentMon() {
  if (!fs.existsSync(PM)) { pmState = 'missing'; return; }
  pmProc = spawn(PM, ['--output_stdout', '--stop_existing_session', '--session_name', 'NeonDeckFPS'], { windowsHide: true });
  pmState = 'running';
  let cols = null, iApp, iPid, iMs;
  lines(pmProc.stdout, l => {
    const f = l.split(',');
    if (!cols) {
      if (!/ProcessID/i.test(l)) return;
      cols = f; iApp = f.indexOf('Application'); iPid = f.indexOf('ProcessID');
      iMs = f.indexOf('MsBetweenPresents'); if (iMs < 0) iMs = f.indexOf('FrameTime'); if (iMs < 0) iMs = f.indexOf('MsBetweenAppStart');
      return;
    }
    const pid = Number(f[iPid]), ms = Number(f[iMs]);
    if (!pid || !(ms > 0)) return;
    let a = frames.get(pid); if (!a) frames.set(pid, a = []);
    a.push([Date.now(), ms]);
  });
  let errText = '';
  pmProc.stderr.on('data', d => { errText += d; if (/access|denied|privilege|admin/i.test(errText)) pmState = 'denied'; });
  pmProc.on('error', () => { pmState = 'missing'; pmProc = null; });
  pmProc.on('exit', () => { pmProc = null; if (pmState === 'running') pmState = 'off'; setTimeout(fpsTick, 5000); });
}
setInterval(() => {
  fpsTick();
  const cut = Date.now() - 1000;
  for (const [pid, a] of frames) { while (a.length && a[0][0] < cut) a.shift(); if (!a.length) frames.delete(pid); }
  let best = 0, bestPid = 0;
  const want = stats.fpsFor;
  for (const [pid, a] of frames) {
    const avg = a.reduce((s, x) => s + x[1], 0) / a.length, fps = avg > 0 ? 1000 / avg : 0;
    if (pid === want) { best = fps; bestPid = pid; break; }
    if (!want && a.length > (frames.get(bestPid) || []).length) { best = fps; bestPid = pid; }
  }
  if (IS_WIN) stats.fps = pmState === 'running' && bestPid ? Math.round(best) : null;
  push(stats.fpsHist, Math.min(1, (stats.fps || 0) / 165));
}, 1000);

function fpsStatus() { return { state: IS_WIN ? (fs.existsSync(PM) ? pmState : 'missing') : 'running', installed: !IS_WIN || fs.existsSync(PM) }; }
function wantNumbers(gpu, fps) { gpuWanted = gpu; pmWanted = fps; }

// Download PresentMon (GitHub, from Intel) and let this Windows user watch frames.
// Windows asks once for admin permission; afterwards sign out and in again.
async function enableFps() {
  if (!IS_WIN) return { ok: true, msg: 'test mode' };
  const https = require('https');
  const get = (url, json) => new Promise((res, rej) => {
    https.get(url, { headers: { 'User-Agent': 'NeonDeck', Accept: json ? 'application/vnd.github+json' : '*/*' } }, r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { r.resume(); return get(r.headers.location, json).then(res, rej); }
      if (r.statusCode !== 200) { r.resume(); return rej(new Error('HTTP ' + r.statusCode)); }
      const chunks = []; r.on('data', c => chunks.push(c)); r.on('end', () => res(Buffer.concat(chunks)));
    }).on('error', rej);
  });
  try {
    if (!fs.existsSync(PM)) {
      const rel = JSON.parse(String(await get('https://api.github.com/repos/GameTechDev/PresentMon/releases/latest', true)));
      const assets = rel.assets || [];
      const a = assets.find(x => /^PresentMon-[\d.]+-x64\.exe$/i.test(x.name)) || assets.find(x => /x64.*\.exe$/i.test(x.name) && !/capture|install|setup/i.test(x.name));
      if (!a) return { ok: false, msg: 'PresentMon download not found on GitHub' };
      fs.writeFileSync(PM, await get(a.browser_download_url));
    }
  } catch (e) { return { ok: false, msg: 'Download failed: ' + e.message }; }
  // Add this user to Windows' "Performance Log Users" group (by its fixed ID, so it works on a Dutch Windows too)
  const sid = await new Promise(res => execFile('whoami', ['/user', '/fo', 'csv', '/nh'], { windowsHide: true }, (e, out) => res(((String(out || '').match(/"(S-1-[\d-]+)"/) || [])[1]) || '')));
  if (!sid) return { ok: false, msg: 'Could not read your Windows user ID' };
  const inner = "Add-LocalGroupMember -SID 'S-1-5-32-559' -Member '" + sid + "' -ErrorAction SilentlyContinue";
  const outer = "Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile -Command \"" + inner.replace(/'/g, "''") + "\"'";
  await new Promise(res => execFile('powershell.exe', ['-NoProfile', '-Command', outer], { windowsHide: true }, () => res()));
  pmState = 'off';
  return { ok: true, msg: 'Done. Sign out of Windows and back in once, then FPS shows up.' };
}

/* ---------- 4. Steam ---------- */
function regValue(key, name) {
  return new Promise(res => {
    if (!IS_WIN) return res('');
    execFile('reg', ['query', key, '/v', name], { windowsHide: true }, (e, out) => {
      const m = String(out || '').match(new RegExp(name + '\\s+REG_\\w+\\s+(.+)'));
      res(m ? m[1].trim() : '');
    });
  });
}
// Valve's text format (KeyValues): "key" "value" and "key" { ... }
function vdf(text) {
  const re = /"((?:[^"\\]|\\.)*)"|([{}])/g;
  const root = {}, stack = [root];
  let k = null, m;
  while ((m = re.exec(text))) {
    if (m[2] === '{') { const o = {}; stack[stack.length - 1][String(k).toLowerCase()] = o; stack.push(o); k = null; }
    else if (m[2] === '}') { stack.pop(); if (!stack.length) break; }
    else if (k === null) k = m[1];
    else { stack[stack.length - 1][k.toLowerCase()] = m[1].replace(/\\\\/g, '\\'); k = null; }
  }
  return root;
}
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };

let steamCache = { at: 0, games: [] };
async function steamGames() {
  if (Date.now() - steamCache.at < 60000) return steamCache.games;
  steamCache.at = Date.now();
  if (!IS_WIN) return (steamCache.games = [{ id: '1091500', name: 'Cyberpunk 2077' }, { id: '2050650', name: 'Resident Evil 4' }, { id: '2868840', name: 'Slay the Spire 2' }, { id: '883710', name: 'Resident Evil 2' }]);
  try {
    const steam = (await regValue('HKCU\\Software\\Valve\\Steam', 'SteamPath')).replace(/\//g, '\\');
    if (!steam) return [];
    const users = vdf(read(path.join(steam, 'config', 'loginusers.vdf'))).users || {};
    let id64 = Object.keys(users).find(k => users[k].mostrecent === '1') || Object.keys(users)[0];
    if (!id64) return [];
    const account = String(BigInt(id64) - 76561197960265728n);
    const lc = vdf(read(path.join(steam, 'userdata', account, 'config', 'localconfig.vdf')));
    const apps = (((lc.userlocalconfigstore || {}).software || {}).valve || {}).steam || {};
    const played = apps.apps || {};
    // which games are installed, and their names
    const libs = vdf(read(path.join(steam, 'steamapps', 'libraryfolders.vdf'))).libraryfolders || {};
    const names = {};
    for (const l of [steam, ...Object.values(libs).map(x => x.path).filter(Boolean)]) {
      const dir = path.join(l.replace(/\\\\/g, '\\'), 'steamapps');
      let files = []; try { files = fs.readdirSync(dir).filter(f => /^appmanifest_\d+\.acf$/.test(f)); } catch (e) {}
      for (const f of files) { const st = (vdf(read(path.join(dir, f))).appstate) || {}; if (st.appid && st.name) names[st.appid] = st.name; }
    }
    const skip = /redistributable|steamworks|proton|steam linux runtime|soundtrack|dedicated server|sdk/i;
    steamCache.games = Object.keys(played)
      .filter(id => names[id] && !skip.test(names[id]) && Number((played[id] || {}).lastplayed) > 0)
      .sort((a, b) => Number(played[b].lastplayed) - Number(played[a].lastplayed))
      .slice(0, 8)
      .map(id => ({ id, name: names[id], cover: cover(steam, id), web: 'https://cdn.cloudflare.steamstatic.com/steam/apps/' + id + '/header.jpg' }));
  } catch (e) { console.error('steam', e.message); }
  return steamCache.games;
}
function cover(steam, id) {
  const lib = path.join(steam, 'appcache', 'librarycache');
  const names = ['header.jpg', 'library_header.jpg', 'library_hero.jpg', 'library_capsule.jpg', 'library_600x900.jpg'];
  const tries = [...names.map(n => path.join(lib, id, n)), ...names.map(n => path.join(lib, id + '_' + n))];
  try { for (const d of fs.readdirSync(path.join(lib, id), { withFileTypes: true })) if (d.isDirectory()) tries.push(...names.map(n => path.join(lib, id, d.name, n))); } catch (e) {}
  const f = tries.find(x => fs.existsSync(x));
  if (!f) return null;
  try { const b = fs.readFileSync(f); return b.length < 600000 ? 'data:image/jpeg;base64,' + b.toString('base64') : null; } catch (e) { return null; }
}

/* ---------- 5. Opening things ---------- */
function open(target) {
  if (!IS_WIN) { ev.emit('opened', target); return; }
  spawn('explorer.exe', [target], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
}
function run(file, args = []) {
  if (!IS_WIN) { ev.emit('opened', file); return true; }
  const f = String(file).replace(/%([^%]+)%/g, (_, v) => process.env[v] || '');
  if (!fs.existsSync(f)) return false;
  spawn(f, args, { windowsHide: false, detached: true, stdio: 'ignore', cwd: path.dirname(f) }).unref();
  return true;
}
function exists(file) { return !IS_WIN || fs.existsSync(String(file).replace(/%([^%]+)%/g, (_, v) => process.env[v] || '')); }

/* ---------- Test mode: a pretend Windows PC ---------- */
const fake = {
  out: [{ id: 'hp', name: 'Headphones (Arctis Nova 7)', def: true }, { id: 'sb', name: 'Speakers (Realtek(R) Audio)', def: false }, { id: 'tv', name: 'LG TV SSCR2 (NVIDIA High Definition Audio)', def: false }],
  in: [{ id: 'mic', name: 'Microphone (Arctis Nova 7)', def: true }],
  mv: 0.42, mm: false, iv: 0.8, im: false,
  apps: [{ exe: 'chrome.exe', name: 'Google Chrome', v: 0.8, m: false }, { exe: 'discord.exe', name: 'Discord', v: 0.6, m: false }, { exe: 'spotify.exe', name: 'Spotify', v: 1, m: false }],
  windows: [{ h: '1001', pid: 9, exe: 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe', title: 'Lofi beats - YouTube - Brave', min: false },
    { h: '1002', pid: 10, exe: 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe', title: 'Dune Part Two - VLC media player', min: true },
    { h: '1003', pid: 11, exe: 'C:\\Windows\\explorer.exe', title: 'Program Manager', min: false }],
  on: ['Odyssey G5', 'DELL S2721'], all: ['Odyssey G5', 'DELL S2721', 'LG TV SSCR2'], layouts: {}, dark: true,
};
function startFake() {
  const emit = () => ev.emit('audio', { t: 'audio', mv: fake.mv, mm: fake.mm, mon: true, iv: fake.iv, im: fake.im, ion: true, pk: Math.random() * fake.mv, apps: fake.apps.map(a => ({ ...a, pk: Math.random() * a.v })) });
  setInterval(emit, 250);
  setInterval(() => ev.emit('fg', { t: 'fg', pid: 1, exe: 'C:\\Windows\\explorer.exe', title: '', full: false }), 1000);
  setTimeout(() => { fakeCmd('devices'); fakeCmd('screens'); fakeCmd('bright'); ev.emit('pad', { t: 'pad', on: true, type: 2, level: 2 }); ev.emit('pads', { t: 'pads', list: [{ slot: 0, type: 2, level: 2 }, { slot: 1, type: 1, level: 3 }] }); ev.emit('media', { t: 'media', title: 'Duality', artist: 'Slipknot', app: 'Spotify.exe', playing: true, pos: 40, len: 252, art: 1 }); }, 50);
  ev.emit('helper', { ok: true });
}
function fakeCmd(cmd) {
  const [c, x, ...rest] = cmd.split(' '); const y = rest.join(' ');
  ev.emit('sent', cmd);
  if (c === 'devices') ev.emit('devices', { t: 'devices', out: fake.out, in: fake.in });
  if (c === 'setdev') { fake.out.forEach(d => d.def = d.id === cmd.slice(7)); ev.emit('devices', { t: 'devices', out: fake.out, in: fake.in }); }
  if (c === 'mvol') fake.mv = Number(x); if (c === 'mmute') fake.mm = x === 't' ? !fake.mm : x === '1';
  if (c === 'ivol') fake.iv = Number(x); if (c === 'imute') fake.im = x === 't' ? !fake.im : x === '1';
  if (c === 'avol') { const a = fake.apps.find(a => a.exe === x); if (a) a.v = Number(y); }
  if (c === 'amute') { const a = fake.apps.find(a => a.exe === x); if (a) a.m = y === 't' ? !a.m : y === '1'; }
  if (c === 'screens') ev.emit('screens', { t: 'screens', on: fake.on, all: fake.all });
  if (c === 'savelayout') { fake.layouts[cmd.slice(11)] = fake.on.slice(); ev.emit('saved', { t: 'saved', ok: true, file: cmd.slice(11), on: fake.on }); }
  if (c === 'loadlayout') { const l = fake.layouts[cmd.slice(11)]; if (l) fake.on = l.slice(); ev.emit('loaded', { t: 'loaded', ok: !!l, code: l ? 0 : -1 }); ev.emit('screens', { t: 'screens', on: fake.on, all: fake.all }); }
  if (c === 'windows') ev.emit('windows', { t: 'windows', list: fake.windows });
  if (c === 'bright') ev.emit('bright', { t: 'bright', mons: [{ ok: true, v: 0.7 }, { ok: false, v: 0 }] });
  if (c === 'dark' || c === 'dark?') { if (c === 'dark') fake.dark = !fake.dark; ev.emit('dark', { t: 'dark', on: fake.dark }); }
}

module.exports = { regValue, IS_WIN, DATA, CACHE, ev, send, startHelper, startMedia, stats, wantNumbers, fpsStatus, enableFps, steamGames, open, run, exists, vdf, fake };
