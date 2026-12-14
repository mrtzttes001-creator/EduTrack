import React from 'react';
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { CapacitorUpdater } from '@capgo/capacitor-updater';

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
      error: error instanceof Error ? error.message : String(error),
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

    // Confirm only after the initial application/auth screen has rendered.
    // If its first render fails, do not mark the OTA bundle as healthy.
    if (this.state.error) return;
    void CapacitorUpdater.notifyAppReady().catch(error => {
      console.error('[EduTrack] Could not confirm the native bundle is ready:', error);
    });
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[EduTrack] Application startup failed:', error, info.componentStack);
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
            background: '#09151d',
            color: '#f4f7f8',
            fontFamily: '"IBM Plex Sans Arabic", sans-serif',
            textAlign: 'center',
          }}
        >
          <div style={{ color: '#e8ca88', fontSize: '13px', letterSpacing: '0.12em' }}>EDUTRACK</div>
          <h1 style={{ margin: 0, fontSize: '24px' }}>تعذّر تشغيل المنصة</h1>
          <p style={{ margin: 0, color: '#b7c4c9', lineHeight: 1.8 }}>
            حدث خطأ أثناء تجهيز الواجهة. لم يتم تأكيد سلامة حزمة التحديث الحالية.
          </p>
          <pre
            style={{
              maxWidth: 'min(680px, 84vw)',
              overflowWrap: 'anywhere',
              whiteSpace: 'pre-wrap',
              direction: 'ltr',
              color: '#f0b8ae',
              background: '#142630',
              borderRadius: '12px',
              padding: '12px',
              fontSize: '12px',
              textAlign: 'left',
            }}
          >
            {this.state.error}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              border: 0,
              borderRadius: '12px',
              padding: '14px 20px',
              background: '#e8ca88',
              color: '#10232b',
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
