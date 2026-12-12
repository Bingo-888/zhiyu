import { NativeModules } from 'react-native';
import { connect, getDbPath, type BindParams } from '@tursodatabase/sync-react-native';
import {
  adaptTursoDatabase,
  createProjectRepository,
  type FileEntry,
  type FileStoreAdapter,
  type ProjectRepository,
  type TursoLikeDatabase,
} from '@zhiyu/storage';

const DB_FILENAME = 'zhiyu.db';

interface NativeZhiyuFilesModule {
  getDatabaseSizeBytes(dbFilename: string): Promise<number>;
  listFiles(): Promise<string>;
  deleteFiles(keysJson: string): Promise<boolean>;
}

const nativeFiles = NativeModules.NativeZhiyuFiles as NativeZhiyuFilesModule | undefined;

function createNativeFileStore(): FileStoreAdapter {
  return {
    async listFiles(): Promise<FileEntry[]> {
      if (!nativeFiles) return [];
      const raw = await nativeFiles.listFiles();
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((item): item is { key: string; size: number } =>
          Boolean(item && typeof (item as { key?: unknown }).key === 'string'),
        )
        .map((item) => ({ key: item.key, size: Number(item.size) || 0 }));
    },

    async deleteFiles(keys: string[]): Promise<void> {
      if (!nativeFiles || keys.length === 0) return;
      await nativeFiles.deleteFiles(JSON.stringify(keys));
    },

    async databaseSizeBytes(): Promise<number> {
      if (!nativeFiles) return 0;
      return Number(await nativeFiles.getDatabaseSizeBytes(DB_FILENAME)) || 0;
    },
  };
}

export type NativeStorageHandle =
  | { available: true; repo: ProjectRepository }
  | { available: false; reason: string };

let cachedHandle: Promise<NativeStorageHandle> | null = null;

export function getNativeStorage(): Promise<NativeStorageHandle> {
  if (!cachedHandle) {
    cachedHandle = (async (): Promise<NativeStorageHandle> => {
      const db = await connect({ path: getDbPath(DB_FILENAME) });
      const tursoAdapter: TursoLikeDatabase = {
        exec: (sql: string) => db.exec(sql),
        run: (sql: string, ...params: unknown[]) => db.run(sql, ...(params as BindParams[])),
        get: (sql: string, ...params: unknown[]) => db.get(sql, ...(params as BindParams[])),
        all: (sql: string, ...params: unknown[]) => db.all(sql, ...(params as BindParams[])),
        transaction: <T>(fn: () => Promise<T>) => db.transaction(fn),
        close: () => db.close(),
      };
      const repo = createProjectRepository(adaptTursoDatabase(tursoAdapter), {
        fileStore: createNativeFileStore(),
      });
      await repo.migrate();
      return { available: true, repo };
    })().catch((error) => {
      cachedHandle = null;
      throw error;
    });
  }
  return cachedHandle;
}
