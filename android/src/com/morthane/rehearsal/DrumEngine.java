package com.morthane.rehearsal;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Process;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/* The drum sound engine: plays a drum sound for every hit from the drum module, all the time,
   with or without Drum Hero. MIDI goes straight from Midi.java to hit() here (no web page in between).
   One low-latency audio stream, a small mixer, velocity, hi-hat and cymbal chokes.
   Kits: the built-in one (assets/kit/default) or your own WAVs in files/kits/<name>/ with the same file names. */
class DrumEngine {
    static final String[] SOUNDS = {"kick", "snare", "snare_rim", "hh_closed", "hh_open", "hh_pedal", "tom1", "tom2", "tom3", "crash", "ride", "ride_bell", "china"};
    // General MIDI / Roland TD notes → sound (index in SOUNDS). Roland modules (TD-02, TD-07, ...) use these by default.
    private static final Map<Integer, Integer> NOTE = new HashMap<>();
    static {
        int[][] m = {{35, 0}, {36, 0}, {38, 1}, {40, 2}, {37, 2}, {39, 2}, {42, 3}, {22, 3}, {46, 4}, {26, 4}, {44, 5},
                     {48, 6}, {50, 6}, {47, 7}, {45, 7}, {43, 8}, {58, 8}, {41, 8}, {49, 9}, {55, 9}, {57, 9}, {52, 12},
                     {51, 10}, {59, 10}, {53, 11}};
        for (int[] p : m) NOTE.put(p[0], p[1]);
    }
    private static final int HH_CLOSED = 3, HH_OPEN = 4, HH_PEDAL = 5;

    private final Context ctx; private final SharedPreferences prefs;
    private volatile float[][] kit = new float[SOUNDS.length][];
    private int rate = 48000, block = 192;
    private AudioTrack track; private Thread thread; private volatile boolean running;
    volatile boolean on; volatile float volume;
    private String kitName;

    // voices: fixed pool, touched only under the lock (hit() comes from the MIDI thread, mix() from the audio thread)
    private static final int MAXV = 32;
    private final float[][] vs = new float[MAXV][]; private final int[] vpos = new int[MAXV], vsnd = new int[MAXV];
    private final float[] vgain = new float[MAXV], vfade = new float[MAXV];
    private final Object lock = new Object();
    // for the latency readout: time from the module's note to the sound starting into the stream
    private volatile long lastIn; private volatile float lastMs = -1; private volatile int lastNote = -1, hits;
    private String loadError = null;

