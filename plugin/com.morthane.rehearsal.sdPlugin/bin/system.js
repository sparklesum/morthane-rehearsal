/* =====================================================================
   TALKING TO THE COMPUTER (rehearsal) — Mac, and Windows for the band's PCs
   On Windows the same jobs go through PowerShell: the Windows voices
   (System.Speech), Windows Media for sounds, Edge (or Chrome) as the app window.
   - Mac check: battery and processor.
   - The robot voice: turns every word the cues need into a small sound
     file with the Mac's own voice ("say"), once, into the Voice folder.
   - Opening the Mac app window.
   - Keeping the Mac awake while the plugin runs on the charger.
   ===================================================================== */
'use strict';
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = process.platform === 'win32', MAC = process.platform === 'darwin';
// PowerShell, hidden, for the Windows jobs
function ps(script, opts = {}) {
  return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', script], { stdio: opts.out ? ['ignore', 'pipe', 'ignore'] : 'ignore', windowsHide: true });
}
const psq = s => "'" + String(s).replace(/'/g, "''") + "'";            // a PowerShell string
const stats = { battery: null, charging: null, cpu: 0 };
let lastCpu = null, lastBatt = 0;
function readStats() {
  if (WIN) {
    const c = os.cpus().reduce((a, x) => { const t = x.times; a.idle += t.idle; a.all += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, all: 0 });
    if (lastCpu) { const di = c.idle - lastCpu.idle, da = c.all - lastCpu.all; stats.cpu = da > 0 ? Math.round(100 * (1 - di / da)) : 0; } lastCpu = c;
    if (Date.now() - lastBatt < 60000) return; lastBatt = Date.now();
    const p = ps('$b = Get-CimInstance Win32_Battery | Select-Object -First 1; if ($b) { "$($b.EstimatedChargeRemaining)|$($b.BatteryStatus)" }', { out: true });
    let o = ''; p.stdout.on('data', d => o += d); p.on('close', () => { const m = o.trim().split('|'); if (m[0]) { stats.battery = Number(m[0]); stats.charging = m[1] === '2' || m[1] === '6'; } });
    p.on('error', () => {}); return;
  }
  stats.cpu = Math.min(100, Math.round(os.loadavg()[0] / os.cpus().length * 100));
  if (!MAC) return;
  execFile('pmset', ['-g', 'batt'], (err, out) => {
    if (err) return;
    const m = String(out).match(/(\d+)%/); stats.battery = m ? Number(m[1]) : null; stats.charging = /AC Power/.test(out);
  });
}

/* ---------- Robot voice ---------- */
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
let voiceName = null;
function resetVoice() { voiceName = null; }
function pickVoice(wanted, done) {
  if (voiceName !== null) return done(voiceName);
  if (WIN) return listVoices(list => { const have = list.map(v => v.name.toLowerCase()); voiceName = (wanted || []).find(v => have.includes(String(v).toLowerCase())) || ''; done(voiceName); });
  execFile('say', ['-v', '?'], (err, out) => {
    const have = String(out || '').split('\n').map(l => l.split(/\s{2,}/)[0].trim().toLowerCase());
    voiceName = (wanted || []).find(v => have.includes(v.toLowerCase())) || '';   // '' = the Mac's normal voice
    done(voiceName);
  });
}
// Makes the clips, one after another. phrases: ['Fake World', 'Chorus 1', 'one', …]
// redo = make them all again (a new cue voice): each new clip replaces the old one only when it's finished.
let busy = Promise.resolve(), working = 0, progress = { done: 0, total: 0 };
function makeVoice(phrases, dir, wanted, redo) {
  if (WIN) return makeVoiceWin(phrases, dir, wanted, redo);
  if (!MAC) return busy;
  fs.mkdirSync(dir, { recursive: true });
  working++;
  busy = busy.then(() => new Promise(res => pickVoice(wanted, res))).then(async voice => {
    const list = [...new Set(phrases)]; progress = { done: 0, total: list.length };
    for (const text of list) {
      const out = path.join(dir, slug(text) + '.wav'); progress.done++;
      if (fs.existsSync(out) && !redo) continue;
      const aiff = path.join(os.tmpdir(), 'morthane-' + slug(text) + '.aiff'), tmp = out + '.new.wav';
      const words = text.replace(/\b(\d+)\b/g, ' $1');                   // "CHORUS 2" -> spoken as "chorus 2"
      await run('say', (voice ? ['-v', voice] : []).concat(['-r', '190', '-o', aiff, words.toLowerCase()]));
      await run('afconvert', ['-f', 'WAVE', '-d', 'LEI16@44100', aiff, tmp]);
      try { if (fs.existsSync(tmp)) fs.renameSync(tmp, out); fs.unlinkSync(aiff); } catch (e) {}
    }
  }).catch(() => {}).finally(() => { working--; });
  return busy;
}
// Windows: one PowerShell run makes all the missing clips with a Windows voice (System.Speech)
function makeVoiceWin(phrases, dir, wanted, redo) {
  fs.mkdirSync(dir, { recursive: true }); working++;
  busy = busy.then(() => new Promise(res => pickVoice(wanted, res))).then(voice => new Promise(res => {
    const list = [...new Set(phrases)].map(t => ({ t: String(t).replace(/\b(\d+)\b/g, ' $1').toLowerCase(), f: path.join(dir, slug(t) + '.wav') })).filter(x => redo || !fs.existsSync(x.f));
    progress = { done: 0, total: list.length };
    if (!list.length) return res();
    const job = path.join(os.tmpdir(), 'morthane-voice-' + process.pid + '.json'); fs.writeFileSync(job, JSON.stringify(list));
    const p = ps('Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ' + (voice ? 'try { $s.SelectVoice(' + psq(voice) + ') } catch {}; ' : '')
      + '$s.Rate = 1; $fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(44100, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono); '
      + 'foreach ($x in (Get-Content -Raw ' + psq(job) + ' | ConvertFrom-Json)) { $tmp = $x.f + ".new.wav"; $s.SetOutputToWaveFile($tmp, $fmt); $s.Speak($x.t); $s.SetOutputToNull(); Move-Item -Force $tmp $x.f; Write-Output "done" }', { out: true });
    p.stdout.on('data', d => { progress.done += (String(d).match(/done/g) || []).length; });
    p.on('close', () => { try { fs.unlinkSync(job); } catch (e) {} res(); }); p.on('error', () => res());
  })).catch(() => {}).finally(() => { working--; });
  return busy;
}
const voiceBusy = () => working > 0;
const voiceProgress = () => progress;
function run(cmd, args) { return new Promise(res => execFile(cmd, args, () => res())); }

/* ---------- The Mac app window ---------- */
// Google Chrome in "app" mode (its own window, sound allowed without a click); otherwise the normal browser.
const CHROME = '/Applications/Google Chrome.app';
function findWin(paths) { return paths.find(p => p && fs.existsSync(p)); }
function openApp(url, alreadyOpen) {
  if (WIN) {
    const L = process.env.LOCALAPPDATA || '', P = process.env.ProgramFiles || 'C:\\Program Files', P86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const app = findWin([path.join(L, 'Programs', 'Morthane Rehearsal', 'Morthane Rehearsal.exe'), path.join(L, 'Programs', 'morthane-rehearsal', 'Morthane Rehearsal.exe'), path.join(P, 'Morthane Rehearsal', 'Morthane Rehearsal.exe')]);
    if (app) { spawn(app, [], { detached: true, stdio: 'ignore' }).unref(); return; }   // the Morthane desktop app
    const browser = findWin([path.join(P86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), path.join(P, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(P, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(P86, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(L, 'Google', 'Chrome', 'Application', 'chrome.exe')]);
    if (browser) spawn(browser, ['--app=' + url, '--user-data-dir=' + path.join(L, 'Morthane Rehearsal', 'window'), '--autoplay-policy=no-user-gesture-required', '--window-size=1440,900', '--no-first-run'], { detached: true, stdio: 'ignore' }).unref();
    else if (!alreadyOpen) spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return;
  }
  if (!MAC) return;
  const own = ['/Applications/Morthane Rehearsal.app', path.join(os.homedir(), 'Applications', 'Morthane Rehearsal.app')].find(p => fs.existsSync(p));
  if (own) { execFile('open', [own], () => {}); return; }        // the Morthane app (also brings it to the front)
  if (fs.existsSync(CHROME)) {
    const dataDir = path.join(os.homedir(), 'Library', 'Application Support', 'Morthane Rehearsal', 'window');
    execFile('open', ['-na', CHROME, '--args', '--app=' + url, '--user-data-dir=' + dataDir, '--autoplay-policy=no-user-gesture-required', '--window-size=1440,900'], () => {});
  } else if (!alreadyOpen) execFile('open', [url], () => {});
}

/* ---------- Keep the Mac awake only while you rehearse ----------
   Each call keeps it awake for 'minutes' more (playing, or a key or dial used). Nothing happening for that
   long: the Mac may sleep again as normal. */
let awake = null, awakeUntil = 0;
function stayAwake(on, minutes = 20) {
  if ((!MAC && !WIN) || !on) return;
  const until = Date.now() + minutes * 60000;
  if (awake && until - awakeUntil < 60000) return;            // still covered (refresh at most once a minute)
  if (awake) { try { awake.kill(); } catch (e) {} }
  awakeUntil = until;
  awake = WIN ? ps('$t = Add-Type -MemberDefinition \'[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);\' -Name P -Namespace W -PassThru; $t::SetThreadExecutionState([uint32]"0x80000003") | Out-Null; Start-Sleep -Seconds ' + minutes * 60)
    : spawn('caffeinate', ['-i', '-d', '-t', String(minutes * 60), '-w', String(process.pid)], { stdio: 'ignore' });
  awake.on('error', () => { awake = null; }); awake.on('exit', () => { awake = null; awakeUntil = 0; });
}
function stopAll() { if (awake) { awake.kill(); awake = null; } stopSounds(); }

/* ---------- Fun page: sounds and the robot saying things ---------- */
let sayProc = null;
function say(text, v) {
  if ((!MAC && !WIN) || !text) return;
  if (sayProc) { try { sayProc.kill(); } catch (e) {} }              // never two voices at once
  if (WIN) {
    const rate = Math.max(-10, Math.min(10, Math.round((((v && v.rate) || 190) - 190) / 20)));
    sayProc = ps('Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ' + (v && v.name ? 'try { $s.SelectVoice(' + psq(v.name) + ') } catch {}; ' : '') + '$s.Rate = ' + rate + '; $s.Speak(' + psq(String(text).slice(0, 300)) + ')');
    sayProc.on('error', () => {}); return;
  }
  const args = [];
  if (v && v.name) args.push('-v', v.name);
  args.push('-r', String((v && v.rate) || 190), (v && v.pitch ? '[[pbas ' + v.pitch + ']] ' : '') + String(text).slice(0, 300));
  sayProc = spawn('say', args, { stdio: 'ignore' }); sayProc.on('error', () => {});
}
const playing = new Set();
function playFile(file) {
  if ((!MAC && !WIN) || !fs.existsSync(file)) return;
  const p = WIN ? ps('Add-Type -AssemblyName PresentationCore; $p = New-Object System.Windows.Media.MediaPlayer; $p.Open([uri]' + psq(path.resolve(file)) + '); $n = 0; while (-not $p.NaturalDuration.HasTimeSpan -and $n -lt 60) { Start-Sleep -Milliseconds 50; $n++ }; $p.Play(); $d = 3; if ($p.NaturalDuration.HasTimeSpan) { $d = $p.NaturalDuration.TimeSpan.TotalSeconds }; Start-Sleep -Milliseconds ([int]($d * 1000) + 300)')
    : spawn('afplay', [file], { stdio: 'ignore' });
  playing.add(p);
  p.on('error', () => playing.delete(p)); p.on('exit', () => playing.delete(p));
}
function stopSounds() { for (const p of playing) { try { p.kill(); } catch (e) {} } playing.clear(); if (sayProc) { try { sayProc.kill(); } catch (e) {} sayProc = null; } }
let winVoices = null;
function listVoices(done) {
  if (WIN) {
    if (winVoices) return done(winVoices);
    const p = ps('Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + "|" + $_.VoiceInfo.Culture.Name }', { out: true });
    let o = ''; p.stdout.on('data', d => o += d); p.on('error', () => done([]));
    p.on('close', () => { winVoices = o.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => { const [name, lang] = l.split('|'); return { name, lang: (lang || 'en-US').replace('-', '_') }; }); done(winVoices); });
    return;
  }
  if (!MAC) return done([]);
  execFile('say', ['-v', '?'], (err, out) => done(String(out || '').split('\n').map(l => { const m = l.match(/^(.+?)\s{2,}([a-z]{2}[_-][A-Z0-9]+)/); return m ? { name: m[1].trim(), lang: m[2] } : null; }).filter(Boolean)));
}

module.exports = { stats, readStats, makeVoice, voiceBusy, voiceProgress, openApp, stayAwake, stopAll, stopSounds, slug, resetVoice, say, playFile, listVoices };
