# MORTHANE // REHEARSAL

The band's rehearsal player. **REAPER is where the songs are made; every app plays what REAPER saved last.**

```
REAPER (a computer with Google Drive)                      Google Drive: "Morthane Rehearsal"
  save the setlist project  ──► auto sync ──►   For the apps (latest songs)/latest.json          songs, parts, levels, lyrics
                                                For the apps (latest songs)/Morthane-Latest.zip  the audio (only when audio changed)
                                                For the apps (latest songs)/Morthane-Backup.zip  the audio before that
                                                REAPER project/Morthane Setlist/…                the REAPER project itself
                                                Morthane text.json                               lyrics, cue words, notes
                                                          │
            every app looks there on start, every 10 minutes, and with the SONGS badge
                                                          ▼
          Mac · Windows · Linux (desktop app)      Android (APK)      Stream Deck + (Mac/Windows plugin)
```

## Download

Always the newest version:

| | |
|---|---|
| Mac | [Morthane-Rehearsal-Mac.dmg](https://github.com/sparklesum/morthane-rehearsal/releases/latest/download/Morthane-Rehearsal-Mac.dmg) |
| Windows | [Morthane-Rehearsal-Windows.exe](https://github.com/sparklesum/morthane-rehearsal/releases/latest/download/Morthane-Rehearsal-Windows.exe) |
| Linux | [Morthane-Rehearsal-Linux.AppImage](https://github.com/sparklesum/morthane-rehearsal/releases/latest/download/Morthane-Rehearsal-Linux.AppImage) |
| Android | [Morthane-Rehearsal-Android.apk](https://github.com/sparklesum/morthane-rehearsal/releases/latest/download/Morthane-Rehearsal-Android.apk) |
| Stream Deck + | [Morthane-Rehearsal.streamDeckPlugin](https://github.com/sparklesum/morthane-rehearsal/releases/latest/download/Morthane-Rehearsal.streamDeckPlugin) (double-click to install) |

First start, once per computer: macOS says it can't check the app → System Settings › Privacy & Security › **Open Anyway**.
Windows says "Windows protected your PC" → **More info › Run anyway**. Android: allow installing from this source.

## Working on the songs (REAPER)

1. Install **Google Drive for desktop** and make sure the **Morthane Rehearsal** folder is on your computer.
2. In the Morthane app click **OPEN IN REAPER**. The first time this also puts the Morthane scripts and theme in REAPER
   and switches the auto sync on (it starts with REAPER from then on).
3. Change things, **save** (Cmd/Ctrl+S). The auto sync sends it to Drive; everyone's app picks it up.
   - regions = songs (`Song` or `Song (WIP)`), markers inside a region = parts, tracks = layers
   - one item per track per song (glue pieces with Cmd/Ctrl+G), item × take × track volume = level, mute = layer starts off
   - lyrics, cue words, notes: edit them in the app on a computer with Google Drive, or in `Morthane text.json`
4. One person edits the REAPER project at a time (otherwise Drive makes a "conflict" copy).
5. Something went wrong? In the app: menu › **Load the backup version**. Drive also keeps old versions of every file.

REAPER's web remote (for the ENGINE: REAPER button and the Stream Deck in REAPER): REAPER › Settings ›
Control/OSC/web › Add › Web browser interface › port 8080.

## In this repository

| folder | what |
|---|---|
| `app/` | the Morthane screen (one HTML file), used by every version |
| `plugin/com.morthane.rehearsal.sdPlugin/` | the Stream Deck plugin; its `bin/plugin.js` is also the server inside the desktop app (songs from Drive: `bin/drivesync.js`, REAPER: `bin/reaper.js`, `bin/reaperhost.js`) |
| `reaper/` | the REAPER scripts (auto sync, sync now), the Morthane theme, the lyrics file as it started |
| `desktop/` | the desktop app (Electron) for Mac, Windows, Linux |
| `android/` | the Android app (no Gradle: `android/build.sh`), songs from Drive in `DriveSync.java` |
| `tools/` | packaging helpers |
| `.github/workflows/build.yml` | builds everything on every push to `main` and publishes the release |

The Drive folder ids are in `plugin/com.morthane.rehearsal.sdPlugin/config.json` (`drive`) and `android/.../DriveSync.java`.

The Android app is signed with the band key. To let GitHub build it too, add two repository secrets:
`MORTHANE_KEYSTORE_B64` (the keystore, base64) and `MORTHANE_KEYSTORE_PASS`. Without them, the signed APK in
`android/release/` is published (rebuild it with `android/build.sh` and the band key, then commit it).
