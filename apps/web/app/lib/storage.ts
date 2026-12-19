'use client';

import {
  adaptTursoDatabase,
  createBackupService,
  createProjectRepository,
  StorageError,
  type BackupService,
  type FileEntry,
  type FileStoreAdapter,
  type ProjectRepository,
  type SqlDatabase,
} from '@zhiyu/storage';
import rootPackage from '../../../../package.json';
import { cleanupStaleOpfsBackupExports, createWebBackupFileSystem } from './backup-files';

const DB_FILENAME = 'zhiyu.db';
const FILES_DIR = 'zhiyu-files';
const SOURCES_DIR = 'sources';
const COVERS_DIR = 'covers';
const THUMB_PREFIX = 'thumb:';
const EXTRA_PREFIX = 'extra:';

async function getSubdir(
  parent: FileSystemDirectoryHandle,
  name: string,
  create: boolean,
): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await parent.getDirectoryHandle(name, { create });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') {
      return null;
    }
    throw error;
  }
}

async function readOpfsFileSize(dir: FileSystemDirectoryHandle, name: string): Promise<number> {
  try {
    const handle = await dir.getFileHandle(name);
    const file = await handle.getFile();
    return file.size;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') {
      return 0;
    }
    throw error;
  }
}

async function removeEntryIfExists(
  dir: FileSystemDirectoryHandle | null,
  name: string,
): Promise<void> {
  if (!dir) return;
  try {
    await dir.removeEntry(name);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') {
      return;
    }
    throw error;
  }
}

async function collectDirFiles(
  dir: FileSystemDirectoryHandle | null,
  prefix: string,
  entries: FileEntry[],
): Promise<void> {
  if (!dir) return;
  const iterable = dir as unknown as AsyncIterable<[string, FileSystemHandle]>;
  for await (const [name, handle] of iterable) {
    if (handle.kind !== 'file') continue;
    const file = await (handle as FileSystemFileHandle).getFile();
    entries.push({ key: `${prefix}${name}`, size: file.size });
  }
}

export function createOpfsFileStore(): FileStoreAdapter {
  async function getFilesRoot(): Promise<FileSystemDirectoryHandle | null> {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
    const opfsRoot = await navigator.storage.getDirectory();
    return getSubdir(opfsRoot, FILES_DIR, false);
  }

  return {
    async listFiles(): Promise<FileEntry[]> {
      const filesRoot = await getFilesRoot();
      if (!filesRoot) return [];
      const entries: FileEntry[] = [];
      const iterable = filesRoot as unknown as AsyncIterable<[string, FileSystemHandle]>;
      for await (const [name, handle] of iterable) {
        if (handle.kind === 'file') {
          const file = await (handle as FileSystemFileHandle).getFile();
          entries.push({ key: `${EXTRA_PREFIX}${name}`, size: file.size });
        } else if (handle.kind === 'directory') {
          if (name === SOURCES_DIR) {
            await collectDirFiles(handle as FileSystemDirectoryHandle, '', entries);
          } else if (name === COVERS_DIR) {
            await collectDirFiles(handle as FileSystemDirectoryHandle, THUMB_PREFIX, entries);
          }
        }
      }
      return entries;
    },

    async deleteFiles(keys: string[]): Promise<void> {
      const filesRoot = await getFilesRoot();
      if (!filesRoot) return;
      const sourcesDir = await getSubdir(filesRoot, SOURCES_DIR, false);
      const coversDir = await getSubdir(filesRoot, COVERS_DIR, false);

      for (const key of keys) {
        if (key.startsWith(THUMB_PREFIX)) {
          await removeEntryIfExists(coversDir, key.slice(THUMB_PREFIX.length));
        } else if (key.startsWith(EXTRA_PREFIX)) {
          await removeEntryIfExists(filesRoot, key.slice(EXTRA_PREFIX.length));
        } else {
          await removeEntryIfExists(sourcesDir, key);
        }
      }
    },

    async estimateStorage() {
      try {
        const estimate = await navigator.storage?.estimate?.();
        if (!estimate) return null;
        return {
          usage: Number(estimate.usage) || 0,
          quota: Number(estimate.quota) || 0,
        };
      } catch {
        return null;
      }
    },

    async databaseSizeBytes(): Promise<number> {
      if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return 0;
      const opfsRoot = await navigator.storage.getDirectory();
      const [mainSize, walSize] = await Promise.all([
        readOpfsFileSize(opfsRoot, DB_FILENAME),
        readOpfsFileSize(opfsRoot, `${DB_FILENAME}-wal`),
      ]);
      return mainSize + walSize;
    },
  };
}

