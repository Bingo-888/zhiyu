import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface NativeFileEntry {
  key: string;
  size: number;
}

export interface Spec extends TurboModule {
  getDatabaseSizeBytes(dbFilename: string): Promise<number>;
  listFiles(): Promise<Array<NativeFileEntry>>;
  deleteFiles(keys: ReadonlyArray<string>): Promise<boolean>;
}

export default TurboModuleRegistry.get<Spec>('NativeZhiyuFiles');
