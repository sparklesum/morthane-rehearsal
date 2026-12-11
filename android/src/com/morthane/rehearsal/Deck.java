package com.morthane.rehearsal;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.util.Log;

import java.util.Arrays;
import java.util.concurrent.LinkedBlockingQueue;

/**
 * The Elgato Stream Deck + over USB, without Elgato's software.
 * 8 keys (120x120 JPEG), 4 dials, an 800x100 touch strip (JPEG).
 * Protocol as used by the open-source python-elgato-streamdeck library.
 */
public class Deck {
    public interface Listener {
        void onStatus(String status);                 // "connected", "none", "no permission", "error ..."
        void onKeys(boolean[] down);                  // all 8 keys
        void onDialTurn(int[] ticks);                 // 4 dials, signed ticks
        void onDialPush(boolean[] down);              // 4 dials
        void onTouch(int type, int x, int y, int xOut); // 1 short, 2 long, 3 drag
    }

    static final int VID = 0x0fd9, PID_PLUS = 0x0084;
    static final String ACTION_PERMISSION = "com.morthane.rehearsal.USB_PERMISSION";
    static final int REPORT_LEN = 1024;

    private final Context ctx;
    private final UsbManager usb;
    private final Listener listener;
    private UsbDevice device;
    private UsbDeviceConnection conn;
    private UsbInterface intf;
    private UsbEndpoint epIn, epOut;
    private volatile boolean running;
    private Thread reader, writer;
    private final LinkedBlockingQueue<byte[][]> queue = new LinkedBlockingQueue<>();
    private String status = "none";
    private boolean asked;

