import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';

const UPDATE_MANIFEST_URL = 'https://mrtzttes001-creator.github.io/EduTrack/updates/latest.json';
const CURRENT_BUILD_VERSION = import.meta.env.VITE_BUILD_VERSION || 'unknown';

type LiveUpdate = {
  version: string;
  url: string;
  fallbackUrl?: string;
  comment?: string;
  releaseNotes?: string;
  displayVersion?: string;
  sizeBytes?: number;
  expandedSizeBytes?: number;
  publishedAt?: string;
  changeType?: 'feature' | 'improvement' | 'fix' | 'security' | 'change';
  changedAreas?: string[];
  changedFiles?: number;
  changedFileList?: string[];
  commitCount?: number;
  securityFixes?: string[];
  checksum: string;
  requiresNative?: boolean;
};

type CheckState = 'idle' | 'checking' | 'current' | 'available' | 'error' | 'downloading' | 'paused' | 'installed';

async function readLatestManifest(): Promise<LiveUpdate> {
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.get({
      url: UPDATE_MANIFEST_URL,
      params: { _check: String(Date.now()) },
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      connectTimeout: 15000,
      readTimeout: 15000,
      responseType: 'json',
    });
    if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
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
    return await response.json() as LiveUpdate;
  } finally {
    window.clearTimeout(timeout);
  }
}

function validateUpdate(update: LiveUpdate) {
  if (!update || typeof update.version !== 'string' || !/^[a-f0-9]{40}$/i.test(update.version) ||
      typeof update.url !== 'string' || !/^https:\/\//i.test(update.url) ||
      typeof update.checksum !== 'string' || !/^[a-f0-9]{64}$/i.test(update.checksum)) {
    throw new Error('بيانات التحديث غير مكتملة أو غير صالحة.');
  }
  const url = new URL(update.url);
  const releaseAsset = url.hostname === 'github.com' &&
    url.pathname.startsWith('/mrtzttes001-creator/EduTrack/releases/download/ota-') &&
    url.pathname.endsWith(`/bundle-${update.version}.zip`);
  const legacyAsset = url.hostname === 'mrtzttes001-creator.github.io' &&
    url.pathname === `/EduTrack/updates/bundle-${update.version}.zip`;
  if (!releaseAsset && !legacyAsset) throw new Error('تعذّر التحقق من مصدر التحديث.');

  if (update.fallbackUrl) {
    const fallback = new URL(update.fallbackUrl);
    const trustedReleaseFallback = fallback.protocol === 'https:' &&
      fallback.hostname === 'github.com' &&
      fallback.pathname === `/mrtzttes001-creator/EduTrack/releases/download/ota-${update.version}/bundle-${update.version}.zip`;
    if (!trustedReleaseFallback) throw new Error('رابط التنزيل الاحتياطي غير موثوق.');
  }
}

function formatBytes(bytes?: number) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 'غير متاح';
  const mb = bytes / 1048576;
  return `${mb.toFixed(2)} MB (${bytes.toLocaleString('en-US')} بايت)`;
}

