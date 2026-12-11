package com.morthane.rehearsal;

import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.Iterator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Songs from the band's shared Google Drive folder (what REAPER synced last), like the computer apps:
 * latest.json first (small); the audio zip only when the audio changed. Nothing to log in to.
 */
public class DriveSync {
    // the shared folder "Morthane Rehearsal / For the apps (latest songs)" and its latest.json
    static final String FOLDER_ID = "1mGwzVkEPeJpaL7-H_nZWjj6j796tNbrl";
    static final String LATEST_ID = "1HCbetxxdqvyU3vvNe4P3YUvqWhpgpbWR";
    static String DL = "https://drive.usercontent.google.com/download";
    static String LIST = "https://drive.google.com/embeddedfolderview";

    interface Listener { void changed(); void updated(boolean backup); }

    private final File filesDir; private final Importer importer; private final SharedPreferences prefs; private final Listener listener;
    volatile boolean busy; volatile String phase = "idle", error = null; volatile double progress = 0;
    volatile long lastCheck = 0;

    DriveSync(File filesDir, Importer importer, SharedPreferences prefs, Listener l) { this.filesDir = filesDir; this.importer = importer; this.prefs = prefs; this.listener = l; }

    String statusJson() {
        try {
            JSONObject o = new JSONObject();
            o.put("busy", busy); o.put("phase", phase); o.put("progress", progress); o.put("configured", true);
            if (error != null) o.put("error", error);
            JSONObject local = new JSONObject();
            if (prefs.contains("drive_version")) local.put("version", prefs.getLong("drive_version", 0));
            if (prefs.contains("drive_exported")) local.put("exported", prefs.getString("drive_exported", ""));
            local.put("backup", prefs.getBoolean("drive_backup", false));
            o.put("local", local);
            return o.toString();
        } catch (Exception e) { return "{}"; }
    }

    /** mode: "check" (only if newer), "now" (everything again), "backup" */
    void start(final String mode) {
        if (busy) return;
        busy = true; error = null; phase = "checking"; progress = 0; listener.changed();
        new Thread(() -> {
            try { run(mode); }
            catch (Exception e) { error = e.getMessage() == null ? e.toString() : e.getMessage(); phase = "error"; }
            finally { busy = false; listener.changed(); }
        }, "drive-sync").start();
    }

    private void run(String mode) throws Exception {
        boolean backup = "backup".equals(mode), force = "now".equals(mode) || backup;
        JSONObject L = new JSONObject(new String(readAll(open(LATEST_ID)), "UTF-8"));
        lastCheck = System.currentTimeMillis();
        long ver = L.optLong("version", 0);
        String audio = L.optString("audio", "");
        boolean have = importer.active();
        if (!force && have && prefs.getLong("drive_version", -1) == ver && !prefs.getBoolean("drive_backup", false)) { phase = "up to date"; return; }
        boolean needAudio = force || !have || !audio.equals(prefs.getString("drive_audio", ""));
        if (needAudio) {
            String name = backup ? "Morthane-Backup.zip" : "Morthane-Latest.zip";
            String id = backup ? L.optString("backupId", "") : L.optString("zipId", "");
            if (id.isEmpty() || "null".equals(id)) { phase = "finding the songs"; listener.changed(); id = findInFolder(name); }
            if (id == null) throw new Exception(name + " is not in the Drive folder yet");
            File zip = new File(filesDir, "download.part");
            phase = "downloading"; listener.changed();
            download(id, zip);
            phase = "unpacking"; listener.changed();
            try { importer.runFile(zip, t -> {}); } finally { zip.delete(); }
        }
        if (!backup) {                                          // newest parts, levels and lyrics from REAPER
            phase = "updating"; listener.changed();
            File dir = importer.importedDir();
            JSONObject set = L.getJSONObject("setlist"), songs = L.getJSONObject("songs");
            JSONArray order = set.getJSONArray("order");
            for (int i = 0; i < order.length(); i++) {
                String f = order.getString(i);
                if (!songs.has(f)) continue;
                File d = new File(dir, f); d.mkdirs();
                Importer.write(new File(d, "song.json"), songs.getJSONObject(f).toString(1));
            }
            JSONObject sl = new JSONObject(); sl.put("order", order); sl.put("fromReaper", true); sl.put("version", ver);
            Importer.write(new File(dir, "setlist.json"), sl.toString(1));
            Importer.deleteAll(importer.editsDir());            // REAPER's version is the one to play
        }
        prefs.edit().putLong("drive_version", backup ? 0 : ver).putString("drive_audio", backup ? "backup" : audio)
                .putString("drive_exported", L.optString("exported", "")).putBoolean("drive_backup", backup).apply();
        phase = backup ? "backup loaded" : "updated";
        listener.updated(backup);
    }

