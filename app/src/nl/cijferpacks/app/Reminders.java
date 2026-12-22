package nl.cijferpacks.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;

/**
 * Huiswerkherinneringen. Regels (uit de app): een standaardregel, per vak en per huiswerkitem.
 * Een regel: m = off | once | daily | every, d = aantal dagen, t = "HH:MM".
 *  once: één keer, d dagen voor de inleverdatum; daily: elke dag vanaf d dagen ervoor; every: om de d dagen tot de inleverdatum.
 * Android krijgt steeds een wekker voor de eerstvolgende herinnering (ReminderReceiver).
 */
public class Reminders {
    static final int ID_REMIND = 400;

    static class Due {
        long at; String id, vak, ond; boolean toets; long date;
    }

    /** Huiswerk bewaren (van de achtergrondcontrole of de app); oude items vallen weg. */
    static void mergeItems(Context ctx, JSONArray items) { mergeItems(ctx, items, 0, 0); }

    /** Met een periode (from..to, ms): dit is ál het huiswerk van school in die periode. Wat er eerder wel stond maar nu
     *  niet meer (door de docent weggehaald, bijv. een toets die niet doorgaat) gaat eruit, zodat daar geen herinnering
     *  meer voor komt. Eigen huiswerk ("own-...") blijft staan: dat komt niet van school. */
    static synchronized void mergeItems(Context ctx, JSONArray items, long from, long to) {
        try {
            SharedPreferences sp = GradeChecker.prefs(ctx);
            JSONObject all = new JSONObject(sp.getString("hw_items", "{}"));
            if (from > 0 && to > from) {
                java.util.Set<String> here = new java.util.HashSet<>();
                for (int i = 0; i < items.length(); i++) here.add(items.getJSONObject(i).optString("id"));
                List<String> gone = new ArrayList<>();
                Iterator<String> it0 = all.keys();
                while (it0.hasNext()) {
                    String id = it0.next();
                    long dt = all.getJSONObject(id).optLong("date");
                    if (!id.startsWith("own-") && dt >= from && dt < to && !here.contains(id)) gone.add(id);
                }
                for (String id : gone) all.remove(id);
            }
            for (int i = 0; i < items.length(); i++) {
                JSONObject it = items.getJSONObject(i);
                if (it.optLong("date") > 0) all.put(it.getString("id"), it);
            }
            long cutoff = GradeChecker.startOfDay(Calendar.getInstance()) - 86400_000L;
            JSONObject keep = new JSONObject();
            Iterator<String> k = all.keys();
            while (k.hasNext()) { String id = k.next(); JSONObject it = all.getJSONObject(id); if (it.optLong("date") >= cutoff) keep.put(id, it); }
            sp.edit().putString("hw_items", keep.toString()).apply();
        } catch (Exception ignored) { }
        schedule(ctx);
    }

    static void setRules(Context ctx, String json) {
        GradeChecker.prefs(ctx).edit().putString("hw_rules", json).apply();
        schedule(ctx);
    }

    static JSONObject ruleFor(JSONObject rules, String id, String vak) {
        JSONObject r = rules.optJSONObject("item") != null ? rules.optJSONObject("item").optJSONObject(id) : null;
        if (r == null && rules.optJSONObject("vak") != null) r = rules.optJSONObject("vak").optJSONObject(vak.toLowerCase(Locale.ROOT));
        if (r == null) r = rules.optJSONObject("def");
        return r;
    }

    /** Alle herinneringstijden vanaf 'from', gesorteerd. */
    static List<Due> compute(Context ctx, long from) {
        List<Due> out = new ArrayList<>();
        try {
            SharedPreferences sp = GradeChecker.prefs(ctx);
            JSONObject items = new JSONObject(sp.getString("hw_items", "{}"));
            JSONObject rules = new JSONObject(sp.getString("hw_rules", "{\"def\":{\"m\":\"once\",\"d\":1,\"t\":\"18:00\"}}"));
            JSONArray doneArr = rules.optJSONArray("done");
            java.util.Set<String> done = new java.util.HashSet<>();
            if (doneArr != null) for (int i = 0; i < doneArr.length(); i++) done.add(doneArr.optString(i));
            // zelf weer uitgevinkt terwijl school het als gemaakt heeft: toch herinneren
            JSONArray notArr = rules.optJSONArray("notDone");
            java.util.Set<String> notDone = new java.util.HashSet<>();
            if (notArr != null) for (int i = 0; i < notArr.length(); i++) notDone.add(notArr.optString(i));
            Iterator<String> keys = items.keys();
            while (keys.hasNext()) {
                String id = keys.next();
                if (done.contains(id)) continue;
                JSONObject it = items.getJSONObject(id);
                if (it.optBoolean("gemaakt") && !notDone.contains(id)) continue;
                JSONObject r = ruleFor(rules, id, it.optString("vak"));
                if (r == null) continue;
                String m = r.optString("m", "off");
                int d = Math.max(1, r.optInt("d", 1));
                String[] hm = r.optString("t", "18:00").split(":");
                int h = 18, mi = 0;
                try { h = Integer.parseInt(hm[0]); mi = Integer.parseInt(hm[1]); } catch (Exception ignored) { }
                long due = it.getLong("date");
                List<Integer> before = new ArrayList<>();
                if ("once".equals(m)) before.add(d);
                else if ("daily".equals(m)) for (int k = d; k >= 1; k--) before.add(k);
                else if ("every".equals(m)) for (int k = d; k <= 21; k += d) before.add(k);
                for (int k : before) {
                    Calendar c = Calendar.getInstance();
                    c.setTimeInMillis(due);
                    c.add(Calendar.DAY_OF_MONTH, -k);
                    c.set(Calendar.HOUR_OF_DAY, h); c.set(Calendar.MINUTE, mi); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
                    if (c.getTimeInMillis() <= from) continue;
                    Due x = new Due();
                    x.at = c.getTimeInMillis(); x.id = id; x.vak = it.optString("vak"); x.ond = it.optString("ond");
                    x.toets = it.optBoolean("toets"); x.date = due;
                    out.add(x);
                }
            }
        } catch (Exception ignored) { }
        out.sort((a, b) -> Long.compare(a.at, b.at));
        return out;
    }

