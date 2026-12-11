'use strict';
/* =====================================================================
   SONGS FROM GOOGLE DRIVE
   The shared folder "Morthane Rehearsal / For the apps (latest songs)" (public by link) holds:
     latest.json          what REAPER sent last: setlist, every song (parts, levels, lyrics), audio key
     Morthane-Latest.zip  the audio (only rewritten when the audio changed)
     Morthane-Backup.zip  the audio before that
   On start, every 10 minutes, and with UPDATE in the app:
     1. read latest.json (small)
     2. new audio? download the zip, unpack it
     3. write every song.json + setlist.json from latest.json, swap the song folder in, tell the app
   Nothing to log in to: the folder is shared by link.
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const zlib = require('zlib');

// Drive's download address (tests point this somewhere else)
const DL = process.env.MORTHANE_DRIVE_DL || 'https://drive.usercontent.google.com/download';
const LIST = process.env.MORTHANE_DRIVE_LIST || 'https://drive.google.com/embeddedfolderview';

function get(url, opts = {}, hops = 0) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https:') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 MorthaneRehearsal', ...(opts.headers || {}) }, timeout: 30000 }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 8) {
        res.resume(); return resolve(get(new URL(res.headers.location, url).toString(), opts, hops + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode + ' for ' + url.replace(/id=[^&]+/, 'id=…'))); }
      resolve(res);
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}
const readBody = res => new Promise((ok, bad) => { const c = []; res.on('data', d => c.push(d)); res.on('end', () => ok(Buffer.concat(c))); res.on('error', bad); });

// a file shared by link. Big files first show "can't scan for viruses" – this answers that page.
async function openDriveFile(id) {
  let res = await get(DL + '?id=' + encodeURIComponent(id) + '&export=download&confirm=t');
  if (/text\/html/i.test(res.headers['content-type'] || '')) {
    const html = (await readBody(res)).toString('utf8');
    const action = (html.match(/<form[^>]+action="([^"]+)"/i) || [])[1];
    if (!action) throw new Error('Drive did not hand over the file (is the folder still shared by link?)');
    const inputs = [...html.matchAll(/<input[^>]+type="hidden"[^>]*>/gi)].map(m => m[0]);
    const q = inputs.map(i => [(i.match(/name="([^"]+)"/) || [])[1], (i.match(/value="([^"]*)"/) || [])[1] || ''])
      .filter(([k]) => k).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v.replace(/&amp;/g, '&'))).join('&');
    res = await get(new URL(action.replace(/&amp;/g, '&'), DL).toString() + (action.includes('?') ? '&' : '?') + q);
    if (/text\/html/i.test(res.headers['content-type'] || '')) throw new Error('Drive did not hand over the file');
  }
  return res;
}

// a file's id by its name, from the public folder's simple list page
async function findInFolder(folderId, name) {
  const html = (await readBody(await get(LIST + '?id=' + encodeURIComponent(folderId) + '#list'))).toString('utf8');
  const re = /id="entry-([A-Za-z0-9_-]{20,})"[\s\S]*?class="flip-entry-title">([^<]+)</g;
  let m; while ((m = re.exec(html))) if (m[2].trim() === name) return m[1];
  return null;
}

/* ---------- a small unzip (stored + deflate), file by file, from disk ---------- */
function readZipIndex(fd, size) {
  const tail = Math.min(size, 65557), buf = Buffer.alloc(tail);
  fs.readSync(fd, buf, 0, tail, size - tail);
  let e = -1; for (let i = tail - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a zip file');
  let count = buf.readUInt16LE(e + 10), cdSize = buf.readUInt32LE(e + 12), cdOff = buf.readUInt32LE(e + 16);
  if (cdOff === 0xffffffff || count === 0xffff) {                                   // zip64
    const loc = e - 20; if (loc >= 0 && buf.readUInt32LE(loc) === 0x07064b50) {
      const z64 = Number(buf.readBigUInt64LE(loc + 8)), b64 = Buffer.alloc(56); fs.readSync(fd, b64, 0, 56, z64);
      count = Number(b64.readBigUInt64LE(32)); cdSize = Number(b64.readBigUInt64LE(40)); cdOff = Number(b64.readBigUInt64LE(48));
    }
  }
  const cd = Buffer.alloc(cdSize); fs.readSync(fd, cd, 0, cdSize, cdOff);
  const out = []; let p = 0;
  for (let i = 0; i < count && p < cd.length; i++) {
    if (cd.readUInt32LE(p) !== 0x02014b50) break;
    const method = cd.readUInt16LE(p + 10), flags = cd.readUInt16LE(p + 8);
    let csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24), off = cd.readUInt32LE(p + 42);
    const nl = cd.readUInt16LE(p + 28), xl = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32);
    const name = cd.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nl);
    let x = p + 46 + nl; const xe = x + xl;
    while (x + 4 <= xe) {                                                            // zip64 sizes
      const id = cd.readUInt16LE(x), len = cd.readUInt16LE(x + 2); let q = x + 4;
      if (id === 1) { if (usize === 0xffffffff) { usize = Number(cd.readBigUInt64LE(q)); q += 8; } if (csize === 0xffffffff) { csize = Number(cd.readBigUInt64LE(q)); q += 8; } if (off === 0xffffffff) { off = Number(cd.readBigUInt64LE(q)); } }
      x += 4 + len;
    }
    out.push({ name, method, csize, usize, off });
    p = xe + cl;
  }
  return out;
}
async function unzip(file, dest) {
  const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size;
  try {
    const list = readZipIndex(fd, size);
    for (const e of list) {
      const rel = e.name.replace(/\\/g, '/');
      if (rel.endsWith('/') || rel.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(rel)) continue;
      const to = path.resolve(dest, rel);
      if (!to.startsWith(path.resolve(dest) + path.sep)) continue;                 // no escaping the folder
      fs.mkdirSync(path.dirname(to), { recursive: true });
      const h = Buffer.alloc(30); fs.readSync(fd, h, 0, 30, e.off);
      const start = e.off + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
      await new Promise((ok, bad) => {
        const src = fs.createReadStream(null, { fd, start, end: start + e.csize - 1, autoClose: false });
        const out = fs.createWriteStream(to);
        out.on('finish', ok); out.on('error', bad); src.on('error', bad);
        if (e.method === 0) src.pipe(out);
        else if (e.method === 8) { const z = zlib.createInflateRaw(); z.on('error', bad); src.pipe(z).pipe(out); }
        else bad(new Error('unsupported zip compression in ' + rel));
      });
      if (e.csize === 0 && e.usize === 0) continue;
    }
  } finally { fs.closeSync(fd); }
}

