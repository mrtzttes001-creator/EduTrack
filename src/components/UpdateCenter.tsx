import { useState } from 'react';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';

const UPDATE_MANIFEST_URL = 'https://mrtzttes001-creator.github.io/EduTrack/updates/latest.json';
const CURRENT_BUILD_VERSION = import.meta.env.VITE_BUILD_VERSION || 'unknown';

type LiveUpdate = {
  version: string;
  url: string;
  comment?: string;
  releaseNotes?: string;
  displayVersion?: string;
  sizeBytes?: number;
  publishedAt?: string;
  changeType?: 'feature' | 'improvement' | 'fix' | 'security' | 'change';
  changedAreas?: string[];
  changedFiles?: number;
  securityFixes?: string[];
  checksum: string;
  requiresNative?: boolean;
};

type CheckState = 'idle' | 'checking' | 'current' | 'available' | 'error' | 'downloading' | 'installed';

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
    if (response.status < 200 || response.status >= 300) throw new Error(`تعذّر الاتصال بخادم التحديثات (HTTP ${response.status}).`);
    const data = response.data;
    return (typeof data === 'string' ? JSON.parse(data) : data) as LiveUpdate;
  }

  const response = await fetch(`${UPDATE_MANIFEST_URL}?_check=${Date.now()}`, { cache: 'no-store' });
  if (!response.ok) throw new Error('تعذّر الوصول إلى خادم التحديثات.');
  return await response.json() as LiveUpdate;
}

function validateUpdate(update: LiveUpdate) {
  if (!update || typeof update.version !== 'string' || !update.version ||
      typeof update.url !== 'string' || !/^https:\/\//i.test(update.url) ||
      typeof update.checksum !== 'string' || !/^[a-f0-9]{64}$/i.test(update.checksum)) {
    throw new Error('بيانات التحديث غير مكتملة أو غير صالحة.');
  }
  const url = new URL(update.url);
  const releaseAsset = url.hostname === 'github.com' &&
    url.pathname.startsWith('/mrtzttes001-creator/EduTrack/releases/download/ota-') &&
    /\/bundle-[a-f0-9]{40}\.zip$/i.test(url.pathname);
  const legacyAsset = url.hostname === 'mrtzttes001-creator.github.io' &&
    url.pathname.startsWith('/EduTrack/updates/bundle-') && url.pathname.endsWith('.zip');
  if (!releaseAsset && !legacyAsset) throw new Error('تعذّر التحقق من مصدر التحديث.');
}

