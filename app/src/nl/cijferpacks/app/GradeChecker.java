package nl.cijferpacks.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.webkit.CookieManager;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Achtergrondcontroles op het portaal (cijfers, huiswerk, rooster) en de meldingen daarvan.
 * Elke controle onthoudt wat hij de vorige keer zag; de eerste keer meldt hij niets.
 */
public class GradeChecker {
    static final String PREFS = "cijferpacks";
    static final int JOB_ID = 1;
    static final String PORTAL = "https://" + MainActivity.PORTAL_HOST;
    static final String P_CIJFERS = "/portaal/mijn_info/cijfers_en_examendossier";
    static final String P_HUISWERK = "/Portaal/Mijn_info/Huiswerk";
    static final String P_ROOSTER = "/Portaal/Roosters_en_toetsen/Lesrooster";

    static final Pattern GRADE = Pattern.compile("<span class=\"([^\"]*)wp3-cijfer[^\"]*\"\\s*>\\s*<a [^>]*?rel=\"([^\"]*)\"[^>]*>\\s*<span>([^<]*)</span>");
    static final Pattern PERIOD = Pattern.compile("<a [^>]*class=\"[^\"]*period-btn[^\"]*\"[^>]*href=\"([^\"]*)\"");
    static final Pattern FIELD = Pattern.compile("<td>(?:<strong>)?([^<:]+?)(?:</strong>)?(?:</u>)?</td>\\s*<td>:</td>\\s*<td>(?:<strong>)?([^<]*)");
    static final Pattern TR = Pattern.compile("(?s)<tr([^>]*)>(.*?)</tr>");
    static final Pattern TD = Pattern.compile("(?s)<td([^>]*)>(.*?)</td>");
    static final Pattern TH = Pattern.compile("(?s)<th[^>]*>(.*?)</th>");
    static final Pattern ROOSTER_KEY = Pattern.compile("(startdate\\d+)=");
    static final Pattern NL_DATE = Pattern.compile("(\\d{1,2})\\s+([a-z]{3})[a-z]*\\.?\\s+(\\d{4})");
    static final String[] MONTHS = { "jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec" };
    static final String[] DAYS = { "", "zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag" };

    static final int ID_GRADES = 100, ID_HW = 200, ID_ROOSTER = 300, ID_LOGIN = 400, ID_TEST = 900;

