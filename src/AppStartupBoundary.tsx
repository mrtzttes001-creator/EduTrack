import React from 'react';
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';

type Props = { children: React.ReactNode };
type State = { error: string | null };

/**
 * Keeps startup failures visible and only confirms an OTA bundle after the
 * authenticated application has mounted without a React render error.
 */
export default class AppStartupBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return {
      // Detailed exception messages are intentionally restricted to development.
      error: import.meta.env.DEV
        ? (error instanceof Error ? error.message : String(error))
        : 'STARTUP_FAILED',
    };
  }

  componentDidMount() {
    if (!Capacitor.isNativePlatform()) return;

    // Keep the native launch screen visible until React has mounted either
    // the authentication/loading UI or the startup error fallback. This avoids
    // exposing an empty WebView while the bundled interface is still starting.
    void SplashScreen.hide().catch(error => {
      console.warn('[EduTrack] Could not hide the native splash screen:', error);
    });

    // Firebase/AuthGate confirms OTA readiness only after the initial auth
    // callback succeeds. React mounting alone is not a healthy-start signal.
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    if (import.meta.env.DEV) {
      console.error('[EduTrack] Application startup failed:', error, info.componentStack);
    }
  }

  render() {
    if (this.state.error) {
      return (
        <main
          dir="rtl"
          role="alert"
          style={{
            minHeight: '100dvh',
            boxSizing: 'border-box',
            display: 'grid',
            placeContent: 'center',
            gap: '16px',
            padding: '28px',
            background: '#070809',
            color: '#f4f7f8',
            fontFamily: '"IBM Plex Sans Arabic", sans-serif',
            textAlign: 'center',
          }}
        >
          <div style={{ color: '#d9b477', fontSize: '13px', letterSpacing: '0.12em' }}>EDUTRACK</div>
          <h1 style={{ margin: 0, fontSize: '24px' }}>تعذّر تشغيل المنصة</h1>
          <p style={{ margin: 0, color: '#b8ad9a', lineHeight: 1.8 }}>
            حدث خطأ أثناء تجهيز الواجهة. لم يتم تأكيد سلامة حزمة التحديث الحالية.
          </p>
          {import.meta.env.DEV && (
            <pre
              style={{
                maxWidth: 'min(680px, 84vw)',
                overflowWrap: 'anywhere',
                whiteSpace: 'pre-wrap',
                direction: 'ltr',
                color: '#f0b8ae',
                background: '#15130f',
                borderRadius: '12px',
                padding: '12px',
                fontSize: '12px',
                textAlign: 'left',
              }}
            >
              {this.state.error}
            </pre>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              border: 0,
              borderRadius: '12px',
              padding: '14px 20px',
              background: '#d9b477',
              color: '#21180e',
              font: 'inherit',
              fontWeight: 700,
            }}
          >
            إعادة تشغيل EduTrack
          </button>
        </main>
      );
    }

    return this.props.children;
  }
}
