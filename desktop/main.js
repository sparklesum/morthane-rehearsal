'use strict';
/* =====================================================================
   MORTHANE REHEARSAL – DESKTOP APP (Mac, Windows, Linux)
   The same Morthane screen as everywhere. Behind it runs the same small server as the
   Stream Deck plugin (songs from Google Drive, REAPER, voice, soundboard).
   If the Stream Deck plugin already runs that server on this computer, the app just uses it.
   ===================================================================== */
const { app, BrowserWindow, shell, Menu, dialog, ipcMain } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');

let PORT = 7780, URL_APP = 'http://127.0.0.1:7780/';
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');   // sound without a first click
app.commandLine.appendSwitch('disable-background-timer-throttling');            // the click keeps time when the window is behind others
app.setName('Morthane Rehearsal');

if (!app.requestSingleInstanceLock()) { app.quit(); }

// the plugin folder: inside the app (packaged) or next to it (running from the source)
function pluginDir() {
  const cands = [path.join(process.resourcesPath || '', 'plugin'), path.join(__dirname, 'build', 'plugin')];
  return cands.find(p => fs.existsSync(path.join(p, 'bin', 'plugin.js')));
}

// what answers on a port: 'new' (a current Morthane server, e.g. the Stream Deck plugin), 'old' (something else,
// e.g. an old plugin that isn't updated yet) or 'none'
const lastStatus = {};
function probe(port) {
  return new Promise(res => {
    const req = http.get({ host: '127.0.0.1', port, path: '/sync/status', timeout: 800 }, r => {
      let b = ''; r.on('data', d => { b += d; }); r.on('end', () => { try { const j = JSON.parse(b); lastStatus[port] = j; res(r.statusCode === 200 && j.server >= 2 ? 'new' : 'old'); } catch (e) { res('old'); } });
    });
    req.on('error', () => res('none')); req.on('timeout', () => { req.destroy(); res('old'); });
  });
}
const serverUp = async () => (await probe(PORT)) === 'new';

let own = false, loaded = false;                         // own: this app's server is the one running
async function startServer() {
  const there = await probe(7780);
  if (there === 'new') { PORT = 7780; URL_APP = 'http://127.0.0.1:7780/'; own = false; return 'plugin'; }   // the Stream Deck plugin serves everything
  if (there === 'old') PORT = 7790;                        // an old plugin holds 7780: run our own next to it
  URL_APP = 'http://127.0.0.1:' + PORT + '/';
  const dir = pluginDir();
  if (!dir) throw new Error('The Morthane files are missing from the app.');
  process.env.MORTHANE_APP_DIR = dir;
  process.env.MORTHANE_PORT = String(PORT);
  if (!loaded) { loaded = true; require(path.join(dir, 'bin', 'plugin.js')); }   // the same server the Stream Deck uses
  else process.emit('morthane-resume', PORT);
  own = true;
  for (let i = 0; i < 40; i++) { if (await serverUp()) return 'own'; await new Promise(r => setTimeout(r, 150)); }
  throw new Error('The Morthane server did not start (is port 7780 used by something else?).');
}

