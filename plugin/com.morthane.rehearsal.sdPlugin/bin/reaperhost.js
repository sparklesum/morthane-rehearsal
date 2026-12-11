'use strict';
/* =====================================================================
   REAPER ON THIS COMPUTER (Mac, Windows, Linux)
   - where REAPER is installed
   - where the Morthane setlist project is (Google Drive folder first)
   - opening it (visible: "OPEN IN REAPER", or hidden: the app's REAPER engine)
   - putting the Morthane scripts + theme into REAPER, and starting the
     auto-sync with REAPER (Scripts/__startup.lua)
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');

const WIN = process.platform === 'win32', MAC = process.platform === 'darwin';
const HOME = os.homedir();
const PROJECT = 'Morthane Setlist.RPP';
const exists = p => { try { return fs.existsSync(p); } catch (e) { return false; } };
const ls = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return []; } };

/* REAPER's settings folder (its "resource path") */
function resourceDir() {
  if (MAC) return path.join(HOME, 'Library', 'Application Support', 'REAPER');
  if (WIN) return path.join(process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming'), 'REAPER');
  return path.join(HOME, '.config', 'REAPER');
}

/* the REAPER program */
function findReaper() {
  if (MAC) {
    for (const d of ['/Applications', path.join(HOME, 'Applications')])
      for (const e of ls(d)) if (/^REAPER.*\.app$/i.test(e.name)) return path.join(d, e.name);
    return null;
  }
  if (WIN) {
    const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:\\Program Files', 'C:\\Program Files (x86)'].filter(Boolean);
    for (const p of pf) for (const sub of ['REAPER (x64)', 'REAPER (ARM64)', 'REAPER']) { const exe = path.join(p, sub, 'reaper.exe'); if (exists(exe)) return exe; }
    const portable = path.join(HOME, 'REAPER', 'reaper.exe'); if (exists(portable)) return portable;
    return null;
  }
  for (const p of [path.join(HOME, 'opt', 'REAPER', 'reaper'), '/opt/REAPER/reaper', '/usr/local/bin/reaper', '/usr/bin/reaper', path.join(HOME, 'REAPER', 'reaper')]) if (exists(p)) return p;
  return null;
}

/* Google Drive for desktop on this computer: the folders that hold "My Drive" / "Shared drives" */
function driveRoots() {
  const out = [];
  if (MAC) {
    const cs = path.join(HOME, 'Library', 'CloudStorage');
    for (const e of ls(cs)) if (/^GoogleDrive/i.test(e.name)) for (const s of ls(path.join(cs, e.name))) if (s.isDirectory()) out.push(path.join(cs, e.name, s.name));
    for (const e of ls('/Volumes')) if (/google ?drive/i.test(e.name)) out.push(path.join('/Volumes', e.name));
  } else if (WIN) {
    for (const L of 'DEFGHIJKLMNOPQRSTUVWXYZ') for (const s of ['My Drive', 'Mijn Drive', 'Shared drives', 'Gedeelde drives']) { const p = L + ':\\' + s; if (exists(p)) out.push(p); }
    const g = path.join(HOME, 'Google Drive'); if (exists(g)) out.push(g);
  } else {
    for (const g of ['Google Drive', 'GoogleDrive', 'gdrive']) { const p = path.join(HOME, g); if (exists(p)) out.push(p); }
  }
  return out;
}

/* the "Morthane Rehearsal" folder inside Google Drive */
function findDriveFolder() {
  const walk = (d, depth) => {
    if (depth < 0) return null;
    for (const e of ls(d)) if (e.isDirectory() && e.name === 'Morthane Rehearsal') return path.join(d, e.name);
    for (const e of ls(d)) if (e.isDirectory() && !e.name.startsWith('.')) { const r = walk(path.join(d, e.name), depth - 1); if (r) return r; }
    return null;
  };
  for (const r of driveRoots()) { const f = walk(r, 2); if (f) return f; }
  return null;
}

/* the setlist project: Drive folder first, then REAPER's recent list, then the usual places */
function findProject() {
  const drive = findDriveFolder();
  if (drive) {
    const walk = (d, depth) => {
      if (depth < 0) return null;
      for (const e of ls(d)) if (e.isFile() && e.name === PROJECT) return path.join(d, e.name);
      for (const e of ls(d)) if (e.isDirectory()) { const r = walk(path.join(d, e.name), depth - 1); if (r) return r; }
      return null;
    };
    const p = walk(path.join(drive, '1 REAPER project'), 2) || walk(path.join(drive, 'REAPER project'), 2) || walk(drive, 3); if (p) return p;
  }
  try {
    const ini = fs.readFileSync(path.join(resourceDir(), 'reaper.ini'), 'utf8');
    const recent = [...ini.matchAll(/^recent\d+=(.*\.rpp)\s*$/gim)].map(m => m[1].trim()).filter(f => /morthane/i.test(f) && exists(f));
    // a copy inside Google Drive wins over old copies elsewhere (Downloads, Desktop…)
    const inDrive = recent.find(f => /CloudStorage|Google ?Drive|Mijn Drive|My Drive/i.test(f) && /Morthane Rehearsal/i.test(f));
    if (inDrive) return inDrive;
    const notDownloads = recent.find(f => !/[\/\\]Downloads[\/\\]/i.test(f));
    if (notDownloads) return notDownloads;
    if (recent[0]) return recent[0];
  } catch (e) {}
  const walk = (d, depth) => {
    if (depth < 0) return null;
    for (const e of ls(d)) if (e.isFile() && e.name === PROJECT) return path.join(d, e.name);
    for (const e of ls(d)) if (e.isDirectory() && !e.name.startsWith('.') && !/\.app$/.test(e.name) && e.name !== 'Library' && e.name !== 'AppData') { const r = walk(path.join(d, e.name), depth - 1); if (r) return r; }
    return null;
  };
  for (const r of ['Music', 'Documents', 'Desktop'].map(x => path.join(HOME, x))) { const f = walk(r, 3); if (f) return f; }
  return null;
}

/* the Morthane scripts + theme into REAPER; the auto-sync starts with REAPER */
const STARTUP_MARK = '-- MORTHANE AUTO-SYNC';
function installScripts(srcDir) {
  const res = resourceDir(), scripts = path.join(res, 'Scripts', 'Morthane'), done = [];
  try {
    fs.mkdirSync(scripts, { recursive: true });
    for (const f of fs.readdirSync(srcDir)) {
      const s = path.join(srcDir, f);
      if (/\.lua$/i.test(f)) { fs.copyFileSync(s, path.join(scripts, f)); done.push(f); }
      if (/\.ReaperTheme$/i.test(f)) { fs.mkdirSync(path.join(res, 'ColorThemes'), { recursive: true }); fs.copyFileSync(s, path.join(res, 'ColorThemes', f)); done.push(f); }
    }
    // __startup.lua: REAPER runs it every time it starts
    const st = path.join(res, 'Scripts', '__startup.lua');
    let txt = ''; try { txt = fs.readFileSync(st, 'utf8'); } catch (e) {}
    if (!txt.includes(STARTUP_MARK)) {
      txt += (txt && !txt.endsWith('\n') ? '\n' : '') + STARTUP_MARK + '\n' +
        'pcall(dofile, reaper.GetResourcePath() .. "/Scripts/Morthane/Morthane - Auto sync.lua")\n';
      fs.writeFileSync(st, txt);
    }
    return { ok: true, dir: scripts, files: done };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}

/* open the project in REAPER. hidden = the app's REAPER engine (Mac only; elsewhere it just opens) */
/* Keep REAPER's own helper files out of the shared Drive folder (only while REAPER is closed: it rewrites
   reaper.ini when it quits). Waveform previews (.reapeaks) go to REAPER's own folder on this computer, and REAPER
   stops writing .rpp-bak / timestamped backups next to the project (the band's backup lives in "2 Backup").
   Then the old helper files are removed from the project folder in Drive. */
function reaperRunning() {
  try {
    if (WIN) return /reaper\.exe/i.test(require('child_process').execFileSync('tasklist', ['/FI', 'IMAGENAME eq reaper.exe'], { encoding: 'utf8' }));
    require('child_process').execFileSync('pgrep', ['-x', MAC ? 'REAPER' : 'reaper']); return true;
  } catch (e) { return false; }
}
function tidyReaper(proj) {
  const done = [];
  if (reaperRunning()) return done;
  const ini = path.join(resourceDir(), 'reaper.ini');
  try {
    let t = fs.readFileSync(ini, 'utf8');
    const get = k => { const m = new RegExp('^' + k + '=(.*)$', 'm').exec(t); return m ? m[1] : null; };
    const set = (k, v) => { t = new RegExp('^' + k + '=', 'm').test(t) ? t.replace(new RegExp('^' + k + '=.*$', 'm'), k + '=' + v) : t.replace(/^\[REAPER\]\s*$/im, m => m + '\n' + k + '=' + v); };
    const peaks = path.join(resourceDir(), 'Peaks');
    fs.mkdirSync(peaks, { recursive: true });
    const alt = (+get('altpeaks') || 0), alt2 = (alt | 1) & ~4;           // &1 all peaks in the alternate path, &4 off (no peaks/ subfolder)
    if (alt2 !== alt || get('altpeakspath') !== peaks) { set('altpeaks', alt2); set('altpeakspath', peaks); done.push('peaks'); }
    const so = get('saveopts');
    if (so != null) { const v = +so, v2 = v & ~(1 | 4 | 16 | 4096); if (v2 !== v) { set('saveopts', v2); done.push('backups'); } }   // no .rpp-bak, no timestamped saves in the project folder
    if (done.length) { fs.copyFileSync(ini, ini + '.morthane-before'); fs.writeFileSync(ini, t); }
  } catch (e) { /* no reaper.ini yet: REAPER was never started */ }
  // the old helper files in the shared project folder
  if (proj && /Morthane Rehearsal/.test(proj)) {
    const dir = path.dirname(proj);
    for (const d of [path.join(dir, 'Audio', 'peaks'), path.join(dir, 'Backups'), path.join(dir, 'peaks')]) {
      try { if (fs.existsSync(d)) { fs.rmSync(d, { recursive: true, force: true }); done.push('removed ' + path.basename(d)); } } catch (e) {}
    }
    try { for (const f of fs.readdirSync(path.join(dir, 'Audio'))) if (f.endsWith('.reapeaks')) { fs.rmSync(path.join(dir, 'Audio', f), { force: true }); } } catch (e) {}
    try { for (const f of fs.readdirSync(dir)) if (/\.rpp-bak$/i.test(f)) fs.rmSync(path.join(dir, f), { force: true }); } catch (e) {}
  }
  return done;
}

function openReaper(opts, cb) {
  const app = findReaper();
  if (!app) return cb('REAPER is not installed on this computer – get it at reaper.fm');
  const proj = opts.project || findProject();
  if (!proj) return cb('Can\'t find "' + PROJECT + '". Install Google Drive for desktop and make the "Morthane Rehearsal" folder available on this computer.');
  if (opts.scripts) installScripts(opts.scripts);
  tidyReaper(proj);
  if (MAC) return execFile('open', (opts.hidden ? ['-g', '-j'] : []).concat(['-a', app, proj]), err => cb(err ? String(err.message || err) : null, proj));
  try { spawn(app, [proj], { detached: true, stdio: 'ignore', windowsHide: false }).unref(); cb(null, proj); }
  catch (e) { cb(String(e.message || e)); }
}

function info() {
  return { reaper: findReaper(), project: findProject(), drive: findDriveFolder(), resource: resourceDir(), platform: process.platform };
}

module.exports = { tidyReaper, reaperRunning, findReaper, findProject, findDriveFolder, installScripts, openReaper, info, resourceDir };
