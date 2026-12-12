package com.morthane.rehearsal;

import android.content.Context;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

/* MIDI from a drum module over USB (the TD-02, through a USB-C/OTG adapter) to the page.
   Android's browser engine has no Web MIDI, so this reads the module with Android's own MIDI
   and hands every note to the page (shim.js turns that into navigator.requestMIDIAccess for Drum Hero). */
class Midi {
    private final Context ctx; private final WebView web; private final DrumEngine engine; private final Handler ui = new Handler(Looper.getMainLooper());
    private MidiManager mm;
    private final Map<Integer, MidiDevice> open = new HashMap<>();
    private final Map<Integer, String> names = new HashMap<>();

    Midi(Context c, WebView w, DrumEngine e) { ctx = c; web = w; engine = e; }

    void start() {
        if (mm != null) return;
        if (!ctx.getPackageManager().hasSystemFeature("android.software.midi")) return;
        mm = (MidiManager) ctx.getSystemService(Context.MIDI_SERVICE);
        if (mm == null) return;
        for (MidiDeviceInfo d : mm.getDevices()) openDevice(d);
        mm.registerDeviceCallback(new MidiManager.DeviceCallback() {
            @Override public void onDeviceAdded(MidiDeviceInfo d) { openDevice(d); }
            @Override public void onDeviceRemoved(MidiDeviceInfo d) {
                MidiDevice m = open.remove(d.getId()); names.remove(d.getId());
                if (m != null) try { m.close(); } catch (Exception e) {}
                changed();
            }
        }, ui);
    }

    private void openDevice(MidiDeviceInfo d) {
        if (d.getOutputPortCount() == 0 || open.containsKey(d.getId())) return;
        Bundle p = d.getProperties();
        String name = p.getString(MidiDeviceInfo.PROPERTY_NAME);
        if (name == null) name = p.getString(MidiDeviceInfo.PROPERTY_PRODUCT, "MIDI device");
        final int id = d.getId(); final String nm = name;
        mm.openDevice(d, dev -> {
            if (dev == null) return;
            open.put(id, dev); names.put(id, nm);
            for (int i = 0; i < d.getOutputPortCount(); i++) {
                MidiOutputPort port = dev.openOutputPort(i);
                if (port != null) port.connect(new MidiReceiver() {
                    @Override public void onSend(byte[] msg, int off, int count, long ts) {
                        // note-ons (sound + page) and aftertouch (cymbal choke); a message can hold several events
                        for (int k = off; k < off + count; ) {
                            int st = msg[k] & 0xff;
                            if (st < 0x80) { k++; continue; }
                            int len = (st & 0xf0) == 0xc0 || (st & 0xf0) == 0xd0 ? 2 : st >= 0xf0 ? 1 : 3;
                            if (k + len > off + count) break;
                            if ((st & 0xf0) == 0xa0 && len == 3 && (msg[k + 2] & 0x7f) > 0) engine.choke(msg[k + 1] & 0x7f);   // cymbal grabbed
                            if ((st & 0xf0) == 0x90 && len == 3 && (msg[k + 2] & 0x7f) > 0) {
                                engine.hit(msg[k + 1] & 0x7f, msg[k + 2] & 0x7f, ts);   // the sound first, right here on the MIDI thread
                                final String js = "window.__midiMsg&&__midiMsg(" + id + "," + st + "," + (msg[k + 1] & 0x7f) + "," + (msg[k + 2] & 0x7f) + ")";
                                ui.post(() -> web.evaluateJavascript(js, null));
                            }
                            k += len;
                        }
                    }
                });
            }
            changed();
        }, ui);
    }

    private void changed() { ui.post(() -> web.evaluateJavascript("window.__midiState&&__midiState()", null)); }

    String devicesJson() {
        JSONArray a = new JSONArray();
        try { for (Map.Entry<Integer, String> e : names.entrySet()) { JSONObject o = new JSONObject(); o.put("id", e.getKey()); o.put("name", e.getValue()); a.put(o); } } catch (Exception e) {}
        return a.toString();
    }
    boolean supported() { return ctx.getPackageManager().hasSystemFeature("android.software.midi"); }
}
