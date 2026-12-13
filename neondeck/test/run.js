// Test Neon Deck on a pretend PC: render every page to a PNG contact sheet and try the main actions.
'use strict';
process.env.HOME = '/tmp/neontest';
require('fs').mkdirSync('/tmp/neontest', { recursive: true });
const fs = require('fs'), path = require('path'), http = require('http'), { execFileSync } = require('child_process');
const P = require('../com.sparklesum.neondeck.sdPlugin/bin/plugin.js');
const R = require('../com.sparklesum.neondeck.sdPlugin/bin/render.js');
const W = require('../com.sparklesum.neondeck.sdPlugin/bin/win.js');
const sent = []; W.ev.on('sent', c => sent.push(c));
const opened = []; W.ev.on('opened', u => opened.push(u));
const api = (what, body) => new Promise(res => {
  const req = http.request({ host: '127.0.0.1', port: 7790, path: '/api/' + what, method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Host: '127.0.0.1:7790' } }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res(JSON.parse(d))); });
  if (body) req.write(JSON.stringify(body)); req.end();
});
const wait = ms => new Promise(r => setTimeout(r, ms));
const sheet = [];
function snap(title) {
  const pg = P.pages();
  const keys = pg.keys.map(k => R.key(k.draw()));
  const dials = pg.dials.map(d => R.strip(d.draw()));
  sheet.push({ title, keys, dials });
}
function check(cond, what) { console.log((cond ? 'OK   ' : 'FAIL ') + what); if (!cond) process.exitCode = 1; }

