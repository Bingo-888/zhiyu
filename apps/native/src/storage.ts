import { connect, getDbPath, type BindParams } from '@tursodatabase/sync-react-native';
import {
  adaptTursoDatabase,
  createProjectRepository,
  type FileEntry,
  type FileStoreAdapter,
  type ProjectRepository,
  type TursoLikeDatabase,
} from '@zhiyu/storage';
import NativeZhiyuFiles from '../specs/NativeZhiyuFiles';

const DB_FILENAME = 'zhiyu.db';

function createNativeFileStore(): FileStoreAdapter {
  return {
    async listFiles(): Promise<FileEntry[]> {
      if (!NativeZhiyuFiles) return [];
      const entries = await NativeZhiyuFiles.listFiles();
      return entries
        .filter((item) => item && typeof item.key === 'string')
        .map((item) => ({ key: item.key, size: Number(item.size) || 0 }));
    },

    async deleteFiles(keys: string[]): Promise<void> {
      if (!NativeZhiyuFiles || keys.length === 0) return;
      await NativeZhiyuFiles.deleteFiles(keys);
    },

    async databaseSizeBytes(): Promise<number> {
      if (!NativeZhiyuFiles) return 0;
      return Number(await NativeZhiyuFiles.getDatabaseSizeBytes(DB_FILENAME)) || 0;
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

export async function material(op:string,id:string,argument='') {
  if (!NativeZhiyuFiles) throw new Error('无法访问本地资料');
  return NativeZhiyuFiles.material(op,id,argument);
}
