import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { CapacitorUpdater } from '@capgo/capacitor-updater';

export const UPDATE_NOTIFICATION_CHANNEL = 'edutrack-updates-v2';

const StudyAlarmNative = registerPlugin<{ openAppNotificationSettings(): Promise<void> }>('StudyAlarmNative');
const UpdateCheckNative = registerPlugin<{
  configureUpdateChecks(options: {
    preferences: UpdateBackgroundPreferences;
    currentBuildVersion: string;
    checkImmediately: boolean;
  }): Promise<{ scheduled: boolean; intervalMinutes: number; scheduler: string }>;
}>('UpdateCheckNative');
const PREFERENCES_KEY = 'edutrack:update-background-preferences:v1';

export type UpdateBackgroundPreferences = {
  backgroundEnabled: boolean;
  notificationsEnabled: boolean;
  intervalMinutes: 5 | 15 | 30 | 60 | 180 | 360;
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

const ALLOWED_INTERVALS = [5, 15, 30, 60, 180, 360] as const;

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

export async function getInstalledBuildVersion(): Promise<string> {
  const bundledVersion = import.meta.env.VITE_BUILD_VERSION || 'unknown';
  if (!Capacitor.isNativePlatform()) return bundledVersion;
  try {
    const current = await CapacitorUpdater.current();
    if (current.bundle.id !== 'builtin' && current.bundle.version) return current.bundle.version;
  } catch (error) {
    console.warn('[EduTrack] Could not resolve the active OTA version:', error);
  }
  return bundledVersion;
}

function dispatchPreferences(
  preferences: UpdateBackgroundPreferences,
  checkImmediately = false,
): void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  void (async () => {
    try {
      const currentBuildVersion = await getInstalledBuildVersion();
      await ensureUpdateNotificationChannel();
      const result = await UpdateCheckNative.configureUpdateChecks({
        preferences,
        currentBuildVersion,
        checkImmediately,
      });
      if (preferences.backgroundEnabled && preferences.notificationsEnabled && !result.scheduled) {
        console.error('[EduTrack] Android did not confirm that update checks were scheduled.');
      }
    } catch (error) {
      console.error('[EduTrack] Could not configure persistent Android update checks:', error);
    }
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
  dispatchPreferences(preferences, true);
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
