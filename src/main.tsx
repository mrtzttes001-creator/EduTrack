import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import AuthGate from './AuthGate';
import App from './App';
import './index.css';
import './live-updates.css';
import './sidebar-theme.css';
import './account-switcher.css';
import './modern-redesign.css';
import './edu-track-luxury.css';
import './touch-interactions.css';

// Confirm that the JavaScript bundle started correctly.
// The native updater uses this signal to keep a failed bundle from becoming permanent.
if (Capacitor.isNativePlatform()) {
  void CapacitorUpdater.notifyAppReady();
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <>
      <AuthGate>
        {user => <App key={user.uid} user={user} />}
      </AuthGate>
    </>
  </React.StrictMode>,
);
