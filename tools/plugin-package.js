// Puts the Stream Deck plugin together (plugin + app + REAPER scripts) in dist/com.morthane.rehearsal.sdPlugin
// and zips it as Morthane-Rehearsal.streamDeckPlugin (double-click to install, Mac and Windows).
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), DIST = path.join(ROOT, 'dist'), OUT = path.join(DIST, 'com.morthane.rehearsal.sdPlugin');
const copyDir = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a, { withFileTypes: true })) { const s = path.join(a, e.name), d = path.join(b, e.name); if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d); } };
fs.rmSync(OUT, { recursive: true, force: true });
copyDir(path.join(ROOT, 'plugin', 'com.morthane.rehearsal.sdPlugin'), OUT);
copyDir(path.join(ROOT, 'app'), path.join(OUT, 'app'));
copyDir(path.join(ROOT, 'reaper'), path.join(OUT, 'reaper'));
const zip = path.join(DIST, 'Morthane-Rehearsal.streamDeckPlugin'); fs.rmSync(zip, { force: true });
execFileSync('zip', ['-q', '-r', '-X', zip, 'com.morthane.rehearsal.sdPlugin'], { cwd: DIST });
console.log(zip);
