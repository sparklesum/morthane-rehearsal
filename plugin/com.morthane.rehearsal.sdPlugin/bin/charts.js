'use strict';
/* =====================================================================
   DRUM HERO SONGS (Clone Hero / Rock Band style song folders)
   Kept in <Morthane folder>/Charts/<song>/: notes.chart or notes.mid (the drum notes), song.ini (name,
   artist, delay) and the audio (song.ogg, drums.ogg, guitar.ogg …). The page reads and plays them;
   this part only stores, lists, unpacks zips and deletes.
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

module.exports = function createCharts(BASE) {
  const DIR = path.join(BASE, 'Charts');
  const AUDIO = /\.(ogg|opus|mp3|wav|flac|m4a)$/i;
  const safe = s => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').trim().slice(0, 120) || 'song';

  function readIni(file) {
    const out = {};
    try { for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) { const m = /^\s*([^=\[;#]+?)\s*=\s*(.*?)\s*$/.exec(line); if (m) out[m[1].toLowerCase()] = m[2]; } } catch (e) {}
    return out;
  }

  // one song folder -> what the page needs to know
  function describe(id) {
    const dir = path.join(DIR, id);
    let files = []; try { files = fs.readdirSync(dir); } catch (e) { return null; }
    const find = re => files.find(f => re.test(f));
    const chart = find(/^notes\.mid$/i) || find(/^notes\.chart$/i) || find(/\.mid$/i) || find(/\.chart$/i);
    if (!chart) return null;
    const ini = readIni(path.join(dir, find(/^song\.ini$/i) || 'song.ini'));
    const strip = s => String(s || '').replace(/<[^>]+>/g, '');            // Clone Hero colour tags
    return {
      id, chart, audio: files.filter(f => AUDIO.test(f)),
      name: strip(ini.name) || id, artist: strip(ini.artist), charter: strip(ini.charter || ini.frets),
      length: +ini.song_length || 0, delay: +ini.delay || 0, diffDrums: ini.diff_drums != null ? +ini.diff_drums : null,
      proDrums: /^(1|true)$/i.test(ini.pro_drums || ''), fiveLane: /^(1|true)$/i.test(ini.five_lane_drums || ''),
      art: find(/^album\.(png|jpe?g)$/i) || null,
    };
  }

  function list() {
    let ids = []; try { ids = fs.readdirSync(DIR, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch (e) {}
    return ids.map(describe).filter(Boolean).sort((a, b) => (a.artist + a.name).localeCompare(b.artist + b.name));
  }

  // a minimal zip reader (stored + deflated entries; what song zips use)
  function unzip(buf) {
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('this is not a zip file');
    const count = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
    const out = [];
    for (let k = 0; k < count; k++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('the zip looks damaged');
      const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28),
        xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), loc = buf.readUInt32LE(p + 42);
      const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
      p += 46 + nlen + xlen + clen;
      if (name.endsWith('/')) continue;
      const start = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28);
      const raw = buf.slice(start, start + csize);
      if (method === 0) out.push({ name, data: raw });
      else if (method === 8) out.push({ name, data: zlib.inflateRawSync(raw) });
      else throw new Error('this zip uses a packing method that isn\'t supported (' + method + ')');
    }
    return out;
  }

  // a zip with one or more song folders -> Charts/<song>/
  function importZip(buf, fallbackName) {
    const entries = unzip(buf).filter(e => !/(^|\/)(__MACOSX|\.DS_Store)/.test(e.name));
    // every folder that holds a chart is a song
    const songDirs = [...new Set(entries.filter(e => /(^|\/)(notes\.(mid|chart)|[^/]+\.chart)$/i.test(e.name)).map(e => path.posix.dirname(e.name)))];
    if (!songDirs.length) throw new Error('no drum chart (notes.chart or notes.mid) in this zip');
    const added = [];
    for (const d of songDirs) {
      const inside = entries.filter(e => path.posix.dirname(e.name) === d);
      const ini = inside.find(e => /song\.ini$/i.test(e.name));
      let name = d === '.' ? fallbackName : path.posix.basename(d);
      if (ini) { const m = /^\s*name\s*=\s*(.+)$/im.exec(ini.data.toString('utf8')); const a = /^\s*artist\s*=\s*(.+)$/im.exec(ini.data.toString('utf8'));
        if (m) name = (a ? a[1].trim() + ' - ' : '') + m[1].trim(); }
      const id = safe(name.replace(/<[^>]+>/g, ''));
      const dir = path.join(DIR, id); fs.mkdirSync(dir, { recursive: true });
      for (const e of inside) fs.writeFileSync(path.join(dir, safe(path.posix.basename(e.name))), e.data);
      added.push(id);
    }
    return added;
  }

  // one file of a dropped folder
  function saveFile(dirName, fileName, buf) {
    const dir = path.join(DIR, safe(dirName)); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, safe(path.basename(fileName))), buf);
  }

  function remove(id) { const dir = path.join(DIR, safe(id)); if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true }); }

  // New Clone Hero zips in the Downloads folder: add them by themselves (each zip once; it stays in Downloads)
  function scanDownloads() {
    const dl = path.join(require('os').homedir(), 'Downloads'), seenFile = path.join(DIR, '.from-downloads.json');
    let seen = {}; try { seen = JSON.parse(fs.readFileSync(seenFile, 'utf8')); } catch (e) {}
    const added = [], failed = [];
    let files = []; try { files = fs.readdirSync(dl).filter(f => /\.zip$/i.test(f)); } catch (e) { return { added, failed }; }
    for (const f of files) {
      const full = path.join(dl, f); let st; try { st = fs.statSync(full); } catch (e) { continue; }
      const key = f + ':' + st.size; if (seen[key] || st.size > 1.5e9) continue;
      seen[key] = Date.now();
      try {
        const buf = fs.readFileSync(full);
        // only zips that hold a drum chart (other zips in Downloads are left alone)
        const names = unzipNames(buf); if (!names.some(n => /(^|\/)(notes\.(mid|chart)|[^/]+\.chart)$/i.test(n))) continue;
        added.push(...importZip(buf, f.replace(/\.zip$/i, '')));
      } catch (e) { failed.push(f + ': ' + (e.message || e)); }
    }
    try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(seenFile, JSON.stringify(seen)); } catch (e) {}
    return { added, failed };
  }
  // just the file names in a zip (cheap: no unpacking)
  function unzipNames(buf) {
    let eocd = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return [];
    const count = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16); const out = [];
    for (let k = 0; k < count && buf.readUInt32LE(p) === 0x02014b50; k++) { const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
      out.push(buf.slice(p + 46, p + 46 + nlen).toString('utf8')); p += 46 + nlen + xlen + clen; }
    return out;
  }

  return { DIR, list, describe, importZip, saveFile, remove, unzip, scanDownloads };
};
