import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/EduTrack/',
  plugins: [react()],
  // Capacitor's current Android WebView and supported modern browsers handle
  // ES2022 natively. Avoid unnecessary down-level destructuring transforms in
  // native Capacitor plugins during the production bundle.
  build: {
    target: 'es2022',
    manifest: 'edutrack-manifest.json',
  },
  server: { host: '0.0.0.0' },
});
