package com.morthane.rehearsal;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.provider.Settings;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/* ONE-CLICK UPDATE for the phone app.
   Looks at the newest release on GitHub (Morthane-Rehearsal-Android.json says which version its APK is).
   Newer than this app? The page shows UPDATE. One tap: the APK is downloaded and Android's own install
   screen opens (Android always asks to confirm an install; the first time it also asks to allow
   installs from this app). Same status shape as the desktop updater, so the page code is shared. */
class Updater {
    static final String BASE = "https://github.com/sparklesum/morthane-rehearsal/releases/latest/download/";
    final Activity act; final Runnable changed;
    final int currentCode; final String currentName;
    volatile int latestCode = 0; volatile String latestName = null;
    volatile boolean busy = false, waitingPermission = false; volatile String step = "", error = null;
    volatile double progress = 0; volatile long checked = 0;

    Updater(Activity a, Runnable changed) {
        act = a; this.changed = changed;
        int c = 0; String n = "?";
        try { android.content.pm.PackageInfo p = a.getPackageManager().getPackageInfo(a.getPackageName(), 0); c = p.versionCode; n = p.versionName; } catch (Exception e) {}
        currentCode = c; currentName = n;
    }

    boolean available() { return latestCode > currentCode; }

    String statusJson() {
        try {
            JSONObject o = new JSONObject();
            o.put("current", currentName); o.put("latest", latestName == null ? "" : latestName); o.put("available", available());
            o.put("busy", busy); o.put("step", step); o.put("progress", progress); o.put("checked", checked);
            if (error != null) o.put("error", error);
            return o.toString();
        } catch (Exception e) { return "{}"; }
    }

    private HttpURLConnection open(String url) throws Exception {
        for (int i = 0; i < 6; i++) {                                 // follow GitHub's redirects by hand (they change host)
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false); c.setConnectTimeout(15000); c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "Morthane-Rehearsal-Android");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) { url = new URL(new URL(url), c.getHeaderField("Location")).toString(); c.disconnect(); continue; }
            if (code != 200) { c.disconnect(); throw new Exception("GitHub answered " + code); }
            return c;
        }
        throw new Exception("too many redirects");
    }

    void check() {
        if (busy) return;
        new Thread(() -> {
            try {
                HttpURLConnection c = open(BASE + "Morthane-Rehearsal-Android.json");
                StringBuilder b = new StringBuilder(); byte[] buf = new byte[4096]; int n;
                try (InputStream in = c.getInputStream()) { while ((n = in.read(buf)) > 0) b.append(new String(buf, 0, n, "UTF-8")); }
                JSONObject j = new JSONObject(b.toString());
                latestCode = j.optInt("versionCode", 0); latestName = j.optString("versionName", "");
                error = null;
            } catch (Exception e) { error = "Could not check for updates: " + e.getMessage(); }
            checked = System.currentTimeMillis(); changed.run();
        }).start();
    }

    void install() {
        if (busy) return;
        if (!act.getPackageManager().canRequestPackageInstalls()) {   // first time: Android wants permission for this app
            waitingPermission = true; step = "Allow installs from Morthane Rehearsal, then come back"; changed.run();
            act.runOnUiThread(() -> act.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + act.getPackageName()))));
            return;
        }
        busy = true; error = null; progress = 0; step = "Downloading the new version…"; changed.run();
        new Thread(() -> {
            File apk = new File(act.getCacheDir(), "update.apk");
            try {
                HttpURLConnection c = open(BASE + "Morthane-Rehearsal-Android.apk");
                long total = c.getContentLengthLong(), got = 0; long last = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                    byte[] buf = new byte[65536]; int n;
                    while ((n = in.read(buf)) > 0) { out.write(buf, 0, n); got += n;
                        if (total > 0) progress = 0.95 * got / total;
                        if (System.currentTimeMillis() - last > 300) { last = System.currentTimeMillis(); changed.run(); } }
                }
                if (total > 0 && got != total) throw new Exception("the download broke off");
                step = "Opening the install screen…"; progress = 0.97; changed.run();
                PackageInstaller pi = act.getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                sp.setAppPackageName(act.getPackageName());
                int id = pi.createSession(sp);
                try (PackageInstaller.Session s = pi.openSession(id)) {
                    try (InputStream in = new FileInputStream(apk); OutputStream out = s.openWrite("morthane.apk", 0, apk.length())) {
                        byte[] buf = new byte[65536]; int n; while ((n = in.read(buf)) > 0) out.write(buf, 0, n); s.fsync(out);
                    }
                    Intent back = new Intent(act, MainActivity.class).setAction("com.morthane.rehearsal.UPDATE_STATUS").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
                    PendingIntent pend = PendingIntent.getActivity(act, 7, back, PendingIntent.FLAG_UPDATE_CURRENT | (android.os.Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0));
                    s.commit(pend.getIntentSender());
                }
                step = "Confirm the update on the install screen"; progress = 1;
            } catch (Exception e) {
                busy = false; error = "The update failed: " + e.getMessage() + ". The app keeps working; try again later.";
            }
            changed.run();
        }).start();
    }

    // the answer of Android's installer (comes back into MainActivity)
    void onStatus(Intent i) {
        int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = (Intent) i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) { confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); act.startActivity(confirm); }
            return;
        }
        busy = false;
        if (st != PackageInstaller.STATUS_SUCCESS) {
            String m = i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            error = st == PackageInstaller.STATUS_FAILURE_ABORTED ? "Update cancelled. Tap UPDATE to try again."
                : "The update failed" + (m != null ? ": " + m : "") + ". The app keeps working.";
        }
        changed.run();
    }

    // back from the settings screen: permission given? then go on by itself
    void onResume() {
        if (waitingPermission && act.getPackageManager().canRequestPackageInstalls()) { waitingPermission = false; install(); }
        else if (waitingPermission) { waitingPermission = false; step = ""; error = "Installs from Morthane Rehearsal are not allowed yet: tap UPDATE and switch on \"Allow from this source\"."; changed.run(); }
    }
}
