import { useEffect, useRef, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';

const UPDATE_MANIFEST_URL =
  'https://mrtzttes001-creator.github.io/EduTrack/updates/latest.json';
const CURRENT_BUILD_VERSION = import.meta.env.VITE_BUILD_VERSION || 'unknown';

type LiveUpdate = {
  version: string;
  url: string;
  comment?: string;
  checksum: string;
  requiresNative?: boolean;
};

type NoticeState = {
  update: LiveUpdate;
  error?: string;
  diagnostic?: string;
};

async function readLatestManifest(): Promise<LiveUpdate> {
  // Use Android's native HTTP client in the installed app. This avoids
  // WebView CORS/origin restrictions when requesting GitHub Pages from
  // Capacitor's local app origin.
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.get({
      url: UPDATE_MANIFEST_URL,
      params: { _check: String(Date.now()) },
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      connectTimeout: 15000,
      readTimeout: 15000,
      responseType: 'json',
    });

    if (response.status < 200 || response.status >= 300) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = response.data;
    return (typeof data === 'string' ? JSON.parse(data) : data) as LiveUpdate;
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${UPDATE_MANIFEST_URL}?_check=${Date.now()}`, {
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as LiveUpdate;
  } finally {
    window.clearTimeout(timeout);
  }
}

export default function LiveUpdateNotice() {
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);
  const checkingRef = useRef(false);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let active = true;
    let listener: { remove: () => Promise<void> } | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const checkForUpdate = async () => {
      if (!active || checkingRef.current) return;
      checkingRef.current = true;

      try {
        const latest = await readLatestManifest();
        if (
          !latest ||
          typeof latest.version !== 'string' ||
          !latest.version ||
          typeof latest.url !== 'string' ||
          !/^https:\/\//i.test(latest.url) ||
          typeof latest.checksum !== 'string' ||
          !/^[a-f0-9]{64}$/i.test(latest.checksum)
        ) {
          throw new Error('ملف التحديث غير صالح أو أن بصمة SHA-256 مفقودة أو غير صحيحة.');
        }

        const bundleUrl = new URL(latest.url);
        const isGitHubReleaseAsset =
          bundleUrl.hostname === 'github.com' &&
          bundleUrl.pathname.startsWith('/mrtzttes001-creator/EduTrack/releases/download/ota-') &&
          /\/bundle-[a-f0-9]{40}\.zip$/i.test(bundleUrl.pathname);

        const isLegacyPagesBundle =
          bundleUrl.hostname === 'mrtzttes001-creator.github.io' &&
          bundleUrl.pathname.startsWith('/EduTrack/updates/bundle-') &&
          bundleUrl.pathname.endsWith('.zip');

        if (!isGitHubReleaseAsset && !isLegacyPagesBundle) {
          throw new Error('مصدر التحديث غير موثوق.');
        }

        if (!active) return;

        if (latest.version === CURRENT_BUILD_VERSION) {
          setNotice(null);
          return;
        }

        setNotice({ update: latest });
      } catch (error) {
        console.warn('[EduTrack] GitHub update check failed:', error);
        // Retry shortly after startup; a temporary network delay must not
        // permanently suppress the update prompt for this app session.
        if (active && !retryTimer) {
          retryTimer = setTimeout(() => {
            retryTimer = undefined;
            void checkForUpdate();
          }, 4000);
        }
      } finally {
        checkingRef.current = false;
      }
    };

    void checkForUpdate();
    // Keep looking while the app remains open; transient startup/network failures
    // must not leave this session permanently unaware of a published release.
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void checkForUpdate();
    }, 60000);

    void NativeApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void checkForUpdate();
    }).then(handle => {
      if (active) listener = handle;
      else void handle.remove();
    }).catch(error => {
      console.warn('[EduTrack] Could not attach app resume listener:', error);
    });

    const handleOnline = () => void checkForUpdate();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void checkForUpdate();
    };
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      window.clearInterval(pollTimer);
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (listener) void listener.remove();
    };
  }, []);

  const applyUpdate = async () => {
    if (!notice || notice.update.requiresNative || downloading) return;

    setDownloading(true);
    setDownloadPercent(0);
    setNotice(current => current ? { update: current.update, diagnostic: 'يتم فحص اتصال التنزيل…' } : current);
    let updaterListener: { remove: () => Promise<void> } | undefined;
    let probeSummary = 'تعذر إجراء فحص اتصال مستقل.';
    try {
      // Probe the same URL from Android's native HTTP stack before invoking Capgo's
      // WorkManager downloader. This distinguishes a server/HTTP response problem
      // from a failure inside the updater download worker.
      try {
        const probe = await CapacitorHttp.request({
          url: notice.update.url,
          method: 'GET',
          headers: { Accept: 'application/zip', Range: 'bytes=0-0', 'Cache-Control': 'no-cache' },
          connectTimeout: 15000,
          readTimeout: 15000,
          responseType: 'text',
        });
        const headers = probe.headers || {};
        const header = (name: string) => {
          const key = Object.keys(headers).find(item => item.toLowerCase() === name);
          return key ? String(headers[key]) : 'غير متاح';
        };
        probeSummary = `اختبار GET: HTTP ${probe.status} | النوع: ${header('content-type')} | الحجم: ${header('content-length')} | Content-Range: ${header('content-range')} | Range: ${header('accept-ranges')}`;
      } catch (probeError) {
        const detail = probeError instanceof Error ? probeError.message : String(probeError);
        probeSummary = `فشل فحص الخادم المستقل: ${detail}`;
      }
      setNotice(current => current ? { update: current.update, diagnostic: probeSummary } : current);
      // Capacitor Updater v9 exposes one discriminated event stream.
      // Event payloads are nested under event.data; the old per-event listeners
      // were removed in v9 and cause TypeScript/build failures.
      updaterListener = await CapacitorUpdater.addListener('updaterEvent', event => {
        if (event.type === 'download') {
          const data = event.data;
          if (data.bundle?.version === notice.update.version) {
            setDownloadPercent(Math.max(0, Math.min(100, data.percent)));
          }
        } else if (event.type === 'downloadFailed') {
          const data = event.data;
          if (data.version === notice.update.version) {
            setNotice(current => current ? {
              update: current.update,
              error: `أبلغ محرك Android عن فشل تنزيل الحزمة (${data.version}). ${probeSummary}`,
            } : current);
            setDownloading(false);
            setDownloadPercent(null);
          }
        }
      });
      const bundle = await CapacitorUpdater.download({
        url: notice.update.url,
        version: notice.update.version,
        checksum: notice.update.checksum,
      });

      await CapacitorUpdater.set({ id: bundle.id });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setNotice(current => current ? {
        update: current.update,
        error: `${message}\n${probeSummary}`,
      } : current);
      setDownloading(false);
      setDownloadPercent(null);
    } finally {
      if (updaterListener) await updaterListener.remove();
    }
  };

  if (!notice) return null;

  const { update, error } = notice;
  const requiresNative = Boolean(update.requiresNative);

  return (
    <div className="edu-update-backdrop" role="presentation">
      <section
        className="edu-update-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edu-update-title"
        dir="rtl"
      >
        <div className="edu-update-mark" aria-hidden="true">↻</div>
        <p className="edu-update-eyebrow">EDUTRACK · التحديثات</p>
        <h2 id="edu-update-title">
          {requiresNative ? 'يتطلب هذا التحديث إصدار تطبيق جديداً' : 'تحديث جديد متاح'}
        </h2>
        <p className="edu-update-description">
          {update.comment || (
            requiresNative
              ? 'يتضمن هذا التغيير تعديلات على مكونات Android الأصلية.'
              : 'يتوفر تحديث جديد للمنصة. يمكنك تنزيله وتطبيقه دون إعادة تثبيت التطبيق.'
          )}
        </p>
        <div className="edu-update-version">
          <span>الإصدار المتاح</span>
          <strong>{update.version.slice(0, 12)}</strong>
        </div>

        {notice.diagnostic && !error && <p className="edu-update-error" role="status">{notice.diagnostic}</p>}
        {error && <p className="edu-update-error" role="alert" style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{error}</p>}

        {requiresNative ? (
          <div className="edu-update-actions">
            <button className="edu-update-secondary" onClick={() => setNotice(null)}>
              إغلاق
            </button>
          </div>
        ) : (
          <div className="edu-update-actions">
            <button
              className="edu-update-primary"
              onClick={() => void applyUpdate()}
              disabled={downloading}
            >
              {downloading ? `جارٍ تنزيل التحديث… ${downloadPercent ?? 0}%` : 'تنزيل التحديث وتطبيقه'}
            </button>
            <button
              className="edu-update-secondary"
              onClick={() => setNotice(null)}
              disabled={downloading}
            >
              لاحقاً
            </button>
          </div>
        )}
        <p className="edu-update-footnote">
          يتم فحص التحديثات عند فتح التطبيق وعند العودة إليه.
        </p>
      </section>
    </div>
  );
}
