import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.mohammedaziz.edutrack',
  appName: 'EduTrack',
  webDir: 'dist',
  backgroundColor: '#09151d',
  android: {
    backgroundColor: '#09151d',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 900,
      launchAutoHide: true,
      backgroundColor: '#09151d',
      showSpinner: false,
    },
    CapacitorUpdater: {
      appId: 'com.mohammedaziz.edutrack',
      defaultChannel: 'production',
      autoUpdate: 'off',
      keepUrlPathAfterReload: true,
      appReadyTimeout: 15000,
      responseTimeout: 30,
      autoDeleteFailed: true,
      autoDeletePrevious: true,
    },
  },
};

export default config;
