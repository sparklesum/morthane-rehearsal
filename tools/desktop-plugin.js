// Puts the server (the Stream Deck plugin folder) + the app + the REAPER scripts in desktop/build/plugin for the desktop app.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'desktop', 'build', 'plugin');
const copyDir = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a, { withFileTypes: true })) { const s = path.join(a, e.name), d = path.join(b, e.name); if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d); } };
fs.rmSync(OUT, { recursive: true, force: true });
copyDir(path.join(ROOT, 'plugin', 'com.morthane.rehearsal.sdPlugin'), OUT);
copyDir(path.join(ROOT, 'app'), path.join(OUT, 'app'));
copyDir(path.join(ROOT, 'reaper'), path.join(OUT, 'reaper'));
// the build number (GitHub's run number): the app and the Stream Deck plugin compare it, so an old plugin gets noticed
fs.writeFileSync(path.join(OUT, 'build.json'), JSON.stringify({ build: +(process.env.GITHUB_RUN_NUMBER || 0) }));
console.log('desktop/build/plugin ready');
