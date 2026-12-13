/* =====================================================================
   NEON DECK – COUCH HUB (server side)
   ---------------------------------------------------------------------
   The TV start screen (couch/index.html) asks this file for:
   - the film / series library: every video under the library folder
     (E:\Torrents), cleaned-up names, series grouped by season/episode,
     posters when a picture sits next to the video
   - opening things: Big Picture, Xbox mode, GOG, YouTube (TV version),
     Prime Video, Spotify, Discord, files, VLC
   ===================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const VIDEO = /\.(mkv|mp4|avi|m4v|mov|webm|ts|wmv|mpg|mpeg|flv)$/i;
const IMAGE = /\.(jpe?g|png|webp)$/i;
const JUNK = /\b(2160p|1080p|720p|480p|4k|uhd|hdr10?|dv|x26[45]|h\.?26[45]|hevc|avc|web-?dl|web-?rip|webrip|web|bluray|blu-ray|brrip|bdrip|dvdrip|hdtv|hdrip|remux|proper|repack|extended|10bit|8bit|aac|ac3|dts|ddp?5\.1|atmos|nf|amzn|dsnp|hmax|yts|rarbg|multi|dual|subs?|nl|eng)\b.*$/i;

function clean(name) {
  let n = name.replace(/\.(mkv|mp4|avi|m4v|mov|webm|ts|wmv|mpg|mpeg|flv)$/i, '').replace(/\[[^\]]*\]|\{[^}]*\}/g, ' ').replace(/[._]+/g, ' ');
  const year = (n.match(/\(?((?:19|20)\d{2})\)?/) || [])[1];
  n = n.replace(JUNK, '');
  if (year) n = n.split(year)[0];
  n = n.replace(/[()\-–]+\s*$/, '').replace(/\s+/g, ' ').trim();
  return { title: n || name, year: year || '' };
}

function createCouch({ W, settings, save, browserApps, focusOr, bring }) {
  let cache = { at: 0, root: '', data: null };

  function scan() {
    const root = settings().library;
    if (cache.data && cache.root === root && Date.now() - cache.at < 60000) return cache.data;
    const files = [];
    const walk = (dir, depth) => {
      if (depth > 5 || files.length > 5000) return;
      let list = []; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
      const pics = list.filter(d => d.isFile() && IMAGE.test(d.name)).map(d => d.name);
      for (const d of list) {
        const full = path.join(dir, d.name);
        if (d.isDirectory()) { if (!/^(\$recycle\.bin|system volume information|sample|samples|featurettes|extras)$/i.test(d.name)) walk(full, depth + 1); continue; }
        if (!VIDEO.test(d.name) || /sample/i.test(d.name)) continue;
        let st; try { st = fs.statSync(full); } catch (e) { continue; }
        if (st.size < 50 * 1024 * 1024) continue;                                 // trailers, samples
        const base = d.name.replace(/\.[^.]+$/, '').toLowerCase();
        const pic = pics.find(p => p.toLowerCase().startsWith(base)) || pics.find(p => /^(poster|folder|cover|movie)\./i.test(p)) || (pics.length === 1 && list.filter(x => VIDEO.test(x.name)).length === 1 ? pics[0] : null);
        files.push({ path: full, name: d.name, folder: path.basename(dir), size: st.size, added: st.mtimeMs, poster: pic ? path.join(dir, pic) : null });
      }
    };
    walk(root, 0);
    const shows = {}, movies = [];
    for (const f of files) {
      const m = f.name.match(/^(.*?)[ ._\-[(]*S(\d{1,2})[ ._-]?E(\d{1,3})/i) || f.name.match(/^(.*?)[ ._-]+(\d{1,2})x(\d{2})\b/);
      if (m) {
        const show = clean(m[1] || f.folder).title;
        const key = show.toLowerCase();
        const s = shows[key] || (shows[key] = { kind: 'show', title: show, episodes: [], added: 0, poster: null });
        s.episodes.push({ path: f.path, season: Number(m[2]), episode: Number(m[3]), title: 'S' + String(m[2]).padStart(2, '0') + 'E' + String(m[3]).padStart(2, '0') });
        s.added = Math.max(s.added, f.added); s.poster = s.poster || f.poster;
      } else {
        const c = clean(f.name.length > 12 ? f.name : f.folder);
        movies.push({ kind: 'movie', title: c.title, year: c.year, path: f.path, added: f.added, poster: f.poster, size: f.size });
      }
    }
    for (const s of Object.values(shows)) s.episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
    const data = {
      root, ok: fs.existsSync(root),
      movies: movies.sort((a, b) => a.title.localeCompare(b.title)),
      shows: Object.values(shows).sort((a, b) => a.title.localeCompare(b.title)),
      recent: [...movies, ...Object.values(shows)].sort((a, b) => b.added - a.added).slice(0, 24),
    };
    cache = { at: Date.now(), root, data };
    return data;
  }

  const inside = p => { const root = path.resolve(settings().library); const f = path.resolve(String(p || '')); return f.toLowerCase().startsWith(root.toLowerCase() + path.sep.toLowerCase()); };

  function play(file) {
    if (!inside(file) || !fs.existsSync(file)) return { ok: false, msg: 'not in the library' };
    const vlc = settings().apps.vlc;
    const args = ['--fullscreen', '--sub-track=0', '--qt-continue=2', '--no-video-title-show', '--play-and-exit', file];
    if (!W.run(vlc, args)) return { ok: false, msg: 'VLC not found: ' + vlc };
    bring('VLC media player', false);
    const S = settings();
    S.watched = [{ path: file, at: Date.now() }, ...(S.watched || []).filter(w => w.path !== file)].slice(0, 20);
    save();
    return { ok: true };
  }

  // The couch browser: Brave (or Edge) as a full-screen app window with its own profile
  function browser() {
    const env = (v) => process.env[v] || '';
    return [path.join(env('LOCALAPPDATA'), 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(env('ProgramFiles'), 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(env('ProgramFiles(x86)'), 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(env('ProgramFiles(x86)'), 'Microsoft', 'Edge', 'Application', 'msedge.exe')].find(f => W.exists(f) && f.length > 12);
  }
  const TV_AGENT = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36';
  function appWindow(url, profile, extra = []) {
    const b = browser(); if (!b) return false;
    return W.run(b, ['--app=' + url, '--start-fullscreen', '--no-first-run', '--user-data-dir=' + path.join(W.DATA, profile), ...extra]);
  }

  function open(what) {
    const A = settings().apps;
    switch (what) {
      case 'hub': return appWindow('http://127.0.0.1:7790/couch', 'couch-browser');
      case 'youtube': {                                    // your own Brave (ad blocker, logged in): bring YouTube forward, or open it
        const b = browser(); if (!b) return false;
        focusOr('YouTube', () => {
          W.run(b, ['--new-window', 'https://www.youtube.com']);
          bring('YouTube', false);                                       // Brave opens behind the hub: pull it forward
        }, true);
        bring('YouTube', false);
        return true;
      }
      case 'prime': bring('Prime Video', false); return appWindow('https://www.primevideo.com', 'couch-browser');
      case 'bigpicture': W.open('steam://open/bigpicture'); bring('Big Picture', false); return true;
      case 'xboxmode': W.send('key win+f11'); return true;
      case 'gog': bring('GOG Galaxy', false); return W.run(A.gog);
      case 'spotify': W.open('spotify:'); bring('Spotify', false); return true;
      case 'discord': bring('Discord', false); return W.run(path.join(process.env.LOCALAPPDATA || '', 'Discord', 'Update.exe'), ['--processStart', 'Discord.exe']);
      case 'files': W.open(settings().library); return true;
    }
    return false;
  }

  // Your Windows wallpaper, as the hub's background
  function wallpaper() {
    return new Promise(res => {
      if (process.env.NEON_WALL) return res(process.env.NEON_WALL);   // tests
      if (process.platform !== 'win32') return res(null);
      require('child_process').execFile('reg', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'WallPaper'], { windowsHide: true }, (e, out) => {
        const m = String(out || '').match(/WallPaper\s+REG_SZ\s+(.+)/i);
        const f = m && m[1].trim();
        const t = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper');
        res(f && fs.existsSync(f) ? f : fs.existsSync(t) ? t : null);
      });
    });
  }
  return { scan, play, open, inside, browserApps, wallpaper };
}
module.exports = { createCouch, clean };
