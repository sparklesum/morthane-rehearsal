package com.morthane.rehearsal;

import android.content.ContentResolver;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Songs from a REAPER export ("Morthane - Export for phone"): a zip, or the folder itself.
 * Same format as the app's own songs (setlist.json + one folder per song with song.json and audio).
 * Lyrics, cue words, part notes and the song bible made on the phone are kept (matched by song name).
 */
public class Importer {
    public interface Progress { void step(String text); }

    private final File filesDir; private final AssetManager am; private final ContentResolver cr;
    Importer(File filesDir, AssetManager am, ContentResolver cr) { this.filesDir = filesDir; this.am = am; this.cr = cr; }

    File importedDir() { return new File(filesDir, "imported"); }
    File editsDir() { return new File(filesDir, "songs"); }
    boolean active() { return new File(importedDir(), "setlist.json").isFile(); }

    /** Import a zip (uri of a file) or a folder (tree uri). Returns a message for the screen. */
    String run(Uri uri, boolean tree, Progress p) throws Exception {
        File tmp = new File(filesDir, "import.tmp");
        deleteAll(tmp); tmp.mkdirs();
        try {
            if (tree) copyTree(uri, DocumentsContract.getTreeDocumentId(uri), tmp, p);
            else try (InputStream in = cr.openInputStream(uri)) { unzip(in, tmp, p); }
            return finish(tmp, p);
        } finally { deleteAll(tmp); }
    }

    /** Import a zip already on the phone (downloaded from the band's Drive). */
    String runFile(File zip, Progress p) throws Exception {
        File tmp = new File(filesDir, "import.tmp");
        deleteAll(tmp); tmp.mkdirs();
        try {
            try (InputStream in = new FileInputStream(zip)) { unzip(in, tmp, p); }
            return finish(tmp, p);
        } finally { deleteAll(tmp); }
    }

    private String finish(File tmp, Progress p) throws Exception {
        {
            File root = findSetlist(tmp, 0);
            if (root == null) throw new Exception("No songs found: this isn't a Morthane export (setlist.json missing).");
            JSONArray order = new JSONObject(read(new File(root, "setlist.json"))).getJSONArray("order");
            int n = 0;
            HashMap<String, JSONObject> old = currentSongsByName();
            for (int i = 0; i < order.length(); i++) {
                File sj = new File(new File(root, order.getString(i)), "song.json");
                if (!sj.isFile()) throw new Exception("Song folder missing: " + order.getString(i));
                JSONObject s = new JSONObject(read(sj));
                JSONObject o = old.get(s.optString("name"));
                if (o != null) keepPhoneEdits(o, s);
                write(sj, s.toString(1)); n++;
            }
            p.step("Saving…");
            File dst = importedDir();
            deleteAll(dst);
            if (!root.renameTo(dst)) throw new Exception("Could not save the songs.");
            deleteAll(editsDir());                                  // edits now live inside the imported songs
            return n + " songs imported";
        }
    }

    void reset() { deleteAll(importedDir()); deleteAll(editsDir()); }

    /* ---- keeping what was made on the phone ---- */
    private HashMap<String, JSONObject> currentSongsByName() {
        HashMap<String, JSONObject> m = new HashMap<>();
        try {
            boolean imp = active();
            if (!imp) return m;
            String setlist = read(new File(importedDir(), "setlist.json"));
            JSONArray order = new JSONObject(setlist).getJSONArray("order");
            for (int i = 0; i < order.length(); i++) {
                String f = order.getString(i);
                File edit = new File(new File(editsDir(), f), "song.json");
                String txt = edit.isFile() ? read(edit) : read(new File(new File(importedDir(), f), "song.json"));
                JSONObject s = new JSONObject(txt);
                m.put(s.optString("name"), s);
            }
        } catch (Exception e) { android.util.Log.e("import", "current songs", e); }
        return m;
    }

