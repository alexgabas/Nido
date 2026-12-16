/// <reference types="@capacitor-firebase/authentication" />

import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.nido.app',
  appName: 'Nido',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    FirebaseAuthentication: {
      // Mantiene el SDK Web de Firebase como fuente única de sesión para Firestore/Auth
      // y delega únicamente el flujo OAuth nativo de Google en Android/iOS (sin popups).
      skipNativeAuth: true,
      providers: ['google.com'],
    },
  },
  // Requerido por @capacitor-firebase/authentication v9 en iOS (Swift Package Manager)
  // para enlazar el SDK nativo de GoogleSignIn en el proyecto Xcode.
  experimental: {
    ios: {
      spm: {
        swiftToolsVersion: '6.1',
        packageTraits: {
          '@capacitor-firebase/authentication': ['Google'],
        },
      },
    },
  },
};

export default config;
