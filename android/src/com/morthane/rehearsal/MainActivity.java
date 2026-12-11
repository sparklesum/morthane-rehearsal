package com.morthane.rehearsal;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.os.BatteryManager;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Morthane Rehearsal for Android.
 * The same player page as on the Mac (assets/app/index.html), shown full screen.
 * Files come from the app itself (the page, the sounds) and from the band's Google Drive (the songs, see DriveSync).
 * Song changes you make (parts, cue words, bible, lyrics) are kept in the app's own storage.
 * The Stream Deck + is driven directly over USB (Deck.java); the deck logic is the Mac plugin's
 * own code, running inside the page (assets/android/shim.js).
 */
public class MainActivity extends Activity implements Deck.Listener {
    static final String ORIGIN = "http://127.0.0.1:7780";
    private WebView web;
    private Deck deck;
    private Voice voice;
    private File songsDir, voiceDir;
    private AssetManager am;
    private Importer importer;
    private DriveSync drive;
    private long lastSync = 0;
    private Updater updater;
    static final int PICK_ZIP = 11, PICK_FOLDER = 12;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);   // rehearsing: never sleep
        am = getAssets();
        songsDir = new File(getFilesDir(), "songs");
        voiceDir = new File(getFilesDir(), "voice");
        songsDir.mkdirs();
        importer = new Importer(getFilesDir(), am, getContentResolver());
        try { DriveSync.BuildConfigLite.VERSION = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) {}
        drive = new DriveSync(getFilesDir(), importer, getSharedPreferences("morthane", Context.MODE_PRIVATE), new DriveSync.Listener() {
            @Override public void changed() { }
            @Override public void updated(boolean backup) { js("typeof SYNC !== 'undefined' ? SYNC.arrived({backup:" + backup + "}) : location.reload()"); }
        });
        voice = new Voice(this, voiceDir);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setTextZoom(100);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        web.setBackgroundColor(0xff050805);
        web.addJavascriptInterface(new Bridge(), "AndroidDeck");
        web.setWebChromeClient(new Chrome());
        web.setWebViewClient(new Client());
        setContentView(web);
        immersive();
        web.loadUrl(ORIGIN + "/");

        deck = new Deck(this, this);
        deck.find();
        handleShared(getIntent());
        lastSync = System.currentTimeMillis(); drive.start("check");      // newest songs from the band's Drive
        updater = new Updater(this, () -> {});                             // a new version of this app on GitHub?
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> updater.check(), 5000);
    }

    class Chrome extends WebChromeClient {
        @Override public boolean onConsoleMessage(ConsoleMessage m) { android.util.Log.d("page", m.message() + " @" + m.lineNumber()); return true; }
    }
    class Client extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return serve(r.getUrl().toString()); }
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !r.getUrl().toString().startsWith(ORIGIN); }
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (i != null && "com.morthane.rehearsal.UPDATE_STATUS".equals(i.getAction())) { if (updater != null) updater.onStatus(i); return; }
        if (deck != null) deck.find(); handleShared(i);
    }

    /* ---------------- Songs from REAPER: a zip opened with / shared to the app, or picked in the app ---------------- */
    private void handleShared(Intent i) {
        if (i == null) return;
        Uri u = null;
        if (Intent.ACTION_VIEW.equals(i.getAction())) u = i.getData();
        else if (Intent.ACTION_SEND.equals(i.getAction())) u = i.getParcelableExtra(Intent.EXTRA_STREAM);
        if (u != null) { setIntent(new Intent()); startImport(u, false); }
    }
    private volatile boolean importing;
    private void startImport(Uri u, boolean tree) {
        if (importing) return; importing = true;
        status("Importing songs…", false);
        new Thread(() -> {
            String msg; boolean ok = false;
            try { msg = importer.run(u, tree, t -> status(t, false)); ok = true; }
            catch (Exception e) { msg = "Import failed: " + e.getMessage(); }
            importing = false;
            status(msg, ok);
            if (ok) runOnUiThread(() -> web.postDelayed(() -> web.reload(), 1500));
        }, "import").start();
    }
    private void status(String text, boolean done) {
        js("window.__importStatus && window.__importStatus(" + JSONObject.quote(text) + "," + done + ")");
    }
    @Override protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (res != RESULT_OK || data == null || data.getData() == null) return;
        startImport(data.getData(), req == PICK_FOLDER);
    }
    @Override protected void onResume() {
        super.onResume(); immersive(); if (deck != null) deck.find();
        if (drive != null && System.currentTimeMillis() - lastSync > 10 * 60 * 1000) { lastSync = System.currentTimeMillis(); drive.start("check"); }
        if (updater != null) { updater.onResume(); if (System.currentTimeMillis() - updater.checked > 10 * 60 * 1000) updater.check(); }
    }
    @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) immersive(); }
    @Override protected void onDestroy() { if (deck != null) deck.close("none"); if (voice != null) voice.shutdown(); super.onDestroy(); }
    @Override public void onBackPressed() { /* no accidental exit mid-song */ }

    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    /* ---------------- Files ---------------- */
    private static final Map<String, String> TYPES = new HashMap<>();
    static {
        TYPES.put("html", "text/html"); TYPES.put("js", "text/javascript"); TYPES.put("json", "application/json");
        TYPES.put("wav", "audio/wav"); TYPES.put("mp3", "audio/mpeg"); TYPES.put("flac", "audio/flac"); TYPES.put("m4a", "audio/mp4"); TYPES.put("ogg", "audio/ogg");
        TYPES.put("svg", "image/svg+xml"); TYPES.put("png", "image/png"); TYPES.put("css", "text/css");
    }
    private static String type(String p) { int i = p.lastIndexOf('.'); String t = i < 0 ? null : TYPES.get(p.substring(i + 1).toLowerCase()); return t == null ? "application/octet-stream" : t; }

    private WebResourceResponse resp(String path, InputStream in) {
        String t = type(path);
        String enc = t.startsWith("text") || t.endsWith("json") ? "utf-8" : null;
        WebResourceResponse r = new WebResourceResponse(t, enc, in);
        Map<String, String> h = new HashMap<>(); h.put("Cache-Control", "no-store"); h.put("Access-Control-Allow-Origin", "*");
        r.setResponseHeaders(h);
        return r;
    }
    private WebResourceResponse missing() { WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0])); r.setStatusCodeAndReasonPhrase(404, "Not Found"); return r; }

    private WebResourceResponse serve(String url) {
        if (!url.startsWith(ORIGIN)) return null;                                // fonts etc. from the internet: normal
        String path = url.substring(ORIGIN.length());
        int q = path.indexOf('?'); if (q >= 0) path = path.substring(0, q);
        try { path = URLDecoder.decode(path, "UTF-8"); } catch (Exception e) {}
        if (path.contains("..")) return missing();
        try {
            if (path.equals("/") || path.equals("/index.html")) {
                String html = read(am.open("app/index.html"));
                html = html.replaceFirst("<head>", "<head><script>window.MORTHANE_ANDROID=true;</script><script src=\"/android/shim.js\"></script>");
                return resp("x.html", new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
            }
            if (path.startsWith("/app/")) return resp(path, am.open("app/" + path.substring(5)));
            if (path.startsWith("/android/")) return resp(path, am.open("android/" + path.substring(9)));
            if (path.startsWith("/funwav/")) return resp(path, am.open("fun/" + path.substring(8)));
            if (path.startsWith("/voice/")) { File f = new File(voiceDir, path.substring(7)); return f.isFile() ? resp(path, new FileInputStream(f)) : missing(); }
            if (path.startsWith("/songs/")) {
                String rel = path.substring(7);
                File f = new File(songsDir, rel);
                if (f.isFile()) return resp(path, new FileInputStream(f));        // your changes (song.json)
                File g = new File(importer.importedDir(), rel);                  // the songs from the band's Drive (or an imported zip)
                return g.isFile() ? resp(path, new FileInputStream(g)) : missing();
            }
        } catch (Exception e) { return missing(); }
        return missing();
    }

    private static String read(InputStream in) throws java.io.IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[65536]; int n;
        while ((n = in.read(b)) > 0) o.write(b, 0, n); in.close(); return o.toString("UTF-8");
    }
    private static void write(File f, String s) throws java.io.IOException {
        f.getParentFile().mkdirs(); File tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(s.getBytes(StandardCharsets.UTF_8)); }
        tmp.renameTo(f);
    }

    private int[] battery() {
        Intent b = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (b == null) return new int[]{-1, 0};
        int lvl = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), sc = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
        int st = b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        boolean ch = st == BatteryManager.BATTERY_STATUS_CHARGING || st == BatteryManager.BATTERY_STATUS_FULL;
        return new int[]{lvl < 0 ? -1 : Math.round(100f * lvl / sc), ch ? 1 : 0};
    }

    /* ---------------- The page talks to Android ---------------- */
    class Bridge {
        @JavascriptInterface public void setKey(int key, String b64) { if (deck != null) deck.setKey(key, Base64.decode(b64, Base64.DEFAULT)); }
        @JavascriptInterface public void setStrip(int x, int w, int h, String b64) { if (deck != null) deck.setStrip(x, w, h, Base64.decode(b64, Base64.DEFAULT)); }
        @JavascriptInterface public void brightness(int p) { if (deck != null) deck.brightness(p); }
        @JavascriptInterface public String deckStatus() { return deck == null ? "none" : deck.status(); }
        @JavascriptInterface public void findDeck() { if (deck != null) deck.find(); }
        @JavascriptInterface public boolean saveSong(String folder, String json) {
            try { if (folder.contains("/") || folder.contains("..")) return false; new JSONObject(json); write(new File(new File(songsDir, folder), "song.json"), json); return true; }
            catch (Exception e) { return false; }
        }
        @JavascriptInterface public void makeVoice(String list, boolean redo) { voice.makeClips(list, redo); }
        @JavascriptInterface public String voiceState() {
            try { JSONObject o = new JSONObject(); o.put("busy", voice.busy()); o.put("done", voice.done); o.put("total", voice.total); o.put("version", voice.version); return o.toString(); } catch (Exception e) { return "{}"; }
        }
        @JavascriptInterface public void setCueVoice(String name) { voice.setCueVoice(name); }
        @JavascriptInterface public void resetVoice() { File[] f = voiceDir.listFiles(); if (f != null) for (File x : f) x.delete(); }
        @JavascriptInterface public String voices() { return voice.voices(); }
        @JavascriptInterface public void say(String text, String v, int rate, int pitch) { voice.say(text, v, rate, pitch); }
        @JavascriptInterface public void stopSay() { voice.stop(); }
        @JavascriptInterface public void importZip() {
            runOnUiThread(() -> { Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT); i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*"); i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/zip", "application/x-zip-compressed", "application/octet-stream"});
                startActivityForResult(i, PICK_ZIP); });
        }
        @JavascriptInterface public void importFolder() { runOnUiThread(() -> startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), PICK_FOLDER)); }
        @JavascriptInterface public String songSource() { return importer.active() ? "drive" : "none"; }
        @JavascriptInterface public String syncStatus() { return drive.statusJson(); }
        @JavascriptInterface public String updStatus() { return updater == null ? "{}" : updater.statusJson(); }
        @JavascriptInterface public void updCheck() { if (updater != null) updater.check(); }
        @JavascriptInterface public void updInstall() { if (updater != null) updater.install(); }
        @JavascriptInterface public void syncRun(String mode) { lastSync = System.currentTimeMillis(); drive.start(mode); }
        @JavascriptInterface public String stats() { int[] b = battery(); return "{\"battery\":" + (b[0] < 0 ? "null" : b[0]) + ",\"charging\":" + (b[1] == 1) + ",\"cpu\":0}"; }
    }

    /* ---------------- The deck talks to the page ---------------- */
    private void js(String code) { runOnUiThread(() -> { if (web != null) web.evaluateJavascript(code, null); }); }
    private static String arr(boolean[] a) { StringBuilder s = new StringBuilder("["); for (int i = 0; i < a.length; i++) s.append(i > 0 ? "," : "").append(a[i]); return s.append("]").toString(); }
    @Override public void onStatus(String st) { js("window.__deckStatus && window.__deckStatus(" + JSONObject.quote(st) + ")"); }
    @Override public void onKeys(boolean[] d) { js("window.__deckKeys && window.__deckKeys(" + arr(d) + ")"); }
    @Override public void onDialTurn(int[] t) { js("window.__deckTurn && window.__deckTurn([" + t[0] + "," + t[1] + "," + t[2] + "," + t[3] + "])"); }
    @Override public void onDialPush(boolean[] d) { js("window.__deckPush && window.__deckPush(" + arr(d) + ")"); }
    @Override public void onTouch(int type, int x, int y, int xo) { js("window.__deckTouch && window.__deckTouch(" + type + "," + x + "," + y + "," + xo + ")"); }
}