    /* ---------- instellingen ---------- */

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, 0);
    }

    /**
     * Per soort melding ("grades", "hw", "rooster") een stand: geluid, trillen, stil of uit.
     * Oudere versies hadden een aan/uit-schakelaar en één geluidsinstelling; die nemen we over.
     */
    static String mode(Context ctx, String type) {
        SharedPreferences sp = prefs(ctx);
        String m = sp.getString("n_" + type + "_mode", null);
        if (m != null) return m;
        if (!sp.getBoolean("n_" + type, true)) return "uit";
        return sp.getString("n_sound", "geluid");
    }

    static boolean on(Context ctx, String key) {
        if ("n_showgrade".equals(key)) return prefs(ctx).getBoolean(key, false);
        return !"uit".equals(mode(ctx, key.substring(2)));
    }

    /** Alles wat het instellingenscherm in de app nodig heeft, als JSON. */
    static String settingsJson(Context ctx) {
        try {
            JSONObject o = new JSONObject();
            for (String t : new String[] { "grades", "hw", "rooster", "remind", "own" }) o.put("n_" + t + "_mode", mode(ctx, t));
            o.put("exact", Reminders.canExact(ctx));
            o.put("n_showgrade", on(ctx, "n_showgrade"));
            for (char t : "rch".toCharArray()) o.put("n_mob_" + t + "_mode", GradeJobService.mobileMode(ctx, t));
            o.put("n_wifi_mode", prefs(ctx).getString("n_wifi_mode", "30"));
            o.put("allowed", ((NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE)).areNotificationsEnabled());
            return o.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    static void set(Context ctx, String key, String value) {
        SharedPreferences.Editor e = prefs(ctx).edit();
        if (key.endsWith("_mode")) e.putString(key, value);
        else e.putBoolean(key, "true".equals(value));
        e.apply();
        schedule(ctx);
        if (key.startsWith("n_remind")) Reminders.schedule(ctx);
    }

    static boolean anyEnabled(Context ctx) {
        return on(ctx, "n_grades") || on(ctx, "n_hw") || on(ctx, "n_rooster");
    }

    static void schedule(Context ctx) {
        JobScheduler js = ctx.getSystemService(JobScheduler.class);
        if (js == null) return;
        if (!anyEnabled(ctx)) { js.cancel(JOB_ID); return; }
        /* al ingepland met de huidige regels: niks doen (een oude taak zonder "niet bij bijna lege batterij" vervangen) */
        /* (batterij-voorwaarde bestaat pas vanaf Android 8; op Android 7 gaf dit een crash bij elke start) */
        boolean battery = Build.VERSION.SDK_INT >= 26;
        for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == JOB_ID && (!battery || j.isRequireBatteryNotLow())) return;
        JobInfo.Builder b = new JobInfo.Builder(JOB_ID, new ComponentName(ctx, GradeJobService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(30 * 60 * 1000L)
                /* lukt het niet (portaal of Zermelo even onbereikbaar): niet na 30 seconden alweer, maar na 10 minuten */
                .setBackoffCriteria(10 * 60 * 1000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .setPersisted(true);
        if (battery) b.setRequiresBatteryNotLow(true); /* batterij bijna leeg (± 15%): niet op de achtergrond kijken */
        js.schedule(b.build());
    }

    /* ---------- alles controleren ---------- */

    /** notify=false: alleen onthouden wat er nu staat (bijvoorbeeld als de app net open is gegaan). */
    static void runAll(Context ctx, boolean notify) throws Exception {
        runAll(ctx, notify, "rch");
    }

    /** types: welke onderdelen (r = rooster, c = cijfers, h = huiswerk); op 4G/5G kan dat minder zijn, zie GradeJobService. */
    /* nooit twee controles tegelijk (achtergrondtaak, ochtendcontrole en de app zelf): anders dubbele meldingen
       en dubbel dataverbruik. Loopt er al een, dan slaan we deze over */
    static final java.util.concurrent.atomic.AtomicBoolean RUNNING = new java.util.concurrent.atomic.AtomicBoolean(false);

    static void runAll(Context ctx, boolean notify, String types) throws Exception {
        if (!RUNNING.compareAndSet(false, true)) return;
        try { runAllInner(ctx, notify, types, true); } finally { RUNNING.set(false); seenAfterRun(ctx); }
    }

    /* een cijfer is in de app geopend: de cijfers (zonder melding) opnieuw onthouden. Loopt er net een controle, dan
       wordt dit niet overgeslagen maar meteen daarna gedaan (anders kwam er later alsnog een melding over dat cijfer) */
    static volatile boolean SEEN_PENDING;

    static void gradesSeen(Context ctx) throws Exception {
        if (!RUNNING.compareAndSet(false, true)) { SEEN_PENDING = true; return; }
        SEEN_PENDING = false;
        try { runAllInner(ctx, false, "c", false); } finally { RUNNING.set(false); }
    }

    private static void seenAfterRun(Context ctx) {
        if (!SEEN_PENDING) return;
        try { gradesSeen(ctx); } catch (Exception ignored) { }
    }

    /* agenda=false: alleen wat gevraagd is (bij een geopend cijfer hoeft de jaaragenda niet opnieuw opgehaald te worden) */
    static void runAllInner(Context ctx, boolean notify, String types, boolean agenda) throws Exception {
        CookieManager.getInstance();
        Exception first = null;
        if (types.contains("c")) try { checkGrades(ctx, notify && on(ctx, "n_grades")); } catch (LoggedOut e) { loggedOut(ctx, notify); return; } catch (Exception e) { first = e; }
        if (types.contains("h")) try { checkHomework(ctx, notify && on(ctx, "n_hw")); } catch (LoggedOut e) { loggedOut(ctx, notify); return; } catch (Exception e) { if (first == null) first = e; }
        if (types.contains("r")) try { checkRooster(ctx, notify && on(ctx, "n_rooster")); } catch (LoggedOut e) { loggedOut(ctx, notify); return; } catch (Exception e) { if (first == null) first = e; }
        /* het portaal antwoordde gewoon: ingelogd. Een eerdere "uitgelogd"-melding mag weg, en de teller begint opnieuw.
           Alleen als er echt in het portaal is gekeken: het rooster uit Zermelo (op 4G vaak het enige) zegt daar niks over */
        boolean portal = types.contains("c") || types.contains("h") || (types.contains("r") && prefs(ctx).getString("zm_token", "").isEmpty());
        if (portal && first == null && prefs(ctx).getInt("out_count", 0) > 0) schoolOk(ctx);
        if (agenda) refreshAgenda(ctx, false);
        persistPortalCookies();
        if (first != null) throw first;
    }

    static class LoggedOut extends Exception { }

    /** Weer ingelogd bij school (gezien op de achtergrond of in de app): de melding "Uitgelogd bij school" weg en de teller op 0 */
    static void schoolOk(Context ctx) {
        prefs(ctx).edit().putInt("out_count", 0).putBoolean("out_told", false).apply();
        try { ((android.app.NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(ID_LOGIN); } catch (Exception ignored) { }
    }

    /** Uitgelogd bij school (op de achtergrond gezien): één melding, pas als het twee keer achter elkaar zo is (één
     *  mislukte keer is vaak het portaal dat even hapert, of een inlog die nog wordt afgerond). Tikken opent Cijfers,
     *  waar de app vraagt om opnieuw in te loggen. Weer ingelogd: de melding verdwijnt (zie runAllInner). */
    static void loggedOut(Context ctx, boolean notify) {
        SharedPreferences sp = prefs(ctx);
        int n = sp.getInt("out_count", 0) + 1;
        sp.edit().putInt("out_count", n).apply();
        if (!notify || n < 2 || sp.getBoolean("out_told", false)) return;
        if (!on(ctx, "n_grades") && !on(ctx, "n_hw")) return;
        sp.edit().putBoolean("out_told", true).apply();
        /* met de stand (geluid/trillen/stil) van de soort die aan staat: cijfers, anders huiswerk */
        show(ctx, ID_LOGIN, "Uitgelogd bij school", "Tik om opnieuw in te loggen, dan krijg je weer meldingen over nieuwe cijfers en huiswerk.", "login", on(ctx, "n_grades") ? mode(ctx, "grades") : mode(ctx, "hw"));
    }

    /* ---------- cijfers ---------- */

    static void checkGrades(Context ctx, boolean notify) throws Exception {
        String base = get(PORTAL + P_CIJFERS, "som_cijfers");
        Matcher pm = PERIOD.matcher(base);
        Set<String> hrefs = new LinkedHashSet<>();
        while (pm.find()) hrefs.add(unescape(pm.group(1)));
        /* data sparen: meestal alleen de pagina van de actieve periode (die toont het portaal standaard); alle perioden
           eens per 6 uur (zo mis je ook geen cijfer in een periode die het portaal nog niet als actief aangeeft),
           of als de pagina niks opleverde */
        Set<String> known0 = prefs(ctx).getStringSet("known", null);
        /* nog niks bekend (net ingelogd): altijd alles, anders lijken oude cijfers uit andere perioden later "nieuw" */
        boolean full = !hrefs.isEmpty() && (known0 == null || known0.isEmpty()
                || System.currentTimeMillis() - prefs(ctx).getLong("grades_full_t", 0) > 6 * 3600_000L);
        Map<String, String[]> current = parseGrades(full ? fetchPeriods(hrefs) : java.util.Collections.singletonList(base));
        if (!full && current.isEmpty() && !hrefs.isEmpty()) { full = true; current = parseGrades(fetchPeriods(hrefs)); }
        if (full && !current.isEmpty()) prefs(ctx).edit().putLong("grades_full_t", System.currentTimeMillis()).apply();
        checkGradesFound(ctx, current, notify);
    }

    static List<String> fetchPeriods(Set<String> hrefs) throws Exception {
        List<String> htmls = new ArrayList<>();
        for (String h : hrefs) htmls.add(get(h.startsWith("?") ? PORTAL + P_CIJFERS + h : new URL(new URL(PORTAL + P_CIJFERS), h).toString(), "som_cijfers"));
        return htmls;
    }

    static Map<String, String[]> parseGrades(List<String> htmls) {
        Map<String, String[]> current = new LinkedHashMap<>(); // sleutel -> {cijfer, vak}
        for (String html : htmls) {
            Matcher m = GRADE.matcher(html);
            while (m.find()) {
                if (m.group(1).contains("triggerBubble")) continue; // samengevoegd SO-cijfer
                Map<String, String> f = fields(unescape(m.group(2)));
                String soort = f.getOrDefault("Toetssoort", "");
                String oms = f.getOrDefault("Beschrijving", "");
                if (soort.contains("apportcijfer") || oms.toLowerCase(Locale.ROOT).startsWith("rapportcijfer van")) continue;
                String k = f.getOrDefault("Onderdeel", "?") + "|" + f.getOrDefault("Periode", "") + "|" + f.getOrDefault("Toetscode", "") + "|" + oms;
                while (current.containsKey(k)) k += "+";
                current.put(k, new String[] { m.group(3).trim(), f.getOrDefault("Onderdeel", "") });
            }
        }
        return current;
    }

    static void checkGradesFound(Context ctx, Map<String, String[]> current, boolean notify) {
        // niks gevonden: de pagina laadde maar half of de sessie was verlopen. Dan niks onthouden,
        // anders lijken bij de volgende check al je cijfers "nieuw" (de melding met al je cijfers tegelijk)
        if (current.isEmpty()) return;

        Set<String> now = new HashSet<>();
        for (Map.Entry<String, String[]> e : current.entrySet()) now.add(e.getKey() + "=" + e.getValue()[0]);
        Set<String> known = prefs(ctx).getStringSet("known", null);
        // alles wat ooit gezien is blijft bekend; een cijfer dat even wegvalt en terugkomt is dus niet nieuw
        Set<String> all = new HashSet<>(now);
        if (known != null) all.addAll(known);
        prefs(ctx).edit().putStringSet("known", all).apply();
        if (known == null || known.isEmpty() || !notify) return;

        List<String[]> fresh = new ArrayList<>();
        for (Map.Entry<String, String[]> e : current.entrySet())
            if (!known.contains(e.getKey() + "=" + e.getValue()[0])) fresh.add(e.getValue());
        if (fresh.isEmpty()) return;

        boolean show = on(ctx, "n_showgrade");
        String title, text;
        if (fresh.size() == 1) {
            String[] g = fresh.get(0);
            title = show ? g[1] + ": " + g[0] : "Nieuw cijfer voor " + g[1] + "";
            text = show ? "Bekijk het in C.R.H." : "Tik om je cijfer te onthullen.";
        } else {
            List<String> parts = new ArrayList<>();
            for (String[] g : fresh) parts.add(show ? g[1] + " " + g[0] : g[1]);
            title = fresh.size() + " nieuwe cijfers";
            text = join(new ArrayList<>(new LinkedHashSet<>(parts))) + ". Tik om ze te onthullen.";
        }
        show(ctx, ID_GRADES, title, text, "packs");
    }

    /* ---------- huiswerk ---------- */

    static void checkHomework(Context ctx, boolean notify) throws Exception {
        Calendar mon = monday(Calendar.getInstance());
        Map<String, String[]> current = new LinkedHashMap<>(); // sleutel -> {vak, onderwerp, datum, tekst, toets}
        Map<String, Integer> weekOf = new java.util.HashMap<>(); // sleutel -> welke week (0 of 1)
        boolean[] weekOk = new boolean[2]; // die week echt uitgelezen (dan mag wat er niet meer staat uit de herinneringen)
        for (int w = 0; w < 2; w++) {
            Calendar c = (Calendar) mon.clone();
            c.add(Calendar.DAY_OF_MONTH, 7 * w);
            String html = get(PORTAL + P_HUISWERK + "?startdate=" + fmt(c) + "&done=all", "som_huiswerk");
            String sec = section(html, "som_huiswerk");
            String table = between(sec, "<table", "</table>");
            if (table == null) continue;
            List<String> heads = new ArrayList<>();
            Matcher th = TH.matcher(table);
            while (th.find()) heads.add(text(th.group(1)).toLowerCase(Locale.ROOT));
            /* tabel met kopjes = de pagina is goed geladen (zonder regels = die week geen huiswerk) */
            weekOk[w] = !heads.isEmpty();
            String body = between(table, "<tbody", "</tbody>");
            if (body == null) continue;
            Matcher tr = TR.matcher(body);
            while (tr.find()) {
                List<String> cells = new ArrayList<>();
                Matcher td = TD.matcher(tr.group(2));
                while (td.find()) cells.add(text(td.group(2)));
                if (cells.size() < 3) continue;
                String vak = cell(cells, heads, "vak"), ond = cell(cells, heads, "onderwerp"), dat = cell(cells, heads, "datum");
                String hw = cell(cells, heads, "huiswerk"), toets = cell(cells, heads, "toets"), gem = cell(cells, heads, "gemaakt");
                String k = vak + "|" + dat + "|" + ond;
                current.put(k, new String[] { vak, ond, dat, hw, toets.toLowerCase(Locale.ROOT).contains("ja") ? "1" : "", gem.toLowerCase(Locale.ROOT).matches(".*(ja|✓|x).*") ? "1" : "" });
                weekOf.put(k, w);
            }
        }

        /* voor de herinneringen: huiswerk met inleverdatum bewaren, per week. Een week die echt uitgelezen is, is
           compleet: wat er eerder stond en nu weg is (bijv. een toets die eruit is gehaald) krijgt geen herinnering meer */
        for (int w = 0; w < 2; w++) {
            org.json.JSONArray forRemind = new org.json.JSONArray();
            for (Map.Entry<String, String[]> e : current.entrySet()) {
                if (weekOf.get(e.getKey()) != w) continue;
                Calendar d = parseDate(e.getValue()[2]);
                if (d == null) continue;
                forRemind.put(new JSONObject().put("id", e.getKey()).put("vak", e.getValue()[0]).put("ond", e.getValue()[1])
                        .put("date", d.getTimeInMillis()).put("toets", !e.getValue()[4].isEmpty()).put("gemaakt", !e.getValue()[5].isEmpty()));
            }
            Calendar c = (Calendar) mon.clone();
            c.add(Calendar.DAY_OF_MONTH, 7 * w);
            long from = c.getTimeInMillis();
            c.add(Calendar.DAY_OF_MONTH, 7);
            if (weekOk[w]) Reminders.mergeItems(ctx, forRemind, from, c.getTimeInMillis());
            else Reminders.mergeItems(ctx, forRemind);
        }

        SharedPreferences sp = prefs(ctx);
        Set<String> known = sp.getStringSet("hw_known", null);
        Set<String> now = new HashSet<>();
        for (Map.Entry<String, String[]> e : current.entrySet()) now.add(e.getKey() + "\u0001" + e.getValue()[3]);
        /* tot waar keken we de vorige keer? Op zaterdag schuift het venster een week op; huiswerk in die nieuwe week
           is dan niet "net toegevoegd" (dat kan er al weken staan), dus daarover geen melding */
        Calendar endCal = (Calendar) mon.clone();
        endCal.add(Calendar.DAY_OF_MONTH, 14);
        long prevEnd = sp.getLong("hw_win_end", 0), winEnd = endCal.getTimeInMillis();
        sp.edit().putStringSet("hw_known", now).putLong("hw_win_end", winEnd).apply();
        if (known == null || !notify) return;
        if (prevEnd > 0 && prevEnd < winEnd) {
            java.util.Iterator<Map.Entry<String, String[]>> it = current.entrySet().iterator();
            while (it.hasNext()) { Calendar d = parseDate(it.next().getValue()[2]); if (d != null && d.getTimeInMillis() >= prevEnd) it.remove(); }
        }

        Set<String> knownKeys = new HashSet<>();
        for (String s : known) knownKeys.add(s.split("\u0001", 2)[0]);
        List<String[]> added = new ArrayList<>(), changed = new ArrayList<>();
        for (Map.Entry<String, String[]> e : current.entrySet()) {
            String sig = e.getKey() + "\u0001" + e.getValue()[3];
            if (known.contains(sig)) continue;
            if (knownKeys.contains(e.getKey())) changed.add(e.getValue()); else added.add(e.getValue());
        }
        if (added.size() + changed.size() == 0) return;
        String title, text;
        if (added.size() + changed.size() == 1) {
            String[] h = added.isEmpty() ? changed.get(0) : added.get(0);
            String what = h[4].isEmpty() ? "huiswerk" : "toets";
            title = (added.isEmpty() ? "Aantekening bij " + what + ": " : "Nieuw " + what + ": ") + h[0].toUpperCase(Locale.ROOT);
            text = h[1] + " · " + h[2] + (h[3].isEmpty() ? "" : "\n" + h[3]);
        } else {
            List<String> subj = new ArrayList<>();
            for (String[] h : added) subj.add(h[0].toUpperCase(Locale.ROOT));
            for (String[] h : changed) subj.add(h[0].toUpperCase(Locale.ROOT));
            title = (added.size() > 0 ? added.size() + "x nieuw huiswerk" : "") + (added.size() > 0 && changed.size() > 0 ? ", " : "") + (changed.size() > 0 ? changed.size() + "x aangepast" : "");
            text = join(new ArrayList<>(new LinkedHashSet<>(subj)));
        }
        show(ctx, ID_HW, title, text, "huiswerk");
    }

    /* ---------- rooster (uitval en wijzigingen) ---------- */

    static void checkRooster(Context ctx, boolean notify) throws Exception {
        SharedPreferences sp = prefs(ctx);
        if (!sp.getString("zm_token", "").isEmpty()) { checkZermelo(ctx, notify); return; }
        String key = sp.getString("rooster_key", null);
        if (key == null) {
            String base = get(PORTAL + P_ROOSTER, "som_rooster");
            Matcher m = ROOSTER_KEY.matcher(section(base, "som_rooster"));
            key = m.find() ? m.group(1) : "startdate";
            sp.edit().putString("rooster_key", key).apply();
        }
        Calendar today = Calendar.getInstance();
        Calendar mon = monday(today);
        // vandaag en de komende twee dagen (in het weekend: de volgende week)
        long from = startOfDay(today), until = from + 3L * 86400000L;
        Map<String, String> current = new LinkedHashMap<>(); // "datum|uur" -> "vak|lokaal|klasse"
        Set<String> daysSeen = new HashSet<>();
        for (int w = 0; w < 2; w++) {
            Calendar c = (Calendar) mon.clone();
            c.add(Calendar.DAY_OF_MONTH, 7 * w);
            String html = get(PORTAL + P_ROOSTER + "?" + key + "=" + fmt(c), "som_rooster");
            String sec = section(html, "som_rooster");
            String[] parts = sec.split("wp3-portlet-table-wrapper");
            for (int i = 1; i < parts.length; i++) {
                String p = parts[i];
                String head = between(p, "wp3-portlet-table-data-currday", "</table>");
                Calendar d = head == null ? null : parseDate(text(head));
                if (d == null) continue;
                long t = d.getTimeInMillis();
                if (t < from || t >= until) continue;
                String dk = fmt(d);
                daysSeen.add(dk);
                String body = between(p, "<tbody", "</tbody>");
                if (body == null) continue;
                Matcher tr = TR.matcher(body);
                while (tr.find()) {
                    String cls = attr(tr.group(1), "class");
                    String uur = tdByClass(tr.group(2), "hour"), vak = tdByClass(tr.group(2), "course"), lok = tdByClass(tr.group(2), "classroom");
                    if (vak.isEmpty() && uur.isEmpty()) continue;
                    String rowText = text(tr.group(2)).toLowerCase(Locale.ROOT);
                    boolean uitval = (cls + " " + rowText).matches("(?s).*(vervall|vervalt|uitval|cancel).*");
                    current.put(dk + "|" + uur + "|" + vak, vak + "|" + lok + "|" + (uitval ? "uitval" : cls));
                }
            }
        }

        String prevRaw = sp.getString("rooster_snap", null);
        JSONObject snap = new JSONObject();
        for (Map.Entry<String, String> e : current.entrySet()) snap.put(e.getKey(), e.getValue());
        sp.edit().putString("rooster_snap", snap.toString()).putStringSet("rooster_days", daysSeen).apply();
        if (prevRaw == null || !notify) return;

        JSONObject prev = new JSONObject(prevRaw);
        Set<String> prevDays = sp.getStringSet("rooster_days_prev", null);
        List<String> msgs = new ArrayList<>();
        boolean anyUitval = false;
        for (Map.Entry<String, String> e : current.entrySet()) {
            String[] now = e.getValue().split("\\|", -1), k = e.getKey().split("\\|", -1);
            String before = prev.optString(e.getKey(), null);
            if ("uitval".equals(now[2]) && (before == null || !before.endsWith("|uitval"))) {
                msgs.add(dayLabel(k[0]) + " " + k[1] + "e uur " + now[0].toUpperCase(Locale.ROOT) + " valt uit");
                anyUitval = true;
            } else if (before != null) {
                String[] b = before.split("\\|", -1);
                if (!b[1].equals(now[1]) && !now[1].isEmpty()) msgs.add(dayLabel(k[0]) + " " + k[1] + "e uur " + now[0].toUpperCase(Locale.ROOT) + ": lokaal " + now[1]);
            }
        }
        // lessen die eerder in het rooster stonden en nu weg zijn (alleen voor dagen die we toen ook zagen)
        java.util.Iterator<String> it = prev.keys();
        while (it.hasNext()) {
            String pk = it.next();
            String[] k = pk.split("\\|", -1);
            if (!daysSeen.contains(k[0]) || current.containsKey(pk)) continue;
            Calendar d = parseDmy(k[0]);
            if (d == null || d.getTimeInMillis() < from) continue;
            msgs.add(dayLabel(k[0]) + " " + k[1] + "e uur " + k[2].toUpperCase(Locale.ROOT) + " staat niet meer in je rooster");
            anyUitval = true;
        }
        if (msgs.isEmpty()) return;
        String title = msgs.size() == 1 ? (anyUitval ? "Uitval" : "Roosterwijziging") : msgs.size() + " roosterwijzigingen";
        show(ctx, ID_ROOSTER, title + "", join(msgs), "rooster");
    }

    /** Zermelo geeft per les direct aan of hij uitvalt; we vergelijken vandaag t/m overmorgen met de vorige keer. */
    static void checkZermelo(Context ctx, boolean notify) throws Exception {
        checkZermelo(ctx, notify, true);
    }

    static void checkZermelo(Context ctx, boolean notify, boolean mayRenew) throws Exception {
        SharedPreferences sp = prefs(ctx);
        String school = sp.getString("zm_school", ""), token = sp.getString("zm_token", "");
        Calendar today = Calendar.getInstance();
        long from = startOfDay(today) / 1000, until = from + 3 * 86400;
        HttpURLConnection c = (HttpURLConnection) new URL("https://" + school + ".zportal.nl/api/v3/appointments?user=~me&valid=true&start="
                + from + "&end=" + until + "&access_token=" + java.net.URLEncoder.encode(token, "UTF-8")).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        int code = c.getResponseCode();
        if (code == 401 || code == 403) {
            c.disconnect();
            if (mayRenew && renewZermeloSso(ctx)) checkZermelo(ctx, notify, false);
            return; // anders: de app vraagt om opnieuw in te loggen
        }
        if (code != 200) { c.disconnect(); throw new java.io.IOException("Zermelo HTTP " + code); }
        org.json.JSONArray data = new JSONObject(read(c.getInputStream())).getJSONObject("response").getJSONArray("data");
        c.disconnect();

        /* intussen uitgelogd of een andere koppeling: dit antwoord hoort bij de vorige */
        if (!token.equals(sp.getString("zm_token", ""))) return;

        JSONObject snap = new JSONObject();
        Map<String, String[]> info = new HashMap<>(); // sleutel -> {dag, uur, vak}
        org.json.JSONArray widget = new org.json.JSONArray();
        for (int i = 0; i < data.length(); i++) {
            JSONObject a = data.getJSONObject(i);
            if ("choice".equals(a.optString("type"))) continue;
            long start = a.optLong("start");
            String k = a.optString("appointmentInstance", "") + "@" + start;
            String vak = joinArr(a.optJSONArray("subjects")), lok = joinArr(a.optJSONArray("locations"));
            snap.put(k, vak + "|" + lok + "|" + (a.optBoolean("cancelled") ? "uitval" : "") + "|" + a.optString("changeDescription", ""));
            Calendar d = Calendar.getInstance();
            d.setTimeInMillis(start * 1000);
            String uur = a.optString("startTimeSlotName", "").replaceAll("^\\D+", "").replaceFirst("^0+(?=\\d)", "");
            info.put(k, new String[] { fmt(d), uur.isEmpty() ? String.format(Locale.ROOT, "%02d:%02d", d.get(Calendar.HOUR_OF_DAY), d.get(Calendar.MINUTE)) : uur + "e uur", vak });
            widget.put(new JSONObject().put("s", start * 1000).put("e", a.optLong("end") * 1000).put("vak", vak).put("lok", lok).put("uit", a.optBoolean("cancelled")).put("uur", uur));
        }
        /* de widget kent meer weken (van de app); hier zijn maar 3 dagen opgehaald. Alleen die dagen vervangen en de rest laten
           staan, anders stond er vrijdagavond tot maandag "Geen lessen meer" */
        synchronized (NextLessonWidget.class) { /* niet tegelijk met lessen die de app stuurt */
        org.json.JSONArray merged = new org.json.JSONArray();
        long fromMs = from * 1000, untilMs = until * 1000, old = System.currentTimeMillis() - 86400000L;
        try {
            org.json.JSONArray prev = new org.json.JSONArray(sp.getString("w_lessons", "[]"));
            for (int i = 0; i < prev.length(); i++) {
                JSONObject o = prev.getJSONObject(i);
                long s = o.optLong("s"), e = o.optLong("e");
                if ((s < fromMs || s >= untilMs) && e > old) merged.put(o);
            }
        } catch (Exception ignored) { }
        for (int i = 0; i < widget.length(); i++) merged.put(widget.get(i));
        /* ook opslaan als school de laatste lessen heeft weggehaald */
        if (merged.length() > 0 || sp.contains("w_lessons")) NextLessonWidget.saveCache(ctx, merged, null);
        }
        String prevRaw = sp.getString("zm_snap", null);
        sp.edit().putString("zm_snap", snap.toString()).apply();
        if (prevRaw == null || !notify) return;

        JSONObject prev = new JSONObject(prevRaw);
        List<String> msgs = new ArrayList<>();
        boolean anyUitval = false;
        java.util.Iterator<String> it = snap.keys();
        while (it.hasNext()) {
            String k = it.next();
            String[] now = snap.getString(k).split("\\|", -1), in = info.get(k);
            String label = dayLabel(in[0]) + " " + in[1] + " " + in[2].toUpperCase(Locale.ROOT);
            String before = prev.optString(k, null);
            if (before == null) continue;
            String[] b = before.split("\\|", -1);
            if ("uitval".equals(now[2]) && !"uitval".equals(b[2])) { msgs.add(label + " valt uit"); anyUitval = true; }
            else if (!b[1].equals(now[1]) && !now[1].isEmpty()) msgs.add(label + ": lokaal " + now[1]);
            else if (!now[3].isEmpty() && !now[3].equals(b[3])) msgs.add(label + ": " + now[3]);
        }
        java.util.Iterator<String> pit = prev.keys();
        while (pit.hasNext()) {
            String k = pit.next();
            if (snap.has(k)) continue;
            long start = Long.parseLong(k.substring(k.indexOf('@') + 1));
            if (start * 1000 < System.currentTimeMillis()) continue;
            String[] b = prev.getString(k).split("\\|", -1);
            if ("uitval".equals(b[2])) continue;
            Calendar d = Calendar.getInstance();
            d.setTimeInMillis(start * 1000);
            msgs.add(dayLabel(fmt(d)) + " " + String.format(Locale.ROOT, "%02d:%02d", d.get(Calendar.HOUR_OF_DAY), d.get(Calendar.MINUTE)) + " " + b[0].toUpperCase(Locale.ROOT) + " staat niet meer in je rooster");
            anyUitval = true;
        }
        if (msgs.isEmpty()) return;
        String title = msgs.size() == 1 ? (anyUitval ? "Uitval" : "Roosterwijziging") : msgs.size() + " roosterwijzigingen";
        show(ctx, ID_ROOSTER, title + "", join(msgs), "rooster");
    }

    static String joinArr(org.json.JSONArray a) {
        if (a == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < a.length(); i++) { if (i > 0) sb.append(", "); sb.append(a.optString(i)); }
        return sb.toString();
    }

    static void setZermelo(Context ctx, String school, String token) {
        prefs(ctx).edit().putString("zm_school", school).putString("zm_token", token).putBoolean("zm_sso", false).remove("zm_snap").remove("w_lessons").apply();
        NextLessonWidget.update(ctx); /* andere koppeling: de oude lessen horen niet meer in de widget */
    }

    static void setZermeloSso(Context ctx, String school, String token, String url) {
        prefs(ctx).edit().putString("zm_school", school).putString("zm_token", token).putBoolean("zm_sso", true).putString("zm_url", url).apply();
    }

    /**
     * Na inloggen via SSO geeft Zermelo een code. Die wisselen we om via oauth/token; werkt dat niet,
     * dan is de code zelf al een toegangssleutel (dat checken we met users/~me).
     */
    static String zermeloTokenFromCode(String school, String code) throws Exception {
        String base = "https://" + school + ".zportal.nl/api/v3";
        HttpURLConnection c = (HttpURLConnection) new URL(base + "/oauth/token").openConnection();
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
        c.getOutputStream().write(("grant_type=authorization_code&code=" + java.net.URLEncoder.encode(code, "UTF-8")).getBytes("UTF-8"));
        if (c.getResponseCode() == 200) {
            String token = new JSONObject(read(c.getInputStream())).optString("access_token", "");
            c.disconnect();
            if (!token.isEmpty()) return token;
        } else {
            c.disconnect();
        }
        HttpURLConnection v = (HttpURLConnection) new URL(base + "/users/~me?access_token=" + java.net.URLEncoder.encode(code, "UTF-8")).openConnection();
        v.setConnectTimeout(15000);
        v.setReadTimeout(20000);
        int code2 = v.getResponseCode();
        v.disconnect();
        if (code2 == 200) return code;
        throw new java.io.IOException("Zermelo accepteerde de inlogcode niet (" + code2 + ")");
    }

    /**
     * Een SSO-login verloopt na ongeveer 16 uur. Op de achtergrond proberen we hem stil te vernieuwen door
     * de Zermelo-link te volgen met de cookies van de WebView (werkt als Microsoft je "aangemeld" houdt).
     */
    static boolean renewZermeloSso(Context ctx) {
        SharedPreferences sp = prefs(ctx);
        String url = sp.getString("zm_url", null);
        if (!sp.getBoolean("zm_sso", false) || url == null) return false;
        try {
            CookieManager cm = CookieManager.getInstance();
            String target = url;
            for (int hop = 0; hop < 15; hop++) {
                Uri p = Uri.parse(target);
                String host = p.getHost() == null ? "" : p.getHost();
                String code = p.getQueryParameter("code");
                if (host.endsWith(".zportal.nl") && code != null && !code.isEmpty()) {
                    String tenant = p.getQueryParameter("tenant");
                    String school = tenant != null && !tenant.isEmpty() ? tenant : host.substring(0, host.indexOf('.'));
                    setZermeloSso(ctx, school, zermeloTokenFromCode(school, code), url);
                    return true;
                }
                HttpURLConnection c = (HttpURLConnection) new URL(target).openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(15000);
                c.setReadTimeout(20000);
                c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) IchthusPlus");
                String cookie = cm.getCookie(target);
                if (cookie != null) c.setRequestProperty("Cookie", cookie);
                int status = c.getResponseCode();
                for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet())
                    if (h.getKey() != null && h.getKey().equalsIgnoreCase("Set-Cookie"))
                        for (String sc : h.getValue()) cm.setCookie(target, sc);
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (status < 300 || status >= 400 || loc == null) return false; // een pagina die echt inloggen vraagt
                target = new URL(new URL(target), loc).toString();
            }
        } catch (Exception ignored) { }
        return false;
    }

    /* ---------- jaaragenda (vrije dagen) ---------- */

    /** De openbare Google-agenda achter de Jaaragenda op het portaal, met vakanties en vrije dagen. */
    static final String AGENDA_ICS = "https://calendar.google.com/calendar/ical/ob7hr8d0ttha3uduhk6rsa11u2k347q0%40import.calendar.google.com/public/basic.ics";
    static final Pattern VEVENT = Pattern.compile("(?s)BEGIN:VEVENT(.*?)END:VEVENT");

    /** Haalt de agenda op (hooguit eens per 12 uur) en bewaart de afspraken als JSON: [{s, e, t}] in ms. */
    static void refreshAgenda(Context ctx, boolean force) {
        SharedPreferences sp = prefs(ctx);
        if (!force && System.currentTimeMillis() - sp.getLong("agenda_t", 0) < 12 * 3600_000L) return;
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(AGENDA_ICS).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            if (c.getResponseCode() != 200) { c.disconnect(); return; }
            String ics = read(c.getInputStream()).replace("\r\n ", "").replace("\n ", "");
            c.disconnect();
            org.json.JSONArray out = new org.json.JSONArray();
            long from = System.currentTimeMillis() - 60L * 86400_000L, until = System.currentTimeMillis() + 400L * 86400_000L;
            Matcher m = VEVENT.matcher(ics);
            while (m.find()) {
                String ev = m.group(1);
                long s = icsTime(ev, "DTSTART"), e = icsTime(ev, "DTEND");
                if (s <= 0) continue;
                if (e <= s) e = s + 3600_000L;
                if (e < from || s > until) continue;
                Matcher t = Pattern.compile("(?m)^SUMMARY[^:]*:(.*)$").matcher(ev);
                if (!t.find()) continue;
                String title = t.group(1).trim().replace("\\,", ",").replace("\\;", ";").replace("\\n", " ").replace("\\\\", "\\");
                out.put(new JSONObject().put("s", s).put("e", e).put("t", title));
            }
            sp.edit().putString("agenda", out.toString()).putLong("agenda_t", System.currentTimeMillis()).apply();
        } catch (Exception ignored) { }
    }

    /** DTSTART/DTEND: 20261018T220000Z (UTC), 20261018T220000 (lokaal) of ;VALUE=DATE:20261018 (hele dag). */
    static long icsTime(String ev, String field) {
        Matcher m = Pattern.compile("(?m)^" + field + "([^:]*):(\\d{8})(?:T(\\d{6})(Z?))?").matcher(ev);
        if (!m.find()) return 0;
        String d = m.group(2), tm = m.group(3);
        Calendar c = "Z".equals(m.group(4)) ? Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC")) : Calendar.getInstance();
        c.clear();
        c.set(Integer.parseInt(d.substring(0, 4)), Integer.parseInt(d.substring(4, 6)) - 1, Integer.parseInt(d.substring(6, 8)),
                tm == null ? 0 : Integer.parseInt(tm.substring(0, 2)), tm == null ? 0 : Integer.parseInt(tm.substring(2, 4)), tm == null ? 0 : Integer.parseInt(tm.substring(4, 6)));
        return c.getTimeInMillis();
    }

    /* ---------- meldingen ---------- */

    /* v2: nieuwe kanalen, zodat oude (stillere) kanaalinstellingen van eerdere versies niet blijven hangen */
    static String channelFor(String mode) {
        return "ip2_" + ("uit".equals(mode) ? "geluid" : mode);
    }

    static void createChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        for (String old : new String[] { "nieuwe_cijfers", "meldingen_geluid", "meldingen_trillen", "meldingen_stil" }) nm.deleteNotificationChannel(old);
        NotificationChannel loud = new NotificationChannel("ip2_geluid", "Meldingen met geluid", NotificationManager.IMPORTANCE_HIGH);
        loud.enableVibration(true);
        NotificationChannel vib = new NotificationChannel("ip2_trillen", "Meldingen met trillen", NotificationManager.IMPORTANCE_HIGH);
        vib.setSound(null, null);
        vib.enableVibration(true);
        vib.setVibrationPattern(new long[] { 0, 200, 120, 200 });
        NotificationChannel quiet = new NotificationChannel("ip2_stil", "Stille meldingen", NotificationManager.IMPORTANCE_LOW);
        quiet.setSound(null, null);
        quiet.enableVibration(false);
        for (NotificationChannel ch : new NotificationChannel[] { loud, vib }) {
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            ch.enableLights(true);
            ch.setLightColor(0xFFFFD34D);
            ch.setShowBadge(true);
        }
        nm.createNotificationChannel(loud);
        nm.createNotificationChannel(vib);
        nm.createNotificationChannel(quiet);
    }

    /* het scherm wordt niet zelf aangezet bij een melding: getest met een canary, Play Protect blokkeert de app dan */
    static void show(Context ctx, int id, String title, String text, String tab) {
        String type = "packs".equals(tab) ? "grades" : "huiswerk".equals(tab) ? "hw" : "rooster";
        show(ctx, id, title, text, tab, mode(ctx, type));
    }

    static void show(Context ctx, int id, String title, String text, String tab, String mode) {
        createChannels(ctx);
        Intent open = new Intent(ctx, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP) /* app al open: niet opnieuw opstarten, alleen naar het tabblad */
                .putExtra("tab", tab);
        PendingIntent pi = PendingIntent.getActivity(ctx, id, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, channelFor(mode)) : new Notification.Builder(ctx);
        b.setSmallIcon(R.drawable.ic_stat_card)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setColor(0xFFFFD34D)
                .setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setCategory(Notification.CATEGORY_REMINDER)
                .setContentIntent(pi);
        if (Build.VERSION.SDK_INT < 26) {
            if ("geluid".equals(mode) || "uit".equals(mode)) b.setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
            else if ("trillen".equals(mode)) b.setPriority(Notification.PRIORITY_HIGH).setVibrate(new long[] { 0, 200, 120, 200 });
            else b.setPriority(Notification.PRIORITY_LOW);
        }
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        try { nm.notify(id, b.build()); } catch (SecurityException ignored) { }    }

    /** Ontwikkelaarsscherm: voorbeeldmelding van een bepaalde soort, met de stand die daarvoor is ingesteld. */
    static void devNotify(Context ctx, String type) {
        String mode = mode(ctx, type);
        String note = "uit".equals(mode) ? " (staat uit, getest met geluid)" : "";
        if ("hw".equals(type)) show(ctx, ID_TEST + 1, "Nieuw toets: WI" + note, "Repetitie hoofdstuk 3 · morgen\nLeren: §3.1 t/m 3.4", "huiswerk", mode);
        else if ("rooster".equals(type)) show(ctx, ID_TEST + 2, "Uitval" + note, "Morgen 2e uur NE valt uit", "rooster", mode);
        else show(ctx, ID_TEST, (on(ctx, "n_showgrade") ? "Wiskunde: 7.4" : "Nieuw cijfer voor Wiskunde") + note, "Tik om je cijfer te onthullen.", "packs", mode);
    }

    static void testNotify(Context ctx) {
        boolean show = on(ctx, "n_showgrade");
        show(ctx, ID_TEST, show ? "Wiskunde: 8.4" : "Nieuw cijfer voor Wiskunde",
                "Dit is een testmelding. Zo ziet het eruit als er een nieuw cijfer binnenkomt.", "packs");
    }

    /* ---------- portaal ophalen ---------- */

    /**
     * GET met de cookies van de WebView. Redirects volgen we zelf, zodat een verlopen portaalsessie
     * stil via Microsoft ("aangemeld blijven") wordt vernieuwd.
     */
    static String get(String url, String marker) throws Exception {
        CookieManager cm = CookieManager.getInstance();
        String target = url;
        for (int hop = 0; hop < 10; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(target).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) IchthusPlus");
            String cookie = cm.getCookie(target);
            if (cookie != null) c.setRequestProperty("Cookie", cookie);
            int code = c.getResponseCode();
            for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet())
                if (h.getKey() != null && h.getKey().equalsIgnoreCase("Set-Cookie"))
                    for (String sc : h.getValue()) cm.setCookie(target, sc);
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new LoggedOut();
                target = new URL(new URL(target), loc).toString();
                continue;
            }
            if (code != 200) { c.disconnect(); throw new java.io.IOException("HTTP " + code); }
            String body = read(c.getInputStream());
            c.disconnect();
            if (!new URL(target).getHost().equalsIgnoreCase(MainActivity.PORTAL_HOST)) throw new LoggedOut();
            if (marker != null && !body.contains(marker)) throw new LoggedOut();
            return body;
        }
        throw new LoggedOut();
    }

    /** Sessiecookies van het portaal een vervaldatum geven, zodat je na het sluiten van de app ingelogd blijft. */
    static void persistPortalCookies() {
        try {
            CookieManager cm = CookieManager.getInstance();
            String all = cm.getCookie(PORTAL);
            if (all == null) return;
            for (String part : all.split(";")) {
                String kv = part.trim();
                if (kv.isEmpty() || !kv.contains("=")) continue;
                cm.setCookie(PORTAL, kv + "; Max-Age=2592000; Path=/; Secure");
            }
            cm.flush();
        } catch (Throwable ignored) { }
    }

    /* ---------- helpers ---------- */

    static String read(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        in.close();
        return out.toString("UTF-8");
    }

    static Map<String, String> fields(String html) {
        Map<String, String> f = new HashMap<>();
        Matcher m = FIELD.matcher(html);
        while (m.find()) f.put(m.group(1).trim(), m.group(2).trim());
        return f;
    }

    static String unescape(String s) {
        return s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'")
                .replace("&#39;", "'").replace("&nbsp;", " ").replace("&amp;", "&");
    }

    static String text(String html) {
        String s = html.replaceAll("(?is)<br\\s*/?>|</p>|</li>", "\n").replaceAll("(?s)<[^>]+>", " ");
        s = unescape(s).replace(' ', ' ');
        return s.replaceAll("[ \\t\\x0B\\f\\r]+", " ").replaceAll(" *\n[ \n]*", "\n").trim();
    }

    /** Het stuk HTML van een portlet (vanaf de class tot de volgende portlet). */
    static String section(String html, String cls) {
        int i = html.indexOf(cls);
        if (i < 0) return "";
        int j = html.indexOf("objectWrapper", i + cls.length());
        return j < 0 ? html.substring(i) : html.substring(i, j);
    }

    static String between(String s, String start, String end) {
        int i = s.indexOf(start);
        if (i < 0) return null;
        int j = s.indexOf(end, i + start.length());
        return j < 0 ? s.substring(i) : s.substring(i, j + end.length());
    }

    static String cell(List<String> cells, List<String> heads, String name) {
        int i = heads.indexOf(name);
        return i >= 0 && i < cells.size() ? cells.get(i) : "";
    }

    static String attr(String attrs, String name) {
        Matcher m = Pattern.compile(name + "=\"([^\"]*)\"").matcher(attrs);
        return m.find() ? m.group(1).trim() : "";
    }

    static String tdByClass(String row, String cls) {
        Matcher m = TD.matcher(row);
        while (m.find()) if ((" " + attr(m.group(1), "class") + " ").contains(" " + cls + " ")) return text(m.group(2));
        return "";
    }

    static Calendar monday(Calendar now) {
        Calendar c = (Calendar) now.clone();
        int dow = c.get(Calendar.DAY_OF_WEEK);
        if (dow == Calendar.SATURDAY) c.add(Calendar.DAY_OF_MONTH, 2);
        else if (dow == Calendar.SUNDAY) c.add(Calendar.DAY_OF_MONTH, 1);
        int back = (c.get(Calendar.DAY_OF_WEEK) + 5) % 7;
        c.add(Calendar.DAY_OF_MONTH, -back);
        c.set(Calendar.HOUR_OF_DAY, 0); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
        return c;
    }

    static long startOfDay(Calendar now) {
        Calendar c = (Calendar) now.clone();
        c.set(Calendar.HOUR_OF_DAY, 0); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
        return c.getTimeInMillis();
    }

    static String fmt(Calendar c) {
        return String.format(Locale.ROOT, "%02d-%02d-%04d", c.get(Calendar.DAY_OF_MONTH), c.get(Calendar.MONTH) + 1, c.get(Calendar.YEAR));
    }

    static Calendar parseDate(String s) {
        Matcher m = NL_DATE.matcher(s.toLowerCase(Locale.ROOT));
        if (!m.find()) return null;
        for (int i = 0; i < 12; i++) {
            if (MONTHS[i].equals(m.group(2)) || ("maa".equals(m.group(2)) && i == 2)) {
                Calendar c = Calendar.getInstance();
                c.clear();
                c.set(Integer.parseInt(m.group(3)), i, Integer.parseInt(m.group(1)));
                return c;
            }
        }
        return null;
    }

    static Calendar parseDmy(String dmy) {
        try {
            String[] p = dmy.split("-");
            Calendar c = Calendar.getInstance();
            c.clear();
            c.set(Integer.parseInt(p[2]), Integer.parseInt(p[1]) - 1, Integer.parseInt(p[0]));
            return c;
        } catch (Exception e) {
            return null;
        }
    }

    static String dayLabel(String dmy) {
        Calendar d = parseDmy(dmy);
        if (d == null) return dmy;
        long diff = (d.getTimeInMillis() - startOfDay(Calendar.getInstance())) / 86400000L;
        if (diff == 0) return "Vandaag";
        if (diff == 1) return "Morgen";
        String day = DAYS[d.get(Calendar.DAY_OF_WEEK)];
        return Character.toUpperCase(day.charAt(0)) + day.substring(1);
    }

    static String join(List<String> items) {
        if (items.size() <= 1) return items.isEmpty() ? "" : items.get(0);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < items.size(); i++) {
            if (i > 0) sb.append(i == items.size() - 1 ? " en " : ", ");
            sb.append(items.get(i));
        }
        return sb.toString();
    }
}
