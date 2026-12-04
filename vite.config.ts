import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // GitHub Pages serves this repository below /EduTrack/; browser previews use /.
  base: process.env.GITHUB_ACTIONS === 'true' ? '/EduTrack/' : '/',
  plugins: [react()],
  server: { host: '0.0.0.0' },
});