type WebStorageContext = {
  db: SqlDatabase;
  repo: ProjectRepository;
  backup: BackupService;
};

export const BACKUP_RECOVERY_BLOCKED_MESSAGE =
  '恢复数据已提交，但本地文件尚未安装完成。请重新加载页面继续恢复，不要继续使用当前数据。';

let cachedContext: Promise<WebStorageContext> | null = null;

/**
 * Test seam for automated failure/delay scenarios. The production build has
 * no hooks installed, so `getWebRepository` returns the real repository
 * unwrapped. E2E scripts can install hooks before the app boots via
 * `page.addInitScript`, for example to make one write reject or a write slow
 * enough to observe busy/disabled feedback.
 */
export type RepositoryHooks = {
  before?: (operation: string, args: readonly unknown[]) => Promise<void> | void;
  after?: (operation: string, args: readonly unknown[], result: unknown) => Promise<void> | void;
};

declare global {
  interface Window {
    __zhiyuRepositoryHooks?: RepositoryHooks;
  }
}

function readHooks(): RepositoryHooks | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.__zhiyuRepositoryHooks;
}

function withOperationHooks<T extends object>(target: T, hooks: RepositoryHooks): T {
  return new Proxy(target, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') return value;
      return async (...args: unknown[]) => {
        const operation = String(property);
        const current = readHooks() ?? hooks;
        await current.before?.(operation, args);
        const result = await (value as (...params: unknown[]) => unknown).apply(target, args);
        await current.after?.(operation, args, result);
        return result;
      };
    },
  }) as T;
}

function withHooks(repo: ProjectRepository, hooks: RepositoryHooks): ProjectRepository {
  return withOperationHooks(repo, hooks);
}

async function getWebContext(): Promise<WebStorageContext> {
  if (typeof window === 'undefined') {
    throw new Error('仅可在浏览器环境访问本地数据库');
  }
  if (!cachedContext) {
    cachedContext = (async () => {
      if (!globalThis.crossOriginIsolated || !navigator.storage?.getDirectory) {
        throw new Error('当前浏览器环境未启用 OPFS 或跨源隔离，无法初始化本地存储');
      }
      const { connect } = await import('@tursodatabase/database-wasm/turbopack');
      const rawDb = await connect(DB_FILENAME);
      const db = adaptTursoDatabase(rawDb);
      const fileStore = createOpfsFileStore();
      const backupFiles = createWebBackupFileSystem(fileStore);
      const backup = createBackupService(db, backupFiles, { appVersion: rootPackage.version });
      const repo = createProjectRepository(db, { fileStore });
      await repo.migrate();
      try {
        const hooks = readHooks();
        const recovery = hooks ? withOperationHooks(backup, hooks) : backup;
        await recovery.recoverPendingRestore();
      } catch {
        throw new StorageError('BACKUP_RECOVERY_BLOCKED', BACKUP_RECOVERY_BLOCKED_MESSAGE);
      }
      await cleanupStaleOpfsBackupExports();
      return { db, repo, backup };
    })().catch((error) => {
      cachedContext = null;
      throw error;
    });
  }
  return cachedContext;
}

export function getWebStorage(): Promise<{ db: SqlDatabase; repo: ProjectRepository }> {
  return getWebContext();
}

export async function getWebRepository(): Promise<ProjectRepository> {
  const { repo } = await getWebStorage();
  const hooks = readHooks();
  return hooks ? withHooks(repo, hooks) : repo;
}

/** Hook-aware backup service for the settings UI and deterministic failure injection tests. */
export async function getWebBackupService(): Promise<BackupService> {
  const { backup } = await getWebContext();
  const hooks = readHooks();
  return hooks ? withOperationHooks(backup, hooks) : backup;
}
