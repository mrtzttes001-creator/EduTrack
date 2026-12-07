package com.mohammedaziz.edutrack;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "UpdateCheckNative")
public class UpdateCheckPlugin extends Plugin {
    private static final String PREFS = "edutrack_update_checks";

    @PluginMethod
    public void configureUpdateChecks(PluginCall call) {
        JSObject incoming = call.getObject("preferences");
        if (incoming == null) {
            call.reject("Update preferences are required.");
            return;
        }

        boolean enabled = incoming.optBoolean("backgroundEnabled", false);
        boolean notificationsEnabled = incoming.optBoolean("notificationsEnabled", true);
        boolean securityOnly = incoming.optBoolean("securityOnly", false);
        boolean wifiOnly = incoming.optBoolean("wifiOnly", false);
        int interval = incoming.optInt("intervalMinutes", 60);
        interval = Math.max(15, Math.min(interval, 360));
        String currentBuildVersion = call.getString("currentBuildVersion", "unknown");
        boolean checkImmediately = call.getBoolean("checkImmediately", false);

        Context context = getContext().getApplicationContext();
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        preferences.edit()
            .putBoolean("backgroundEnabled", enabled)
            .putBoolean("notificationsEnabled", notificationsEnabled)
            .putBoolean("securityOnly", securityOnly)
            .putBoolean("wifiOnly", wifiOnly)
            .putInt("intervalMinutes", interval)
            .putString("currentBuildVersion",
                currentBuildVersion == null ? "unknown" : currentBuildVersion)
            .apply();

        boolean scheduled = enabled && notificationsEnabled;
        try {
            if (scheduled) {
                UpdateCheckScheduler.schedule(context, interval, wifiOnly);
                if (checkImmediately) UpdateCheckScheduler.checkNow(context, wifiOnly);
            } else {
                UpdateCheckScheduler.cancel(context);
            }

            JSObject result = new JSObject();
            result.put("scheduled", scheduled);
            result.put("intervalMinutes", interval);
            result.put("scheduler", "android-workmanager");
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not configure Android background update checks.", error);
        }
    }
}
