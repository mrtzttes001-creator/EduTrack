import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  // Vercel hosts EduTrack at the domain root; GitHub Pages hosts it under /EduTrack/.
  // VERCEL=1 is supplied automatically by Vercel during both production and preview builds.
  const environment = loadEnv(mode, '.', '');
  const runtimeEnvironment = (globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const isRootHosted = runtimeEnvironment?.VERCEL === '1' || environment.VERCEL === '1'
    || runtimeEnvironment?.FIREBASE_BUILD === '1' || environment.FIREBASE_BUILD === '1';

  return {
    base: isRootHosted ? '/' : '/EduTrack/',
    plugins: [react()],
    // Capacitor's current Android WebView and supported modern browsers handle
    // ES2022 natively. Avoid unnecessary down-level destructuring transforms in
    // native Capacitor plugins during the production bundle.
    build: {
      target: 'es2022',
      manifest: 'edutrack-manifest.json',
    },
    server: { host: '0.0.0.0' },
  };
});
