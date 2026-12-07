package com.mohammedaziz.edutrack;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;

import java.util.concurrent.TimeUnit;

public final class UpdateCheckScheduler {
    public static final String WORK_NAME = "edutrack-persistent-update-check";
    private static final String PREFS = "edutrack_update_checks";

    private UpdateCheckScheduler() {}

    private static Constraints networkConstraints(boolean wifiOnly) {
        return new Constraints.Builder()
            .setRequiredNetworkType(wifiOnly ? NetworkType.UNMETERED : NetworkType.CONNECTED)
            .build();
    }

    private static OneTimeWorkRequest buildWork(long delayMinutes, boolean wifiOnly) {
        OneTimeWorkRequest.Builder builder = new OneTimeWorkRequest.Builder(UpdateCheckWorker.class)
            .setConstraints(networkConstraints(wifiOnly))
            .addTag(WORK_NAME);
        if (delayMinutes > 0) builder.setInitialDelay(delayMinutes, TimeUnit.MINUTES);
        return builder.build();
    }

    /**
     * Starts a persistent unique-work chain. Using one-time work permits a
     * five-minute requested interval; Android can still defer it for Doze,
     * battery optimization, and network constraints.
     */
    public static void schedule(Context context, int intervalMinutes, boolean wifiOnly,
                                boolean restartNow) {
        int interval = Math.max(5, Math.min(intervalMinutes, 360));
        WorkManager.getInstance(context.getApplicationContext()).enqueueUniqueWork(
            WORK_NAME,
            restartNow ? ExistingWorkPolicy.REPLACE : ExistingWorkPolicy.KEEP,
            buildWork(0, wifiOnly)
        );
    }

    /** Appends one successor to the currently executing unique-work chain. */
    public static void scheduleNext(Context context) {
        Context app = context.getApplicationContext();
        SharedPreferences preferences = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!preferences.getBoolean("backgroundEnabled", false)
                || !preferences.getBoolean("notificationsEnabled", true)) return;

        int interval = Math.max(5, Math.min(preferences.getInt("intervalMinutes", 60), 360));
        boolean wifiOnly = preferences.getBoolean("wifiOnly", false);
        WorkManager.getInstance(app).enqueueUniqueWork(
            WORK_NAME,
            ExistingWorkPolicy.APPEND_OR_REPLACE,
            buildWork(interval, wifiOnly)
        );
    }

    public static void cancel(Context context) {
        WorkManager.getInstance(context.getApplicationContext()).cancelUniqueWork(WORK_NAME);
    }
}
