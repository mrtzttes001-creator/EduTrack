package com.mohammedaziz.edutrack;

import android.content.Context;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import java.util.concurrent.TimeUnit;

public final class UpdateCheckScheduler {
    public static final String PERIODIC_WORK_NAME = "edutrack-persistent-update-check";
    public static final String IMMEDIATE_WORK_NAME = "edutrack-immediate-update-check";

    private UpdateCheckScheduler() {}

    public static void schedule(Context context, int intervalMinutes, boolean wifiOnly) {
        int interval = Math.max(15, Math.min(intervalMinutes, 360));
        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(wifiOnly ? NetworkType.UNMETERED : NetworkType.CONNECTED)
            .build();
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
            UpdateCheckWorker.class, interval, TimeUnit.MINUTES
        ).setConstraints(constraints).addTag(PERIODIC_WORK_NAME).build();

        WorkManager.getInstance(context.getApplicationContext()).enqueueUniquePeriodicWork(
            PERIODIC_WORK_NAME,
            ExistingPeriodicWorkPolicy.UPDATE,
            request
        );
    }

    public static void checkNow(Context context, boolean wifiOnly) {
        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(wifiOnly ? NetworkType.UNMETERED : NetworkType.CONNECTED)
            .build();
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(UpdateCheckWorker.class)
            .setConstraints(constraints)
            .addTag(IMMEDIATE_WORK_NAME)
            .build();
        WorkManager.getInstance(context.getApplicationContext()).enqueueUniqueWork(
            IMMEDIATE_WORK_NAME,
            ExistingWorkPolicy.REPLACE,
            request
        );
    }

    public static void cancel(Context context) {
        WorkManager manager = WorkManager.getInstance(context.getApplicationContext());
        manager.cancelUniqueWork(PERIODIC_WORK_NAME);
        manager.cancelUniqueWork(IMMEDIATE_WORK_NAME);
    }
}
