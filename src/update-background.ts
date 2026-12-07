import { Capacitor, registerPlugin } from '@capacitor/core';
import { BackgroundRunner } from '@capacitor/background-runner';
import { LocalNotifications } from '@capacitor/local-notifications';

export const UPDATE_NOTIFICATION_CHANNEL = 'edutrack-updates-v2';

const StudyAlarmNative = registerPlugin<{ openAppNotificationSettings(): Promise<void> }>('StudyAlarmNative');
const PREFERENCES_KEY = 'edutrack:update-background-preferences:v1';
const RUNNER_LABEL = 'com.mohammedaziz.edutrack.update-checker';
const RUNNER_EVENT = 'syncUpdatePreferences';

export type UpdateBackgroundPreferences = {
  backgroundEnabled: boolean;
  notificationsEnabled: boolean;
  intervalMinutes: 15 | 30 | 60 | 180 | 360;
  securityOnly: boolean;
  wifiOnly: boolean;
};

export const DEFAULT_UPDATE_BACKGROUND_PREFERENCES: UpdateBackgroundPreferences = {
  backgroundEnabled: false,
  notificationsEnabled: true,
  intervalMinutes: 60,
  securityOnly: false,
  wifiOnly: false,
};

const ALLOWED_INTERVALS = [15, 30, 60, 180, 360] as const;

async function ensureUpdateNotificationChannel(): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  await LocalNotifications.createChannel({
    id: UPDATE_NOTIFICATION_CHANNEL,
    name: 'تحديثات EduTrack',
    description: 'تنبيهات مهمة عند توفر إصدار جديد من المنصة',
    importance: 4,
    visibility: 1,
    vibration: true,
    lights: true,
    lightColor: '#E94B59',
  });
}

export function getUpdateBackgroundPreferences(): UpdateBackgroundPreferences {
  try {
    const raw = localStorage.getItem(PREFERENCES_KEY);
    if (!raw) return { ...DEFAULT_UPDATE_BACKGROUND_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<UpdateBackgroundPreferences>;
    const interval = Number(parsed.intervalMinutes);
    return {
      backgroundEnabled: parsed.backgroundEnabled === true,
      notificationsEnabled: parsed.notificationsEnabled !== false,
      intervalMinutes: ALLOWED_INTERVALS.includes(interval as (typeof ALLOWED_INTERVALS)[number])
        ? interval as UpdateBackgroundPreferences['intervalMinutes']
        : DEFAULT_UPDATE_BACKGROUND_PREFERENCES.intervalMinutes,
      securityOnly: parsed.securityOnly === true,
      wifiOnly: parsed.wifiOnly === true,
    };
  } catch {
    return { ...DEFAULT_UPDATE_BACKGROUND_PREFERENCES };
  }
}

function dispatchPreferences(preferences: UpdateBackgroundPreferences): void {
  if (!Capacitor.isNativePlatform()) return;
  const currentBuildVersion = import.meta.env.VITE_BUILD_VERSION || 'unknown';
  // The channel must exist before the headless runner tries to post to it.
  // Do not await dispatchEvent in the React lifecycle: the plugin may keep the
  // foreground dispatch alive without resolving its promise.
  void (async () => {
    try {
      await ensureUpdateNotificationChannel();
    } catch (error) {
      console.warn('[EduTrack] Could not prepare update notification channel:', error);
    }
    void BackgroundRunner.dispatchEvent({
      label: RUNNER_LABEL,
      event: RUNNER_EVENT,
      details: {
        preferences,
        currentBuildVersion,
        updatedAt: Date.now(),
        checkImmediately: preferences.backgroundEnabled && preferences.notificationsEnabled,
      },
    }).catch(error => {
      console.warn('[EduTrack] Could not sync background update preferences:', error);
    });
  })();
}

export function saveUpdateBackgroundPreferences(
  preferences: UpdateBackgroundPreferences,
): void {
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
  } catch (error) {
    console.warn('[EduTrack] Could not persist update notification preferences:', error);
  }
  dispatchPreferences(preferences);
}

export function syncUpdateBackgroundPreferences(): void {
  dispatchPreferences(getUpdateBackgroundPreferences());
}

