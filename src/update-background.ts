import { Capacitor } from '@capacitor/core';
import { BackgroundRunner } from '@capacitor/background-runner';
import { LocalNotifications } from '@capacitor/local-notifications';

export const UPDATE_NOTIFICATION_CHANNEL = 'edutrack-updates';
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
  // Do not await this bridge call: Background Runner may not resolve a dispatch
  // while the UI WebView is foregrounded. The task stores the supplied data in
  // its native key/value store for the next OS-scheduled execution.
  void BackgroundRunner.dispatchEvent({
    label: RUNNER_LABEL,
    event: RUNNER_EVENT,
    details: {
      preferences,
      currentBuildVersion,
      updatedAt: Date.now(),
    },
  }).catch(error => {
    console.warn('[EduTrack] Could not sync background update preferences:', error);
  });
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

  const runnerPermission = await BackgroundRunner.checkPermissions();
  if (runnerPermission.notifications !== 'granted') {
    await BackgroundRunner.requestPermissions({ apis: ['notifications'] });
  }

  let permission = await LocalNotifications.checkPermissions();
  if (permission.display !== 'granted') {
    permission = await LocalNotifications.requestPermissions();
  }
  if (permission.display !== 'granted') return false;

  if (Capacitor.getPlatform() === 'android') {
    await LocalNotifications.createChannel({
      id: UPDATE_NOTIFICATION_CHANNEL,
      name: 'تحديثات EduTrack',
      description: 'تنبيهات عند توفر إصدار جديد من المنصة',
      importance: 3,
      visibility: 1,
      vibration: true,
    });
  }
  return true;
}

export async function getUpdateNotificationPermission(): Promise<string> {
  if (!Capacitor.isNativePlatform()) return 'unsupported';
  try {
    const permission = await LocalNotifications.checkPermissions();
    return permission.display;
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
      extra: { route: 'updates', source: 'notification-test' },
    }],
  });
}
