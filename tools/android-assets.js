// Puts together android/assets from the shared sources: the app, the deck logic, the fun sounds.
// node tools/android-assets.js
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), PL = path.join(ROOT, 'plugin', 'com.morthane.rehearsal.sdPlugin');
const OUT = path.join(ROOT, 'android', 'assets');
fs.rmSync(OUT, { recursive: true, force: true });
const copyDir = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a, { withFileTypes: true })) { const s = path.join(a, e.name), d = path.join(b, e.name); if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d); } };
copyDir(path.join(ROOT, 'app'), path.join(OUT, 'app'));
copyDir(path.join(PL, 'fun'), path.join(OUT, 'fun'));
copyDir(path.join(ROOT, 'android', 'kit'), path.join(OUT, 'kit'));          // the drum sound engine's kits (DrumEngine.java)
fs.mkdirSync(path.join(OUT, 'android'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'android', 'shim.js'), path.join(OUT, 'android', 'shim.js'));
fs.copyFileSync(path.join(ROOT, 'android', 'phone.css'), path.join(OUT, 'android', 'phone.css'));
// the Stream Deck plugin's own logic, for the deck on the phone's USB
const wrap = f => '(function(){var module={exports:{}};\n' + fs.readFileSync(path.join(PL, 'bin', f), 'utf8') + '\nreturn module.exports;})()';
const cfg = JSON.parse(fs.readFileSync(path.join(PL, 'config.json'), 'utf8'));
fs.writeFileSync(path.join(OUT, 'android', 'deck-lib.js'),
  "/* The Stream Deck plugin's own logic (render.js, core.js, fun.js), bundled for Android */\n(function(){\n" +
  'var R=' + wrap('render.js') + ';\nvar C=' + wrap('core.js') + ';\nvar F=' + wrap('fun.js') + ';\n' +
  'window.__MORTHANE_LIB={R:R,createCore:C.createCore,createFun:F.createFun,CFG:' + JSON.stringify(cfg) + '};\n})();\n');
console.log('android/assets ready');