    /* ---- Drive by link ---- */
    private static HttpURLConnection get(String url) throws Exception {
        for (int hop = 0; hop < 8; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000); c.setReadTimeout(60000);
            c.setRequestProperty("User-Agent", "Mozilla/5.0 MorthaneRehearsal");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) { url = new URL(new URL(url), c.getHeaderField("Location")).toString(); c.disconnect(); continue; }
            if (code != 200) { c.disconnect(); throw new Exception("Google Drive answered " + code); }
            return c;
        }
        throw new Exception("too many redirects");
    }
    private static boolean isHtml(HttpURLConnection c) { String t = c.getContentType(); return t != null && t.toLowerCase().contains("text/html"); }
    private static String enc(String s) throws Exception { return URLEncoder.encode(s, "UTF-8"); }

    /** a file shared by link; big files first show "can't scan for viruses" – this answers that page */
    static HttpURLConnection open(String id) throws Exception {
        HttpURLConnection c = get(DL + "?id=" + enc(id) + "&export=download&confirm=t");
        if (!isHtml(c)) return c;
        String html = new String(readAll(c), "UTF-8");
        Matcher fm = Pattern.compile("<form[^>]+action=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE).matcher(html);
        if (!fm.find()) throw new Exception("Drive did not hand over the file (is the folder still shared by link?)");
        String action = fm.group(1).replace("&amp;", "&");
        StringBuilder q = new StringBuilder();
        Matcher im = Pattern.compile("<input[^>]+type=\"hidden\"[^>]*>", Pattern.CASE_INSENSITIVE).matcher(html);
        while (im.find()) {
            Matcher n = Pattern.compile("name=\"([^\"]+)\"").matcher(im.group()), v = Pattern.compile("value=\"([^\"]*)\"").matcher(im.group());
            if (!n.find()) continue;
            q.append(q.length() == 0 ? "" : "&").append(enc(n.group(1))).append('=').append(enc(v.find() ? v.group(1).replace("&amp;", "&") : ""));
        }
        String u = new URL(new URL(DL), action).toString();
        c = get(u + (u.contains("?") ? "&" : "?") + q);
        if (isHtml(c)) throw new Exception("Drive did not hand over the file");
        return c;
    }

    private String findInFolder(String name) throws Exception {
        String html = new String(readAll(get(LIST + "?id=" + enc(FOLDER_ID))), "UTF-8");
        Matcher m = Pattern.compile("id=\"entry-([A-Za-z0-9_-]{20,})\"[\\s\\S]*?class=\"flip-entry-title\">([^<]+)<").matcher(html);
        while (m.find()) if (m.group(2).trim().equals(name)) return m.group(1);
        return null;
    }

    private void download(String id, File to) throws Exception {
        HttpURLConnection c = open(id);
        long total = c.getContentLengthLong(), got = 0;
        try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(to)) {
            byte[] b = new byte[1 << 16]; int n; long lastTell = 0;
            while ((n = in.read(b)) > 0) {
                o.write(b, 0, n); got += n;
                progress = total > 0 ? (double) got / total : 0;
                if (got - lastTell > (2 << 20)) { lastTell = got; listener.changed(); }
            }
        } finally { c.disconnect(); }
        if (total > 0 && got != total) throw new Exception("download stopped early");
    }

    static byte[] readAll(HttpURLConnection c) throws Exception {
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[65536]; int n;
            while ((n = in.read(b)) > 0) o.write(b, 0, n);
            return o.toByteArray();
        } finally { c.disconnect(); }
    }
}