function formatDate(value?: string) {
  if (!value) return 'غير متاح';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'غير متاح'
    : new Intl.DateTimeFormat('ar-JO', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatBuildVersion(version: string, latest?: LiveUpdate | null) {
  if (!version || version === 'unknown') return 'غير معروف';
  if (latest && version === latest.version) return latest.displayVersion || version.slice(0, 12);
  if (/^[a-f0-9]{40}$/i.test(version)) {
    const packageVersion = latest?.displayVersion?.split('+')[0];
    return packageVersion ? `${packageVersion}+${version.slice(0, 7)}` : version.slice(0, 12);
  }
  return version;
}

function changeTypeLabel(type?: LiveUpdate['changeType']) {
  return type === 'feature' ? 'ميزات جديدة'
    : type === 'improvement' ? 'تحسينات'
    : type === 'fix' ? 'إصلاحات'
    : type === 'security' ? 'إصلاح أمني'
    : type === 'change' ? 'تغييرات عامة'
    : 'غير محدد';
}

export default function UpdateCenter({ isAdmin = false }: { isAdmin?: boolean } = {}) {
  const [state, setState] = useState<CheckState>('idle');
  const [update, setUpdate] = useState<LiveUpdate | null>(null);
  const [installedVersion, setInstalledVersion] = useState(CURRENT_BUILD_VERSION);
  const [installedBundleId, setInstalledBundleId] = useState<string | null>(null);
  const [message, setMessage] = useState('جارٍ جلب بيانات الإصدار المنشور تلقائياً…');
  const [percent, setPercent] = useState(0);
  const [downloadVersion, setDownloadVersion] = useState<string | null>(null);
  const downloadLockRef = useRef(false);
  const offlineRef = useRef(typeof navigator !== 'undefined' ? !navigator.onLine : false);
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const checkingRef = useRef(false);
  const resumePendingRef = useRef(false);
  const installedVersionRef = useRef(installedVersion);
  const downloadVersionRef = useRef(downloadVersion);
  const stateRef = useRef(state);
  const installUpdateRef = useRef<((resume?: boolean) => Promise<void>) | null>(null);
  installedVersionRef.current = installedVersion;
  downloadVersionRef.current = downloadVersion;
  stateRef.current = state;

  const native = Capacitor.isNativePlatform();

  useEffect(() => {
    let active = true;
    const readInstalledVersion = async () => {
      if (!native) {
        if (active) setInstalledVersion(CURRENT_BUILD_VERSION);
        return;
      }
      try {
        const current = await CapacitorUpdater.current();
        if (!active) return;
        setInstalledVersion(current.bundle.id === 'builtin' && CURRENT_BUILD_VERSION !== 'unknown'
          ? CURRENT_BUILD_VERSION
          : current.bundle.version || current.native || 'غير معروف');
        setInstalledBundleId(current.bundle.id || null);
      } catch (error) {
        console.warn('[EduTrack] Could not read installed bundle version:', error);
        if (active) setInstalledVersion('تعذّر تحديد الإصدار');
      }
    };
    void readInstalledVersion();
    return () => { active = false; };
  }, [native]);

  const checkForUpdates = useCallback(async (silent = false) => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    if (!silent) {
      setState('checking');
      setMessage('جارٍ الاتصال بخادم التحديثات والتحقق من الإصدار…');
    }
    try {
      const latest = await readLatestManifest();
      validateUpdate(latest);
      setUpdate(latest);
      const savedProgress = Number(localStorage.getItem('edutrack:update-progress:' + latest.version) || 0);
      if (Number.isFinite(savedProgress) && savedProgress > 0 && savedProgress < 100) {
        setPercent(current => Math.max(current, savedProgress));
        setDownloadVersion(latest.version);
      }
      setLastChecked(new Intl.DateTimeFormat('ar-JO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date()));

      const activeDownload = downloadVersionRef.current === latest.version &&
        (stateRef.current === 'downloading' || stateRef.current === 'paused' || stateRef.current === 'error');
      if (activeDownload) {
        setMessage(stateRef.current === 'paused'
          ? 'التنزيل متوقف مؤقتاً. النسبة المعروضة هي آخر نسبة مؤكدة من محرك التنزيل.'
          : stateRef.current === 'error'
            ? 'تعذّرت المحاولة السابقة. آخر نسبة مؤكدة محفوظة ويمكن إعادة المحاولة.'
            : 'جارٍ تنزيل التحديث. يعرض الشريط آخر نسبة تقدم مؤكدة من محرك التنزيل.');
      }

      const currentInstalledVersion = installedVersionRef.current;
      const installedMatches = currentInstalledVersion !== 'unknown' &&
        currentInstalledVersion !== 'تعذّر تحديد الإصدار' &&
        (latest.version === currentInstalledVersion || (!native && latest.version === CURRENT_BUILD_VERSION));

      // A queued OTA must remain in the "ready to activate" state during
      // periodic manifest checks, rather than being offered for download again.
      let pendingBundleMatches = false;
      if (native) {
        try {
          const pendingBundle = await CapacitorUpdater.getNextBundle();
          pendingBundleMatches = pendingBundle?.version === latest.version;
        } catch (pendingError) {
          console.warn('[EduTrack] Could not inspect the queued OTA bundle:', pendingError);
        }
      }

      if (activeDownload) {
        // Keep the active download state and its last confirmed progress visible.
      } else if (installedMatches) {
        setState('current');
        setMessage('أنت تستخدم أحدث إصدار منشور من EduTrack.');
      } else if (pendingBundleMatches) {
        setPercent(100);
        setState('installed');
        setMessage('التحديث محمّل ومجدول بالفعل. سيُفعّل عند انتقال التطبيق للخلفية أو عند إعادة تشغيله؛ لا حاجة إلى تنزيله مرة أخرى.');
      } else if (latest.requiresNative) {
        setState('available');
        setMessage('يتطلب هذا التحديث تثبيت إصدار جديد من تطبيق Android.');
      } else {
        setState('available');
        setMessage(native
          ? 'يتوفر إصدار جديد. يمكنك تنزيله وتطبيقه مباشرة من هنا.'
          : 'يتوفر إصدار أحدث من المنصة. أعد تحميل نسخة الويب لتشغيل الإصدار المنشور.');
      }
    } catch (error) {
      console.error('[EduTrack] Update check failed:', error);
      if (!silent) {
        setState('error');
        setMessage('تعذّر التحقق من التحديثات حالياً. يرجى المحاولة مرة أخرى لاحقاً.');
      }
    } finally {
      checkingRef.current = false;
    }
  }, [native]);

  useEffect(() => {
    void checkForUpdates();
    const interval = window.setInterval(() => void checkForUpdates(true), 60000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void checkForUpdates(true);
    };
    const refreshWhenOnline = () => {
      offlineRef.current = false;
      void checkForUpdates(true);
      if (downloadVersionRef.current) {
        if (downloadLockRef.current) resumePendingRef.current = true;
        else if (stateRef.current === 'paused' || stateRef.current === 'error') {
          void installUpdateRef.current?.(true);
        }
      }
    };
    const markOffline = () => { offlineRef.current = true; setState(current => current === 'downloading' ? 'paused' : current); setMessage('انقطع الاتصال. تم تثبيت شريط التقدم عند آخر نسبة أبلغ عنها محرك التنزيل؛ ستبدأ محاولة الاستكمال تلقائياً عند عودة الاتصال.'); };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    window.addEventListener('online', refreshWhenOnline);
    window.addEventListener('offline', markOffline);
    window.addEventListener('focus', refreshWhenOnline);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
      window.removeEventListener('online', refreshWhenOnline);
      window.removeEventListener('offline', markOffline);
      window.removeEventListener('focus', refreshWhenOnline);
    };
  }, [checkForUpdates]);

  const installUpdate = async (resume = false) => {
    if (!update || update.requiresNative || downloadLockRef.current) return;
    downloadLockRef.current = true;
    setDownloadVersion(update.version);
    if (!resume) {
      setPercent(0);
      localStorage.setItem('edutrack:update-progress:' + update.version, '0');
    }
    setState(offlineRef.current || !navigator.onLine ? 'paused' : 'downloading');
    setMessage(offlineRef.current || !navigator.onLine
      ? 'بانتظار عودة الاتصال. سيبقى شريط التقدم عند آخر نسبة مؤكدة.'
      : resume ? 'عاد الاتصال. جارٍ استئناف محاولة التنزيل…' : 'جارٍ تنزيل التحديث والتحقق من سلامته…');
    let listener: { remove: () => Promise<void> } | undefined;
    try {
      listener = await CapacitorUpdater.addListener('updaterEvent', event => {
        if (event.type === 'download') {
          const eventData = event.data as typeof event.data & {
            version?: string;
            bundle?: { version?: string };
            percent?: number;
          };
          const eventVersion = eventData.bundle?.version || eventData.version;
          if (eventVersion && eventVersion !== update.version) return;
          const incoming = Math.max(0, Math.min(100, Number(eventData.percent) || 0));
          setPercent(current => {
            const next = Math.max(current, incoming);
            localStorage.setItem('edutrack:update-progress:' + update.version, String(next));
            localStorage.setItem('edutrack:update-progress-time:' + update.version, String(Date.now()));
            return next;
          });
          if (navigator.onLine && !offlineRef.current) {
            setState('downloading');
            setMessage('جارٍ تنزيل التحديث…');
          }
        }
        if (event.type === 'downloadFailed' && event.data.version === update.version) {
          if (!navigator.onLine || offlineRef.current) {
            setState('paused');
            setMessage('انقطع الإنترنت. حُفظ آخر تقدم مؤكد وسيُستأنف عند عودة الاتصال.');
          } else {
            setState('error');
            setMessage('تعذّر إكمال التنزيل. بقيت آخر نسبة مؤكدة محفوظة؛ يمكنك استئناف المحاولة.');
          }
        }
      });
      if (!navigator.onLine || offlineRef.current) {
        setState('paused');
        setMessage('لا يوجد اتصال بالإنترنت. سيبقى التقدم محفوظاً حتى عودة الاتصال.');
        return;
      }
      let bundle: Awaited<ReturnType<typeof CapacitorUpdater.download>>;
      try {
        bundle = await CapacitorUpdater.download({
          url: update.url,
          version: update.version,
          checksum: update.checksum,
        });
      } catch (primaryError) {
        const fallbackUrl = update.fallbackUrl;
        if (!fallbackUrl || !navigator.onLine || offlineRef.current) throw primaryError;

        // Retry through the verified GitHub Release asset when the direct
        // GitHub Pages file cannot be reached by the device's native downloader.
        setPercent(0);
        localStorage.setItem('edutrack:update-progress:' + update.version, '0');
        setState('downloading');
        setMessage('جارٍ استكمال التحديث…');
        try {
          bundle = await CapacitorUpdater.download({
            url: fallbackUrl,
            version: update.version,
            checksum: update.checksum,
          });
        } catch (fallbackError) {
          // Keep technical diagnostics in the developer console only.
          console.error('[EduTrack] Primary OTA download route failed:', primaryError);
          console.error('[EduTrack] Backup OTA download route failed:', fallbackError);
          throw new Error('Both trusted update download routes failed.');
        }
      }
      localStorage.setItem('edutrack:update-progress:' + update.version, '100');
      setPercent(100);
      setState('installed');
      setMessage('اكتمل تنزيل التحديث والتحقق من سلامته. يجري الآن تفعيل الإصدار وإعادة تشغيل EduTrack…');

      // Remove the progress listener and release the lock before applying the
      // bundle. set() reloads the WebView and destroys this JavaScript context.
      try {
        if (listener) await listener.remove();
      } catch (cleanupError) {
        console.warn('[EduTrack] Could not remove updater listener before activation:', cleanupError);
      }
      listener = undefined;
      downloadLockRef.current = false;
      resumePendingRef.current = false;

      // Activate the verified OTA bundle and reload EduTrack immediately.
      // keepUrlPathAfterReload is enabled in capacitor.config.ts.
      await CapacitorUpdater.set({ id: bundle.id });
      return;
    } catch (error) {
      if (!navigator.onLine || offlineRef.current) {
        setState('paused');
        setMessage('انقطع الاتصال أثناء التنزيل. حُفظ آخر تقدم مؤكد وسيُستأنف عند عودة الاتصال.');
      } else {
        setState('error');
        setMessage('لم يكتمل التحديث هذه المرة. بياناتك محفوظة، ويمكنك إعادة المحاولة.');
      }
      console.error('[EduTrack] Update installation failed:', error);
    } finally {
      // Listener cleanup must never leave the download lock stuck if the native
      // plugin rejects its remove() call.
      try {
        if (listener) await listener.remove();
      } catch (cleanupError) {
        console.warn('[EduTrack] Could not remove updater listener:', cleanupError);
      } finally {
        downloadLockRef.current = false;
      }
      if (resumePendingRef.current && navigator.onLine && !offlineRef.current) {
        resumePendingRef.current = false;
        void installUpdate(true);
      }
    }
  };
  installUpdateRef.current = installUpdate;

  const busy = state === 'checking' || state === 'downloading' || state === 'installed';

  return (
    <div className="update-center">
      <div className="page-intro">
        <span className="section-kicker">EDUTRACK · SYSTEM</span>
        <h1>{isAdmin ? 'مركز تحديثات المنصة' : 'مركز التحديثات'}</h1>
        <p>{isAdmin
          ? 'بيانات الإصدار والحزمة والتغييرات تُجلب من سجل النشر الفعلي وتتحدث تلقائياً.'
          : 'تعرف على الإصدار المثبّت وآخر إصدار منشور وحجم التحديث والتغييرات.'}</p>
      </div>

      <div className="update-center-card">
        <button className="update-center-icon" type="button" aria-label="فحص التحديثات الآن" title="فحص التحديثات الآن" onClick={() => void checkForUpdates()} disabled={busy}>↻</button>
        <div className="update-center-copy">
          <span className="section-kicker">إدارة إصدارات المنصة</span>
          <h2>تحديث EduTrack</h2>
          <p>{message}</p>
        </div>

        <div className="update-release-details">
          <div><span>الإصدار المثبّت على هذا الجهاز</span><strong dir="ltr">{formatBuildVersion(installedVersion, update)}</strong></div>
          {installedBundleId && <div><span>معرّف الحزمة النشطة</span><strong dir="ltr">{installedBundleId}</strong></div>}
          {update && <>
            <div><span>أحدث إصدار منشور</span><strong dir="ltr">{update.displayVersion || update.version}</strong></div>
            <div><span>حجم التنزيل الفعلي (ملف ZIP)</span><strong>{formatBytes(update.sizeBytes)}</strong></div>
            {typeof update.expandedSizeBytes === 'number' && <div><span>الحجم بعد فك الضغط</span><strong>{formatBytes(update.expandedSizeBytes)}</strong></div>}
            <div><span>تاريخ النشر</span><strong>{formatDate(update.publishedAt)}</strong></div>
            <div><span>تصنيف التغيير</span><strong>{changeTypeLabel(update.changeType)}</strong></div>
            {update.releaseNotes && <p><strong>ملخص الإصدار:</strong> {update.releaseNotes}</p>}
            {update.commitCount !== undefined && <div><span>عدد التحديثات البرمجية المجمّعة</span><strong>{update.commitCount}</strong></div>}
            {update.changedAreas && update.changedAreas.length > 0 && <div><span>الأجزاء التي شملها التغيير</span><strong>{update.changedAreas.join('، ')}</strong></div>}
            {typeof update.changedFiles === 'number' && <div><span>إجمالي الملفات التي تغيّرت منذ النشر السابق</span><strong>{update.changedFiles}</strong></div>}
            {update.changedFileList && update.changedFileList.length > 0 && <div className="update-changed-files"><span>قائمة الملفات المتغيّرة</span><ul>{update.changedFileList.map(path => <li key={path}><code dir="ltr">{path}</code></li>)}</ul></div>}
            {update.securityFixes && update.securityFixes.length > 0
              ? <p><strong>إصلاحات أمنية:</strong> {update.securityFixes.join('، ')}</p>
              : <p>إصلاحات أمنية: لا توجد إصلاحات أمنية مصنّفة في سجل هذا الإصدار.</p>}
          </>}
        </div>

        {(state === 'downloading' || state === 'paused' || state === 'installed' || (state === 'error' && percent > 0)) && (
          <div className="update-progress">
            <div className="update-progress-label">
              <span>{state === 'installed' ? 'اكتمل تنزيل التحديث' : state === 'paused' ? 'التنزيل متوقف مؤقتاً · آخر تقدم مؤكد' : state === 'error' ? 'آخر تقدم محفوظ' : 'تقدم التنزيل'}</span>
              <strong>{state === 'installed' ? 100 : percent}%</strong>
            </div>
            <div className="update-progress-track" role="progressbar" aria-label="تقدم تنزيل التحديث" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state === 'installed' ? 100 : percent} data-indeterminate={state === 'downloading' && percent === 0 ? 'true' : 'false'}>
              <i style={{ width: state === 'installed' ? '100%' : percent > 0 ? `${percent}%` : '26%' }} />
            </div>
          </div>
        )}
        <div className="update-center-status" data-state={state}>
          <span className="update-status-dot" />
          <span>{state === 'checking' ? 'جارٍ البحث' : state === 'current' ? 'المنصة محدّثة' : state === 'available' ? 'يتوفر تحديث' : state === 'downloading' ? 'جارٍ التنزيل' : state === 'paused' ? 'متوقف مؤقتاً · بانتظار الاتصال' : state === 'installed' ? 'يجري تطبيق التحديث وإعادة التشغيل' : state === 'error' ? 'تعذّر إكمال العملية' : 'بانتظار الفحص'}</span>
        </div>
        <div className="update-center-actions">
          <button className="primary-btn" onClick={() => void checkForUpdates()} disabled={busy}>
            {state === 'checking' ? 'جارٍ البحث…' : 'تحديث بيانات الإصدار'}
            {state !== 'checking' && <span>↻</span>}
          </button>
          {(state === 'paused' || state === 'error') && update && !update.requiresNative && native && (
            <button className="update-install-btn" onClick={() => void installUpdate(true)} disabled={busy || !navigator.onLine}>استئناف التنزيل</button>
          )}
          {state === 'available' && update && !update.requiresNative && native && (
            <button className="update-install-btn" onClick={() => void installUpdate()} disabled={busy}>تنزيل التحديث وتطبيقه</button>
          )}
          {state === 'available' && update && !update.requiresNative && !native && (
            <button className="update-install-btn" onClick={() => window.location.reload()}>إعادة تحميل نسخة الويب</button>
          )}
        </div>
        <p className="update-center-note">تُحدّث بيانات النشر تلقائياً عند فتح الصفحة، وعند العودة إليها، وكل دقيقة أثناء بقائها مفتوحة.</p>
        {lastChecked && <p className="update-center-note">آخر مزامنة: {lastChecked}</p>}
      </div>
      
    </div>
  );
}
