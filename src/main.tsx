import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import AuthGate from './AuthGate';
import App from './App';
import LiveUpdateNotice from './LiveUpdateNotice';
import './index.css';
import './live-updates.css';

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
      <LiveUpdateNotice />
    </>
  </React.StrictMode>,
);
