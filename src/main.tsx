import React from 'react';
import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import ReactDOM from 'react-dom/client';
import AuthGate from './AuthGate';
import AppStartupBoundary from './AppStartupBoundary';
import App from './App';
import './index.css';
import './live-updates.css';
import './sidebar-theme.css';
import './account-switcher.css';
import './modern-redesign.css';
import './edu-track-luxury.css';
import './touch-interactions.css';

// Confirm the native JavaScript bundle immediately after the entry module loads.
// Do not wait for Firebase/AuthGate initialization: slow auth startup must not
// trigger CapacitorUpdater's startup rollback timer.
if (Capacitor.isNativePlatform()) {
  void CapacitorUpdater.notifyAppReady().catch(error => {
    console.error('[EduTrack] Could not confirm the native bundle is ready:', error);
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppStartupBoundary>
      <AuthGate>
        {user => (
          <App key={user.uid} user={user} />
        )}
      </AuthGate>
    </AppStartupBoundary>
  </React.StrictMode>,
);
