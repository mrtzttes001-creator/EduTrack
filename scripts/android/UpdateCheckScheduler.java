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

    private static Constraints networkConstraints() {
        return new Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build();
    }

    private static OneTimeWorkRequest buildWork(long delayMinutes) {
        OneTimeWorkRequest.Builder builder = new OneTimeWorkRequest.Builder(UpdateCheckWorker.class)
            .setConstraints(networkConstraints())
            .addTag(WORK_NAME);
        if (delayMinutes > 0) {
            builder.setInitialDelay(delayMinutes, TimeUnit.MINUTES);
        }
        return builder.build();
    }

    /**
     * Starts one persistent unique-work chain. One-time requests allow the
     * selectable five-minute cadence; Android may still defer execution for
     * Doze, battery optimization, or unmet network constraints.
     */
    public static void schedule(Context context, int intervalMinutes, boolean wifiOnly,
                                boolean restartNow) {
        int interval = Math.max(5, Math.min(intervalMinutes, 360));
        WorkManager manager = WorkManager.getInstance(context.getApplicationContext());
        OneTimeWorkRequest request = buildWork(0);
        manager.enqueueUniqueWork(
            WORK_NAME,
            restartNow ? ExistingWorkPolicy.REPLACE : ExistingWorkPolicy.KEEP,
            request
        );
    }

    /** Appends exactly one next check to the currently running unique chain. */
    public static void scheduleNext(Context context) {
        Context app = context.getApplicationContext();
        SharedPreferences preferences = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!preferences.getBoolean("backgroundEnabled", false)
                || !preferences.getBoolean("notificationsEnabled", true)) {
            return;
        }
        int interval = Math.max(5, Math.min(preferences.getInt("intervalMinutes", 60), 360));
        OneTimeWorkRequest next = buildWork(interval);
        WorkManager.getInstance(app).enqueueUniqueWork(
            WORK_NAME,
            ExistingWorkPolicy.APPEND_OR_REPLACE,
            next
        );
    }

    public static void cancel(Context context) {
        WorkManager.getInstance(context.getApplicationContext()).cancelUniqueWork(WORK_NAME);
    }
}
