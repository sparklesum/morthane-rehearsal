package com.morthane.rehearsal;

import android.content.ContentResolver;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/* Drum Hero's Clone Hero songs on the phone (same as charts.js in the computer app): files/charts/<song>/ */
class Charts {
    final File dir;
    Charts(File filesDir) { dir = new File(filesDir, "charts"); dir.mkdirs(); }

    private static String safe(String s) { String r = s.replaceAll("[\\\\/:*?\"<>|]", "_").replaceAll("^\\.+", "").trim(); return r.isEmpty() ? "song" : r.substring(0, Math.min(r.length(), 120)); }
    private static String strip(String s) { return s == null ? "" : s.replaceAll("<[^>]+>", ""); }
    private static Map<String, String> ini(File f) {
        Map<String, String> m = new HashMap<>();
        try { for (String line : read(new FileInputStream(f)).split("\n")) { int i = line.indexOf('='); if (i > 0) m.put(line.substring(0, i).trim().toLowerCase(), line.substring(i + 1).trim()); } } catch (Exception e) {}
        return m;
    }
    static String read(InputStream in) throws java.io.IOException { return new String(bytes(in), "UTF-8"); }
    static byte[] bytes(InputStream in) throws java.io.IOException { ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[65536]; int n; while ((n = in.read(b)) > 0) o.write(b, 0, n); in.close(); return o.toByteArray(); }

    JSONObject describe(String id) throws Exception {
        File d = new File(dir, id); String[] files = d.list(); if (files == null) return null;
        String chart = null, iniName = null, art = null; JSONArray audio = new JSONArray();
        for (String pass : new String[]{"^notes\\.mid$", "^notes\\.chart$", ".*\\.mid$", ".*\\.chart$"}) {
            if (chart != null) break;
            for (String f : files) if (f.toLowerCase().matches(pass)) { chart = f; break; }
        }
        if (chart == null) return null;
        for (String f : files) { String l = f.toLowerCase();
            if (l.equals("song.ini")) iniName = f;
            if (l.matches("album\\.(png|jpe?g)")) art = f;
            if (l.matches(".*\\.(ogg|opus|mp3|wav|m4a|flac)$")) audio.put(f); }
        Map<String, String> m = iniName == null ? new HashMap<>() : ini(new File(d, iniName));
        JSONObject o = new JSONObject();
        o.put("id", id); o.put("chart", chart); o.put("audio", audio);
        String name = strip(m.get("name")); o.put("name", name.isEmpty() ? id : name);
        o.put("artist", strip(m.get("artist"))); o.put("charter", strip(m.containsKey("charter") ? m.get("charter") : m.get("frets")));
        o.put("length", num(m.get("song_length"))); o.put("delay", num(m.get("delay")));
        o.put("diffDrums", m.containsKey("diff_drums") ? num(m.get("diff_drums")) : JSONObject.NULL);
        o.put("proDrums", String.valueOf(m.get("pro_drums")).matches("(?i)1|true")); o.put("fiveLane", String.valueOf(m.get("five_lane_drums")).matches("(?i)1|true"));
        o.put("art", art == null ? JSONObject.NULL : art);
        return o;
    }
    private static double num(String s) { try { return Double.parseDouble(s); } catch (Exception e) { return 0; } }

    String listJson() {
        List<JSONObject> l = new ArrayList<>();
        File[] ds = dir.listFiles(); if (ds != null) for (File d : ds) if (d.isDirectory()) try { JSONObject o = describe(d.getName()); if (o != null) l.add(o); } catch (Exception e) {}
        l.sort((a, b) -> (a.optString("artist") + a.optString("name")).compareToIgnoreCase(b.optString("artist") + b.optString("name")));
        try { return new JSONObject().put("songs", new JSONArray(l)).toString(); } catch (Exception e) { return "{\"songs\":[]}"; }
    }

    /* a Clone Hero zip: every folder in it that holds a chart becomes a song */
    List<String> importZip(ContentResolver cr, Uri uri, String fallback) throws Exception {
        Map<String, Map<String, byte[]>> byDir = new LinkedHashMap<>();
        try (ZipInputStream z = new ZipInputStream(cr.openInputStream(uri))) {
            ZipEntry e; byte[] b = new byte[65536];
            while ((e = z.getNextEntry()) != null) {
                String n = e.getName().replace('\\', '/');
                if (e.isDirectory() || n.contains("__MACOSX") || n.endsWith(".DS_Store")) continue;
                int s = n.lastIndexOf('/'); String d = s < 0 ? "." : n.substring(0, s), f = n.substring(s + 1);
                ByteArrayOutputStream o = new ByteArrayOutputStream(); int k; while ((k = z.read(b)) > 0) o.write(b, 0, k);
                byDir.computeIfAbsent(d, x -> new LinkedHashMap<>()).put(f, o.toByteArray());
            }
        }
        List<String> added = new ArrayList<>();
        Pattern nm = Pattern.compile("(?im)^\\s*name\\s*=\\s*(.+)$"), ar = Pattern.compile("(?im)^\\s*artist\\s*=\\s*(.+)$");
        for (Map.Entry<String, Map<String, byte[]>> g : byDir.entrySet()) {
            boolean has = false; byte[] iniB = null;
            for (String f : g.getValue().keySet()) { String l = f.toLowerCase(); if (l.endsWith(".chart") || l.equals("notes.mid")) has = true; if (l.equals("song.ini")) iniB = g.getValue().get(f); }
            if (!has) continue;
            String name = g.getKey().equals(".") ? fallback : g.getKey().substring(g.getKey().lastIndexOf('/') + 1);
            if (iniB != null) { String t = new String(iniB, "UTF-8"); Matcher a = nm.matcher(t), c = ar.matcher(t);
                if (a.find()) name = (c.find() ? c.group(1).trim() + " - " : "") + a.group(1).trim(); }
            String id = safe(strip(name)); File d = new File(dir, id); d.mkdirs();
            for (Map.Entry<String, byte[]> f : g.getValue().entrySet()) try (FileOutputStream o = new FileOutputStream(new File(d, safe(f.getKey())))) { o.write(f.getValue()); }
            added.add(id);
        }
        if (added.isEmpty()) throw new Exception("no drum chart (notes.chart or notes.mid) in this zip");
        return added;
    }

    boolean remove(String id) {
        if (id.contains("/") || id.contains("..")) return false;
        File d = new File(dir, id); File[] fs = d.listFiles(); if (fs != null) for (File f : fs) f.delete();
        return d.delete();
    }
    File file(String rel) { if (rel.contains("..")) return null; File f = new File(dir, rel); return f.isFile() ? f : null; }
}