let win = null;
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    backgroundColor: '#050805', title: 'Morthane Rehearsal', show: false, autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: false, nodeIntegration: false, backgroundThrottling: false },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (!url.startsWith(URL_APP)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(URL_APP)) { e.preventDefault(); shell.openExternal(url); } });
  win.loadURL(URL_APP);
  if (process.env.MORTHANE_SHOT) setTimeout(async () => {                       // test hook: a picture of the window, then quit
    const img = await win.webContents.capturePage(); fs.writeFileSync(process.env.MORTHANE_SHOT, img.toPNG()); app.quit();
  }, +(process.env.MORTHANE_SHOT_AFTER || 9000));
  win.on('closed', () => { win = null; });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(async () => {
  // the drum module (TD-02 over USB) for Drum Hero: allow MIDI
  const { session } = require('electron');
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(true));   // only our own page runs in this window
  session.defaultSession.setPermissionCheckHandler(() => true);
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' }, { role: 'editMenu' },
      { label: 'View', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
      { role: 'windowMenu' },
    ]));
  } else Menu.setApplicationMenu(null);
  try { await startServer(); }
  catch (e) { dialog.showErrorBox('Morthane Rehearsal', String(e.message || e)); app.quit(); return; }
  createWindow();
  if (PORT !== 7780) setTimeout(oldPluginWarning, 1500);
  setInterval(followServer, 3000);
  setTimeout(checkPluginAge, 4000);
  // one-click update: look for a new version now and then
  const UPD = require('./updater');
  ipcMain.handle('update-status', () => UPD.status());
  // Drum Hero: pick song zips, the window starts in Downloads
  ipcMain.handle('pick-zips', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Add songs to Drum Hero', defaultPath: app.getPath('downloads'), buttonLabel: 'Add to Drum Hero',
      filters: [{ name: 'Song zips', extensions: ['zip'] }], properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('update-check', () => UPD.check());
  ipcMain.handle('update-install', () => { UPD.install(); return UPD.status(); });
  setTimeout(() => UPD.check(), 5000);
  setInterval(() => UPD.check(), 10 * 60 * 1000);                           // every 10 minutes
  app.on('browser-window-focus', () => { if (Date.now() - UPD.status().checked > 2 * 60 * 1000) UPD.check(); });   // and when you come back to the app
});
// One server for the app and the Stream Deck. The plugin took over (or was updated): load the page from it.
// The plugin went away (Stream Deck app closed): run our own again.
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function switchTo(port) { PORT = port; URL_APP = 'http://127.0.0.1:' + port + '/'; if (win) win.loadURL(URL_APP); }
process.on('morthane-yield', async () => {
  own = false; yieldedAt = Date.now();
  for (let i = 0; i < 20; i++) { if ((await probe(7780)) === 'new') break; await sleep(300); }
  switchTo(7780);
});
let following = false, noneSince = 0, yieldedAt = 0;
async function followServer() {
  if (following) return; following = true;
  try {
    const at7780 = await probe(7780);
    if (PORT !== 7780 && at7780 === 'new') {              // the old plugin was replaced by the new one: use it
      if (own) { try { await fetch('http://127.0.0.1:' + PORT + '/server/yield', { method: 'POST' }); } catch (e) {} own = false; }
      return switchTo(7780);
    }
    // nobody serves: take over, but only when it stays that way (the plugin restarting or taking over
    // leaves a gap of a second or two; grabbing it then makes the two fight over the connection)
    if (!own && at7780 === 'none') {
      if (!noneSince) noneSince = Date.now();
      if (Date.now() - noneSince < 12000 || Date.now() - yieldedAt < 30000) return;
      noneSince = 0; PORT = 7780; await startServer(); switchTo(PORT);
    } else noneSince = 0;
  } catch (e) {} finally { following = false; }
}
// The screen comes from the Stream Deck plugin when it runs. Is the plugin an older release than this app?
// Then new features don't show: say so, once, with a download button.
let ageWarned = false;
function checkPluginAge() {
  const mine = +(String(app.getVersion()).split('.')[2] || 0), st = lastStatus[7780];
  if (ageWarned || own || !st) return;
  if (st && !st.embedded && mine > 0 && (st.build || 0) < mine) {
    ageWarned = true;
    const r = dialog.showMessageBoxSync(win, {
      type: 'info', title: 'Update the Stream Deck plugin',
      message: 'Your Stream Deck plugin is older than this app',
      detail: 'Plugin: ' + (st.build ? 'version 2.0.' + st.build : 'an older version') + '. App: version ' + app.getVersion() + '.\n\nThe screen comes from the plugin while it runs, so new features only show once it is updated.\n\nClick "Download the plugin", double-click the downloaded file and click Install. Then quit and reopen this app.',
      buttons: ['Download the plugin', 'Later'], defaultId: 0, cancelId: 1,
    });
    if (r === 0) shell.openExternal('https://github.com/sparklesum/morthane-rehearsal/releases/latest/download/Morthane-Rehearsal.streamDeckPlugin');
  }
}
// an old Stream Deck plugin still runs: the deck can't reach this app until it is replaced
function oldPluginWarning() {
  const r = dialog.showMessageBoxSync(win, {
    type: 'warning', title: 'Stream Deck plugin is outdated',
    message: 'Your Stream Deck plugin is an old version',
    detail: 'The Stream Deck can\'t control this app until the plugin is updated, and pressing its keys may open a browser window.\n\n'
      + 'Fix: download the new plugin, then double-click the downloaded file "Morthane-Rehearsal.streamDeckPlugin" and click Install. After that, quit and reopen this app.',
    buttons: ['Download the new plugin', 'Later'], defaultId: 0, cancelId: 1,
  });
  if (r === 0) shell.openExternal('https://github.com/sparklesum/morthane-rehearsal/releases/latest/download/Morthane-Rehearsal.streamDeckPlugin');
}
app.on('activate', () => { if (!win && app.isReady()) createWindow(); });
app.on('window-all-closed', () => { app.quit(); });
