import { useEffect } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { UPDATE_NOTIFICATION_CHANNEL } from './update-background';
import { LocalNotifications } from '@capacitor/local-notifications';
import { getInstalledBuildVersion } from './update-background';

const MANIFEST_URL = 'https://mrtzttes001-creator.github.io/EduTrack/updates/latest.json';
const CURRENT_BUILD_VERSION = import.meta.env.VITE_BUILD_VERSION || 'unknown';
type Manifest = { version?: string; url?: string; checksum?: string };

async function readManifest(): Promise<Manifest> {
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.get({ url: MANIFEST_URL, params: { check: String(Date.now()) }, headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' }, connectTimeout: 15000, readTimeout: 15000, responseType: 'json' });
    if (response.status < 200 || response.status >= 300) throw new Error('HTTP ' + response.status);
    return (typeof response.data === 'string' ? JSON.parse(response.data) : response.data) as Manifest;
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(MANIFEST_URL + '?check=' + Date.now(), {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.json() as Manifest;
  } finally {
    window.clearTimeout(timeout);
  }
}

export default function LiveUpdateNotice() {
  useEffect(() => {
    let active = true;
    let checking = false;
    let appListener: { remove: () => Promise<void> } | undefined;
    const publish = (available: boolean, version = '') => {
      if (active) {
        try { if (available) localStorage.setItem('edutrack:update-available', version); else localStorage.removeItem('edutrack:update-available'); } catch { /* storage is optional */ }
        window.dispatchEvent(new CustomEvent('edutrack:update-availability', { detail: { available, version } }));
      }
    };
    const check = async () => {
      if (!active || checking || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
      checking = true;
      try {
        const manifest = await readManifest();
        if (!manifest.version || !/^[a-f0-9]{40}$/i.test(manifest.version) || !manifest.url || !/^https:\/\//i.test(manifest.url) || !manifest.checksum || !/^[a-f0-9]{64}$/i.test(manifest.checksum)) throw new Error('Invalid update manifest');
        const url = new URL(manifest.url);
        const release = url.hostname === 'github.com' && url.pathname.startsWith('/mrtzttes001-creator/EduTrack/releases/download/ota-') && url.pathname.endsWith('/bundle-' + manifest.version + '.zip');
        const legacy = url.hostname === 'mrtzttes001-creator.github.io' && url.pathname === '/EduTrack/updates/bundle-' + manifest.version + '.zip';
        if (!release && !legacy) throw new Error('Untrusted update source');
        const installedVersion = await getInstalledBuildVersion();
        const available = manifest.version.toLowerCase() !== installedVersion.toLowerCase();
        publish(available, manifest.version);
        if (!available && Capacitor.isNativePlatform()) {
          try {
            await LocalNotifications.cancel({ notifications: [{ id: 814204 }] });
          } catch (cancelError) {
            console.warn('[EduTrack] Could not clear an obsolete update notification:', cancelError);
          }
        }
        if (available && Capacitor.isNativePlatform()) {
          try {
            const permission = await LocalNotifications.checkPermissions();
            const notifiedVersionKey = 'edutrack:update-notified:' + manifest.version;
            if (permission.display === 'granted' && await LocalNotifications.areEnabled().then(result => result.value) && !localStorage.getItem(notifiedVersionKey)) {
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
              await LocalNotifications.schedule({
                notifications: [{
                  id: 814204,
                  title: 'يتوفر تحديث جديد · EduTrack',
                  body: 'يتوفر إصدار جديد من المنصة. افتح مركز التحديثات لمعرفة التفاصيل.',
                  schedule: { at: new Date(Date.now() + 500) },
                  channelId: UPDATE_NOTIFICATION_CHANNEL,
                  extra: { route: 'updates', version: manifest.version },
                }],
              });
              localStorage.setItem(notifiedVersionKey, 'true');
            }
          } catch (notificationError) {
            console.warn('[EduTrack] Could not post foreground update notification:', notificationError);
          }
        }
      } catch (error) { console.warn('[EduTrack] Silent update check failed:', error); }
      finally { checking = false; }
    };
    void check();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void check(); }, 60000);
    const visibility = () => { if (document.visibilityState === 'visible') void check(); };
    const online = () => void check();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', online);
    if (Capacitor.isNativePlatform()) void NativeApp.addListener('appStateChange', ({ isActive }) => { if (isActive) void check(); }).then(listener => { if (active) appListener = listener; else void listener.remove(); }).catch(error => console.warn('[EduTrack] Resume listener failed:', error));
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('online', online); if (appListener) void appListener.remove(); };
  }, []);
  return null;
}
