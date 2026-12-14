import React from 'react';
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

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <>
      <AuthGate>
        {user => (
          <AppStartupBoundary>
            <App key={user.uid} user={user} />
          </AppStartupBoundary>
        )}
      </AuthGate>
    </>
  </React.StrictMode>,
);
