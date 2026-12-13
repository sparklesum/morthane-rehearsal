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
const EXTRA = /(^|[ ._\-\[(])(sample|samples|trailers?|teasers?|featurettes?|extras?|bonus|behind[ ._-]the[ ._-]scenes|deleted[ ._-]scenes?|interviews?|making[ ._-]of|specials?|shorts?)([ ._\-\])]|$)/i;
const JUNK = /\b(2160p|1080p|720p|480p|4k|uhd|hdr10?|dv|x26[45]|h\.?26[45]|hevc|avc|web-?dl|web-?rip|webrip|web|bluray|blu-ray|brrip|bdrip|dvdrip|hdtv|hdrip|remux|proper|repack|extended|10bit|8bit|aac|ac3|dts|ddp?5\.1|atmos|nf|amzn|dsnp|hmax|yts|rarbg|multi|dual|subs?|nl|eng)\b.*$/i;

function clean(name) {
  let n = name.replace(/\.(mkv|mp4|avi|m4v|mov|webm|ts|wmv|mpg|mpeg|flv)$/i, '').replace(/\[[^\]]*\]|\{[^}]*\}/g, ' ').replace(/[._]+/g, ' ');
  n = n.replace(/\b(cd|disc|disk|dvd)\s*\d\b/gi, ' ').replace(/^\s*0\d\s*[-.)]?\s+(?=\D)/, '');     // "01 John Wick" -> "John Wick"
  // the release year is the LAST year in the name (so "1984 1984 1080p" and "Blade Runner 2049 2017" work)
  const years = [...n.matchAll(/\(?\b((?:19|20)\d{2})\b\)?/g)].filter(m => m.index > 0);
  const y = years.length ? years[years.length - 1] : null;
  let year = '';
  if (y) { year = y[1]; n = n.slice(0, y.index); }
  n = n.replace(JUNK, '');
  n = n.split(/\s+-\s+/)[0];                                                             // "Title - Keanu Reeves" -> "Title"
  n = n.replace(/[()\-–]+\s*$/, '').replace(/\s+/g, ' ').trim();
  return { title: n || name, year };
}

