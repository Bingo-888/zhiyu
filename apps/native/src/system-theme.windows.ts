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



export function useSystemTheme() {
  return useSyncExternalStore(subscribe, getSnapshot);
}