    private static void keepPhoneEdits(JSONObject o, JSONObject s) throws Exception {
        if (o.has("bible") && !s.has("bible")) s.put("bible", o.get("bible"));
        if (o.has("musicBeat") && !s.has("musicBeat")) s.put("musicBeat", o.get("musicBeat"));
        JSONArray np = s.optJSONArray("parts"), op = o.optJSONArray("parts");
        if (np == null || op == null) return;
        for (int i = 0; i < np.length(); i++) {
            JSONObject a = np.getJSONObject(i);
            for (int j = 0; j < op.length(); j++) {
                JSONObject x = op.getJSONObject(j);
                if (!x.optString("name").equalsIgnoreCase(a.optString("name"))) continue;
                for (String k : new String[]{"lyrics", "cue", "notes"}) if (x.has(k) && !a.has(k)) a.put(k, x.get(k));
                break;
            }
        }
    }

    /* ---- zip ---- */
    private void unzip(InputStream in, File dst, Progress p) throws Exception {
        String base = dst.getCanonicalPath() + File.separator;
        byte[] buf = new byte[1 << 16]; long total = 0; int files = 0;
        try (ZipInputStream z = new ZipInputStream(new java.io.BufferedInputStream(in, 1 << 16))) {
            ZipEntry e;
            while ((e = z.getNextEntry()) != null) {
                String name = e.getName().replace('\\', '/');
                if (name.startsWith("__MACOSX/") || name.contains("/._") || name.startsWith("._")) continue;   // Mac zip leftovers
                File f = new File(dst, name);
                if (!f.getCanonicalPath().startsWith(base)) throw new Exception("Bad zip");
                if (e.isDirectory()) { f.mkdirs(); continue; }
                f.getParentFile().mkdirs();
                try (OutputStream o = new FileOutputStream(f)) { int n; while ((n = z.read(buf)) > 0) { o.write(buf, 0, n); total += n; } }
                files++;
                p.step("Unpacking… " + files + " files, " + (total >> 20) + " MB");
            }
        }
    }

    /* ---- folder (Android's folder picker) ---- */
    private void copyTree(Uri tree, String docId, File dst, Progress p) throws Exception {
        dst.mkdirs();
        Uri kids = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
        try (Cursor c = cr.query(kids, new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE}, null, null, null)) {
            while (c != null && c.moveToNext()) {
                String id = c.getString(0), name = c.getString(1), mime = c.getString(2);
                if (name == null || name.startsWith(".") || name.contains("/") || name.equals("..")) continue;
                File f = new File(dst, name);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) copyTree(tree, id, f, p);
                else {
                    p.step("Copying " + name);
                    try (InputStream in = cr.openInputStream(DocumentsContract.buildDocumentUriUsingTree(tree, id)); OutputStream o = new FileOutputStream(f)) {
                        byte[] b = new byte[1 << 16]; int n; while ((n = in.read(b)) > 0) o.write(b, 0, n);
                    }
                }
            }
        }
    }

    /* ---- helpers ---- */
    private static File findSetlist(File d, int depth) {
        if (new File(d, "setlist.json").isFile()) return d;
        if (depth > 3) return null;
        File[] k = d.listFiles(); if (k == null) return null;
        for (File f : k) if (f.isDirectory()) { File r = findSetlist(f, depth + 1); if (r != null) return r; }
        return null;
    }
    static String read(File f) throws Exception { return read(new FileInputStream(f)); }
    static String read(InputStream in) throws Exception {
        java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream(); byte[] b = new byte[65536]; int n;
        while ((n = in.read(b)) > 0) o.write(b, 0, n); in.close(); return o.toString("UTF-8");
    }
    static void write(File f, String s) throws Exception { try (FileOutputStream o = new FileOutputStream(f)) { o.write(s.getBytes("UTF-8")); } }
    static void deleteAll(File f) {
        if (f == null || !f.exists()) return;
        File[] k = f.listFiles(); if (k != null) for (File x : k) deleteAll(x);
        f.delete();
    }
}
