import type { ProjectRepository } from '@zhiyu/storage';

export type NativeStorageHandle =
  | { available: true; repo: ProjectRepository }
  | { available: false; reason: string };

export async function getNativeStorage(): Promise<NativeStorageHandle> {
  return {
    available: false,
    reason: 'Windows 本地 Turso 引擎将在后续版本提供。',
  };
}
