import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
  openWindow(title: string, uri: string): Promise<boolean>;
  postMessage(payload: string): void;
  closeWindow(): void;
}

export default TurboModuleRegistry.get<Spec>('NativeZhiyuReader');
