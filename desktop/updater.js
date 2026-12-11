'use strict';
/* =====================================================================
   ONE-CLICK UPDATE (Mac, Windows, Linux)
   Looks at the newest release on GitHub. Is it newer than this app? The page shows an UPDATE button.
   One click: downloads the new app (and the new Stream Deck plugin), installs them, restarts the app.
   - Mac: mounts the .dmg, swaps the app in place after this one quits, opens it again
   - Windows: runs the installer silently, which starts the app again
   - Linux: replaces the AppImage file
   The Stream Deck plugin file is opened, so the Stream Deck app installs it (one click there).
   ===================================================================== */
const { app, shell } = require('electron');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

const REPO = 'sparklesum/morthane-rehearsal';
const FILE = { darwin: 'Morthane-Rehearsal-Mac.dmg', win32: 'Morthane-Rehearsal-Windows.exe', linux: 'Morthane-Rehearsal-Linux.AppImage' }[process.platform];
const PLUGIN = 'Morthane-Rehearsal.streamDeckPlugin';

const st = { current: app.getVersion(), latest: null, available: false, busy: false, step: '', progress: 0, error: null, checked: 0 };
const build = v => { const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(v || '')); return m ? [+m[1], +m[2], +m[3]] : [0, 0, 0]; };
const newer = (a, b) => { const x = build(a), y = build(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

function get(url, redirects = 6) {
  return new Promise((res, rej) => {
    https.get(url, { headers: { 'User-Agent': 'Morthane-Rehearsal', Accept: 'application/vnd.github+json' } }, r => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && redirects) { r.resume(); return res(get(r.headers.location, redirects - 1)); }
      if (r.statusCode !== 200) { r.resume(); return rej(new Error('GitHub answered ' + r.statusCode)); }
      res(r);
    }).on('error', rej).setTimeout(20000, function () { this.destroy(new Error('timed out')); });
  });
}

async function check() {
  if (!FILE || st.busy) return st;
  try {
    const r = await get('https://api.github.com/repos/' + REPO + '/releases/latest');
    let b = ''; for await (const d of r) b += d;
    const j = JSON.parse(b);
    st.latest = String(j.tag_name || '').replace(/^v/, '');
    st.available = !!st.latest && newer(st.latest, st.current) && (j.assets || []).some(a => a.name === FILE);
    st.checked = Date.now(); st.error = null;
  } catch (e) { st.error = 'Could not check for updates: ' + (e.message || e); }
  return st;
}

async function download(name, dest, share) {
  const r = await get('https://github.com/' + REPO + '/releases/latest/download/' + name);
  const total = +r.headers['content-length'] || 0; let got = 0;
  await new Promise((res, rej) => {
    const out = fs.createWriteStream(dest);
    r.on('data', d => { got += d.length; if (total) st.progress = share[0] + share[1] * got / total; });
    r.on('error', rej); out.on('error', rej); out.on('finish', res); r.pipe(out);
  });
  if (total && got !== total) throw new Error('download broke off');
}

const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, (e, so, se) => e ? rej(new Error((se || e.message).trim())) : res(so)));

async function install() {
  if (st.busy || !FILE) return;
  Object.assign(st, { busy: true, error: null, progress: 0, step: 'Downloading the new version…' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'morthane-update-'));
  try {
    const appFile = path.join(dir, FILE), plug = path.join(dir, PLUGIN);
    await download(FILE, appFile, [0, 0.85]);
    st.step = 'Downloading the Stream Deck plugin…';
    try { await download(PLUGIN, plug, [0.85, 0.1]); } catch (e) { /* no plugin: the app still updates */ }
    st.progress = 0.96; st.step = 'Installing…';
    if (fs.existsSync(plug)) await shell.openPath(plug);           // the Stream Deck app installs it (if it is there)

    if (process.platform === 'darwin') {
      const bundle = process.execPath.replace(/\/Contents\/MacOS\/[^/]+$/, '');   // …/Morthane Rehearsal.app
      const mnt = path.join(dir, 'mnt');
      fs.mkdirSync(mnt);
      await run('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mnt, appFile]);
      const src = fs.readdirSync(mnt).find(n => n.endsWith('.app'));
      if (!src) throw new Error('the download has no app inside');
      // after this app quits: swap the app, clean up, open the new one
      const sh = path.join(dir, 'swap.sh');
      fs.writeFileSync(sh, [
        '#!/bin/sh',
        'while kill -0 ' + process.pid + ' 2>/dev/null; do sleep 0.3; done',
        'rm -rf "' + bundle + '.old"; mv "' + bundle + '" "' + bundle + '.old"',
        'if ditto "' + path.join(mnt, src) + '" "' + bundle + '"; then rm -rf "' + bundle + '.old"; else rm -rf "' + bundle + '"; mv "' + bundle + '.old" "' + bundle + '"; fi',
        'xattr -cr "' + bundle + '" 2>/dev/null',
        'hdiutil detach "' + mnt + '" -quiet',
        'open "' + bundle + '"',
        'rm -rf "' + dir + '"',
      ].join('\n'));
      fs.chmodSync(sh, 0o755);
      spawn('/bin/sh', [sh], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      spawn(appFile, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();   // silent install, starts the app again
    } else {
      const target = process.env.APPIMAGE;
      if (!target) throw new Error('not running from an AppImage: download it by hand');
      fs.chmodSync(appFile, 0o755);
      fs.copyFileSync(appFile, target + '.new'); fs.renameSync(target + '.new', target);
      spawn(target, [], { detached: true, stdio: 'ignore' }).unref();
    }
    st.step = 'Restarting…'; st.progress = 1;
    setTimeout(() => app.exit(0), 600);
  } catch (e) {
    st.busy = false; st.error = 'The update failed: ' + (e.message || e) + '. The app keeps working; try again later.';
  }
}

module.exports = { check, install, status: () => st };
