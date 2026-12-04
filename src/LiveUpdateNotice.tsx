import { useEffect, useRef, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  CapacitorUpdater,
  type LatestVersion,
} from '@capgo/capacitor-updater';

type NoticeState = {
  update: LatestVersion;
  error?: string;
};

export default function LiveUpdateNotice() {
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [downloading, setDownloading] = useState(false);
  const checkingRef = useRef(false);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let active = true;
    let listener: { remove: () => Promise<void> } | undefined;

    const checkForUpdate = async () => {
      if (checkingRef.current) return;
      checkingRef.current = true;

      try {
        const latest = await CapacitorUpdater.getLatest();
        if (!active) return;

        if (latest.kind === 'up_to_date' || !latest.url) {
          setNotice(null);
          return;
        }

        setNotice({ update: latest });
      } catch (error) {
        // A failed check must not interrupt normal use of the app.
        console.warn('[EduTrack] Live update check failed:', error);
      } finally {
        checkingRef.current = false;
      }
    };

    void checkForUpdate();

    void NativeApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void checkForUpdate();
    }).then(handle => {
      if (active) {
        listener = handle;
      } else {
        void handle.remove();
      }
    }).catch(error => {
      console.warn('[EduTrack] Could not attach app resume listener:', error);
    });

    return () => {
      active = false;
      if (listener) void listener.remove();
    };
  }, []);

  const applyUpdate = async () => {
    if (!notice?.update.url || notice.update.breaking || downloading) return;

    setDownloading(true);
    setNotice(current => current ? { update: current.update } : current);

    try {
      const update = notice.update;
      const bundle = await CapacitorUpdater.download({
        url: update.url as string,
        version: update.version,
        ...(update.checksum ? { checksum: update.checksum } : {}),
        ...(update.sessionKey ? { sessionKey: update.sessionKey } : {}),
        ...(update.manifest ? { manifest: update.manifest } : {}),
      });

      // set() switches to the verified bundle and reloads the app.
      // Do not add code after this operation; the JavaScript context is replaced.
      void CapacitorUpdater.set({ id: bundle.id });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'تعذر تنزيل التحديث.';
      setNotice(current => current ? { update: current.update, error: message } : current);
      setDownloading(false);
    }
  };

  if (!notice) return null;

  const { update, error } = notice;
  const needsNativeRelease = Boolean(update.breaking);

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
          {needsNativeRelease ? 'يتطلب هذا التحديث إصدار تطبيق جديداً' : 'تحديث جديد متاح'}
        </h2>
        <p className="edu-update-description">
          {update.comment || update.message || (
            needsNativeRelease
              ? 'يتضمن هذا التغيير تعديلات لا يمكن تطبيقها كتحديث مباشر.'
              : 'يتوفر إصدار أحدث من المنصة. يمكنك تنزيله وتطبيقه الآن دون إعادة تثبيت التطبيق.'
          )}
        </p>
        <div className="edu-update-version">
          <span>الإصدار المتاح</span>
          <strong>{update.version}</strong>
        </div>

        {error && <p className="edu-update-error" role="alert">{error}</p>}

        {needsNativeRelease ? (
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
              {downloading ? 'جارٍ تنزيل التحديث والتحقق منه…' : 'تنزيل التحديث وتطبيقه'}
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
