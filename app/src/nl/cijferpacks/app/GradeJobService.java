package nl.cijferpacks.app;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.webkit.CookieManager;

/** Wordt door Android ongeveer elk half uur gestart om op nieuwe cijfers te controleren. */
public class GradeJobService extends JobService {
    @Override
    public boolean onStartJob(JobParameters params) {
        if (!GradeChecker.anyEnabled(this)) return false;
        final String types = plan(this);
        if (types == null) return false; // data besparen: deze keer overslaan, het volgende half uur weer kijken
        try {
            CookieManager.getInstance(); // op de hoofdthread initialiseren voordat de achtergrondthread hem gebruikt
        } catch (Throwable t) {
            CrashLog.write(this, "Achtergrondcontrole: WebView niet beschikbaar", t);
            return false;
        }
        new Thread(() -> {
            boolean retry = false;
            try {
                GradeChecker.runAll(this, true, types);
                /* pas na een gelukte controle: per onderdeel onthouden wanneer het voor het laatst is opgehaald */
                android.content.SharedPreferences.Editor ed = GradeChecker.prefs(this).edit();
                long now = System.currentTimeMillis();
                for (char t : types.toCharArray()) ed.putLong("last_" + t, now);
                ed.apply();
            } catch (java.io.IOException e) {
                retry = true; // geen internet of time-out: later opnieuw
            } catch (Throwable t) {
                CrashLog.write(this, "Achtergrondcontrole", t);
            }
            jobFinished(params, retry);
        }).start();
        return true;
    }

    /**
     * Wat deze keer op de achtergrond mag (null = overslaan). 's Nachts (23-6 uur) niets. Instellingen (Meer → Datagebruik):
     *  n_wifi_mode      op wifi elke "30" / "60" / "120" minuten, alles
     *  n_mob_X_mode     op 4G/5G per onderdeel (X = r rooster, c cijfers, h huiswerk): elke "60" / "150" / "240" minuten,
     *                   "open" = alleen als je de app opent of ververst, "off" = nooit (alleen op wifi)
     * Per onderdeel wordt onthouden wanneer het voor het laatst is opgehaald (last_X), dus ze lopen los van elkaar.
     */
    static String plan(android.content.Context ctx) {
        int h = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY);
        if (h >= 23 || h < 6) return null;
        android.content.SharedPreferences sp = GradeChecker.prefs(ctx);
        boolean mobile = onMobile(ctx);
        long now = System.currentTimeMillis();
        StringBuilder types = new StringBuilder();
        for (char t : "rch".toCharArray()) {
            String m = mobile ? mobileMode(ctx, t) : sp.getString("n_wifi_mode", "30");
            int mins;
            try { mins = Integer.parseInt(m); } catch (Exception e) { continue; } // "open" of "off": niet op de achtergrond
            if (now - sp.getLong("last_" + t, 0) >= (mins - 5) * 60000L) types.append(t); // 5 minuten speling: de taak komt nooit precies op tijd
        }
        return types.length() == 0 ? null : types.toString();
    }

    /** Stand per onderdeel op 4G/5G. Oude instellingen (één stand + welke onderdelen) worden overgenomen. */
    static String mobileMode(android.content.Context ctx, char t) {
        android.content.SharedPreferences sp = GradeChecker.prefs(ctx);
        String m = sp.getString("n_mob_" + t + "_mode", null);
        if (m != null) return m;
        String oldTypes = sp.getString("n_mobtypes_mode", null), oldMode = sp.getString("n_mobile_mode", null);
        if (oldTypes != null || oldMode != null) return (oldTypes == null ? "rc" : oldTypes).indexOf(t) >= 0 ? (oldMode == null ? "150" : oldMode) : "off";
        return t == 'h' ? "off" : "150"; // standaard: rooster en cijfers elke 2,5 uur, huiswerk alleen op wifi
    }

    /** Onderdelen die op 4G/5G op de achtergrond mogen (met een vaste tijd, dus niet "open" of "off"). */
    static String mobileTypes(android.content.Context ctx) {
        StringBuilder s = new StringBuilder();
        for (char t : "rch".toCharArray()) if (mobileMode(ctx, t).matches("\\d+")) s.append(t);
        return s.toString();
    }

    static boolean onMobile(android.content.Context ctx) {
        android.net.ConnectivityManager cm = ctx.getSystemService(android.net.ConnectivityManager.class);
        return cm == null || cm.isActiveNetworkMetered();
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }
}
