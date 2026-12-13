// Runs on a real Windows machine (GitHub's build server): start Neon Deck with the real helper for a few seconds.
'use strict';
const P = require('../com.sparklesum.neondeck.sdPlugin/bin/plugin.js');
const W = require('../com.sparklesum.neondeck.sdPlugin/bin/win.js');
const seen = {};
for (const t of ['helper', 'audio', 'devices', 'screens', 'fg', 'bright', 'dark', 'err', 'media', 'pad']) W.ev.on(t, m => { seen[t] = (seen[t] || 0) + 1; if (t === 'err' || t === 'helper') console.log(t, JSON.stringify(m)); });
for (let i = 0; i < 8; i++) P.handle({ event: 'willAppear', context: 'k' + i, payload: { controller: 'Keypad', coordinates: { row: Math.floor(i / 4), column: i % 4 } } });
for (let i = 0; i < 4; i++) P.handle({ event: 'willAppear', context: 'd' + i, payload: { controller: 'Encoder', coordinates: { row: 0, column: i } } });
setTimeout(() => {
  for (const p of ['home', 'audio', 'gaming', 'steam', 'printer', 'media', 'system']) { P.X.page = p; P.draw(); }
  console.log('events seen:', JSON.stringify(seen));
  console.log('screens:', JSON.stringify(P.X.screens), 'fg:', JSON.stringify(P.X.fg).slice(0, 200));
  const ok = P.X.helper.ok && seen.fg > 3 && seen.screens >= 1 && (seen.audio > 3 || seen.err);   // a build server has no sound card: errors there are printed, not fatal
  console.log(ok ? 'SMOKE TEST OK' : 'SMOKE TEST FAILED');
  process.exit(ok ? 0 : 1);
}, 25000);
