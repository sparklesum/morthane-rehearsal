// Neon Couch taskbar + games brought forward
process.env.HOME = '/tmp/neontest';
const P = require('../com.sparklesum.neondeck.sdPlugin/bin/plugin.js');
const W = require('../com.sparklesum.neondeck.sdPlugin/bin/win.js');
const sent = []; W.ev.on('sent', c => sent.push(c));
P.S.layouts = { desk: ['Odyssey G5', 'DELL S2721'], couch: ['LG TV SSCR2'], shared: null };
W.fake.on = ['LG TV SSCR2']; W.send('screens');
setTimeout(() => {
  W.fake.windows.push({ h: '2001', pid: 77, exe: 'D:\\SteamLibrary\\steamapps\\common\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe', title: 'Cyberpunk 2077 (C) 2020 by CD Projekt RED', min: false });
}, 3000);
setTimeout(() => {
  console.log('game pulled forward:', sent.includes('focushwnd 2001'));
  require('child_process').spawn('python3', [__dirname + '/dock_shot.py'], { stdio: 'inherit' }).on('exit', () => { console.log('switch sent:', sent.some(c => c.startsWith('focushwnd 1001')), '| close sent:', sent.some(c => c.startsWith('closehwnd'))); process.exit(); });
}, 6500);