    /** Wekker zetten voor de eerstvolgende herinnering. */
    static void schedule(Context ctx) {
        try {
            SharedPreferences sp = GradeChecker.prefs(ctx);
            if (sp.getLong("remind_last", 0) == 0) sp.edit().putLong("remind_last", System.currentTimeMillis()).apply();
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 0, new Intent(ctx, ReminderReceiver.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            am.cancel(pi);
            if (!GradeChecker.on(ctx, "n_remind")) return;
            List<Due> list = compute(ctx, System.currentTimeMillis());
            if (list.isEmpty()) return;
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, list.get(0).at, pi);
        } catch (Throwable t) {
            CrashLog.write(ctx, "Herinnering plannen", t);
        }
    }

    /** Herinneringen die sinds de vorige keer aan de beurt waren, als melding tonen. */
    static void fire(Context ctx) {
        SharedPreferences sp = GradeChecker.prefs(ctx);
        long last = sp.getLong("remind_last", System.currentTimeMillis() - 60_000L), now = System.currentTimeMillis();
        List<Due> due = new ArrayList<>();
        for (Due d : compute(ctx, last)) if (d.at <= now + 60_000L) due.add(d);
        sp.edit().putLong("remind_last", now + 60_000L).apply();
        if (!due.isEmpty() && GradeChecker.on(ctx, "n_remind")) {
            String title, text;
            if (due.size() == 1) {
                Due d = due.get(0);
                title = (d.toets ? "Toets " : "Huiswerk ") + when(d.date) + ": " + d.vak.toUpperCase(Locale.ROOT);
                text = d.ond.isEmpty() ? "Vergeet het niet." : d.ond;
            } else {
                List<String> parts = new ArrayList<>();
                for (Due d : due) parts.add(d.vak.toUpperCase(Locale.ROOT) + " (" + when(d.date) + ")");
                title = due.size() + " huiswerkherinneringen";
                text = GradeChecker.join(parts);
            }
            GradeChecker.show(ctx, ID_REMIND, title, text, "huiswerk", GradeChecker.mode(ctx, "remind"));
        }
        schedule(ctx);
    }

    /* ---------- eigen reminders (zelf getypt in de app) ---------- */
    /* een reminder: id, text, at (ms), rep = none | daily | days | weekly, n = om de hoeveel dagen/weken. Eenmalige verdwijnen na de melding, herhalende schuiven door. */
    static final int ID_OWN = 500;
    static final String ACTION_OWN = "nl.cijferpacks.app.OWN_REMINDER";

