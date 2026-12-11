'use strict';
/* =====================================================================
   SONGS FROM GOOGLE DRIVE (plain folders, no zips)
   The shared folder "Morthane Rehearsal" (readable by link) holds:
     latest.json               what REAPER saved last: setlist, songs, parts, levels, lyrics, and for every
                               layer where its stem is in the folder + a fingerprint
     1 REAPER project/…/Audio  the stems themselves
     2 Backup/previous.json    the version before (+ stems that are no longer used)
   On start, every 10 minutes, and with SONGS in the app:
     1. read latest.json      2. download only the stems whose fingerprint changed
     3. put the song folders together, swap them in, tell the app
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

// what's in a public folder: [{ id, name, folder }]
async function listFolder(folderId) {
  const html = (await readBody(await get(LIST + '?id=' + encodeURIComponent(folderId) + '#list'))).toString('utf8');
  const out = [], re = /id="entry-([A-Za-z0-9_-]{20,})"([\s\S]*?)class="flip-entry-title">([^<]+)</g;
  let m; while ((m = re.exec(html))) out.push({ id: m[1], name: m[3].trim().replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"'), folder: /\/drive\/folders\//.test(m[2]) });
  return out;
}
async function findInFolder(folderId, name) { const e = (await listFolder(folderId)).find(x => x.name === name); return e ? e.id : null; }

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
  const STEMS = path.join(BASE, 'Stems');                    // one copy of every stem, as it is in Drive
  const STATE_FILE = path.join(BASE, 'drive-sync.json');
  const st = { busy: false, phase: 'idle', progress: 0, error: null, lastCheck: 0, remote: null, step: '', file: '', done: 0, total: 0, bytes: 0, lastActivity: 0, started: 0 };
  const LOG = [];
  const log = line => { const t = new Date().toTimeString().slice(0, 8); LOG.push(t + '  ' + line); if (LOG.length > 80) LOG.shift(); };
  const step = s => { st.step = s; st.lastActivity = Date.now(); log(s); };
  const label = src => src.split('/').pop().replace(/\.[^.]+$/, '');
  let local = {}; try { local = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) {}
  local.stems = local.stems || {};
  const saveLocal = () => { try { fs.writeFileSync(STATE_FILE, JSON.stringify(local, null, 1)); } catch (e) {} };
  const cfg = () => opts.config() || {};

  // a path inside the shared folder -> Drive id (folders listed once per run)
  let lists = {};
  async function resolve(rel) {
    let id = cfg().rootId, walked = 'Morthane Rehearsal'; if (!id) throw new Error('no Drive folder set up');
    for (const part of rel.split('/').filter(Boolean)) {
      if (!lists[id]) { lists[id] = await listFolder(id); log('folder ' + walked + ': ' + lists[id].length + ' items'); }
      walked += '/' + part;
      const e = lists[id].find(x => x.name === part); if (!e) return null;
      id = e.id;
    }
    return id;
  }
  async function readJson(rel) {
    const id = await resolve(rel); if (!id) throw new Error(rel + ' is not in the Drive folder');
    const j = JSON.parse((await readBody(await openDriveFile(id))).toString('utf8'));
    if (!j || !j.songs || !j.setlist) throw new Error(rel + ' looks wrong');
    return j;
  }
  async function download(id, to, onBytes) {
    const res = await openDriveFile(id);
    const total = +res.headers['content-length'] || 0; let got = 0;
    log('  size ' + (total ? (total / 1048576).toFixed(1) + ' MB' : 'unknown'));
    const tmp = to + '.part';
    await new Promise((ok, bad) => {
      const out = fs.createWriteStream(tmp);
      res.on('data', d => { got += d.length; st.bytes += d.length; st.lastActivity = Date.now(); onBytes(d.length, total); });
      res.on('error', bad); out.on('error', bad); out.on('finish', ok);
      res.pipe(out);
    });
    if (total && got !== total) { fs.rmSync(tmp, { force: true }); throw new Error('download stopped early (' + got + ' of ' + total + ' bytes)'); }
    fs.renameSync(tmp, to);
  }
  const stemName = src => src.replace(/[\\/:*?"<>|]+/g, '_');
  const place = (src, to) => { try { fs.linkSync(path.join(STEMS, stemName(src)), to); } catch (e) { fs.copyFileSync(path.join(STEMS, stemName(src)), to); } };

  async function run(force, which) {
    if (st.busy) return st;
    Object.assign(st, { busy: true, error: null, phase: 'checking', progress: 0, file: '', done: 0, total: 0, bytes: 0, started: Date.now() }); lists = {};
    log('—— ' + (which === 'backup' ? 'load the backup' : force ? 'update now (everything again)' : 'check for new songs') + ' ——');
    const tmpDir = path.join(BASE, 'Songs-downloading');
    try {
      const backup = which === 'backup';
      step('Opening the Morthane folder on Google Drive');
      const L = await readJson(backup ? '2 Backup/previous.json' : 'latest.json');
      st.remote = { version: L.version, exported: L.exported, by: L.by }; st.lastCheck = Date.now();
      log('Drive has the version of ' + (L.exported || '?') + (L.by ? ' by ' + L.by : ''));
      if (!force && !backup && local.version === L.version && !local.backup && fs.existsSync(path.join(SONGS, 'setlist.json'))) { st.phase = 'up to date'; step('Songs are up to date'); return st; }
      // which stems are new or changed
      fs.mkdirSync(STEMS, { recursive: true });
      const need = [];
      for (const f of L.setlist.order) for (const t of Object.values((L.songs[f] || {}).tracks || {})) {
        if (!t.src) continue;
        const have = local.stems[t.src];
        if (force && !backup || !have || have.fp !== t.fp || !fs.existsSync(path.join(STEMS, stemName(t.src)))) if (!need.some(n => n.src === t.src)) need.push(t);
      }
      st.phase = need.length ? 'downloading' : 'updating'; st.total = need.length;
      step(need.length ? 'Downloading ' + need.length + ' song file' + (need.length === 1 ? '' : 's') : 'No new audio, only the song info');
      let done = 0; const per = need.length;
      for (const t of need) {
        st.file = label(t.src); st.done = done;
        let id = await resolve(t.src);
        if (!id) id = await resolve('2 Backup/' + t.src.split('/').pop());           // a stem that only lives in the backup
        if (!id) throw new Error('missing in Drive: ' + t.src);
        log('download ' + (done + 1) + '/' + per + ': ' + st.file);
        let bytes = 0;
        await download(id, path.join(STEMS, stemName(t.src)), (n, tot) => { bytes += n; st.progress = (done + Math.min(0.99, bytes / (tot || 3e7))) / per; });
        local.stems[t.src] = { fp: t.fp, at: new Date().toISOString() }; saveLocal();
        done++; st.done = done; st.progress = done / per;
      }
      st.file = '';
      // the song folders, as the app reads them
      st.phase = 'installing'; step('Putting the songs in place');
      fs.rmSync(tmpDir, { recursive: true, force: true }); fs.mkdirSync(tmpDir, { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'setlist.json'), JSON.stringify({ ...L.setlist, fromReaper: true, version: L.version }, null, 1));
      for (const f of L.setlist.order) {
        const s = L.songs[f]; if (!s) continue;
        fs.mkdirSync(path.join(tmpDir, f), { recursive: true });
        for (const t of Object.values(s.tracks || {})) if (t.src) place(t.src, path.join(tmpDir, f, t.file));
        fs.writeFileSync(path.join(tmpDir, f, 'song.json'), JSON.stringify(s, null, 1));
      }
      const prev = path.join(BASE, 'Songs-previous');
      fs.rmSync(prev, { recursive: true, force: true });
      if (fs.existsSync(SONGS)) fs.renameSync(SONGS, prev);
      fs.renameSync(tmpDir, SONGS);
      // stems nobody uses anymore: away
      const used = new Set(); for (const f of L.setlist.order) for (const t of Object.values((L.songs[f] || {}).tracks || {})) if (t.src) used.add(stemName(t.src));
      for (const n of fs.readdirSync(STEMS)) if (!used.has(n)) { fs.rmSync(path.join(STEMS, n), { force: true }); }
      for (const k of Object.keys(local.stems)) if (!used.has(stemName(k))) delete local.stems[k];
      Object.assign(local, { version: backup ? 0 : L.version, exported: L.exported, by: L.by, changes: L.changes || [], at: new Date().toISOString(), backup: !!backup });
      saveLocal();
      st.phase = backup ? 'backup loaded' : 'updated';
      step((backup ? 'Backup loaded: ' : 'Done: ') + L.setlist.order.length + ' songs ready');
      if (opts.onUpdated) opts.onUpdated(local);
    } catch (e) {
      st.error = (e.code ? e.code + ': ' : '') + String(e.message || e); st.phase = 'error';
      log('FAILED during "' + st.step + '"' + (st.file ? ' (' + st.file + ')' : '') + ': ' + st.error);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      st.busy = false;
    }
    return st;
  }

  const status = () => ({ ...st, idle: st.lastActivity ? Date.now() - st.lastActivity : 0, log: LOG.slice(), platform: process.platform + ' · node ' + process.version, local: { version: local.version, exported: local.exported, by: local.by, changes: local.changes || [], backup: local.backup }, configured: !!cfg().rootId, invite: cfg().invite });
  const reachable = async () => { try { return (await listFolder(cfg().rootId)).some(e => e.name === 'latest.json'); } catch (e) { return false; } };
  return { run, status, reachable };
}

module.exports = { createDriveSync, unzip, findSetRoot, listFolder };
