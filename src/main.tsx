// Initialize Firebase's default app before importing any application modules.
import './firebase';
import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import './index.css';
import './live-updates.css';
import './account-switcher.css';
import './touch-interactions.css';

type RuntimeModules = {
  AuthGate: (typeof import('./AuthGate'))['default'];
  AppStartupBoundary: (typeof import('./AppStartupBoundary'))['default'];
  App: (typeof import('./App'))['default'];
};

declare global {
  interface Window {
    __EDUTRACK_BOOTSTRAPPED__?: boolean;
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name || 'Unknown startup error';
  }
  return String(error || 'Unknown startup error');
}

function hideNativeSplash(): void {
  if (!Capacitor.isNativePlatform()) return;
  void SplashScreen.hide().catch(error => {
    console.warn('[EduTrack] Could not hide the native splash screen:', error);
  });
}

/**
 * Start React before loading the full application graph. The application
 * modules are imported asynchronously so a broken/missing chunk is reported
 * on screen instead of leaving the static HTML boot message indefinitely.
 */
function AppBootstrap() {
  const [modules, setModules] = useState<RuntimeModules | null>(null);
  const [failure, setFailure] = useState('');
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let active = true;
    setModules(null);
    setFailure('');
    const startupTimeout = window.setTimeout(() => {
      if (!active) return;
      active = false;
      setFailure('لم تكتمل تهيئة المنصة خلال 25 ثانية. تحقق من الاتصال ثم أعد المحاولة.');
      hideNativeSplash();
    }, 25000);

    void Promise.all([
      import('./AuthGate'),
      import('./AppStartupBoundary'),
      import('./App'),
    ]).then(([authGate, startupBoundary, app]) => {
      window.clearTimeout(startupTimeout);
      if (!active) return;
      setModules({
        AuthGate: authGate.default,
        AppStartupBoundary: startupBoundary.default,
        App: app.default,
      });
    }).catch(error => {
      window.clearTimeout(startupTimeout);
      if (!active) return;
      if (import.meta.env.DEV) {
        console.error('[EduTrack] Could not load application modules:', error);
        setFailure(errorMessage(error));
      } else {
        setFailure('حدث خطأ داخلي أثناء تشغيل EduTrack. أعد تحميل الصفحة أو حاول لاحقاً.');
      }
      hideNativeSplash();
    });

    return () => {
      active = false;
      window.clearTimeout(startupTimeout);
    };
  }, [retryCount]);

  if (modules) {
    const AuthGate = modules.AuthGate;
    const AppStartupBoundary = modules.AppStartupBoundary;
    const App = modules.App;
    return (
      <AppStartupBoundary>
        <AuthGate>
          {user => <App key={user.uid} user={user} />}
        </AuthGate>
      </AppStartupBoundary>
    );
  }

  if (failure) {
    return (
      <main
        dir="rtl"
        role="alert"
        style={{
          minHeight: '100dvh',
          boxSizing: 'border-box',
          display: 'grid',
          alignContent: 'center',
          justifyItems: 'center',
          gap: '14px',
          padding: '28px',
          background: '#E5F7FA',
          color: '#174B66',
          fontFamily: '"IBM Plex Sans Arabic", sans-serif',
          textAlign: 'center',
        }}
      >
        <strong style={{ color: '#087E9D', letterSpacing: '.12em' }}>EduTrack</strong>
        <h1 style={{ margin: 0, fontSize: '23px' }}>تعذّر تحميل المنصة</h1>
        <p style={{ maxWidth: '520px', margin: 0, color: '#5B8297', lineHeight: 1.8 }}>
          لم نتمكن من تحميل أحد ملفات التشغيل. تحقق من اتصال الإنترنت ثم أعد المحاولة.
        </p>
        <pre
          style={{
            width: 'min(100%, 560px)',
            boxSizing: 'border-box',
            overflowWrap: 'anywhere',
            whiteSpace: 'pre-wrap',
            direction: 'ltr',
            color: '#315F76',
            background: '#D7F0F4',
            borderRadius: '12px',
            padding: '12px',
            fontSize: '12px',
            textAlign: 'left',
          }}
        >
          {failure}
        </pre>
        <button
          type="button"
          onClick={() => setRetryCount(value => value + 1)}
          style={{
            border: 0,
            borderRadius: '12px',
            padding: '13px 22px',
            background: '#18B8C8',
            color: '#FFFFFF',
            font: 'inherit',
            fontWeight: 700,
          }}
        >
          إعادة محاولة التشغيل
        </button>
      </main>
    );
  }

  return (
    <main
      dir="rtl"
      role="status"
      aria-live="polite"
      style={{
        minHeight: '100dvh',
        display: 'grid',
        alignContent: 'center',
        justifyItems: 'center',
        gap: '12px',
        background: '#E5F7FA',
        color: '#174B66',
        fontFamily: '"IBM Plex Sans Arabic", sans-serif',
      }}
    >
      <strong style={{ color: '#087E9D', letterSpacing: '.12em' }}>EduTrack</strong>
      <h1 style={{ margin: 0, fontSize: '23px', textAlign: 'center' }}>المنصة التعليمية الرقمية الأردنية</h1>
      <p style={{ maxWidth: '560px', margin: 0, color: '#174B66', lineHeight: 1.9, textAlign: 'center' }}>
        EduTrack منصة تعليمية رقمية أردنية مستقلة تساعد الطلاب على تنظيم تجربتهم الدراسية ومتابعة تقدمهم الأكاديمي من خلال الجدول الدراسي، ومسار الأعمال، وسجل العلامات، والتقرير الدراسي، والمكتبة المدرسية، ووضع التركيز، والمنبّه الدراسي، والامتحانات النهائية، ودليل المعلمين.
      </p>
      <p style={{ maxWidth: '560px', margin: 0, color: '#5B8297', lineHeight: 1.8, textAlign: 'center' }}>
        المؤسس: محمد عزيز حساني إبراهيم المشاهرة. المنصة مشروع مستقل وليست خدمة حكومية أو تابعة لوزارة التربية والتعليم.
      </p>
      <a href="/about/" style={{ color: '#087E9D', fontWeight: 700, textDecoration: 'underline' }}>اقرأ التعريف الرسمي وخدمات EduTrack</a>
      <p style={{ color: '#527A91', margin: 0 }}>يتم تحميل واجهة الاستخدام التفاعلية...</p>
    </main>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('EduTrack startup failed: #root element was not found.');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <AppBootstrap />
  </React.StrictMode>,
);

// The external watchdog handles a missing entrypoint. Once React is running,
// AppBootstrap's own timeout handles application chunks that fail to load.
window.__EDUTRACK_BOOTSTRAPPED__ = true;



/**
 * Install a web-only offline shell. Registration and cache priming are
 * deliberately asynchronous; they never gate React startup or native Android.
 */
function registerWebOfflineSupport(): void {
  if (
    !import.meta.env.PROD ||
    Capacitor.isNativePlatform() ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !navigator.onLine
  ) return;

  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, {
    scope: import.meta.env.BASE_URL,
  }).then(async registration => {
    const readyRegistration = await navigator.serviceWorker.ready;
    (readyRegistration.active || registration.active)?.postMessage({
      type: 'PRECACHE_EDUTRACK_SHELL',
    });
  }).catch(error => {
    console.warn('[EduTrack] Web offline shell registration failed:', error);
  });
}

registerWebOfflineSupport();
