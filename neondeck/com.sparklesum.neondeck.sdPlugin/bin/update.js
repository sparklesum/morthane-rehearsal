/* =====================================================================
   NEON DECK – UPDATES
   Looks on GitHub for a newer Neon Deck (releases tagged "neondeck-v…").
   One press on UPDATE downloads the new plugin file and opens it:
   the Stream Deck app installs it over this one (your settings stay,
   they live in %APPDATA%\NeonDeck, not in the plugin folder).
   ===================================================================== */
'use strict';
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = 'sparklesum/morthane-rehearsal';
const ASSET = 'Neon-Deck.streamDeckPlugin';

function get(url, json) {
  return new Promise((res, rej) => {
    https.get(url, { headers: { 'User-Agent': 'NeonDeck', Accept: json ? 'application/vnd.github+json' : 'application/octet-stream' }, timeout: 15000 }, r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { r.resume(); return get(r.headers.location, json).then(res, rej); }
      if (r.statusCode !== 200) { r.resume(); return rej(new Error('HTTP ' + r.statusCode)); }
      const c = []; r.on('data', d => c.push(d)); r.on('end', () => res(Buffer.concat(c)));
    }).on('error', rej).on('timeout', function () { this.destroy(new Error('timeout')); });
  });
}
const num = v => String(v).replace(/^neondeck-v/, '').split('.').map(Number);
function newer(a, b) { const x = num(a), y = num(b); for (let i = 0; i < 4; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }

function createUpdater(current, open) {
  const st = { current, latest: null, url: null, available: false, busy: false, error: '' };
  async function check() {
    try {
      const list = JSON.parse(String(await get('https://api.github.com/repos/' + REPO + '/releases?per_page=30', true)));
      const rel = list.filter(r => /^neondeck-v/.test(r.tag_name) && !r.draft).sort((a, b) => (newer(a.tag_name, b.tag_name) ? -1 : 1))[0];
      if (!rel) return st;
      const asset = (rel.assets || []).find(a => a.name === ASSET);
      st.latest = rel.tag_name.replace(/^neondeck-v/, ''); st.url = asset && asset.browser_download_url;
      st.available = !!st.url && newer(st.latest, current); st.error = '';
    } catch (e) { st.error = e.message; }
    return st;
  }
  async function install() {
    if (!st.url || st.busy) return st;
    st.busy = true;
    try {
      const file = path.join(os.tmpdir(), 'Neon-Deck-' + st.latest + '.streamDeckPlugin');
      fs.writeFileSync(file, await get(st.url));
      open(file);                                           // the Stream Deck app takes it from here
    } catch (e) { st.error = e.message; }
    st.busy = false;
    return st;
  }
  check(); setInterval(check, 6 * 3600 * 1000);
  return { st, check, install };
}
module.exports = { createUpdater, newer };
