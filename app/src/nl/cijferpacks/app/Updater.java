package nl.cijferpacks.app;

import android.app.DownloadManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;

/**
 * Updaten: Android downloadt de nieuwe APK van GitHub naar Downloads (met een melding in de balk). Daarna tik je zelf
 * op die melding (of op het bestand in Downloads) en kies je Installeren (zelfde ondertekening, dus je gegevens blijven).
 * De app installeert zelf niets en vraagt geen toestemming om apps te installeren: dat zag Google Play Protect
 * als verdacht (11-11-2026 en 24-11-2026). Omdat de app de download zelf heeft aangevraagd, mag hij hem na de
 * update ook weer weghalen (cleanup), zodat er niets in Downloads blijft staan.
 * Op Android 9 en ouder mag dat niet zonder opslagtoestemming: daar doet de browser de download, zoals eerst.
 * Het antwoord gaat naar de app als window.__cpUpd(stand, procent): busy | ready | download | fail.
 */
public class Updater {
    interface Report { void send(String state, int pct); }

    /* het project op GitHub; Ichthus-Plus is de oude naam (GitHub stuurt die vanzelf door) */
    static final String REPO = "wesssaa/W.S.P";
    static final String[] REPOS = { REPO, "wesssaa/Ichthus-Plus" };
    private static final String PREF = "updater", KEY = "download_id";

    /** Alleen downloads van ons eigen GitHub-project (onder de oude of de nieuwe naam). */
    static boolean allowed(String url) {
        if (url == null) return false;
        for (String r : REPOS) if (url.startsWith("https://github.com/" + r + "/releases/download/")) return true;
        return false;
    }

    static void install(MainActivity a, String url, Report report) {
        if (!allowed(url)) { report.send("fail", 0); return; }
        DownloadManager dm = (DownloadManager) a.getSystemService(Context.DOWNLOAD_SERVICE);
        if (Build.VERSION.SDK_INT < 29 || dm == null) { browser(a, url, report); return; }
        cleanup(a); /* een eerdere download die nooit is geïnstalleerd */
        String name = Uri.decode(url.substring(url.lastIndexOf('/') + 1)).replaceAll("[^A-Za-z0-9._+()-]", "_");
        final long id;
        try {
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            r.setTitle("C.R.H bijwerken");
            r.setDescription(name);
            r.setMimeType("application/vnd.android.package-archive");
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE); /* alleen de voortgang; klaar = onze eigen pop-upmelding */
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            id = dm.enqueue(r);
        } catch (Exception e) { browser(a, url, report); return; }
        a.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit().putLong(KEY, id).apply();
        report.send("busy", 0);
        /* voortgang laten zien tot Android klaar is */
        new Thread(() -> {
            int last = -1;
            android.content.SharedPreferences prefs = a.getSharedPreferences(PREF, Context.MODE_PRIVATE);
            for (int i = 0; i < 14400; i++) { /* hooguit 2 uur (bijv. een download die op wifi wacht) */
                try { Thread.sleep(500); } catch (InterruptedException e) { return; }
                if (prefs.getLong(KEY, -1) != id) return; /* inmiddels een nieuwere download gestart: die meldt zelf */
                int status, pct, reason;
                try (Cursor c = dm.query(new DownloadManager.Query().setFilterById(id))) {
                    if (c == null || !c.moveToFirst()) { report.send("fail", 0); return; }
                    status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                    long done = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                    long len = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                    pct = len > 0 ? (int) (done * 100 / len) : 0;
                    reason = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                } catch (Exception e) { report.send("fail", 0); return; }
                if (status == DownloadManager.STATUS_FAILED) {
                    /* oudere versies op GitHub hebben alleen Ichthus+.apk (van voor de naam C.R.H): dan die proberen */
                    String legacy = url.replaceFirst("/C\\.R\\.H-[^/]+\\.apk$", "/Ichthus%2B.apk");
                    if (reason == 404 && !legacy.equals(url)) { install(a, legacy, report); return; }
                    report.send("fail", 0); return;
                }
                if (status == DownloadManager.STATUS_SUCCESSFUL) { notifyReady(a, name); report.send("ready", 100); return; }
                if (pct != last) { last = pct; report.send("busy", pct); }
            }
            report.send("fail", 0);
        }).start();
    }

    private static final int NOTIF_ID = 7301;

    /** Pop-upmelding als de download klaar is: tik erop, dan opent Downloads waar je de nieuwe versie installeert.
     *  (De melding opent Downloads en niet de APK zelf: dan zou de app zelf installeren, en dat mag niet zonder toestemming.) */
    static void notifyReady(Context c, String name) {
        try {
            Intent dl = new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            PendingIntent pi = PendingIntent.getActivity(c, NOTIF_ID, dl, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            /* eigen kanaal "Updates", los van de meldingen over cijfers en huiswerk (zelf in te stellen in Android) */
            ensureChannel(c);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, "updates") : new Notification.Builder(c);
            b.setSmallIcon(R.drawable.ic_stat_card)
                .setContentTitle("Update klaar om te installeren")
                .setContentText("Tik hier, dan op " + name + " en kies Installeren.")
                .setStyle(new Notification.BigTextStyle().bigText("Tik hier, dan op " + name + " en kies Installeren. Na de update haalt C.R.H de download weer weg."))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .setPriority(Notification.PRIORITY_HIGH)
                .setDefaults(Notification.DEFAULT_ALL);
            nm.notify(NOTIF_ID, b.build());
        } catch (Exception ignored) { }
    }

    /** Kanaal "Updates" (pop-up). Op Xiaomi/Redmi/POCO staat "Zwevende meldingen" voor apps van buiten de Play Store
     *  standaard uit, ook bij een kanaal met hoge prioriteit; dat kun je alleen zelf aanzetten (openChannel). */
    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.createNotificationChannel(new android.app.NotificationChannel("updates", "Updates", NotificationManager.IMPORTANCE_HIGH));
    }

    /** De instellingen van het kanaal Updates openen (daar staat op Xiaomi "Zwevende meldingen"). */
    static void openChannel(Context c) {
        try {
            ensureChannel(c);
            c.startActivity(new Intent(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, c.getPackageName())
                .putExtra(android.provider.Settings.EXTRA_CHANNEL_ID, "updates")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) {
            try { c.startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, c.getPackageName()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) { }
        }
    }
    private static void browser(MainActivity a, String url, Report report) {
        a.openExternal(url);
        report.send("download", 100);
    }

    /** Downloads openen, waar je op de nieuwe versie tikt om hem te installeren. */
    static void openDownloads(Context c) {
        try { c.startActivity(new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) { }
    }

    /** Na de update: de gedownloade APK weghalen (alleen de download die de app zelf heeft aangevraagd). */
    static boolean cleanup(Context c) {
        android.content.SharedPreferences p = c.getSharedPreferences(PREF, Context.MODE_PRIVATE);
        long id = p.getLong(KEY, -1);
        try { NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE); if (nm != null) nm.cancel(NOTIF_ID); } catch (Exception ignored) { }
        if (id < 0) return false;
        boolean gone = false;
        try {
            DownloadManager dm = (DownloadManager) c.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm != null) gone = dm.remove(id) > 0; /* haalt ook het bestand uit Downloads */
        } catch (Exception ignored) { }
        p.edit().remove(KEY).apply();
        return gone;
    }
}
