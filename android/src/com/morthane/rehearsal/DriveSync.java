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
 * Songs from the shared Google Drive folder "Morthane Rehearsal" (what REAPER saved last), like the computer apps:
 * latest.json first (small), then only the stems whose fingerprint changed – plain folders, no zips.
 * Nothing to log in to: the folder is readable by link.
 */
public class DriveSync {
    static class BuildConfigLite { static String VERSION = "?"; }
    // the shared folder "Morthane Rehearsal"; everything inside is found by name
    static final String ROOT_ID = "1Ul4XW1HDtciXkv9lgAijYl0YJJRpMpwt";
    static final String INVITE = "https://github.com/sparklesum/morthane-rehearsal#download";
    static String DL = "https://drive.usercontent.google.com/download";
    static String LIST = "https://drive.google.com/embeddedfolderview";

    interface Listener { void changed(); void updated(boolean backup); }

    private final File filesDir; private final Importer importer; private final SharedPreferences prefs; private final Listener listener;
    volatile boolean busy; volatile String phase = "idle", error = null; volatile double progress = 0;
    volatile long lastCheck = 0;
    // what is happening right now, for the status bar: a sentence, the file, how many, how much
    volatile String step = "", file = ""; volatile int done = 0, total = 0; volatile long bytes = 0, lastActivity = 0, started = 0;
    private final java.util.ArrayDeque<String> log = new java.util.ArrayDeque<>();
    void log(String line) {
        String t = new java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.ROOT).format(new java.util.Date());
        synchronized (log) { log.addLast(t + "  " + line); while (log.size() > 80) log.removeFirst(); }
        android.util.Log.i("MorthaneSync", line);
    }
    private void step(String s) { step = s; lastActivity = System.currentTimeMillis(); log(s); listener.changed(); }
    private static String label(String src) { String n = src.substring(src.lastIndexOf('/') + 1); int d = n.lastIndexOf('.'); return d > 0 ? n.substring(0, d) : n; }

    DriveSync(File filesDir, Importer importer, SharedPreferences prefs, Listener l) { this.filesDir = filesDir; this.importer = importer; this.prefs = prefs; this.listener = l; }

    String statusJson() {
        try {
            JSONObject o = new JSONObject();
            o.put("busy", busy); o.put("phase", phase); o.put("progress", progress); o.put("configured", true);
            o.put("invite", INVITE); o.put("canShare", false); if (lastCheck > 0) o.put("lastCheck", lastCheck);
            if (error != null) o.put("error", error);
            o.put("step", step); o.put("file", file); o.put("done", done); o.put("total", total); o.put("bytes", bytes);
            if (lastActivity > 0) o.put("idle", System.currentTimeMillis() - lastActivity);
            if (started > 0) o.put("started", started);
            o.put("platform", "Android " + android.os.Build.VERSION.RELEASE + " · app " + BuildConfigLite.VERSION);
            JSONArray lg = new JSONArray(); synchronized (log) { for (String l : log) lg.put(l); } o.put("log", lg);
            JSONObject local = new JSONObject();
            if (prefs.contains("drive_version")) local.put("version", prefs.getLong("drive_version", 0));
            if (prefs.contains("drive_exported")) local.put("exported", prefs.getString("drive_exported", ""));
            local.put("backup", prefs.getBoolean("drive_backup", false));
            if (prefs.contains("drive_by")) local.put("by", prefs.getString("drive_by", ""));
            local.put("changes", new JSONArray(prefs.getString("drive_changes", "[]")));
            o.put("local", local);
            return o.toString();
        } catch (Exception e) { return "{}"; }
    }

    /** mode: "check" (only if newer), "now" (everything again), "backup" */
    void start(final String mode) {
        if (busy) return;
        busy = true; error = null; phase = "checking"; progress = 0; file = ""; done = 0; total = 0; bytes = 0; started = System.currentTimeMillis();
        log("—— " + ("now".equals(mode) ? "update now (everything again)" : "backup".equals(mode) ? "load the backup" : "check for new songs") + " ——");
        listener.changed();
        new Thread(() -> {
            try { run(mode); }
            catch (Throwable e) {
                String m = e.getMessage() == null ? "" : e.getMessage();
                error = e.getClass().getSimpleName() + (m.isEmpty() ? "" : ": " + m); phase = "error";
                log("FAILED during \"" + step + "\"" + (file.isEmpty() ? "" : " (" + file + ")") + ": " + error);
            }
            finally { busy = false; listener.changed(); }
        }, "drive-sync").start();
    }

    private final java.util.HashMap<String, java.util.ArrayList<String[]>> lists = new java.util.HashMap<>();
    /** a path inside the shared folder -> Drive id */
    private String resolve(String rel) throws Exception {
        String id = ROOT_ID, walked = "Morthane Rehearsal";
        for (String part : rel.split("/")) {
            if (part.isEmpty()) continue;
            if (!lists.containsKey(id)) { lists.put(id, listFolder(id)); log("folder " + walked + ": " + lists.get(id).size() + " items"); }
            walked += "/" + part;
            String next = null;
            for (String[] e : lists.get(id)) if (e[1].equals(part)) { next = e[0]; break; }
            if (next == null) return null;
            id = next;
        }
        return id;
    }
    private JSONObject readJson(String rel) throws Exception {
        String id = resolve(rel);
        if (id == null) throw new Exception(rel + " is not in the Drive folder");
        JSONObject j = new JSONObject(new String(readAll(open(id)), "UTF-8"));
        if (!j.has("songs") || !j.has("setlist")) throw new Exception(rel + " looks wrong");
        return j;
    }
    private static String stemName(String src) { return src.replaceAll("[\\\\/:*?\"<>|]+", "_"); }

    private void run(String mode) throws Exception {
        lists.clear();
        boolean backup = "backup".equals(mode), force = "now".equals(mode);
        step("Opening the Morthane folder on Google Drive");
        JSONObject L = readJson(backup ? "2 Backup/previous.json" : "latest.json");
        lastCheck = System.currentTimeMillis();
        long ver = L.optLong("version", 0);
        log("Drive has the version of " + L.optString("exported", "?") + (L.optString("by", "").isEmpty() ? "" : " by " + L.optString("by")));
        if (!force && !backup && importer.active() && prefs.getLong("drive_version", -1) == ver && !prefs.getBoolean("drive_backup", false)) { phase = "up to date"; step("Songs are up to date"); return; }
        JSONObject stems = new JSONObject(prefs.getString("drive_stems", "{}"));
        File stemDir = new File(filesDir, "stems"); stemDir.mkdirs();
        JSONArray order = L.getJSONObject("setlist").getJSONArray("order");
        JSONObject songs = L.getJSONObject("songs");
        // which stems are new or changed
        java.util.LinkedHashMap<String, String> need = new java.util.LinkedHashMap<>();   // src -> fp
        java.util.HashSet<String> used = new java.util.HashSet<>();
        for (int i = 0; i < order.length(); i++) {
            JSONObject s = songs.optJSONObject(order.getString(i)); if (s == null) continue;
            JSONObject tr = s.optJSONObject("tracks"); if (tr == null) continue;
            for (Iterator<String> k = tr.keys(); k.hasNext(); ) {
                JSONObject t = tr.getJSONObject(k.next());
                String src = t.optString("src", ""), fp = t.optString("fp", "");
                if (src.isEmpty()) continue;
                used.add(stemName(src));
                JSONObject have = stems.optJSONObject(src);
                if (force || have == null || !fp.equals(have.optString("fp")) || !new File(stemDir, stemName(src)).isFile()) need.put(src, fp);
            }
        }
        phase = need.isEmpty() ? "updating" : "downloading"; total = need.size(); done = 0;
        step(need.isEmpty() ? "No new audio, only the song info" : "Downloading " + need.size() + " song file" + (need.size() == 1 ? "" : "s"));
        for (java.util.Map.Entry<String, String> e : need.entrySet()) {
            String src = e.getKey();
            file = label(src); lastActivity = System.currentTimeMillis(); listener.changed();
            String id = resolve(src);
            if (id == null) id = resolve("2 Backup/" + src.substring(src.lastIndexOf('/') + 1));   // a stem that only lives in the backup
            if (id == null) throw new Exception("missing in Drive: " + src);
            log("download " + (done + 1) + "/" + total + ": " + file);
            final int doneNow = done, total = need.size();
            File part = new File(stemDir, stemName(src) + ".part");
            download(id, part, f -> progress = (doneNow + Math.min(0.99, f)) / total);
            File to = new File(stemDir, stemName(src)); to.delete();
            if (!part.renameTo(to)) throw new Exception("could not store " + src);
            JSONObject rec = new JSONObject(); rec.put("fp", e.getValue()); stems.put(src, rec);
            prefs.edit().putString("drive_stems", stems.toString()).apply();
            done++; progress = (double) done / total; listener.changed();
        }
        file = "";
        // the song folders, as the app reads them
        phase = "installing"; step("Putting the songs in place");
        File tmp = new File(filesDir, "imported.new"); Importer.deleteAll(tmp); tmp.mkdirs();
        for (int i = 0; i < order.length(); i++) {
            String f = order.getString(i);
            JSONObject s = songs.optJSONObject(f); if (s == null) continue;
            File d = new File(tmp, f); d.mkdirs();
            JSONObject tr = s.optJSONObject("tracks");
            if (tr != null) for (Iterator<String> k = tr.keys(); k.hasNext(); ) {
                JSONObject t = tr.getJSONObject(k.next());
                String src = t.optString("src", ""); if (src.isEmpty()) continue;
                File from = new File(stemDir, stemName(src)), to = new File(d, t.getString("file"));
                try { android.system.Os.link(from.getPath(), to.getPath()); } catch (Exception x) { copy(from, to); }
            }
            Importer.write(new File(d, "song.json"), s.toString(1));
        }
        JSONObject sl = new JSONObject(); sl.put("order", order); sl.put("fromReaper", true); sl.put("version", ver);
        Importer.write(new File(tmp, "setlist.json"), sl.toString(1));
        File cur = importer.importedDir(), old = new File(filesDir, "imported.previous");
        Importer.deleteAll(old);
        if (cur.exists() && !cur.renameTo(old)) Importer.deleteAll(cur);
        if (!tmp.renameTo(cur)) throw new Exception("could not install the songs");
        Importer.deleteAll(old);
        Importer.deleteAll(importer.editsDir());                // REAPER's version is the one to play
        // stems nobody uses anymore: away
        File[] all = stemDir.listFiles();
        if (all != null) for (File x : all) if (!used.contains(x.getName())) x.delete();
        prefs.edit().putLong("drive_version", backup ? 0 : ver).putString("drive_exported", L.optString("exported", ""))
                .putString("drive_by", L.optString("by", "")).putString("drive_changes", L.optJSONArray("changes") == null ? "[]" : L.optJSONArray("changes").toString())
                .putBoolean("drive_backup", backup).apply();
        phase = backup ? "backup loaded" : "updated";
        step((backup ? "Backup loaded: " : "Done: ") + order.length() + " songs ready");
        listener.updated(backup);
    }

    private static void copy(File a, File b) throws Exception {
        try (InputStream in = new java.io.FileInputStream(a); OutputStream o = new FileOutputStream(b)) {
            byte[] buf = new byte[1 << 16]; int n; while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
        }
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

    /** what's in a public folder: [id, name] */
    private static java.util.ArrayList<String[]> listFolder(String folderId) throws Exception {
        String html = new String(readAll(get(LIST + "?id=" + enc(folderId))), "UTF-8");
        java.util.ArrayList<String[]> out = new java.util.ArrayList<>();
        Matcher m = Pattern.compile("id=\"entry-([A-Za-z0-9_-]{20,})\"[\\s\\S]*?class=\"flip-entry-title\">([^<]+)<").matcher(html);
        while (m.find()) out.add(new String[] { m.group(1), m.group(2).trim().replace("&amp;", "&").replace("&#39;", "'").replace("&quot;", "\"") });
        return out;
    }

    interface Frac { void at(double f); }
    private void download(String id, File to, Frac frac) throws Exception {
        HttpURLConnection c = open(id);
        long total = c.getContentLengthLong(), got = 0;
        log("  size " + (total > 0 ? String.format(java.util.Locale.ROOT, "%.1f MB", total / 1048576.0) : "unknown"));
        try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(to)) {
            byte[] b = new byte[1 << 16]; int n; long lastTell = 0;
            while ((n = in.read(b)) > 0) {
                o.write(b, 0, n); got += n; bytes += n; lastActivity = System.currentTimeMillis();
                if (total > 0) frac.at((double) got / total);
                if (got - lastTell > (2 << 20)) { lastTell = got; listener.changed(); }
            }
        } finally { c.disconnect(); }
        if (total > 0 && got != total) throw new Exception("download stopped early (" + got + " of " + total + " bytes)");
    }

    static byte[] readAll(HttpURLConnection c) throws Exception {
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[65536]; int n;
            while ((n = in.read(b)) > 0) o.write(b, 0, n);
            return o.toByteArray();
        } finally { c.disconnect(); }
    }
}
