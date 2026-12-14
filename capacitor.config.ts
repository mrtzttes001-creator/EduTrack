/// <reference types="@capacitor/background-runner" />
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
    LocalNotifications: {
      smallIcon: 'ic_stat_edutrack',
      iconColor: '#FFFFFF',
    },
    SplashScreen: {
      // Keep the native launch screen until the first React screen mounts.
      launchAutoHide: false,
      backgroundColor: '#09151d',
      showSpinner: true,
      spinnerColor: '#e8ca88',
      androidSpinnerStyle: 'large',
    },
    BackgroundRunner: {
      label: 'com.mohammedaziz.edutrack.update-checker',
      src: 'runners/background.js',
      event: 'checkForUpdates',
      repeat: true,
      interval: 15,
      // Android update polling is handled by persistent WorkManager jobs.
      autoStart: false,
    },
    CapacitorUpdater: {
      appId: 'com.mohammedaziz.edutrack',
      defaultChannel: 'production',
      autoUpdate: 'off',
      keepUrlPathAfterReload: true,
      appReadyTimeout: 15000,
      responseTimeout: 120,
      // Force HTTP/2 or HTTP/1.1 for bundle downloads; avoids HTTP/3/QUIC
      // compatibility problems on some Android networks and devices.
      http3: false,
      autoDeleteFailed: true,
      // Retain the previous known-good bundle to make recovery possible.
      autoDeletePrevious: false,
    },
  },
};

export default config;