(async () => {
  // fake Stream Deck contexts
  for (let i = 0; i < 8; i++) P.handle({ event: 'willAppear', context: 'k' + i, payload: { controller: 'Keypad', coordinates: { row: Math.floor(i / 4), column: i % 4 } } });
  for (let i = 0; i < 4; i++) P.handle({ event: 'willAppear', context: 'd' + i, payload: { controller: 'Encoder', coordinates: { row: 0, column: i } } });
  await wait(1500);
  check(P.S.roles.headphones === 'hp' && P.S.roles.tv === 'tv' && P.S.roles.soundbar === 'sb', 'sound roles guessed: ' + JSON.stringify(P.S.roles));
  snap('HOME (desk, nothing set up)');

  // teach desk + couch
  let r = await api('savelayout', { which: 'desk' });
  check(r.ok, 'save desk layout');
  W.fake.on = ['LG TV SSCR2'];
  r = await api('savelayout', { which: 'couch' });
  check(r.ok && r.on[0] === 'LG TV SSCR2', 'save couch layout');
  W.fake.on = ['Odyssey G5', 'DELL S2721']; W.send('screens');
  await wait(300);
  // SCREENS key -> screens page -> COUCH
  P.handle({ event: 'keyDown', context: 'k0' }); P.handle({ event: 'keyUp', context: 'k0' });
  check(P.X.page === 'screens', 'SCREENS opens the screens page');
  P.handle({ event: 'keyDown', context: 'k2' }); P.handle({ event: 'keyUp', context: 'k2' });
  await wait(2500);
  check(sent.includes('loadlayout ' + path.join(W.DATA, 'couch.layout')), 'couch: loads the TV layout');
  check(sent.includes('setdev tv'), 'couch: sound to the TV');
  check(sent.includes('padmode 1'), 'couch: controller mouse on');
  snap('SCREENS (couch mode)');
  P.X.page = 'home';
  // shared: monitors + TV
  W.fake.on = ['Odyssey G5', 'DELL S2721', 'LG TV SSCR2'];
  let r2 = await api('savelayout', { which: 'shared' });
  check(r2.ok, 'save shared layout');
  W.ev.emit('combo', { name: 'shared' });
  await wait(2200);
  check(W.fake.on.length === 3 && P.X.screens.on.length === 3, 'shared combo: monitors + TV');
  // controller combo back to desk
  W.ev.emit('combo', { name: 'desk' });
  await wait(1500);
  check(W.fake.on.length === 2, 'desk combo: monitors back');
  check(sent.lastIndexOf('setdev hp') > -1, 'desk: sound back to headphones');
  check(sent.includes('padmode 0'), 'desk: controller mouse off');

  // dials on home
  P.handle({ event: 'dialRotate', context: 'd0', payload: { ticks: 3 } });
  check(sent.includes('mvol 0.480'), 'dial 1 turns the volume');
  P.handle({ event: 'dialRotate', context: 'd1', payload: { ticks: -2 } });
  check(sent.some(c => c.startsWith('avol discord.exe')), 'dial 2 turns Discord');
  P.handle({ event: 'touchTap', context: 'd1' });
  check(P.S.slots[0] && P.S.slots[0] !== 'discord.exe', 'tap switches dial 2 to another app: ' + P.S.slots[0]);

  for (const [page, keyIndex] of [['audio', 1], ['gaming', 2], ['steam', 3], ['printer', 4], ['media', 5], ['system', 6]]) {
    P.handle({ event: 'keyDown', context: 'k' + keyIndex }); P.handle({ event: 'keyUp', context: 'k' + keyIndex });
    check(P.X.page === page, 'opens ' + page);
    await wait(1200);
    snap(page.toUpperCase());
    P.handle({ event: 'keyDown', context: 'k7' }); P.handle({ event: 'keyUp', context: 'k7' });
    check(P.X.page === 'home', 'back from ' + page);
  }
  // audio page: output picker
  P.X.page = 'audio';
  P.handle({ event: 'dialRotate', context: 'd2', payload: { ticks: 1 } });
  P.handle({ event: 'dialDown', context: 'd2' });
  check(sent.some(c => c === 'setdev sb' || c === 'setdev tv'), 'output dial switches device');
  // system: sleep needs a hold
  P.X.page = 'system'; P.draw();
  const before = sent.length;
  P.handle({ event: 'keyDown', context: 'k6' }); P.handle({ event: 'keyUp', context: 'k6' });
  check(!sent.slice(before).includes('sleep'), 'sleep: a short press does nothing');
  P.handle({ event: 'keyDown', context: 'k6' }); await wait(1100); P.handle({ event: 'keyUp', context: 'k6' });
  check(sent.slice(before).includes('sleep'), 'sleep: holding 1 s works');
  // a game starts -> gaming page by itself
  P.X.page = 'media';
  W.ev.emit('fg', { t: 'fg', pid: 77, exe: 'D:\\SteamLibrary\\steamapps\\common\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe', title: 'Cyberpunk 2077', full: true });
  await wait(3300); W.ev.emit('fg', { t: 'fg', pid: 77, exe: 'D:\\SteamLibrary\\steamapps\\common\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe', title: 'Cyberpunk 2077', full: true });
  check(P.X.page === 'gaming' && P.X.game && P.X.game.name === 'Cyberpunk 2077', 'game in front -> gaming page (' + (P.X.game || {}).name + ')');
  W.fake.apps.push({ exe: 'cyberpunk2077.exe', name: 'Cyberpunk 2077', v: 0.9, m: false });
  await wait(1200);
  snap('GAMING (in a game)');
  W.ev.emit('fg', { t: 'fg', pid: 1, exe: 'C:\\Windows\\explorer.exe', title: '', full: false });
  await wait(5300); W.ev.emit('fg', { t: 'fg', pid: 1, exe: 'C:\\Windows\\explorer.exe', title: '', full: false });
  check(P.X.page === 'media', 'game closed -> back to the page you were on');
  // labels
  await api('labels', { audio: 'GELUID' });
  P.X.page = 'home'; check(P.pages().keys[1].draw().label === 'GELUID', 'own key text works');
  const st = await api('state');
  check(st.version === '1.12.0' && st.layouts.couch, 'setup page state');

  // contact sheet
  const W1 = 4 * 150 + 10, rowH = 2 * 150 + 110 + 40;
  let svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + (W1 * 2) + '" height="' + (Math.ceil(sheet.length / 2) * rowH + 10) + '"><rect width="100%" height="100%" fill="#111"/>';
  sheet.forEach((s, n) => {
    const ox = (n % 2) * W1 + 10, oy = Math.floor(n / 2) * rowH + 10;
    svg += '<text x="' + ox + '" y="' + (oy + 22) + '" fill="#fff" font-size="20" font-family="sans-serif">' + s.title + '</text>';
    s.keys.forEach((k, i) => { svg += '<g transform="translate(' + (ox + (i % 4) * 150) + ' ' + (oy + 32 + Math.floor(i / 4) * 150) + ')">' + k.replace(/^<svg[^>]*>|<\/svg>$/g, '').replace(/id="g"/g, 'id="g' + n + i + '"').replace(/url\(#g\)/g, 'url(#g' + n + i + ')') + '</g>'; });
    s.dials.forEach((d, i) => { svg += '<g transform="translate(' + (ox + i * 150) + ' ' + (oy + 340) + ') scale(0.74)">' + d.replace(/^<svg[^>]*>|<\/svg>$/g, '') + '</g>'; });
  });
  svg += '</svg>';
  fs.writeFileSync('/tmp/sheet.svg', svg);
  execFileSync('rsvg-convert', ['-o', '/tmp/sheet.png', '/tmp/sheet.svg']);
  console.log('sheet: /tmp/sheet.png');
  process.exit();
})();