    static JSONArray ownList(Context ctx) {
        try { return new JSONArray(GradeChecker.prefs(ctx).getString("own_rem", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    static synchronized void setOwn(Context ctx, String json) {
        try { new JSONArray(json); } catch (Exception e) { return; }
        GradeChecker.prefs(ctx).edit().putString("own_rem", json).apply();
        scheduleOwn(ctx);
    }

    /* reminders horen bij het account: bij uitloggen apart gezet onder die leerling, en terug als die weer inlogt.
       own_owner = de sleutel van wie er nu is ingelogd (afgeleid van de naam uit het portaal) */
    static String ownerKey(String name) {
        return "own_rem_" + Integer.toHexString(name.trim().toLowerCase(Locale.ROOT).hashCode());
    }

    /** De app weet wie er is ingelogd. Andere leerling dan de vorige keer: diens eigen reminders laden. true = lijst veranderd. */
    static synchronized boolean setOwner(Context ctx, String name) {
        if (name == null || name.trim().isEmpty()) return false;
        SharedPreferences sp = GradeChecker.prefs(ctx);
        String key = ownerKey(name), cur = sp.getString("own_owner", "");
        if (key.equals(cur)) return false;
        SharedPreferences.Editor e = sp.edit();
        String list;
        if (!cur.isEmpty()) {
            e.putString(cur, sp.getString("own_rem", "[]"));
            list = sp.getString(key, "[]");
            e.remove("w_lessons"); /* de lessen van de vorige leerling niet in de widget laten staan */
        } else {
            /* nog niemand bekend (eerste keer, of net uitgelogd): wat er staat hoort bij deze leerling, plus wat er eerder voor hem bewaard is */
            JSONArray a = ownList(ctx);
            try { JSONArray saved = new JSONArray(sp.getString(key, "[]")); for (int i = 0; i < saved.length(); i++) a.put(saved.get(i)); } catch (Exception ignored) { }
            list = a.toString();
        }
        e.putString("own_rem", list).putString("own_owner", key).remove(key).commit();
        scheduleOwn(ctx);
        if (!cur.isEmpty()) NextLessonWidget.update(ctx);
        return true;
    }

    /** Uitloggen: de reminders van deze leerling wegzetten (ze gaan niet af tot hij weer inlogt). */
    static synchronized void logoutOwner(Context ctx) {
        SharedPreferences sp = GradeChecker.prefs(ctx);
        String cur = sp.getString("own_owner", "");
        if (cur.isEmpty()) return;
        sp.edit().putString(cur, sp.getString("own_rem", "[]")).remove("own_rem").remove("own_owner").commit();
        scheduleOwn(ctx);
    }

    static void scheduleOwn(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 1, new Intent(ctx, ReminderReceiver.class).setAction(ACTION_OWN), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            am.cancel(pi);
            JSONArray list = ownList(ctx);
            long next = Long.MAX_VALUE;
            for (int i = 0; i < list.length(); i++) {
                JSONObject r = list.getJSONObject(i);
                if (!r.optBoolean("fired")) next = Math.min(next, r.optLong("at", Long.MAX_VALUE));
            }
            if (next == Long.MAX_VALUE) return;
            /* precies op tijd als Android dat toestaat, anders een paar minuten speling */
            if (canExact(ctx)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pi);
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pi);
        } catch (Throwable t) {
            CrashLog.write(ctx, "Eigen reminder plannen", t);
        }
    }

    static boolean canExact(Context ctx) {
        if (android.os.Build.VERSION.SDK_INT < 31) return true;
        return ((AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE)).canScheduleExactAlarms();
    }

    static synchronized void fireOwn(Context ctx) {
        long now = System.currentTimeMillis();
        try {
            JSONArray list = ownList(ctx), keep = new JSONArray();
            boolean show = GradeChecker.on(ctx, "n_own");
            long today = GradeChecker.startOfDay(Calendar.getInstance());
            for (int i = 0; i < list.length(); i++) {
                JSONObject r = list.getJSONObject(i);
                long at = r.optLong("at");
                /* eenmalige die al geweest is: blijft nog 2 weken in het rooster staan (doorgestreept), daarna weg */
                if (r.optBoolean("fired")) { if (at >= today - 14 * 86400_000L) keep.put(r); continue; }
                if (at > now + 60_000L) { keep.put(r); continue; }
                /* meer dan 12 uur gemist (telefoon uit, of net weer ingelogd na een tijd): geen oude meldingen achter elkaar */
                if (show && at > now - 12 * 3600_000L) GradeChecker.show(ctx, ID_OWN + Math.abs(r.optString("id").hashCode() % 400), "Reminder", r.optString("text", "Reminder"), "rooster", GradeChecker.mode(ctx, "own"));
                String rep = r.optString("rep", "none");
                if ("none".equals(rep)) { r.put("fired", true); keep.put(r); continue; }
                Calendar c = Calendar.getInstance();
                c.setTimeInMillis(at);
                int n = Math.max(1, r.optInt("n", 1));
                int step = "weekly".equals(rep) ? 7 * n : "days".equals(rep) ? n : 1;
                while (c.getTimeInMillis() <= now + 60_000L) c.add(Calendar.DAY_OF_MONTH, step);
                r.put("at", c.getTimeInMillis());
                keep.put(r);
            }
            GradeChecker.prefs(ctx).edit().putString("own_rem", keep.toString()).apply();
        } catch (Exception e) {
            CrashLog.write(ctx, "Eigen reminder", e);
        }
        scheduleOwn(ctx);
    }

    static String when(long date) {
        long days = Math.round((date - GradeChecker.startOfDay(Calendar.getInstance())) / 86400_000.0);
        if (days <= 0) return "vandaag";
        if (days == 1) return "morgen";
        return "over " + days + " dagen";
    }

    public static class ReminderReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            final PendingResult pr = goAsync();
            final Context app = ctx.getApplicationContext();
            final boolean own = ACTION_OWN.equals(intent.getAction());
            new Thread(() -> {
                try { if (own) fireOwn(app); else fire(app); } catch (Throwable t) { CrashLog.write(app, "Herinnering", t); }
                pr.finish();
            }).start();
        }
    }

    /** Na een herstart van de telefoon of een update van de app zijn wekkers weg: opnieuw plannen. */
    public static class BootReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            try { schedule(ctx.getApplicationContext()); scheduleOwn(ctx.getApplicationContext()); GradeChecker.schedule(ctx.getApplicationContext()); } catch (Throwable ignored) { }
        }
    }
}
