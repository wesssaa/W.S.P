package nl.cijferpacks.app;

import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Stuurt een foutmelding naar de ontwikkelaar, als pushmelding via ntfy (ntfy.sh, gratis en zonder account), net als op
 * de iPhone. De ontwikkelaar volgt het onderwerp hieronder in de ntfy-app.
 * Alleen de foutmelding zelf gaat mee: app-versie, Android-versie, telefoonmodel en de technische fout.
 * Geen cijfers, rooster, huiswerk, naam of inlog (die worden er ook nog uit gefilterd, zie scrub).
 * (Op 11-11-2026 viel Play Protect hierover; opnieuw getest in een canary.)
 */
public class CrashReporter {
    /* het geheime ntfy-onderwerp staat niet in de (openbare) code: build.ps1 zet het uit app\crash-topic.txt (staat niet
       op GitHub) in CrashTopic.java. Leeg = niks versturen (zoals op de iPhone zonder het GitHub-geheim) */
    static final String TOPIC = CrashTopic.VALUE;

    interface Done { void result(boolean ok); }

    /* persoonlijke gegevens uit de foutmelding halen voordat hij weggaat: een fout bij het lezen van JSON zet soms de hele
       inhoud (huiswerk, rooster) in de melding, en een sleutel kan in een adres staan. Wat overblijft: soort fout + regels code */
    static String scrub(String s) {
        return s.replaceAll("\\{[^{}\\n]{30,}\\}", "{…}")
                .replaceAll("\\[[^\\[\\]\\n]{30,}\\]", "[…]")
                .replaceAll("\"[^\"\\n]{25,}\"", "\"…\"")
                .replaceAll("(?i)(token|access_token|code|key)=[^&\\s]+", "$1=…")
                .replaceAll("(?<![A-Za-z0-9.$])[A-Za-z0-9_-]{28,}", "…"); /* lange sleutels; klassenamen met punten blijven staan */
    }

    /** Verstuurt op de achtergrond; dezelfde foutmelding wordt maar één keer verstuurd. done wordt op de hoofdthread aangeroepen. */
    static void send(Context ctx, String text, Done done) {
        Context app = ctx.getApplicationContext();
        String key = Integer.toHexString(text.hashCode());
        if (TOPIC.isEmpty()) { done.result(false); return; }
        if (key.equals(GradeChecker.prefs(app).getString("crash_sent", null))) { done.result(true); return; }
        Handler main = new Handler(Looper.getMainLooper());
        new Thread(() -> {
            boolean ok = false;
            try {
                boolean test = text.contains("TEST:");
                // titel alleen met gewone tekens: een HTTP-kop kan geen speciale tekens bevatten
                String title = ((test ? "[TEST] " : "") + "C.R.H " + CrashLog.BuildInfo.version(app) + " crash - " + Build.MANUFACTURER + " " + Build.MODEL).replaceAll("[^\\x20-\\x7E]", "");
                // ntfy houdt berichten tot ±4 KB als tekst; de kop en het begin van de fout zijn het belangrijkst
                String clean = scrub(text);
                String body = clean.length() > 3800 ? clean.substring(0, 3800) + "\n…" : clean;
                HttpURLConnection c = (HttpURLConnection) new URL("https://ntfy.sh/" + TOPIC).openConnection();
                c.setRequestMethod("POST");
                c.setConnectTimeout(15000);
                c.setReadTimeout(20000);
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "text/plain; charset=utf-8");
                c.setRequestProperty("Title", title);
                c.setRequestProperty("Tags", test ? "test_tube" : "warning");
                c.setRequestProperty("Priority", test ? "default" : "high");
                try (OutputStream out = c.getOutputStream()) { out.write(body.getBytes(StandardCharsets.UTF_8)); }
                ok = c.getResponseCode() == 200;
                c.disconnect();
            } catch (Throwable ignored) { }
            if (ok) GradeChecker.prefs(app).edit().putString("crash_sent", key).apply();
            boolean result = ok;
            main.post(() -> done.result(result));
        }).start();
    }
}
