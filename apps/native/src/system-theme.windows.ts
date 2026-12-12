import { useSyncExternalStore } from 'react';
import { DeviceEventEmitter } from 'react-native';
import NativeAppearance from '../specs/NativeZhiyuAppearance';

function subscribe(callback: () => void) {
  const subscription = DeviceEventEmitter.addListener('zhiyuSystemThemeChanged', callback);
  return () => subscription.remove();
}

function getSnapshot() {
  return NativeAppearance.getSystemTheme() === 'dark' ? 'dark' : 'light';
}

// RNW 0.85 compares theme changes against the startup theme. Subscribe to
// Windows directly so a switch back to that theme is observable as well.
export function useSystemTheme() {
  return useSyncExternalStore(subscribe, getSnapshot);
}
