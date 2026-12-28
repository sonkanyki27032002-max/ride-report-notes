import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.sungroup.ridereportnotes',
  appName: 'Ride Report Notes',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    // MUST stay false so Android WebView uses Chromium's native full-editor InputConnection
    // (captureInput: true forces BaseInputConnection(this, false) and breaks Vietnamese Telex IME on Gboard/Laban Key)
    captureInput: false,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    Keyboard: {
      resize: 'body',
      resizeOnFullScreen: false,
    },
  },
};

export default config;
