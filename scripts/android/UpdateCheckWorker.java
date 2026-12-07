package com.mohammedaziz.edutrack;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class UpdateCheckWorker extends Worker {
    private static final String TAG = "EduTrackUpdateWorker";
    private static final String MANIFEST_URL =
        "https://mrtzttes001-creator.github.io/EduTrack/updates/latest.json";
    private static final String PREFS = "edutrack_update_checks";
    private static final String CHANNEL_ID = "edutrack-updates-v2";
    private static final int NOTIFICATION_ID = 814204;

    public UpdateCheckWorker(Context context, WorkerParameters parameters) {
        super(context, parameters);
    }

    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        try {
            return performUpdateCheck(context);
        } finally {
            // Keep one successor queued after every completed attempt, including
            // offline/server errors. The worker itself never depends on the UI.
            try {
                UpdateCheckScheduler.scheduleNext(context);
            } catch (Exception error) {
                Log.e(TAG, "Could not queue the next background update check.", error);
            }
        }
    }

    private Result performUpdateCheck(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!preferences.getBoolean("backgroundEnabled", false)
                || !preferences.getBoolean("notificationsEnabled", true)) {
            return Result.success();
        }

        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            Log.w(TAG, "Android notifications are disabled; next check remains scheduled.");
            return Result.success();
        }

        HttpURLConnection connection = null;
        try {
            URL url = new URL(MANIFEST_URL + "?native_background_check=" + System.currentTimeMillis());
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(15000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Cache-Control", "no-cache, no-store");

            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                Log.w(TAG, "Manifest request returned HTTP " + status);
                return Result.success();
            }

            StringBuilder body = new StringBuilder();
            try (InputStream input = connection.getInputStream();
                 BufferedReader reader = new BufferedReader(
                     new InputStreamReader(input, StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) body.append(line);
            }

            JSONObject manifest = new JSONObject(body.toString());
            String version = manifest.optString("version", "");
            String checksum = manifest.optString("checksum", "");
            String assetUrl = manifest.optString("url", "");
            if (!version.matches("(?i)[a-f0-9]{40}")
                    || !checksum.matches("(?i)[a-f0-9]{64}")
                    || !isTrustedAssetUrl(assetUrl, version)) {
                Log.e(TAG, "The update manifest failed validation; no notification was posted.");
                return Result.success();
            }

            String installedVersion = preferences.getString("currentBuildVersion", "unknown");
            if (installedVersion == null || installedVersion.trim().isEmpty()
                    || "unknown".equals(installedVersion)
                    || version.equalsIgnoreCase(installedVersion)) {
                return Result.success();
            }

            boolean securityOnly = preferences.getBoolean("securityOnly", false);
            boolean isSecurityRelease = "security".equalsIgnoreCase(manifest.optString("changeType", ""))
                || (manifest.optJSONArray("securityFixes") != null
                    && manifest.optJSONArray("securityFixes").length() > 0);
            if (securityOnly && !isSecurityRelease) return Result.success();

            String lastNotified = preferences.getString("lastNotifiedVersion", "");
            if (version.equalsIgnoreCase(lastNotified)) return Result.success();

            ensureNotificationChannel(context);
            NotificationManager manager = (NotificationManager)
                context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel channel = manager.getNotificationChannel(CHANNEL_ID);
                if (channel == null || channel.getImportance() == NotificationManager.IMPORTANCE_NONE) {
                    Log.w(TAG, "Update notification channel is unavailable or disabled.");
                    return Result.success();
                }
            }

            int icon = context.getResources().getIdentifier(
                "ic_stat_edutrack", "drawable", context.getPackageName());
            if (icon == 0) icon = context.getApplicationInfo().icon;
            if (icon == 0) {
                Log.e(TAG, "No valid notification icon resource was found.");
                return Result.success();
            }

            // Use an explicit MainActivity intent so Android cannot resolve this
            // notification tap to another activity (such as the study-alarm screen).
            Intent launchIntent = new Intent(context, MainActivity.class);
            launchIntent.setAction("com.mohammedaziz.edutrack.OPEN_UPDATES");
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            launchIntent.putExtra("edutrack_route", "updates");
            PendingIntent contentIntent = PendingIntent.getActivity(
                context, NOTIFICATION_ID, launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            String releaseNotes = manifest.optString("releaseNotes", "")
                .replaceAll("[\\r\\n]+", " ").trim();
            String notificationBody = manifest.optBoolean("requiresNative", false)
                ? "يتوفر إصدار جديد يتطلب تثبيت نسخة Android أحدث. افتح EduTrack لمعرفة التفاصيل."
                : (releaseNotes.isEmpty()
                    ? "يتوفر إصدار جديد من EduTrack. افتح مركز التحديثات لمعرفة التفاصيل."
                    : releaseNotes);
            if (notificationBody.length() > 220) {
                notificationBody = notificationBody.substring(0, 217) + "...";
            }

            NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(icon)
                .setContentTitle("يتوفر تحديث جديد · EduTrack")
                .setContentText(notificationBody)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(notificationBody))
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setColor(0xFFE94B59)
                .setGroup(CHANNEL_ID);
            if (contentIntent != null) builder.setContentIntent(contentIntent);

            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build());
            preferences.edit()
                .putString("lastNotifiedVersion", version)
                .putLong("lastNotificationAt", System.currentTimeMillis())
                .apply();
            Log.i(TAG, "Posted update notification for version " + version);
            return Result.success();
        } catch (java.io.IOException error) {
            Log.w(TAG, "Temporary network error while checking updates.", error);
            return Result.success();
        } catch (Exception error) {
            Log.e(TAG, "Background update check failed.", error);
            return Result.success();
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static boolean isTrustedAssetUrl(String value, String version) {
        try {
            Uri uri = Uri.parse(value);
            String host = uri.getHost();
            String releasePath = "/mrtzttes001-creator/EduTrack/releases/download/ota-"
                + version + "/bundle-" + version + ".zip";
            String legacyPath = "/EduTrack/updates/bundle-" + version + ".zip";
            return "https".equalsIgnoreCase(uri.getScheme())
                && "github.com".equalsIgnoreCase(host) && releasePath.equals(uri.getPath())
                || "https".equalsIgnoreCase(uri.getScheme())
                && "mrtzttes001-creator.github.io".equalsIgnoreCase(host)
                && legacyPath.equals(uri.getPath());
        } catch (Exception ignored) {
            return false;
        }
    }

    private static void ensureNotificationChannel(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = (NotificationManager)
            context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "تحديثات EduTrack", NotificationManager.IMPORTANCE_DEFAULT);
            channel.setDescription("تنبيهات عند توفر إصدار جديد من المنصة");
            channel.enableVibration(true);
            manager.createNotificationChannel(channel);
        }
    }
}
