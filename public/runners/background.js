const MANIFEST_URL = 'https://mrtzttes001-creator.github.io/EduTrack/updates/latest.json';
const PREFERENCES_KEY = 'edutrack.update-background.preferences.v1';
const STATE_KEY = 'edutrack.update-background.state.v1';
const NOTIFICATION_CHANNEL = 'edutrack-updates-v2';
const NOTIFICATION_ID = 814204;
const DEFAULTS = {
  backgroundEnabled: false,
  notificationsEnabled: true,
  intervalMinutes: 60,
  securityOnly: false,
  wifiOnly: false,
  currentBuildVersion: 'unknown'
};
const ALLOWED_INTERVALS = [5, 15, 30, 60, 180, 360];

function readJson(value, fallback) {
  try { return value ? JSON.parse(value) : fallback; } catch (_) { return fallback; }
}

function readPreferences() {
  const stored = readJson(CapacitorKV.get(PREFERENCES_KEY).value, {});
  const interval = Number(stored.intervalMinutes);
  return {
    backgroundEnabled: stored.backgroundEnabled === true,
    notificationsEnabled: stored.notificationsEnabled !== false,
    intervalMinutes: ALLOWED_INTERVALS.indexOf(interval) >= 0 ? interval : DEFAULTS.intervalMinutes,
    securityOnly: stored.securityOnly === true,
    wifiOnly: stored.wifiOnly === true,
    currentBuildVersion: typeof stored.currentBuildVersion === 'string'
      ? stored.currentBuildVersion
      : DEFAULTS.currentBuildVersion
  };
}

function validManifest(manifest) {
  if (!manifest || typeof manifest.version !== 'string' || !/^[a-f0-9]{40}$/i.test(manifest.version)) return false;
  if (typeof manifest.checksum !== 'string' || !/^[a-f0-9]{64}$/i.test(manifest.checksum)) return false;
  if (typeof manifest.url !== 'string') return false;
  const releasePrefix = 'https://github.com/mrtzttes001-creator/EduTrack/releases/download/ota-' + manifest.version + '/bundle-' + manifest.version + '.zip';
  const legacyUrl = 'https://mrtzttes001-creator.github.io/EduTrack/updates/bundle-' + manifest.version + '.zip';
  return manifest.url === releasePrefix || manifest.url === legacyUrl;
}

function isSecurityRelease(manifest) {
  return manifest.changeType === 'security' ||
    (Array.isArray(manifest.securityFixes) && manifest.securityFixes.length > 0);
}

async function checkForUpdates(force = false) {
  const preferences = readPreferences();
  if (!preferences.backgroundEnabled || !preferences.notificationsEnabled) return;

  const network = CapacitorDevice.getNetworkStatus();
  if (!network || network.connected !== true) return;
  if (preferences.wifiOnly && network.connectionType !== 'wifi') return;

  const now = Date.now();
  const state = readJson(CapacitorKV.get(STATE_KEY).value, {});
  const lastCheckAt = Number(state.lastCheckAt) || 0;
  const minimumDelay = preferences.intervalMinutes * 60 * 1000;
  if (!force && now - lastCheckAt < minimumDelay) return;

  // Do not advance the successful-check clock until the manifest has been
  // fetched and validated. A transient network/server failure must not suppress
  // the next scheduled retry for the full user-selected interval.
  const response = await fetch(MANIFEST_URL + '?background_check=' + now, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'Cache-Control': 'no-cache'
    }
  });
  if (!response || response.status < 200 || response.status >= 300) {
    throw new Error('Update manifest request failed.');
  }

  const manifest = await response.json();
  if (!validManifest(manifest)) throw new Error('Invalid or untrusted update manifest.');

  // Persist only a successful, validated check. This also rate-limits repeated
  // callbacks when the OS wakes the runner more often than the selected interval.
  state.lastCheckAt = now;
  state.lastSuccessfulCheckAt = now;
  CapacitorKV.set(STATE_KEY, JSON.stringify(state));

  const installedVersion = preferences.currentBuildVersion;
  if (!installedVersion || installedVersion === 'unknown' || manifest.version === installedVersion) return;
  if (preferences.securityOnly && !isSecurityRelease(manifest)) return;
  if (state.lastNotifiedVersion === manifest.version) return;

  const details = typeof manifest.releaseNotes === 'string'
    ? manifest.releaseNotes.replace(/[\r\n]+/g, ' ').slice(0, 150)
    : '';
  const body = manifest.requiresNative
    ? 'يتوفر إصدار جديد يتطلب تثبيت نسخة Android أحدث. افتح EduTrack لمعرفة التفاصيل.'
    : (details || 'يتوفر إصدار جديد من EduTrack. افتح مركز التحديثات لمعرفة التفاصيل.');

  CapacitorNotifications.schedule([{
    id: NOTIFICATION_ID,
    title: 'يتوفر تحديث جديد · EduTrack',
    body: body,
    scheduleAt: new Date(Date.now() + 1000),
    actionTypeId: 'open-updates',
    channelId: NOTIFICATION_CHANNEL,
    smallIcon: 'ic_stat_edutrack',
    group: NOTIFICATION_CHANNEL,
    autoCancel: true,
    extra: {
      route: 'updates',
      version: manifest.version
    }
  }]);

  state.lastNotifiedVersion = manifest.version;
  CapacitorKV.set(STATE_KEY, JSON.stringify(state));
}

addEventListener('syncUpdatePreferences', (resolve, reject, args) => {
  try {
    const incoming = args && args.preferences;
    if (!incoming || typeof incoming !== 'object') throw new Error('Invalid update preferences.');

    const currentBuildVersion = args.currentBuildVersion;
    const interval = Number(incoming.intervalMinutes);
    const preferences = {
      backgroundEnabled: incoming.backgroundEnabled === true,
      notificationsEnabled: incoming.notificationsEnabled !== false,
      intervalMinutes: ALLOWED_INTERVALS.indexOf(interval) >= 0 ? interval : DEFAULTS.intervalMinutes,
      securityOnly: incoming.securityOnly === true,
      wifiOnly: incoming.wifiOnly === true,
      currentBuildVersion: typeof currentBuildVersion === 'string' ? currentBuildVersion : 'unknown'
    };

    CapacitorKV.set(PREFERENCES_KEY, JSON.stringify(preferences));
    if (preferences.backgroundEnabled && preferences.notificationsEnabled && args.checkImmediately === true) {
      checkForUpdates(true)
        .then(() => resolve())
        .catch(error => {
          // Settings are safely persisted. A temporary manifest/network error
          // must not make the user's notification preferences appear unsaved.
          console.warn('[EduTrack] Immediate update check failed:', error);
          resolve();
        });
      return;
    }
    resolve();
  } catch (error) {
    reject(error);
  }
});

addEventListener('checkForUpdates', (resolve, reject) => {
  checkForUpdates()
    .then(() => resolve())
    .catch(error => {
      console.warn('[EduTrack] Background update check failed:', error);
      reject(error);
    });
});