    DrumEngine(Context c) {
        ctx = c; prefs = c.getSharedPreferences("drums", 0);
        on = prefs.getBoolean("on", true); volume = prefs.getFloat("vol", 0.8f); kitName = prefs.getString("kit", "default");
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        try { rate = Integer.parseInt(am.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)); } catch (Exception e) {}
        try { block = Integer.parseInt(am.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)); } catch (Exception e) {}
        if (block < 64 || block > 2048) block = 192;
    }

    void start() {
        if (running) return;
        loadKit(kitName);
        running = true;
        thread = new Thread(this::loop, "drum-engine"); thread.start();
    }
    void stop() { running = false; }

    /* ---------- the hits ---------- */
    void hit(int note, int vel, long tNanos) {
        if (!on) return;
        Integer s = NOTE.get(note); if (s == null) return;
        float[] smp = kit[s]; if (smp == null) return;
        float g = (float) Math.pow(vel / 127f, 1.6) * 0.9f + 0.03f;            // soft hit = soft sound
        synchronized (lock) {
            if (s == HH_CLOSED || s == HH_PEDAL) chokeLocked(HH_OPEN, 0.004f);  // closing the hi-hat stops the open one
            // same drum hit again: let the old one fade quickly so it doesn't pile up
            int free = -1, oldest = 0, sameCount = 0;
            for (int i = 0; i < MAXV; i++) {
                if (vs[i] == null) { if (free < 0) free = i; continue; }
                if (vsnd[i] == s && ++sameCount >= 3 && vfade[i] == 0) vfade[i] = 1f / (rate * 0.03f);
                if (vpos[i] > vpos[oldest]) oldest = i;
            }
            int v = free >= 0 ? free : oldest;
            vs[v] = smp; vpos[v] = 0; vsnd[v] = s; vgain[v] = g; vfade[v] = 0;
        }
        lastIn = tNanos > 0 ? tNanos : System.nanoTime(); lastNote = note; hits++;
    }
    /* a cymbal grabbed on the module (poly aftertouch) */
    void choke(int note) {
        Integer s = NOTE.get(note); if (s == null) return;
        synchronized (lock) { chokeLocked(s, 0.012f); }
    }
    private void chokeLocked(int s, float sec) {
        for (int i = 0; i < MAXV; i++) if (vs[i] != null && vsnd[i] == s && vfade[i] == 0) vfade[i] = 1f / (rate * sec);
    }

    /* ---------- the audio thread ---------- */
    private void loop() {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
        int min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_FLOAT);
        try {
            track = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
                .setBufferSizeInBytes(Math.max(min, block * 8 * 2))
                .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                .setTransferMode(AudioTrack.MODE_STREAM).build();
            try { track.setBufferSizeInFrames(block * 2); } catch (Exception e) {}   // as small as the phone allows
            track.play();
        } catch (Exception e) { loadError = "audio: " + e.getMessage(); running = false; return; }
        float[] mono = new float[block], out = new float[block * 2];
        while (running) {
            java.util.Arrays.fill(mono, 0);
            boolean started = false;
            synchronized (lock) {
                for (int i = 0; i < MAXV; i++) {
                    float[] s = vs[i]; if (s == null) continue;
                    if (vpos[i] == 0) started = true;
                    int p = vpos[i]; float g = vgain[i], f = vfade[i];
                    int n = Math.min(block, s.length - p);
                    for (int k = 0; k < n; k++) {
                        mono[k] += s[p + k] * g;
                        if (f > 0) { g -= f; if (g <= 0) { g = 0; n = k + 1; break; } }
                    }
                    vpos[i] = p + n; vgain[i] = g;
                    if (vpos[i] >= s.length || g <= 0) vs[i] = null;
                }
            }
            if (started && lastIn > 0) {               // note in → into the stream, plus what's still queued in front of it
                float queued = (track.getBufferSizeInFrames() + block) * 1000f / rate;
                lastMs = (System.nanoTime() - lastIn) / 1e6f + queued; lastIn = 0;
            }
            float vol = volume;
            for (int k = 0; k < block; k++) {
                float x = mono[k] * vol;
                x = x > 1 ? 1 : x < -1 ? -1 : (x - x * x * x / 3f) * 1.5f;      // gentle limiter, no hard clicks
                out[2 * k] = x; out[2 * k + 1] = x;
            }
            track.write(out, 0, out.length, AudioTrack.WRITE_BLOCKING);
        }
        try { track.stop(); track.release(); } catch (Exception e) {}
    }

    /* ---------- kits ---------- */
    File kitsDir() { return new File(ctx.getFilesDir(), "kits"); }
    String[] kitNames() {
        java.util.ArrayList<String> a = new java.util.ArrayList<>(); a.add("default");
        File[] d = kitsDir().listFiles(); if (d != null) for (File f : d) if (f.isDirectory()) a.add(f.getName());
        return a.toArray(new String[0]);
    }
    void loadKit(String name) {
        float[][] k = new float[SOUNDS.length][]; int missing = 0;
        for (int i = 0; i < SOUNDS.length; i++) {
            try {
                InputStream in = null;
                if (!"default".equals(name)) { File f = new File(new File(kitsDir(), name), SOUNDS[i] + ".wav"); if (f.isFile()) in = new FileInputStream(f); }
                if (in == null) in = ctx.getAssets().open("kit/default/" + SOUNDS[i] + ".wav");   // a sound your kit lacks: the built-in one
                k[i] = readWav(in, rate);
            } catch (Exception e) { missing++; }
        }
        kit = k; kitName = name; prefs.edit().putString("kit", name).apply();
        loadError = missing > 0 ? missing + " sounds could not load" : null;
    }

    /* WAV → float mono at the phone's own sample rate (16/24/32-bit PCM or 32-bit float, mono or stereo) */
    static float[] readWav(InputStream in, int outRate) throws Exception {
        ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[65536]; int n;
        while ((n = in.read(b)) > 0) o.write(b, 0, n); in.close();
        byte[] d = o.toByteArray();
        int p = 12, fmt = 1, ch = 1, sr = 48000, bits = 16, dataAt = -1, dataLen = 0;
        while (p + 8 <= d.length) {
            String id = new String(d, p, 4, "US-ASCII"); int len = le32(d, p + 4);
            if (id.equals("fmt ")) { fmt = le16(d, p + 8); ch = le16(d, p + 10); sr = le32(d, p + 12); bits = le16(d, p + 22); if (fmt == 0xFFFE) fmt = le16(d, p + 32); }
            if (id.equals("data")) { dataAt = p + 8; dataLen = Math.min(len, d.length - dataAt); break; }
            p += 8 + len + (len & 1);
        }
        if (dataAt < 0) throw new Exception("no audio in the wav");
        int bps = bits / 8, frames = dataLen / (bps * ch);
        float[] m = new float[frames];
        for (int i = 0; i < frames; i++) {
            float s = 0;
            for (int c = 0; c < ch; c++) {
                int q = dataAt + (i * ch + c) * bps;
                if (fmt == 3 && bits == 32) s += Float.intBitsToFloat(le32(d, q));
                else if (bits == 16) s += (short) le16(d, q) / 32768f;
                else if (bits == 24) s += ((d[q] & 0xff) | (d[q + 1] & 0xff) << 8 | d[q + 2] << 16) / 8388608f;
                else if (bits == 32) s += le32(d, q) / 2147483648f;
                else if (bits == 8) s += ((d[q] & 0xff) - 128) / 128f;
            }
            m[i] = s / ch;
        }
        if (sr == outRate) return m;
        double r = (double) sr / outRate; int len = (int) (frames / r);           // simple linear resample at load time
        float[] out = new float[len];
        for (int i = 0; i < len; i++) { double x = i * r; int a = (int) x; float f = (float) (x - a); out[i] = a + 1 < frames ? m[a] * (1 - f) + m[a + 1] * f : m[a]; }
        return out;
    }
    private static int le16(byte[] d, int p) { return (d[p] & 0xff) | (d[p + 1] & 0xff) << 8; }
    private static int le32(byte[] d, int p) { return (d[p] & 0xff) | (d[p + 1] & 0xff) << 8 | (d[p + 2] & 0xff) << 16 | (d[p + 3] & 0xff) << 24; }

    /* ---------- settings / readout for the page ---------- */
    void setOn(boolean v) { on = v; prefs.edit().putBoolean("on", v).apply(); }
    void setVolume(float v) { volume = Math.max(0, Math.min(1.5f, v)); prefs.edit().putFloat("vol", volume).apply(); }
    String stateJson(String devices) {
        try {
            JSONObject o = new JSONObject();
            o.put("on", on); o.put("volume", volume); o.put("kit", kitName); o.put("running", running);
            o.put("rate", rate); o.put("block", block); o.put("hits", hits); o.put("lastNote", lastNote);
            o.put("latency", lastMs < 0 ? JSONObject.NULL : Math.round(lastMs));
            o.put("buffer", Math.round((block * 3) * 1000f / rate));
            JSONArray k = new JSONArray(); for (String s : kitNames()) k.put(s); o.put("kits", k);
            o.put("devices", new JSONArray(devices));
            if (loadError != null) o.put("error", loadError);
            return o.toString();
        } catch (Exception e) { return "{}"; }
    }
}
