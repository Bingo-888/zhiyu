import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
  getAppearance(): string;
  setAppearance(value: string): boolean;
  getSystemTheme(): string;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeZhiyuAppearance');