export async function requestUpdateNotificationPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;

  // Create the dedicated channel before the permission request. It will then
  // be visible in Android's per-app notification settings even if the user
  // decides to grant the permission later from system settings.
  if (Capacitor.getPlatform() === 'android') {
    await LocalNotifications.createChannel({
      id: UPDATE_NOTIFICATION_CHANNEL,
      name: 'تحديثات EduTrack',
      description: 'تنبيهات مهمة عند توفر إصدار جديد من المنصة',
      importance: 4,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: '#E94B59',
    });
  }

  // Request the Android 13+ runtime permission directly through the local
  // notifications plugin, from the explicit user action in SettingsCenter.
  let permission = await LocalNotifications.checkPermissions();
  if (permission.display !== 'granted') {
    permission = await LocalNotifications.requestPermissions();
  }
  if (permission.display !== 'granted') return false;

  // Background Runner declares its own POST_NOTIFICATIONS permission alias.
  // Verify it after the Local Notifications prompt (both resolve to Android's
  // same runtime permission) so the headless runner can post alerts too.
  const runnerStatus = await BackgroundRunner.checkPermissions();
  if (runnerStatus.notifications !== 'granted') {
    const requested = await BackgroundRunner.requestPermissions({ apis: ['notifications'] });
    if (requested.notifications !== 'granted') return false;
  }

  // Runtime permission may be granted while the user has disabled all app
  // notifications or this specific update channel from Android settings.
  const enabled = await LocalNotifications.areEnabled();
  if (!enabled.value) return false;
  if (Capacitor.getPlatform() === 'android') {
    const channels = await LocalNotifications.listChannels();
    const updateChannel = channels.channels.find(channel => channel.id === UPDATE_NOTIFICATION_CHANNEL);
    if (updateChannel && updateChannel.importance === 0) return false;
  }
  return true;
}

export async function openUpdateNotificationSettings(): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('إعدادات إشعارات النظام متاحة في تطبيق Android المثبّت فقط.');
  }
  await StudyAlarmNative.openAppNotificationSettings();
}

export async function getUpdateNotificationPermission(): Promise<string> {
  if (!Capacitor.isNativePlatform()) return 'unsupported';
  try {
    const permission = await LocalNotifications.checkPermissions();
    if (Capacitor.getPlatform() === 'android') {
      // Ensure Android has a dedicated channel entry to show in app settings.
      await LocalNotifications.createChannel({
        id: UPDATE_NOTIFICATION_CHANNEL,
        name: 'تحديثات EduTrack',
        description: 'تنبيهات مهمة عند توفر إصدار جديد من المنصة',
        importance: 4,
        visibility: 1,
        vibration: true,
        lights: true,
        lightColor: '#E94B59',
      });
    }
    if (permission.display !== 'granted') return permission.display;
    const enabled = await LocalNotifications.areEnabled();
    if (!enabled.value) return 'denied';
    if (Capacitor.getPlatform() === 'android') {
      const channels = await LocalNotifications.listChannels();
      const updateChannel = channels.channels.find(channel => channel.id === UPDATE_NOTIFICATION_CHANNEL);
      if (updateChannel && updateChannel.importance === 0) return 'denied';
    }
    const runner = await BackgroundRunner.checkPermissions();
    if (runner.notifications !== 'granted') return 'denied';
    return 'granted';
  } catch (error) {
    console.warn('[EduTrack] Could not read notification permission:', error);
    return 'unknown';
  }
}

export async function sendUpdateNotificationTest(): Promise<void> {
  const permitted = await requestUpdateNotificationPermission();
  if (!permitted) throw new Error('لم يتم منح إذن الإشعارات لهذا التطبيق.');

  await LocalNotifications.schedule({
    notifications: [{
      id: 814203,
      title: 'EduTrack · إشعار تجريبي',
      body: 'إعداد الإشعارات يعمل بشكل صحيح على هذا الجهاز.',
      schedule: { at: new Date(Date.now() + 1200) },
      channelId: UPDATE_NOTIFICATION_CHANNEL,
      smallIcon: 'ic_stat_edutrack',
      iconColor: '#FFFFFF',
      extra: { route: 'updates', source: 'notification-test' },
    }],
  });
}
