// Start Neon Deck on a pretend PC, open the couch hub in a headless browser, drive it with arrow keys, screenshot.
process.env.HOME = '/tmp/neontest';
const P = require('../com.sparklesum.neondeck.sdPlugin/bin/plugin.js');
const W = require('../com.sparklesum.neondeck.sdPlugin/bin/win.js');
P.S.library = '/tmp/lib'; P.S.printer = {};
const opened = []; W.ev.on('opened', u => opened.push(u));
const { spawn } = require('child_process');
setTimeout(() => {
  spawn('python3', [__dirname + '/hub_shot.py'], { stdio: 'inherit' }).on('exit', () => {
    console.log('opened:', JSON.stringify(opened));
    const sent = []; W.ev.on('sent', c => sent.push(c));
    P.X.pad = { on: true }; W.ev.emit('fg', { t: 'fg', pid: 5, exe: 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe', title: 'Dune - VLC media player', full: true }); P.draw();
    W.ev.emit('fg', { t: 'fg', pid: 6, exe: 'C:\\x\\brave.exe', title: 'Neon Couch', full: true }); P.draw();
    console.log('pad modes sent:', sent.filter(c => c.startsWith('padmode')).join(', '));
    process.exit();
  });
}, 1500);
