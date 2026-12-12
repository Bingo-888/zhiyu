import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface NativeFileEntry {
  key: string;
  size: number;
}

export interface Spec extends TurboModule {
  getDatabaseSizeBytes(dbFilename: string): Promise<number>;
  material(op: string, id: string, argument: string): Promise<string>;
  listFiles(): Promise<Array<NativeFileEntry>>;
  deleteFiles(keys: ReadonlyArray<string>): Promise<boolean>;
}

export default TurboModuleRegistry.get<Spec>('NativeZhiyuFiles');