// where setlist.json sits inside an unpacked zip (top, or a folder or two down)
function findSetRoot(dir, depth = 3) {
  if (fs.existsSync(path.join(dir, 'setlist.json'))) return dir;
  if (depth <= 0) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && e.name !== '__MACOSX') { const r = findSetRoot(path.join(dir, e.name), depth - 1); if (r) return r; }
  return null;
}

function createDriveSync(opts) {
  const SONGS = opts.songsDir, BASE = path.dirname(SONGS);
  const STATE_FILE = path.join(BASE, 'drive-sync.json');
  const st = { busy: false, phase: 'idle', progress: 0, error: null, lastCheck: 0, remote: null };
  let local = {}; try { local = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) {}
  const saveLocal = () => { try { fs.writeFileSync(STATE_FILE, JSON.stringify(local, null, 1)); } catch (e) {} };
  const cfg = () => opts.config() || {};

  async function fetchLatest() {
    const id = cfg().latestId; if (!id) throw new Error('no Drive link set up');
    const txt = (await readBody(await openDriveFile(id))).toString('utf8');
    const j = JSON.parse(txt); if (!j || !j.songs || !j.setlist) throw new Error('latest.json looks wrong');
    return j;
  }

  async function download(id, to) {
    const res = await openDriveFile(id);
    const total = +res.headers['content-length'] || 0; let got = 0;
    await new Promise((ok, bad) => {
      const out = fs.createWriteStream(to);
      res.on('data', d => { got += d.length; st.progress = total ? got / total : 0; st.got = got; st.total = total; });
      res.on('error', bad); out.on('error', bad); out.on('finish', ok);
      res.pipe(out);
    });
    if (total && got !== total) throw new Error('download stopped early');
  }

  // write the songs from latest.json into a folder of song folders
  function writeSongs(dir, L) {
    fs.writeFileSync(path.join(dir, 'setlist.json'), JSON.stringify({ ...L.setlist, fromReaper: true, version: L.version }, null, 1));
    for (const f of L.setlist.order) {
      const s = L.songs[f]; if (!s) continue;
      fs.mkdirSync(path.join(dir, f), { recursive: true });
      fs.writeFileSync(path.join(dir, f, 'song.json'), JSON.stringify(s, null, 1));
    }
  }

  async function run(force, which) {
    if (st.busy) return st;
    st.busy = true; st.error = null; st.phase = 'checking'; st.progress = 0;
    const tmpZip = path.join(BASE, 'download.part'), tmpDir = path.join(BASE, 'Songs-downloading');
    try {
      const L = await fetchLatest(); st.remote = { version: L.version, exported: L.exported, by: L.by }; st.lastCheck = Date.now();
      const backup = which === 'backup';
      if (!force && !backup && local.version === L.version && fs.existsSync(path.join(SONGS, 'setlist.json'))) { st.phase = 'up to date'; return st; }
      const needAudio = backup || force || local.audio !== L.audio || !fs.existsSync(path.join(SONGS, 'setlist.json'));
      fs.rmSync(tmpDir, { recursive: true, force: true }); fs.mkdirSync(tmpDir, { recursive: true });
      if (needAudio) {
        const name = backup ? 'Morthane-Backup.zip' : 'Morthane-Latest.zip';
        let id = backup ? L.backupId : L.zipId;
        if (!id) { st.phase = 'finding the songs'; id = await findInFolder(cfg().folderId, name); }
        if (!id) throw new Error(name + ' is not in the Drive folder yet');
        st.phase = 'downloading'; await download(id, tmpZip);
        st.phase = 'unpacking'; await unzip(tmpZip, tmpDir);
        const root = findSetRoot(tmpDir); if (!root) throw new Error('no songs in the zip');
        if (root !== tmpDir) { const t2 = tmpDir + '-x'; fs.rmSync(t2, { recursive: true, force: true }); fs.renameSync(root, t2); fs.rmSync(tmpDir, { recursive: true, force: true }); fs.renameSync(t2, tmpDir); }
        if (!backup) writeSongs(tmpDir, L);                                    // newest parts, levels and lyrics
      } else {
        // same audio: copy the audio files over, new song info on top
        st.phase = 'updating';
        for (const f of L.setlist.order) {
          const s = L.songs[f]; if (!s) continue;
          fs.mkdirSync(path.join(tmpDir, f), { recursive: true });
          const oldDir = (() => { for (const g of fs.readdirSync(SONGS)) { try { if (JSON.parse(fs.readFileSync(path.join(SONGS, g, 'song.json'), 'utf8')).name === s.name) return path.join(SONGS, g); } catch (e) {} } return path.join(SONGS, f); })();
          for (const t of Object.values(s.tracks || {})) {
            const src = path.join(oldDir, t.file); if (fs.existsSync(src)) fs.copyFileSync(src, path.join(tmpDir, f, t.file));
          }
        }
        writeSongs(tmpDir, L);
      }
      // swap in: the old songs become "Songs-previous" (one step back, on this device)
      st.phase = 'installing';
      const prev = path.join(BASE, 'Songs-previous');
      fs.rmSync(prev, { recursive: true, force: true });
      if (fs.existsSync(SONGS)) fs.renameSync(SONGS, prev);
      fs.renameSync(tmpDir, SONGS);
      local = { version: backup ? 0 : L.version, audio: backup ? 'backup' : L.audio, exported: L.exported, at: new Date().toISOString(), backup: !!backup };
      saveLocal();
      st.phase = backup ? 'backup loaded' : 'updated';
      if (opts.onUpdated) opts.onUpdated(local);
    } catch (e) {
      st.error = String(e.message || e); st.phase = 'error';
    } finally {
      fs.rmSync(tmpZip, { force: true }); fs.rmSync(tmpDir, { recursive: true, force: true });
      st.busy = false;
    }
    return st;
  }

  const status = () => ({ ...st, local, configured: !!cfg().latestId });
  return { run, status, fetchLatest, _unzip: unzip };
}

module.exports = { createDriveSync, unzip, findSetRoot };
