import { Capacitor } from '@capacitor/core';

export type AppPlatform = 'web' | 'android' | 'ios';

/**
 * Devuelve `true` únicamente cuando la app se ejecuta dentro de un contenedor nativo
 * de Capacitor (Android o iOS). En navegadores Web y entornos Node devuelve `false`.
 */
export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getAppPlatform(): AppPlatform {
  try {
    const platform = Capacitor.getPlatform();
    if (platform === 'android' || platform === 'ios') {
      return platform;
    }
    return 'web';
  } catch {
    return 'web';
  }
}

export function isNativeAndroid(): boolean {
  return isNativePlatform() && getAppPlatform() === 'android';
}

export function isNativeIOS(): boolean {
  return isNativePlatform() && getAppPlatform() === 'ios';
}

export function isNativePluginAvailable(pluginName: string): boolean {
  if (!isNativePlatform()) return false;
  try {
    return Capacitor.isPluginAvailable(pluginName);
  } catch {
    return false;
  }
}
