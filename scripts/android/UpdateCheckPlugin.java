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
    public void consumePendingNotificationRoute(PluginCall call) {
        Context context = getContext().getApplicationContext();
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String route = preferences.getString("pendingNotificationRoute", "");
        if ((route == null || route.isEmpty()) && getActivity() != null) {
            route = getActivity().getIntent().getStringExtra("edutrack_route");
        }
        if ("updates".equals(route)) {
            preferences.edit().remove("pendingNotificationRoute").apply();
            if (getActivity() != null) getActivity().getIntent().removeExtra("edutrack_route");
        } else {
            route = "";
        }
        JSObject result = new JSObject();
        result.put("route", route);
        call.resolve(result);
    }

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
        interval = Math.max(5, Math.min(interval, 360));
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
                UpdateCheckScheduler.schedule(context, interval, wifiOnly, checkImmediately);
            } else {
                UpdateCheckScheduler.cancel(context);
            }

            JSObject result = new JSObject();
            result.put("scheduled", scheduled);
            result.put("intervalMinutes", interval);
            result.put("scheduler", "android-workmanager-one-time-chain");
            result.put("bestEffort", true);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not configure Android background update checks.", error);
        }
    }
}