export default function UpdateCenter({ isAdmin = false }: { isAdmin?: boolean } = {}) {
  const [state, setState] = useState<CheckState>('idle');
  const [update, setUpdate] = useState<LiveUpdate | null>(null);
  const [message, setMessage] = useState('يمكنك البحث يدوياً عن آخر إصدار متاح للمنصة.');
  const [percent, setPercent] = useState(0);
  const [lastChecked, setLastChecked] = useState<string | null>(null);

  const checkForUpdates = async () => {
    if (state === 'checking' || state === 'downloading') return;
    setState('checking');
    setUpdate(null);
    setMessage('جارٍ الاتصال بخادم التحديثات والتحقق من الإصدار…');
    try {
      const latest = await readLatestManifest();
      validateUpdate(latest);
      setLastChecked(new Intl.DateTimeFormat('ar-JO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date()));
      setUpdate(latest);
      if (CURRENT_BUILD_VERSION !== 'unknown' && latest.version === CURRENT_BUILD_VERSION) {
        setState('current');
        setMessage('أنت تستخدم أحدث إصدار من EduTrack.');
        return;
      }
      if (latest.requiresNative) {
        setState('available');
        setMessage('يتطلب هذا التحديث تثبيت إصدار جديد من تطبيق Android.');
        return;
      }
      setState('available');
      setMessage(native
        ? 'يتوفر إصدار جديد. يمكنك تنزيله وتطبيقه مباشرة من هنا.'
        : 'يتوفر إصدار أحدث من المنصة. يمكنك إعادة تحميل نسخة الويب لتشغيل الإصدار المنشور.');
    } catch (error) {
      // Never expose raw network/plugin errors: they may contain internal download URLs.
      console.error('[EduTrack] Update check failed:', error);
      setState('error');
      setMessage('تعذّر إكمال البحث عن التحديثات. تحقق من اتصال الإنترنت ثم أعد المحاولة.');
    }
  };

  const installUpdate = async () => {
    if (!update || update.requiresNative || state === 'downloading') return;
    setState('downloading');
    setPercent(0);
    setMessage('جارٍ تنزيل التحديث والتحقق من سلامته…');
    let listener: { remove: () => Promise<void> } | undefined;
    try {
      listener = await CapacitorUpdater.addListener('updaterEvent', event => {
        if (event.type === 'download' && event.data.bundle?.version === update.version) {
          setPercent(Math.max(0, Math.min(100, event.data.percent)));
        }
        if (event.type === 'downloadFailed' && event.data.version === update.version) {
          setState('error');
          setMessage('تعذّر تنزيل التحديث. تحقق من اتصال الإنترنت ثم حاول مرة أخرى.');
        }
      });
      const bundle = await CapacitorUpdater.download({
        url: update.url,
        version: update.version,
        checksum: update.checksum,
      });
      await CapacitorUpdater.set({ id: bundle.id });
      setState('installed');
      setMessage('اكتمل تنزيل التحديث. ستُعاد تهيئة المنصة لتشغيل الإصدار الجديد.');
    } catch (error) {
      setState('error');
      setMessage(error instanceof Error ? 'تعذّر تثبيت التحديث. حاول مرة أخرى بعد التحقق من اتصال الإنترنت.' : 'حدث خطأ غير متوقع أثناء التحديث.');
      console.error('[EduTrack] Update installation failed:', error);
    } finally {
      if (listener) await listener.remove();
    }
  };

  const busy = state === 'checking' || state === 'downloading';
  const native = Capacitor.isNativePlatform();

  return (
    <div className="update-center">
      <div className="page-intro">
        <span className="section-kicker">EDUTRACK · SYSTEM</span>
        <h1>{isAdmin ? 'مركز تحديثات المنصة' : 'مركز التحديثات'}</h1>
        <p>{isAdmin
          ? 'افحص أحدث إصدار منشور وتحقق من حالة المنصة، ثم حدّث واجهة الويب أو حزمة Android حسب الجهاز.'
          : 'يمكنك البحث يدوياً عن أحدث إصدار متاح للمنصة ومعرفة التغييرات قبل تطبيقه.'}</p>
      </div>

      <div className="update-center-card">
        <div className="update-center-icon">↻</div>
        <div className="update-center-copy">
          <span className="section-kicker">إدارة إصدارات المنصة</span>
          <h2>تحديث EduTrack</h2>
          <p>{message}</p>
        </div>
        {update && (
          <div className="update-release-details">
            <div><span>{state === 'current' ? 'الإصدار المثبّت' : 'الإصدار المتاح'}</span><strong dir="ltr">{update.displayVersion || update.version.slice(0, 12)}</strong></div>
            <div><span>حجم حزمة التحديث</span><strong>{typeof update.sizeBytes === 'number' ? (update.sizeBytes / 1048576).toFixed(2) + ' MB' : 'غير متاح لهذا الإصدار'}</strong></div>
            {update.publishedAt && <div><span>تاريخ النشر</span><strong>{new Intl.DateTimeFormat('ar-JO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(update.publishedAt))}</strong></div>}
            {update.changeType && <div><span>تصنيف التغيير</span><strong>{update.changeType === 'feature' ? 'ميزات جديدة' : update.changeType === 'improvement' ? 'تحسينات' : update.changeType === 'fix' ? 'إصلاحات' : update.changeType === 'security' ? 'إصلاح أمني' : 'تغييرات عامة'}</strong></div>}
            {update.releaseNotes && <p><strong>ملخص هذا الإصدار:</strong> {update.releaseNotes}</p>}
            {update.changedAreas && update.changedAreas.length > 0 && <div><span>الأجزاء التي شملها التغيير</span><strong>{update.changedAreas.join('، ')}</strong></div>}
            {(!update.securityFixes || update.securityFixes.length === 0) && <p>إصلاحات أمنية: لا توجد إصلاحات أمنية مذكورة في سجل هذا الإصدار.</p>}
            {typeof update.changedFiles === 'number' && <div><span>الملفات التي تغيّرت</span><strong>{update.changedFiles}</strong></div>}
            {update.securityFixes && update.securityFixes.length > 0 && <p><strong>إصلاحات أمنية:</strong> {update.securityFixes.join('، ')}</p>}
            {update.comment && <p>{update.comment}</p>}
          </div>
        )}
        {state === 'downloading' && (
          <div className="update-progress" role="status">
            <div className="update-progress-label"><span>تقدم التنزيل</span><strong>{percent}%</strong></div>
            <div className="update-progress-track"><i style={{ width: `${percent}%` }} /></div>
          </div>
        )}
        <div className="update-center-status" data-state={state}>
          <span className="update-status-dot" />
          <span>{state === 'checking' ? 'جارٍ البحث' : state === 'current' ? 'المنصة محدّثة' : state === 'available' ? 'يتوفر تحديث' : state === 'downloading' ? 'جارٍ التنزيل' : state === 'installed' ? 'اكتمل التنزيل' : state === 'error' ? 'تعذّر إكمال العملية' : 'بانتظار الفحص'}</span>
        </div>
        <div className="update-center-actions">
          <button className="primary-btn" onClick={() => void checkForUpdates()} disabled={busy}>
            {state === 'checking' ? 'جارٍ البحث…' : 'البحث عن تحديث'}
            {state !== 'checking' && <span>↻</span>}
          </button>
          {state === 'available' && update && !update.requiresNative && native && (
            <button className="update-install-btn" onClick={() => void installUpdate()} disabled={busy}>تنزيل التحديث وتطبيقه</button>
          )}
          {state === 'available' && update && !update.requiresNative && !native && (
            <button className="update-install-btn" onClick={() => window.location.reload()}>إعادة تحميل نسخة الويب</button>
          )}
        </div>
        {!native && <p className="update-center-note">يمكن فحص الإصدار من المتصفح. تحديثات OTA الخاصة بتطبيق Android تُطبّق من التطبيق، أما نسخة الويب فتُحدّث بإعادة تحميل الصفحة بعد النشر.</p>}
        {lastChecked && <p className="update-center-note">آخر فحص: {lastChecked}</p>}
      </div>
      <div className="update-center-footnote">يتم تثبيت تحديثات OTA داخل التطبيق دون الحاجة إلى حذف EduTrack أو إعادة تثبيته.</div>
    </div>
  );
}
