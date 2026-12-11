package com.morthane.rehearsal;

import android.content.Context;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicInteger;

/** The robot voice: spoken cue clips (song names, parts, counts) as wav files, and saying things out loud. */
public class Voice {
    private final File dir;
    private TextToSpeech tts;
    private volatile boolean ready;
    private final ArrayList<Runnable> waiting = new ArrayList<>();
    private final AtomicInteger busy = new AtomicInteger();
    public volatile int done, total, version;
    private String cueVoice = "";

    public Voice(Context ctx, File dir) {
        this.dir = dir; dir.mkdirs();
        tts = new TextToSpeech(ctx, status -> {
            if (status == TextToSpeech.SUCCESS) {
                tts.setLanguage(Locale.US);
                ready = true;
                synchronized (waiting) { for (Runnable r : waiting) r.run(); waiting.clear(); }
            }
        });
        tts.setOnUtteranceProgressListener(new Progress());
    }

    class Progress extends UtteranceProgressListener {
        @Override public void onStart(String id) {}
        @Override public void onDone(String id) { finished(id); }
        @Override public void onError(String id) { finished(id); }
    }

    private void whenReady(Runnable r) {
        synchronized (waiting) { if (ready) r.run(); else waiting.add(r); }
    }

    public static String slug(String s) {
        return s.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("^-|-$", "");
    }

    private void useVoice(String name) {
        if (name == null || name.isEmpty()) return;
        try { for (android.speech.tts.Voice v : tts.getVoices()) if (v.getName().equals(name)) { tts.setVoice(v); return; } } catch (Exception e) {}
    }

    // ---- clips ----
    private final java.util.HashMap<String, File[]> jobs = new java.util.HashMap<>();
    private void finished(String id) {
        File[] f; synchronized (jobs) { f = jobs.remove(id); }
        if (f != null) { if (f[0].exists()) f[0].renameTo(f[1]); }
        if (id.startsWith("clip:")) {
            done++;
            if (busy.decrementAndGet() == 0) version++;          // the app reloads the clips
        }
    }

    /** Make a clip for every phrase that has none yet (or all again with redo). */
    public void makeClips(String jsonList, boolean redo) {
        whenReady(() -> {
            try {
                JSONArray a = new JSONArray(jsonList);
                LinkedHashSet<String> list = new LinkedHashSet<>();
                for (int i = 0; i < a.length(); i++) list.add(a.getString(i));
                useVoice(cueVoice);
                tts.setSpeechRate(1.0f); tts.setPitch(0.8f);
                for (String text : list) {
                    File out = new File(dir, slug(text) + ".wav");
                    if (out.exists() && !redo) continue;
                    File tmp = new File(dir, slug(text) + ".new.wav");
                    String id = "clip:" + slug(text) + ":" + System.nanoTime();
                    synchronized (jobs) { jobs.put(id, new File[]{tmp, out}); }
                    busy.incrementAndGet(); total++;
                    String words = text.replaceAll("\\b(\\d+)\\b", " $1").toLowerCase(Locale.ROOT);
                    tts.synthesizeToFile(words, new Bundle(), tmp, id);
                }
            } catch (Exception e) { android.util.Log.e("Voice", "clips", e); }
        });
    }

    public boolean busy() { return busy.get() > 0; }

    public void setCueVoice(String name) { cueVoice = name == null ? "" : name; }

    /** Say something now (fun page, robot text box). rate: words per minute like the Mac (190 = normal), pitch 0..100. */
    public void say(String text, String voice, int rate, int pitch) {
        whenReady(() -> {
            useVoice(voice);
            tts.setSpeechRate(Math.max(0.3f, rate / 190f));
            tts.setPitch(0.5f + pitch / 100f);
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "say:" + System.nanoTime());
        });
    }

    public void stop() { if (ready) tts.stop(); }

    public String voices() {
        JSONArray a = new JSONArray();
        try {
            if (ready) for (android.speech.tts.Voice v : tts.getVoices()) {
                if (v.isNetworkConnectionRequired()) continue;
                JSONObject o = new JSONObject(); o.put("name", v.getName()); o.put("lang", v.getLocale().toLanguageTag()); a.put(o);
            }
        } catch (Exception e) {}
        return a.toString();
    }

    public void shutdown() { try { tts.shutdown(); } catch (Exception e) {} }
}
