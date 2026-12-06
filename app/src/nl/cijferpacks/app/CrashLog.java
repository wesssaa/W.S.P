package nl.cijferpacks.app;

import android.content.Context;
import android.os.Build;

import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Bewaart fouten in een bestand, zodat de app ze bij de volgende start kan laten zien. */
public class CrashLog {
    static File file(Context ctx) {
        return new File(ctx.getFilesDir(), "crash.txt");
    }

    static synchronized void write(Context ctx, String where, Throwable t) {
        StringWriter sw = new StringWriter();
        t.printStackTrace(new PrintWriter(sw));
        append(ctx, where + "\n" + sw);
    }

    static synchronized void writeNonFatal(Context ctx, String msg) {
        append(ctx, msg + "\n");
    }

    static void append(Context ctx, String body) {
        try (FileOutputStream out = new FileOutputStream(file(ctx), true)) {
            String head = "=== " + new SimpleDateFormat("dd-MM-yyyy HH:mm:ss", Locale.US).format(new Date())
                    + " · app " + BuildInfo.version(ctx) + " · Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ") · "
                    + Build.MANUFACTURER + " " + Build.MODEL + "\n";
            out.write((head + body + "\n").getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) { }
    }

    static String read(Context ctx) {
        File f = file(ctx);
        if (!f.exists()) return null;
        try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
            String s = GradeChecker.read(in);
            return s.length() > 20000 ? s.substring(s.length() - 20000) : s;
        } catch (Exception e) {
            return null;
        }
    }

    static void clear(Context ctx) {
        file(ctx).delete();
    }

    /** Vangt elke crash op, schrijft hem weg en laat Android daarna de app normaal afsluiten. */
    static void install(Context ctx) {
        Context app = ctx.getApplicationContext();
        Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, t) -> {
            write(app, "CRASH in thread " + thread.getName(), t);
            if (prev != null) prev.uncaughtException(thread, t);
        });
    }

    static class BuildInfo {
        static String version(Context ctx) {
            try { return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName; }
            catch (Exception e) { return "?"; }
        }
    }
}
