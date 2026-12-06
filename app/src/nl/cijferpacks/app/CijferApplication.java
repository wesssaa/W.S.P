package nl.cijferpacks.app;

import android.app.Application;

public class CijferApplication extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        CrashLog.install(this);
        // na een update of "geforceerd stoppen" heeft Android de wekkers gewist: bij elke start de reminders opnieuw plannen
        try { Reminders.scheduleOwn(this); Reminders.schedule(this); Morning.schedule(this); } catch (Throwable ignored) { }
    }
}
