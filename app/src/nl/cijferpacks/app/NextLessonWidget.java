package nl.cijferpacks.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.Locale;

/** Widget op het startscherm: de les van nu of de volgende, met lokaal en uitval. Leest het rooster dat de app of de achtergrondcheck heeft bewaard. */
public class NextLessonWidget extends AppWidgetProvider {
    static final String ACTION_TICK = "nl.cijferpacks.app.WIDGET_TICK";

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        update(ctx);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (ACTION_TICK.equals(intent.getAction())) update(ctx);
    }

    @Override
    public void onDisabled(Context ctx) {
        update(ctx); /* stopt de klok pas als er van geen enkele maat nog een widget staat */
    }

    /** Lessen bewaren: [{s, e, vak, lok, uit, uur}] met s/e in milliseconden. */
    /** Uiterlijk van de widget: achtergrond ("dark"/"light") en accentkleur van de app; daarna meteen opnieuw tekenen. */
    static void setLook(Context ctx, String theme, String accent, int alpha) {
        SharedPreferences.Editor ed = GradeChecker.prefs(ctx).edit();
        if (alpha >= 0 && alpha <= 100) ed.putInt("w_alpha", alpha);
        if ("light".equals(theme) || "dark".equals(theme)) ed.putString("w_theme", theme);
        if (accent != null && accent.matches("#[0-9a-fA-F]{6}")) ed.putString("w_accent", accent);
        ed.apply();
        update(ctx);
    }

    static void saveCache(Context ctx, JSONArray lessons, String accent) {
        SharedPreferences.Editor ed = GradeChecker.prefs(ctx).edit().putString("w_lessons", lessons.toString());
        if (accent != null && accent.matches("#[0-9a-fA-F]{6}")) ed.putString("w_accent", accent);
        ed.apply();
        update(ctx);
        Morning.schedule(ctx); /* nieuwe lessen bekend: de ochtendcontrole op de goede tijd zetten */
    }

    /** Lessen uit de app: alleen de geladen weken [[van, tot]] vervangen, bekende lessen van andere weken blijven staan. */
    static synchronized void saveWeeks(Context ctx, JSONArray lessons, String accent, JSONArray weeks) throws Exception {
        JSONArray prev;
        try { prev = new JSONArray(GradeChecker.prefs(ctx).getString("w_lessons", "[]")); } catch (Exception e) { prev = new JSONArray(); }
        long old = System.currentTimeMillis() - 86400000L;
        for (int i = 0; i < prev.length(); i++) {
            JSONObject o = prev.getJSONObject(i);
            boolean loaded = o.optLong("e") <= old;
            for (int w = 0; w < weeks.length() && !loaded; w++)
                loaded = o.optLong("s") >= weeks.getJSONArray(w).getLong(0) && o.optLong("s") < weeks.getJSONArray(w).getLong(1);
            if (!loaded) lessons.put(o);
        }
        saveCache(ctx, lessons, accent);
    }

    /** Vrije dagen en vakanties bewaren: [{s, e, t, v}], v = de titel zegt zelf dat je vrij bent. */
    static void saveFree(Context ctx, JSONArray free) {
        SharedPreferences sp = GradeChecker.prefs(ctx);
        if (free.toString().equals(sp.getString("w_free", ""))) return;
        sp.edit().putString("w_free", free.toString()).apply();
        update(ctx);
    }

    /* de vakantie of vrije dag van vandaag, of null */
    static JSONObject freeToday(SharedPreferences sp, long now) throws Exception {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        long from = GradeChecker.startOfDay(c), until = from + 86400000L;
        JSONArray all = new JSONArray(sp.getString("w_free", "[]"));
        JSONObject found = null;
        for (int i = 0; i < all.length(); i++) {
            JSONObject f = all.getJSONObject(i);
            if (f.optLong("s") < until && f.optLong("e") > from && (found == null || (!found.optBoolean("v") && f.optBoolean("v")))) found = f;
        }
        return found;
    }

    /* de drie maten: 3x1 (deze klasse), 2x2 (Square) en 4x1 (Wide); zelfde inhoud, andere indeling.
       Overal staat wat en waar je daarna hebt: "Daarna 3e uur · AK · b151" */
    static final Class<?>[] KINDS = { NextLessonWidget.class, Square.class, Wide.class };
    static final int[] LAYOUTS = { R.layout.widget_next, R.layout.widget_square, R.layout.widget_wide };
    /* witte achtergrond: eigen layouts. Een andere achtergrond met setInt nam MIUI niet over op een widget die er al stond
       (pas na opnieuw neerzetten); met een andere layout bouwt elke launcher de widget opnieuw op */
    static final int[] LAYOUTS_LIGHT = { R.layout.widget_next_light, R.layout.widget_square_light, R.layout.widget_wide_light };

    /** 2x2: vak groot, lokaal eronder, tijd en daarna. */
    public static class Square extends NextLessonWidget { }
    /** 4x1: alles op één regel. */
    public static class Wide extends NextLessonWidget { }

    static void update(Context ctx) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            boolean any = false;
            boolean light = "light".equals(GradeChecker.prefs(ctx).getString("w_theme", "dark"));
            for (int k = 0; k < KINDS.length; k++) {
                int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, KINDS[k]));
                if (ids == null || ids.length == 0) continue;
                any = true;
                /* alle maten dezelfde informatie: bovenaan het uur, en "daarna" (wat en waar) op de regel onder het vak */
                mgr.updateAppWidget(ids, build(ctx, (light ? LAYOUTS_LIGHT : LAYOUTS)[k], true));
            }
            if (!any) { AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE); if (am != null) am.cancel(tick(ctx)); }
        } catch (Throwable t) {
            CrashLog.write(ctx, "Widget", t);
        }
    }

    /** wide = de 3x1 en 4x1 (één rij hoog): bovenaan ook het uur, en op de tweede regel de les daarna (met zijn uur) in plaats van de tijden */
    static RemoteViews build(Context ctx, int layout, boolean wide) throws Exception {
        boolean showNext = !wide;
        SharedPreferences sp = GradeChecker.prefs(ctx);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), layout);
        int accent = Color.parseColor(sp.getString("w_accent", "#FFD34D"));
        v.setTextColor(R.id.w_when, accent);
        /* achtergrond zwart (standaard) of wit, in te stellen bij Meer → Thema; de accentkleur komt van de app */
        /* (de witte achtergrond en donkere tekst zitten in de *_light-layouts) een heel lichte accentkleur (geel, wit)
           is op wit slecht te lezen: dan wat donkerder */
        /* doorzichtigheid van de achtergrond (Meer → Thema → Widget): 100 = dicht, 0 = helemaal doorzichtig */
        int pct = Math.max(0, Math.min(100, sp.getInt("w_alpha", 100)));
        v.setInt(R.id.w_bg, "setImageAlpha", Math.round(255f * pct / 100f));
        /* alleen echt lichte kleuren (geel, lichtgroen, wit) aanpassen; de rest blijft precies jouw accentkleur */
        /* (getest met de echte contrastnorm: mintgroen viel er eerst buiten en was op wit slecht te lezen) */
        if ("light".equals(sp.getString("w_theme", "dark")) && onWhite(accent) < 4.5) v.setTextColor(R.id.w_when, darken(accent));

        Intent open = new Intent(ctx, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("tab", "rooster");
        v.setOnClickPendingIntent(R.id.w_root, PendingIntent.getActivity(ctx, 950, open /* eigen nummer: 900 is de testmelding */, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        boolean loaded = sp.contains("w_lessons"); /* leeg maar wel opgehaald = geen les, niet "nog laden" */
        JSONArray all = new JSONArray(sp.getString("w_lessons", "[]"));
        long now = System.currentTimeMillis();
        JSONObject cur = null, next = null, after = null;
        // gesorteerd op begintijd zoeken; lessen die uitvallen tellen als "volgende" alleen als er niets anders is
        java.util.List<JSONObject> list = new java.util.ArrayList<>();
        for (int i = 0; i < all.length(); i++) list.add(all.getJSONObject(i));
        java.util.Collections.sort(list, (a, b) -> Long.compare(a.optLong("s"), b.optLong("s")));
        boolean hadToday = false;
        for (JSONObject l : list) {
            long s = l.optLong("s"), e = l.optLong("e");
            if (l.optBoolean("uit")) { /* uitval telt niet als les gehad */ }
            else if (sameDay(s, now)) hadToday = true;
            if (e <= now) continue;
            if (s <= now && cur == null && !l.optBoolean("uit")) { cur = l; continue; }
            if (s > now) {
                if (next == null) next = l;
                else if (after == null) after = l; /* niet stoppen: hadToday moet alle lessen van vandaag zien */
            }
        }

        long boundary = now + 30 * 60000L;
        v.setViewVisibility(R.id.w_badge, View.GONE);
        v.setViewVisibility(R.id.w_next, View.GONE);
        v.setViewVisibility(R.id.w_lok, View.GONE);
        /* vakantie of vrije dag: geen les vandaag en de agenda zegt waarom. Zegt de titel zelf niet dat je vrij bent
           (bijv. een sportdag), dan alleen als het rooster daarna wel bekend is */
        JSONObject free = hadToday ? null : freeToday(sp, now), weer = null;
        for (JSONObject l : list) if (l.optLong("s") > now && !l.optBoolean("uit")) { weer = l; break; } /* de eerste les die doorgaat */
        if (free != null && !free.optBoolean("v") && weer == null) free = null;
        boolean square = layout == R.layout.widget_square || layout == R.layout.widget_square_light;
        boolean leeg = free == null && cur == null && next == null && loaded;
        /* "Geen les" is in de 2x2 iets te breed voor de grote letters */
        v.setTextViewTextSize(R.id.w_vak, android.util.TypedValue.COMPLEX_UNIT_SP, square ? (leeg ? 24 : 28) : layout == R.layout.widget_wide || layout == R.layout.widget_wide_light ? 22 : 20);
        JSONObject shown = free != null ? null : cur != null ? cur : next;
        // lokaal los rechts naast het vak, zodat het nooit wordt afgekapt
        if (shown != null && !shown.optBoolean("uit") && !shown.optString("lok", "").isEmpty()) {
            v.setViewVisibility(R.id.w_lok, View.VISIBLE);
            v.setTextViewText(R.id.w_lok, shown.optString("lok"));
        }
        if (free != null) {
            v.setTextViewText(R.id.w_when, free.optString("t", "Vrij"));
            v.setTextViewText(R.id.w_vak, "Vrij");
            v.setTextViewText(R.id.w_info, weer != null ? "Weer les " + dayWord(weer.optLong("s"), now).toLowerCase(Locale.ROOT) + " om " + time(weer.optLong("s")) : "Geniet ervan");
        } else if (cur != null) {
            long left = Math.max(1, (cur.optLong("e") - now + 59999) / 60000);
            v.setTextViewText(R.id.w_when, "Nu, " + (wide ? uurUp(cur) : "") + "nog " + left + " min");
            v.setTextViewText(R.id.w_vak, label(cur));
            v.setTextViewText(R.id.w_info, wide && next != null && sameDay(next.optLong("s"), now) ? daarna(next) : info(cur));
            if (next != null && showNext) {
                v.setViewVisibility(R.id.w_next, View.VISIBLE);
                v.setTextViewText(R.id.w_next, daarna(next));
            }
            boundary = Math.min(cur.optLong("e"), now + 5 * 60000L);
        } else if (next != null) {
            long s = next.optLong("s");
            /* "Straks om 10:40, 4e uur" / "Morgen om 08:50, 2e uur" */
            String uurN = wide ? next.optString("uur", "") : "";
            v.setTextViewText(R.id.w_when, (sameDay(s, now) ? "Straks" : dayWord(s, now)) + " om " + time(s) + (uurN.isEmpty() ? "" : ", " + uurN + "e uur"));
            v.setTextViewText(R.id.w_vak, label(next));
            v.setTextViewText(R.id.w_info, wide && after != null && sameDay(after.optLong("s"), s) ? daarna(after) : info(next));
            if (next.optBoolean("uit")) v.setViewVisibility(R.id.w_badge, View.VISIBLE);
            if (after != null && showNext && sameDay(after.optLong("s"), s)) {
                v.setViewVisibility(R.id.w_next, View.VISIBLE);
                v.setTextViewText(R.id.w_next, daarna(after));
            }
            boundary = s;
        } else {
            Calendar today = Calendar.getInstance();
            today.setTimeInMillis(now);
            int wd = today.get(Calendar.DAY_OF_WEEK);
            boolean weekend = !hadToday && loaded && (wd == Calendar.SATURDAY || wd == Calendar.SUNDAY);
            v.setTextViewText(R.id.w_when, weekend ? "Weekend" : "C.R.H");
            v.setTextViewText(R.id.w_vak, !loaded ? "Rooster" : weekend ? "Vrij" : "Geen les");
            v.setTextViewText(R.id.w_info, !loaded ? "Open de app om je rooster te laden" : hadToday ? "Je bent klaar voor vandaag" : "Open de app voor je rooster");
        }
        schedule(ctx, Math.max(now + 60000L, boundary + 1000L));
        return v;
    }

    /* contrast van een kleur op wit (zoals de contrastnorm: 4,5 of meer is goed leesbaar) */
    static double onWhite(int c) {
        double l = 0.2126 * lin(Color.red(c)) + 0.7152 * lin(Color.green(c)) + 0.0722 * lin(Color.blue(c));
        return 1.05 / (l + 0.05);
    }
    static double lin(int x) { double v = x / 255.0; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }

    /* zelfde kleur, maar donker genoeg om op wit te lezen. Iets donkerder én voller (meer verzadiging), zodat hij niet
       grijzig wordt zoals eerst; wit zelf (geen kleur) wordt gewoon donker */
    static int darken(int c) {
        float[] hsv = new float[3];
        Color.colorToHSV(c, hsv);
        if (hsv[1] < 0.08f) return 0xFF111114;
        hsv[1] = Math.min(1f, Math.max(hsv[1], 0.75f));
        hsv[2] = Math.min(hsv[2], 0.62f);
        /* sommige kleuren (groen, cyaan) zijn dan nog te licht: stapje voor stapje donkerder tot hij goed leesbaar is */
        while (onWhite(Color.HSVToColor(hsv)) < 4.5 && hsv[2] > 0.2f) hsv[2] -= 0.04f;
        return Color.HSVToColor(hsv);
    }

    static String label(JSONObject l) {
        String vak = l.optString("vak", "").toUpperCase(Locale.ROOT);
        return vak.isEmpty() ? "Les" : vak;
    }

    static String lok(JSONObject l) {
        String lok = l.optString("lok", "");
        return lok.isEmpty() ? "" : " · " + lok;
    }

    /** "3e uur, " voor de bovenste regel tijdens een les (leeg als het uur onbekend is) */
    static String uurUp(JSONObject l) {
        String uur = l.optString("uur", "");
        return uur.isEmpty() ? "" : uur + "e uur, ";
    }

    /** de les daarna op één regel: "Daarna NE in b065, 4e uur" (zonder uur: met de begintijd; uitval: "Daarna NE, valt uit") */
    static String daarna(JSONObject l) {
        String uur = l.optString("uur", ""), lk = l.optString("lok", "");
        String when = uur.isEmpty() ? "om " + time(l.optLong("s")) : uur + "e uur";
        if (l.optBoolean("uit")) return "Daarna " + label(l) + ", valt uit";
        return "Daarna " + label(l) + (lk.isEmpty() ? "" : " in " + lk) + ", " + when;
    }

    static String info(JSONObject l) {
        StringBuilder sb = new StringBuilder();
        String uur = l.optString("uur", "");
        /* "4e uur, 10:40–11:25" (en ", valt uit") */
        if (!uur.isEmpty()) sb.append(uur).append("e uur, ");
        sb.append(time(l.optLong("s"))).append("–").append(time(l.optLong("e")));
        if (l.optBoolean("uit")) sb.append(", valt uit");
        return sb.toString();
    }

    static String time(long ms) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(ms);
        return String.format(Locale.ROOT, "%02d:%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE));
    }

    static boolean sameDay(long a, long b) {
        Calendar x = Calendar.getInstance(), y = Calendar.getInstance();
        x.setTimeInMillis(a);
        y.setTimeInMillis(b);
        return x.get(Calendar.YEAR) == y.get(Calendar.YEAR) && x.get(Calendar.DAY_OF_YEAR) == y.get(Calendar.DAY_OF_YEAR);
    }

    static String dayWord(long s, long now) {
        if (sameDay(s, now + 86400000L)) return "Morgen";
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(s);
        /* verder dan een week (na een vakantie): "Maandag" alleen zegt dan niet welke, dus "ma 4 jan" */
        Calendar n = Calendar.getInstance();
        n.setTimeInMillis(now);
        /* in hele dagen (afronden: bij de zomertijd is een dag 23 of 25 uur) */
        if (Math.round((GradeChecker.startOfDay((Calendar) c.clone()) - GradeChecker.startOfDay(n)) / 86400000.0) > 6)
            return new String[] { "", "Zo", "Ma", "Di", "Wo", "Do", "Vr", "Za" }[c.get(Calendar.DAY_OF_WEEK)] + " " + c.get(Calendar.DAY_OF_MONTH) + " "
                    + new String[] { "jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec" }[c.get(Calendar.MONTH)];
        return new String[] { "", "Zondag", "Maandag", "Dinsdag", "Woensdag", "Donderdag", "Vrijdag", "Zaterdag" }[c.get(Calendar.DAY_OF_WEEK)];
    }

    static PendingIntent tick(Context ctx) {
        Intent i = new Intent(ctx, NextLessonWidget.class).setAction(ACTION_TICK);
        return PendingIntent.getBroadcast(ctx, 901, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** Volgende verversing: bij het begin of einde van een les (of elke 5 minuten tijdens een les, voor "nog X min"). */
    static void schedule(Context ctx, long at) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        am.setAndAllowWhileIdle(AlarmManager.RTC, at, tick(ctx));
    }
}
