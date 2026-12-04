import React from 'react';
import ReactDOM from 'react-dom/client';
import AuthGate from './AuthGate';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthGate>
      {user => <App key={user.uid} user={user} />}
    </AuthGate>
  </React.StrictMode>,
);
