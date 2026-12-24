import type { CapacitorConfig } from '@capacitor/cli';

/** Added to the User-Agent so the server knows the apps: isNativeAppShell() in lib/native-shell.ts looks for it. */
const APP_USER_AGENT = 'SirNetworkApp/1.0';
const OBSIDIAN = '#09090b';

/* The apps show the live site, so a website deploy updates them too. Only a change to this file, the native projects or
   a plugin needs a new store build (see MOBILE_APPS.md). */
const config: CapacitorConfig = {
  appId: 'live.sirwilliamnetwork.app',
  appName: 'SIR. NETWORK',
  webDir: 'capacitor-www',
  backgroundColor: OBSIDIAN,
  server: {
    url: 'https://www.sirwilliamnetwork.live',
    // Shown from inside the app when the site cannot be reached.
    errorPath: 'offline.html',
  },
  ios: { appendUserAgent: APP_USER_AGENT },
  android: { appendUserAgent: APP_USER_AGENT },
  plugins: {
    SplashScreen: { launchShowDuration: 1500, launchAutoHide: true, backgroundColor: OBSIDIAN, androidScaleType: 'CENTER_CROP', showSpinner: false },
    // DARK is Capacitor's name for light text on a dark background.
    StatusBar: { style: 'DARK', backgroundColor: OBSIDIAN },
    SystemBars: { style: 'DARK' },
  },
};

export default config;