function createCouch({ W, settings, save, browserApps, focusOr, bring }) {
  let cache = { at: 0, root: '', data: null };

  function scan() {
    const root = settings().library;
    if (cache.data && cache.root === root && Date.now() - cache.at < 60000) return finish(cache.data);
    const files = [];
    const walk = (dir, depth) => {
      if (depth > 8 || files.length > 8000) return;
      let list = []; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
      const pics = list.filter(d => d.isFile() && IMAGE.test(d.name)).map(d => d.name);
      for (const d of list) {
        const full = path.join(dir, d.name);
        if (d.isDirectory()) { if (!/^(\$recycle\.bin|system volume information)$/i.test(d.name) && !EXTRA.test(d.name)) walk(full, depth + 1); continue; }
        if (!VIDEO.test(d.name) || EXTRA.test(d.name)) continue;
        let st; try { st = fs.statSync(full); } catch (e) { continue; }
        if (st.size < 50 * 1024 * 1024) continue;                                 // samples, clips
        const base = d.name.replace(/\.[^.]+$/, '').toLowerCase();
        const okPic = p => !/yts|yify|rarbg|www\.|torrent|1337x|eztv|ettv|screen|sample|thumb/i.test(p);
        const pic = pics.filter(okPic).find(p => p.toLowerCase().startsWith(base) || /^(poster|folder|cover|movie)\./i.test(p)) || null;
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
        if (f.size < 600 * 1024 * 1024) continue;                                   // a film is long: skip small clips
        const c = clean(f.name.length > 12 ? f.name : f.folder);
        const fc = clean(f.folder);
        movies.push({ kind: 'movie', title: c.title, year: c.year || fc.year, alt: fc.title !== c.title ? fc.title : '', path: f.path, added: f.added, poster: f.poster, size: f.size });
      }
    }
    for (const s of Object.values(shows)) s.episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
    const byName = {};
    for (const m of movies) {
      const k = m.title.toLowerCase() + '|' + m.year, cd = (m.path.match(/\b(?:cd|disc|disk)\s*(\d)\b/i) || [])[1];
      const o = byName[k];
      if (!o) { byName[k] = Object.assign(m, { parts: cd ? [{ n: Number(cd), path: m.path }] : null }); continue; }
      if (cd && o.parts) { o.parts.push({ n: Number(cd), path: m.path }); o.parts.sort((a, b) => a.n - b.n); o.path = o.parts[0].path; o.added = Math.max(o.added, m.added); }
      else if (m.size > o.size) { m.parts = o.parts; byName[k] = m; }                            // two copies: keep the biggest
    }
    movies.length = 0; movies.push(...Object.values(byName));
    const data = {
      root, ok: fs.existsSync(root),
      movies: movies.sort((a, b) => a.title.localeCompare(b.title)),
      shows: Object.values(shows).sort((a, b) => a.title.localeCompare(b.title)),
    };
    cache = { at: Date.now(), root, data };
    return finish(data);
  }

  /* ---------- Posters, genres and scores from the internet (cached in meta.json) ----------
     TMDB (free key on the setup page): poster, genres, score.  Without a key: Apple's iTunes search (poster, genre). */
  const https = require('https');
  const META = path.join(W.DATA, 'meta.json');
  let meta = {}; try { meta = JSON.parse(fs.readFileSync(META, 'utf8')); } catch (e) {}
  const queue = []; let busy = false, saveT = null;
  const getJSON = url => new Promise(res => {
    https.get(url, { headers: { 'User-Agent': 'NeonDeck' }, timeout: 10000 }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { try { res(JSON.parse(Buffer.concat(c))); } catch (e) { res(null); } }); })
      .on('error', () => res(null)).on('timeout', function () { this.destroy(); });
  });
  let tmdbGenres = null;
  // TMDB accepts the short "API Key" (v3) or the long "Read Access Token" (v4)
  function tmdb(pathq) {
    const key = (settings().tmdbKey || '').trim();
    const long = key.length > 40;
    const url = 'https://api.themoviedb.org/3/' + pathq + (long ? '' : (pathq.includes('?') ? '&' : '?') + 'api_key=' + encodeURIComponent(key));
    return new Promise(res => {
      https.get(url, { headers: Object.assign({ 'User-Agent': 'NeonDeck', Accept: 'application/json' }, long ? { Authorization: 'Bearer ' + key } : {}), timeout: 10000 }, r => {
        const c = []; r.on('data', d => c.push(d)); r.on('end', () => { try { res(JSON.parse(Buffer.concat(c))); } catch (e) { res(null); } });
      }).on('error', () => res(null)).on('timeout', function () { this.destroy(); });
    });
  }
  const simplify = t => String(t || '').replace(/\b(the|a|an)\b/gi, ' ').replace(/[^a-z0-9]+/gi, ' ').trim();
  async function lookup(it) {
    const key = (settings().tmdbKey || '').trim(), show = it.kind === 'show';
    const noChapter = it.title.replace(/\b(chapter|part|vol(ume)?)\s*(1|one|i)\b/i, '').replace(/\s+/g, ' ').trim();
    // brute force: the full title, the folder name, without "Chapter 1", then dropping words from the end
    const words = it.title.split(' '), shorter = [];
    for (let n = words.length - 1; n >= 2; n--) shorter.push(words.slice(0, n).join(' '));
    const names = [...new Set([it.title, it.alt, noChapter, it.title.split(/ - |: /)[0], simplify(it.title), ...shorter].filter(x => x && x.length > 1))].slice(0, 8);
    if (key) {
      if (!tmdbGenres) { tmdbGenres = {}; for (const k of ['movie', 'tv']) { const g = await tmdb('genre/' + k + '/list'); for (const x of (g && g.genres) || []) tmdbGenres[x.id] = x.name; } }
      const tries = [];
      for (const n of names) {
        const q = encodeURIComponent(n);
        if (show) tries.push('search/tv?query=' + q);
        else { if (it.year) tries.push('search/movie?query=' + q + '&year=' + it.year, 'search/movie?query=' + q + '&primary_release_year=' + it.year); tries.push('search/movie?query=' + q); }
        tries.push('search/multi?query=' + q);
      }
      for (const t of tries) {
        let r = await tmdb(t);
        if (r && r.status_code === 25) { await new Promise(z => setTimeout(z, 1500)); r = await tmdb(t); }   // TMDB says "slow down": wait and try once more
        if (r && (r.status_code === 7 || r.status_code === 3)) return { src: 'tmdb', error: 'key' };          // the key was not accepted
        if (!r || r.status_code) return null;                                                                // no answer: try this film again later
        const list = ((r && r.results) || []).filter(m => m.poster_path && (!m.media_type || m.media_type === 'movie' || m.media_type === 'tv'));
        const m = (it.year && list.find(x => String(x.release_date || x.first_air_date || '').startsWith(it.year))) || list[0];
        if (m) return { id: (m.media_type || (show ? 'tv' : 'movie')) + m.id, poster: 'https://image.tmdb.org/t/p/w342' + m.poster_path, genres: (m.genre_ids || []).map(id => tmdbGenres[id]).filter(Boolean), score: m.vote_average ? Math.round(m.vote_average * 10) / 10 : null, src: 'tmdb' };
      }
      return { src: 'tmdb' };
    }
    for (const n of names) {
      const r = await getJSON('https://itunes.apple.com/search?country=US&limit=10&media=' + (show ? 'tvShow&entity=tvSeason' : 'movie&entity=movie') + '&term=' + encodeURIComponent(n));
      if (!r) return null;
      const list = ((r && r.results) || []).filter(x => x.artworkUrl100);
      const m = list.find(x => it.year && String(x.releaseDate || '').startsWith(it.year)) || list[0];
      if (m) return { poster: m.artworkUrl100.replace(/100x100bb/, '400x600bb'), genres: m.primaryGenreName ? [m.primaryGenreName] : [], score: null, src: 'itunes' };
    }
    return { src: 'itunes' };
  }
  let running = 0;
  function pump() {
    const max = settings().tmdbKey ? 3 : 1;
    while (running < max && queue.length) {
      running++;
      const it = queue.shift(), k = it.kind + ':' + it.title.toLowerCase() + ':' + (it.year || '');
      lookup(it).then(m => {
        if (!m) { setTimeout(() => { if (!queue.find(q => q.title === it.title)) queue.push(it); }, 60000); return; }   // no connection: again in a minute
        meta[k] = Object.assign({ at: Date.now() }, m); cache.at = 0;
        clearTimeout(saveT); saveT = setTimeout(() => { try { fs.writeFileSync(META, JSON.stringify(meta)); } catch (e) {} }, 2000);
      }).catch(() => {}).finally(() => { running--; setTimeout(pump, settings().tmdbKey ? 250 : 3200); });   // gentle on the free services
    }
  }
  function withMeta(it) {
    const fix = (settings().titleFix || {})[it.path || ('show:' + it.title)];
    if (fix) it = Object.assign({}, it, { title: fix, alt: '', year: (fix.match(/\b(19|20)\d{2}\b/) || [])[0] || it.year });
    const k = it.kind + ':' + it.title.toLowerCase() + ':' + (it.year || ''), m = meta[k];
    const wantSrc = settings().tmdbKey ? 'tmdb' : 'itunes';
    const stale = !m || m.src !== wantSrc || (!m.poster && Date.now() - (m.at || 0) > 30 * 60 * 1000);
    if (stale && !queue.find(q => q.title === it.title && q.kind === it.kind)) { queue.push(it); pump(); }
    return Object.assign({}, it, { mid: m && m.id || null, art: m && m.poster || null, genres: m && m.genres || [], score: m && m.score || null });
  }

  // add posters / genres / scores, and the "recently added" and "top rated" lists
  function finish(d) {
    // never the same film twice: same TMDB film, or the same name where one copy has no year
    const seen = new Map(), movies = [];
    for (const m of d.movies.map(withMeta)) {
      const t = 't:' + m.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      let dupe = (m.mid && seen.get(m.mid)) || seen.get(t + '|' + m.year);
      const o = seen.get(t);
      if (!dupe && o && (!o.year || !m.year || o.year === m.year)) dupe = o;          // a different year = a remake: keep both
      if (dupe) {
        const keep = { year: dupe.year || m.year, art: dupe.art || m.art, score: dupe.score || m.score, mid: dupe.mid || m.mid, poster: dupe.poster || m.poster,
                       genres: dupe.genres.length ? dupe.genres : m.genres, added: Math.max(dupe.added, m.added) };
        if ((m.size || 0) > (dupe.size || 0)) Object.assign(dupe, m);
        Object.assign(dupe, keep);
        const keepYear = keep.year;
        if (m.mid) seen.set(m.mid, dupe); seen.set(t + '|' + keepYear, dupe);
        continue;
      }
      movies.push(m);
      if (m.mid) seen.set(m.mid, m); seen.set(t + '|' + m.year, m); if (!seen.has(t)) seen.set(t, m);
    }
    const shows = d.shows.map(withMeta), all = [...movies, ...shows];
    const genres = [...new Set(all.flatMap(x => x.genres))].sort();
    const found = all.filter(x => x.art || x.poster).length;
    return { root: d.root, ok: d.ok, movies, shows, genres, posters: { found, total: all.length, busy: queue.length + running },
      missing: all.filter(x => !x.art && !x.poster).map(x => ({ key: x.path || ('show:' + x.title), title: x.title, year: x.year || '', file: x.path ? path.basename(x.path) : x.title })),
      recent: all.slice().sort((a, b) => b.added - a.added).slice(0, 30),
      top: all.filter(x => x.score).sort((a, b) => b.score - a.score).slice(0, 30) };
  }

  const inside = p => { const root = path.resolve(settings().library); const f = path.resolve(String(p || '')); return f.toLowerCase().startsWith(root.toLowerCase() + path.sep.toLowerCase()); };

  function play(file) {
    if (!inside(file) || !fs.existsSync(file)) return { ok: false, msg: 'not in the library' };
    const mv = cache.data && cache.data.movies.find(x => x.path === file);
    const files = mv && mv.parts && mv.parts.length > 1 ? mv.parts.map(p => p.path).filter(f => fs.existsSync(f)) : [file];
    const vlc = settings().apps.vlc;
    const args = ['--fullscreen', '--sub-track=0', '--qt-continue=2', '--no-video-title-show', '--play-and-exit', ...files];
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

  function bigPicture() {
    if (process.platform !== 'win32') return W.open('steam://open/bigpicture');
    require('child_process').execFile('tasklist', ['/FI', 'IMAGENAME eq steam.exe', '/NH'], { windowsHide: true }, async (e, out) => {
      if (/steam\.exe/i.test(String(out))) return W.open('steam://open/bigpicture');
      const exe = (await W.regValue('HKCU\\Software\\Valve\\Steam', 'SteamExe')).replace(/\//g, '\\');
      if (!exe || !W.run(exe, ['-gamepadui'])) W.open('steam://open/bigpicture');      // -gamepadui = start in Big Picture
    });
  }
  function letterboxd(title, year) {
    const b = browser(), url = 'https://letterboxd.com/search/films/' + encodeURIComponent(String(title) + (year ? ' ' + year : '')) + '/';
    if (b) W.run(b, ['--new-window', url]); else W.open(url);
    bring('Letterboxd', false);
  }
  function open(what) {
    const A = settings().apps;
    switch (what) {
      case 'hub': return appWindow('http://127.0.0.1:7790/couch', 'couch-browser', ['--autoplay-policy=no-user-gesture-required']);   // sounds from the start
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
      case 'bigpicture': bigPicture(); bring('Big Picture', false); return true;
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
  function forget() { for (const k of Object.keys(meta)) if (!meta[k].poster || meta[k].src !== (settings().tmdbKey ? 'tmdb' : 'itunes')) delete meta[k]; tmdbGenres = null; cache.at = 0; }
  const keyOk = () => !Object.values(meta).some(m => m.error === 'key');
  return { scan, play, open, inside, browserApps, wallpaper, letterboxd, bigPicture, forget, keyOk };
}
module.exports = { createCouch, clean };