    public Deck(Context ctx, Listener l) {
        this.ctx = ctx; this.listener = l;
        this.usb = (UsbManager) ctx.getSystemService(Context.USB_SERVICE);
        IntentFilter f = new IntentFilter(ACTION_PERMISSION);
        f.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);
        f.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
        if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(rx, f, Context.RECEIVER_EXPORTED);
        else ctx.registerReceiver(rx, f);
    }

    public String status() { return status; }
    private void setStatus(String s) { status = s; listener.onStatus(s); }

    private final BroadcastReceiver rx = new Rx();
    class Rx extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent i) {
            String a = i.getAction();
            if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(a)) {
                UsbDevice d = i.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                if (d != null && device != null && d.getDeviceId() == device.getDeviceId()) close("none");
            } else if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(a)) {
                asked = false; find();
            } else if (ACTION_PERMISSION.equals(a)) {
                find();
            }
        }
    }

    /** Look for a Stream Deck + and open it (asks for permission the first time). */
    public synchronized void find() {
        if (conn != null) return;
        for (UsbDevice d : usb.getDeviceList().values()) {
            if (d.getVendorId() != VID || d.getProductId() != PID_PLUS) continue;
            if (!usb.hasPermission(d)) {
                setStatus("no permission");
                if (!asked) {
                    asked = true;
                    int flags = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
                    Intent it = new Intent(ACTION_PERMISSION); it.setPackage(ctx.getPackageName());
                    usb.requestPermission(d, PendingIntent.getBroadcast(ctx, 0, it, flags));
                }
                return;
            }
            open(d);
            return;
        }
        setStatus("none");
    }

    private void open(UsbDevice d) {
        try {
            UsbInterface hid = null;
            for (int i = 0; i < d.getInterfaceCount(); i++) {
                UsbInterface it = d.getInterface(i);
                if (it.getInterfaceClass() == UsbConstants.USB_CLASS_HID) { hid = it; break; }
            }
            if (hid == null) hid = d.getInterface(0);
            UsbEndpoint in = null, out = null;
            for (int i = 0; i < hid.getEndpointCount(); i++) {
                UsbEndpoint e = hid.getEndpoint(i);
                if (e.getDirection() == UsbConstants.USB_DIR_IN) in = e; else out = e;
            }
            UsbDeviceConnection c = usb.openDevice(d);
            if (c == null) { setStatus("error: can't open"); return; }
            if (!c.claimInterface(hid, true)) { c.close(); setStatus("error: busy"); return; }
            device = d; conn = c; intf = hid; epIn = in; epOut = out;
            running = true;
            feature(new byte[]{0x03, 0x02});                 // reset (clears the Elgato logo)
            brightness(85);
            reader = new Thread(this::readLoop, "deck-read"); reader.start();
            writer = new Thread(this::writeLoop, "deck-write"); writer.start();
            setStatus("connected");
        } catch (Exception e) {
            Log.e("Deck", "open", e); setStatus("error: " + e.getMessage());
        }
    }

    public synchronized void close(String why) {
        running = false;
        queue.clear();
        try { if (conn != null) { conn.releaseInterface(intf); conn.close(); } } catch (Exception e) {}
        conn = null; device = null;
        setStatus(why);
    }

    public void brightness(int percent) {
        feature(new byte[]{0x03, 0x08, (byte) Math.max(0, Math.min(100, percent))});
    }

    private void feature(byte[] head) {
        UsbDeviceConnection c = conn; if (c == null) return;
        byte[] p = Arrays.copyOf(head, 32);
        // HID SET_REPORT (feature), report id = first byte
        c.controlTransfer(0x21, 0x09, (0x03 << 8) | (p[0] & 0xff), intf.getId(), p, p.length, 500);
    }

    /** One key image: a 120x120 JPEG. */
    public void setKey(int key, byte[] jpeg) {
        int payload = REPORT_LEN - 8, page = 0, sent = 0, left = jpeg.length;
        java.util.ArrayList<byte[]> pkts = new java.util.ArrayList<>();
        while (left > 0) {
            int n = Math.min(left, payload);
            byte[] r = new byte[REPORT_LEN];
            r[0] = 0x02; r[1] = 0x07; r[2] = (byte) key; r[3] = (byte) (n == left ? 1 : 0);
            r[4] = (byte) (n & 0xff); r[5] = (byte) (n >> 8); r[6] = (byte) (page & 0xff); r[7] = (byte) (page >> 8);
            System.arraycopy(jpeg, sent, r, 8, n);
            pkts.add(r); sent += n; left -= n; page++;
        }
        enqueue("k" + key, pkts.toArray(new byte[0][]));
    }

    /** A piece of the touch strip: JPEG of w x h at x (the strip is 800 x 100). */
    public void setStrip(int x, int w, int h, byte[] jpeg) {
        int payload = REPORT_LEN - 16, page = 0, sent = 0, left = jpeg.length;
        java.util.ArrayList<byte[]> pkts = new java.util.ArrayList<>();
        while (left > 0) {
            int n = Math.min(left, payload);
            byte[] r = new byte[REPORT_LEN];
            r[0] = 0x02; r[1] = 0x0c;
            r[2] = (byte) (x & 0xff); r[3] = (byte) (x >> 8); r[4] = 0; r[5] = 0;
            r[6] = (byte) (w & 0xff); r[7] = (byte) (w >> 8); r[8] = (byte) (h & 0xff); r[9] = (byte) (h >> 8);
            r[10] = (byte) (n == left ? 1 : 0); r[11] = (byte) (page & 0xff); r[12] = (byte) (page >> 8);
            r[13] = (byte) (n & 0xff); r[14] = (byte) (n >> 8); r[15] = 0;
            System.arraycopy(jpeg, sent, r, 16, n);
            pkts.add(r); sent += n; left -= n; page++;
        }
        enqueue("s" + x, pkts.toArray(new byte[0][]));
    }

    // Newest image per key wins: an older picture still waiting for the same key is dropped.
    private final java.util.HashMap<String, byte[][]> pending = new java.util.HashMap<>();
    private void enqueue(String id, byte[][] pkts) {
        if (conn == null) return;
        synchronized (pending) {
            boolean waiting = pending.containsKey(id);
            pending.put(id, pkts);
            if (!waiting) queue.offer(new byte[][]{id.getBytes()});
        }
    }

    private void writeLoop() {
        while (running) {
            try {
                byte[][] tag = queue.poll(500, java.util.concurrent.TimeUnit.MILLISECONDS);
                if (tag == null) continue;
                String id = new String(tag[0]);
                byte[][] pkts;
                synchronized (pending) { pkts = pending.remove(id); }
                if (pkts == null) continue;
                UsbDeviceConnection c = conn; if (c == null) continue;
                for (byte[] p : pkts) {
                    int r = c.bulkTransfer(epOut, p, p.length, 500);
                    if (r < 0) { Log.w("Deck", "write failed"); break; }
                }
            } catch (InterruptedException e) { return; }
        }
    }

    private void readLoop() {
        byte[] buf = new byte[512];
        boolean[] keys = new boolean[8], dials = new boolean[4];
        while (running) {
            UsbDeviceConnection c = conn; if (c == null) break;
            int n = c.bulkTransfer(epIn, buf, buf.length, 250);
            if (n <= 0) continue;
            if (buf[0] != 0x01 || n < 5) continue;
            int type = buf[1] & 0xff;
            try {
                if (type == 0x00) {                                   // keys
                    boolean[] k = new boolean[8];
                    for (int i = 0; i < 8; i++) k[i] = buf[4 + i] != 0;
                    if (!Arrays.equals(k, keys)) { keys = k; listener.onKeys(k.clone()); }
                } else if (type == 0x02) {                            // touch strip
                    int ev = buf[4] & 0xff;
                    int x = (buf[6] & 0xff) | ((buf[7] & 0xff) << 8), y = (buf[8] & 0xff) | ((buf[9] & 0xff) << 8);
                    int xo = (buf[10] & 0xff) | ((buf[11] & 0xff) << 8);
                    listener.onTouch(ev, x, y, xo);
                } else if (type == 0x03) {                            // dials
                    if (buf[4] == 0x01) {
                        int[] t = new int[4];
                        for (int i = 0; i < 4; i++) t[i] = buf[5 + i];   // signed byte
                        listener.onDialTurn(t);
                    } else {
                        boolean[] d = new boolean[4];
                        for (int i = 0; i < 4; i++) d[i] = buf[5 + i] != 0;
                        if (!Arrays.equals(d, dials)) { dials = d; listener.onDialPush(d.clone()); }
                    }
                }
            } catch (Exception e) { Log.e("Deck", "read", e); }
        }
    }
}
