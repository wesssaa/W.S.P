package nl.cijferpacks.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;

/**
 * Elke schooldag een uur voor je eerste les alles verversen (rooster, cijfers, huiswerk en de widget),
 * zodat je een melding over uitval of een ander lokaal krijgt voordat je op de fiets stapt.
 * De eerste les komt uit de bewaarde lessen (w_lessons); weet de app die niet, dan om 7:00 op een doordeweekse dag.
 */
public class Morning {
    static final String ACTION = "nl.cijferpacks.app.MORNING";

    /** Wanneer de volgende ochtendcontrole moet: een uur voor de eerste les die nog niet begonnen is. */
    static long next(Context ctx, long now) {
        long best = Long.MAX_VALUE;
        try {
            JSONArray all = new JSONArray(GradeChecker.prefs(ctx).getString("w_lessons", "[]"));
            /* per dag de vroegste les (uitval telt niet: dan begin je later) */
            java.util.Map<Long, Long> first = new java.util.HashMap<>();
            for (int i = 0; i < all.length(); i++) {
                JSONObject l = all.getJSONObject(i);
                if (l.optBoolean("uit")) continue;
                long s = l.optLong("s");
                Calendar c = Calendar.getInstance();
                c.setTimeInMillis(s);
                long day = GradeChecker.startOfDay(c);
                Long f = first.get(day);
                if (f == null || s < f) first.put(day, s);
            }
            for (long s : first.values()) {
                long at = s - 3600_000L;
                if (at > now + 60_000L && at < best) best = at;
            }
        } catch (Exception ignored) { }
        if (best != Long.MAX_VALUE) return best;
        /* geen lessen bekend: de eerstvolgende doordeweekse dag om 7:00 */
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        c.set(Calendar.HOUR_OF_DAY, 7); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
        while (c.getTimeInMillis() <= now + 60_000L || c.get(Calendar.DAY_OF_WEEK) == Calendar.SATURDAY || c.get(Calendar.DAY_OF_WEEK) == Calendar.SUNDAY)
            c.add(Calendar.DAY_OF_MONTH, 1);
        return c.getTimeInMillis();
    }

    static void schedule(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 3, new Intent(ctx, Receiver.class).setAction(ACTION), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            am.cancel(pi);
            if (GradeChecker.prefs(ctx).getString("w_lessons", null) == null && !GradeChecker.anyEnabled(ctx)) return;
            long at = next(ctx, System.currentTimeMillis());
            if (Reminders.canExact(ctx)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } catch (Throwable t) {
            CrashLog.write(ctx, "Ochtendcontrole plannen", t);
        }
    }

    public static class Receiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            final PendingResult pr = goAsync();
            final Context app = ctx.getApplicationContext();
            try { android.webkit.CookieManager.getInstance(); } catch (Throwable ignored) { } // op de hoofdthread, net als bij de gewone controle
            /* op mobiele data alleen wat daar mag (en niets met "alleen bij openen") */
            final boolean mobile = GradeJobService.onMobile(app);
            final String types = mobile ? GradeJobService.mobileTypes(app) : "rch"; /* op 4G/5G alleen wat daar een vaste tijd heeft */
            final boolean skip = false;
            /* eerst de volgende ochtend al plannen: duurt de controle te lang en stopt Android hem, dan is die niet kwijt */
            schedule(app);
            new Thread(() -> {
                if (!skip && !types.isEmpty()) try { GradeChecker.runAll(app, true, types); } catch (Throwable ignored) { /* geen internet of uitgelogd: de gewone controle probeert het later weer */ }
                NextLessonWidget.update(app);
                schedule(app);
                pr.finish();
            }).start();
        }
    }
}
