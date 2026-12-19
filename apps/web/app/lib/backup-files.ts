'use client';

import {
  BACKUP_FILE_EXTENSION,
  BACKUP_FILE_KEY_PATTERN,
  BACKUP_WORKING_DIR,
  DEFAULT_BACKUP_LIMITS,
  RESTORE_TOKEN_PATTERN,
  StorageError,
  type BackupByteSink,
  type BackupFileSystem,
  type BackupStagingArea,
  type FileEntry,
  type FileStoreAdapter,
} from '@zhiyu/storage';

const FILES_DIR = 'zhiyu-files';
const SOURCES_DIR = 'sources';
const COVERS_DIR = 'covers';
const THUMB_PREFIX = 'thumb:';
const EXPORTS_DIR = 'exports';
const STAGING_BEGUN_FILE = 'begun.json';
const STAGING_BEGUN_FORMAT = 'zhiyu-backup-staging-begun';
const STAGING_BEGUN_VERSION = 1;
const STAGING_MANIFEST_FILE = 'sealed.json';
const STAGING_MANIFEST_FORMAT = 'zhiyu-backup-staging';
const STAGING_MANIFEST_VERSION = 2;
const STAGING_MANIFEST_VERSION_LEGACY = 1;
const MAX_STAGING_MANIFEST_BYTES = 8 * 1024 * 1024;
const COPY_CHUNK_BYTES = DEFAULT_BACKUP_LIMITS.chunkBytes;
/** Abandoned staging and export temp files stay protected while recent, then are swept on startup. */
export const BACKUP_ORPHAN_STAGING_TTL_MS = 24 * 60 * 60 * 1000;
export const BACKUP_EXPORT_STALE_AGE_MS = 60_000;

type ManagedKind = 'source' | 'cover';

type ParsedManagedKey = {
  key: string;
  kind: ManagedKind;
  id: string;
};

type StagingEntry = ParsedManagedKey & {
  size: number;
};

type StagingDirs = {
  workRoot: FileSystemDirectoryHandle;
  tokenDir: FileSystemDirectoryHandle;
  sourcesDir: FileSystemDirectoryHandle | null;
  coversDir: FileSystemDirectoryHandle | null;
};

type StagingState = {
  token: string;
  tokenDir: FileSystemDirectoryHandle;
  sourcesDir: FileSystemDirectoryHandle;
  coversDir: FileSystemDirectoryHandle;
  entries: Map<string, StagingEntry>;
  totalBytes: number;
  begunAt: number;
  sealed: boolean;
  discarded: boolean;
};

type WritableLike = {
  write(data: Uint8Array | ArrayBuffer | Blob | string): Promise<void>;
  seek?(position: number): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
};

type MovableFileHandle = FileSystemFileHandle & {
  move?: (directory: FileSystemDirectoryHandle, name: string) => Promise<void>;
};

export type BackupTestHooks = {
  /** Failure seam for the forward-recovery path. Absent in production unless a test installs it. */
  beforeInstall?: (token: string) => void | Promise<void>;
  /** Optional shorter delayed cleanup for automated download tests; production defaults to 60s. */
  exportCleanupDelayMs?: number;
  /** Optional shorter stale-export startup sweep for automated cleanup tests; production defaults to 60s. */
  exportStaleAgeMs?: number;
};

declare global {
  interface Window {
    __zhiyuBackupTestHooks?: BackupTestHooks;
  }
}

function fail(code: string, message: string): never {
  throw new StorageError(code, message);
}

function isNotFoundError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { name?: unknown }).name === 'NotFoundError');
}

function isExactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

async function writeUtf8File(
  dir: FileSystemDirectoryHandle,
  name: string,
  text: string,
): Promise<void> {
  const handle = await dir.getFileHandle(name, { create: true });
  const writer = (await handle.createWritable()) as unknown as WritableLike;
  try {
    await writer.write(new TextEncoder().encode(text));
    await writer.close();
  } catch (error) {
    try {
      if (typeof writer.abort === 'function') await writer.abort();
      else await writer.close();
    } catch {
      // Preserve the original write failure.
    }
    throw error;
  }
}

function parseManagedKey(input: unknown): ParsedManagedKey {
  if (typeof input !== 'string' || !input) fail('BACKUP_INVALID_FILE_KEY', '备份文件标识无效');
  if (input.startsWith(THUMB_PREFIX)) {
    const id = input.slice(THUMB_PREFIX.length);
    if (!BACKUP_FILE_KEY_PATTERN.test(id)) fail('BACKUP_INVALID_FILE_KEY', '备份封面标识无效');
    return { key: input, kind: 'cover', id };
  }
  if (!BACKUP_FILE_KEY_PATTERN.test(input)) fail('BACKUP_INVALID_FILE_KEY', '备份文件标识无效');
  return { key: input, kind: 'source', id: input };
}

function validateToken(token: unknown): asserts token is string {
  if (typeof token !== 'string' || !RESTORE_TOKEN_PATTERN.test(token)) {
    fail('BACKUP_INVALID_TOKEN', '恢复令牌格式无效');
  }
}

async function getOpfsRoot(): Promise<FileSystemDirectoryHandle> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
    fail('BACKUP_OPFS_UNAVAILABLE', '当前浏览器未提供本地文件存储能力');
  }
  try {
    return await navigator.storage.getDirectory();
  } catch {
    fail('BACKUP_OPFS_UNAVAILABLE', '无法访问本地文件存储');
  }
}

async function getSubdir(
  parent: FileSystemDirectoryHandle,
  name: string,
  create: boolean,
): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await parent.getDirectoryHandle(name, { create });
  } catch (error) {
    if (isNotFoundError(error)) return null;
    throw error;
  }
}

async function removeEntryIfExists(
  dir: FileSystemDirectoryHandle,
  name: string,
  recursive = false,
): Promise<void> {
  try {
    if (recursive) await dir.removeEntry(name, { recursive: true });
    else await dir.removeEntry(name);
  } catch (error) {
    if (isNotFoundError(error)) return;
    throw error;
  }
}

async function readDirsForToken(token: string, create: boolean): Promise<StagingDirs | null> {
  validateToken(token);
  const opfsRoot = await getOpfsRoot();
  const workRoot = await getSubdir(opfsRoot, BACKUP_WORKING_DIR, create);
  if (!workRoot) return null;
  if (create) {
    await removeEntryIfExists(workRoot, token, true);
    const tokenDir = await workRoot.getDirectoryHandle(token, { create: true });
    const sourcesDir = await tokenDir.getDirectoryHandle(SOURCES_DIR, { create: true });
    const coversDir = await tokenDir.getDirectoryHandle(COVERS_DIR, { create: true });
    return { workRoot, tokenDir, sourcesDir, coversDir };
  }
  const tokenDir = await getSubdir(workRoot, token, false);
  if (!tokenDir) return null;
  return {
    workRoot,
    tokenDir,
    sourcesDir: await getSubdir(tokenDir, SOURCES_DIR, false),
    coversDir: await getSubdir(tokenDir, COVERS_DIR, false),
  };
}

function directoryFor(state: StagingState, kind: ManagedKind): FileSystemDirectoryHandle {
  return kind === 'source' ? state.sourcesDir : state.coversDir;
}

function createStagingArea(state: StagingState): BackupStagingArea {
  async function writeChunk(key: string, offset: number, bytes: Uint8Array): Promise<void> {
    if (state.sealed) fail('BACKUP_STAGING_SEALED', '恢复暂存区已封存，不能继续写入');
    if (state.discarded) fail('BACKUP_STAGING_DISCARDED', '恢复暂存区已清理');
    const parsed = parseManagedKey(key);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
      fail('BACKUP_STAGING_WRITE_FAILED', '恢复文件分块无效');
    }
    if (!Number.isSafeInteger(offset) || offset < 0) {
      fail('BACKUP_FILE_OFFSET_INVALID', '恢复文件写入偏移无效');
    }
    const existing = state.entries.get(key);
    const expectedOffset = existing?.size ?? 0;
    if (offset !== expectedOffset) {
      fail('BACKUP_FILE_OFFSET_INVALID', '恢复文件分块偏移不连续');
    }
    const nextSize = offset + bytes.byteLength;
    if (!Number.isSafeInteger(nextSize) || nextSize > DEFAULT_BACKUP_LIMITS.maxFileBytes) {
      fail('BACKUP_FILE_TOO_LARGE', '恢复文件超过单文件大小上限');
    }
    if (!existing && state.entries.size >= DEFAULT_BACKUP_LIMITS.maxFiles) {
      fail('BACKUP_TOO_MANY_FILES', '恢复文件数量超过上限');
    }
    if (state.totalBytes + bytes.byteLength > DEFAULT_BACKUP_LIMITS.maxArchiveBytes) {
      fail('BACKUP_TOO_LARGE', '恢复文件总大小超过上限');
    }

    let writer: WritableLike | null = null;
    try {
      const targetDir = directoryFor(state, parsed.kind);
      const handle = await targetDir.getFileHandle(parsed.id, { create: true });
      writer = (await handle.createWritable({ keepExistingData: existing !== undefined })) as unknown as WritableLike;
      if (offset > 0) {
        if (typeof writer.seek !== 'function') fail('BACKUP_STAGING_WRITE_FAILED', '浏览器不支持分段写入暂存文件');
        await writer.seek(offset);
      }
      await writer.write(bytes);
      await writer.close();
      writer = null;
    } catch (error) {
      if (writer) {
        try {
          if (typeof writer.abort === 'function') await writer.abort();
          else await writer.close();
        } catch {
          // The temporary staging directory is discarded by the caller on failure.
        }
      }
      if (error instanceof StorageError) throw error;
      fail('BACKUP_STAGING_WRITE_FAILED', '无法写入恢复暂存文件');
    }

    if (existing) existing.size = nextSize;
    else state.entries.set(key, { key, kind: parsed.kind, id: parsed.id, size: nextSize });
    state.totalBytes += bytes.byteLength;
  }

  async function seal(): Promise<void> {
    if (state.sealed) return;
    if (state.discarded) fail('BACKUP_STAGING_DISCARDED', '恢复暂存区已清理');
    try {
      const entries = [...state.entries.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      let total = 0;
      for (const entry of entries) {
        const dir = directoryFor(state, entry.kind);
        let actualSize: number;
        try {
          const handle = await dir.getFileHandle(entry.id);
          actualSize = (await handle.getFile()).size;
        } catch {
          fail('BACKUP_STAGING_INTEGRITY', '恢复暂存文件缺失，无法封存');
        }
        if (actualSize !== entry.size) {
          fail('BACKUP_STAGING_INTEGRITY', '恢复暂存文件大小不符，无法封存');
        }
        total += entry.size;
      }
      if (entries.length > DEFAULT_BACKUP_LIMITS.maxFiles || total > DEFAULT_BACKUP_LIMITS.maxArchiveBytes) {
        fail('BACKUP_TOO_LARGE', '恢复暂存区超过大小上限');
      }
      const manifest = {
        format: STAGING_MANIFEST_FORMAT,
        version: STAGING_MANIFEST_VERSION,
        createdAt: state.begunAt,
        sealedAt: Date.now(),
        entries: entries.map(({ key, kind, size }) => ({ key, kind, size })),
      };
      await writeUtf8File(state.tokenDir, STAGING_MANIFEST_FILE, JSON.stringify(manifest));
      state.sealed = true;
    } catch (error) {
      if (error instanceof StorageError) throw error;
      fail('BACKUP_STAGING_SEAL_FAILED', '无法封存恢复暂存区');
    }
  }

  async function installManagedFiles(): Promise<void> {
    if (state.discarded) fail('BACKUP_FILE_INSTALL_FAILED', '恢复暂存区已清理，无法安装本地文件');
    if (!state.sealed) fail('BACKUP_FILE_INSTALL_FAILED', '恢复暂存区尚未完成校验');
    try {
      const entries = [...state.entries.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      for (const entry of entries) {
        const dir = directoryFor(state, entry.kind);
        let size = -1;
        try {
          const handle = await dir.getFileHandle(entry.id);
          size = (await handle.getFile()).size;
        } catch {
          fail('BACKUP_FILE_INSTALL_FAILED', '恢复暂存文件缺失，无法安装本地文件');
        }
        if (size !== entry.size) {
          fail('BACKUP_FILE_INSTALL_FAILED', '恢复暂存文件大小不符，无法安装本地文件');
        }
      }

      const hook = typeof window !== 'undefined' ? window.__zhiyuBackupTestHooks : undefined;
      if (hook?.beforeInstall) await hook.beforeInstall(state.token);

      const opfsRoot = await getOpfsRoot();
      const liveRoot = await opfsRoot.getDirectoryHandle(FILES_DIR, { create: true });
      await removeEntryIfExists(liveRoot, SOURCES_DIR, true);
      await removeEntryIfExists(liveRoot, COVERS_DIR, true);
      const liveSourcesDir = await liveRoot.getDirectoryHandle(SOURCES_DIR, { create: true });
      const liveCoversDir = await liveRoot.getDirectoryHandle(COVERS_DIR, { create: true });

      let index = 0;
      for (const entry of entries) {
        const sourceDir = directoryFor(state, entry.kind);
        const sourceHandle = await sourceDir.getFileHandle(entry.id);
        const sourceFile = await sourceHandle.getFile();
        if (sourceFile.size !== entry.size) {
          fail('BACKUP_FILE_INSTALL_FAILED', '恢复暂存文件发生变化，无法安装本地文件');
        }
        const targetDir = entry.kind === 'source' ? liveSourcesDir : liveCoversDir;
        await copyIntoLivestreaming(sourceFile, targetDir, entry.id, index);
        index += 1;
      }
    } catch (error) {
      if (error instanceof StorageError && error.code === 'BACKUP_FILE_INSTALL_FAILED') throw error;
      fail('BACKUP_FILE_INSTALL_FAILED', '本地文件安装未完成，请重新加载页面继续恢复');
    }
  }

  async function discard(): Promise<void> {
    if (state.discarded) return;
    try {
      const opfsRoot = await getOpfsRoot();
      const workRoot = await getSubdir(opfsRoot, BACKUP_WORKING_DIR, false);
      if (workRoot) await removeEntryIfExists(workRoot, state.token, true);
      state.discarded = true;
    } catch {
      fail('BACKUP_STAGING_DISCARD_FAILED', '无法清理恢复暂存区');
    }
  }

  return { writeChunk, seal, installManagedFiles, discard };
}

async function streamFileToHandle(sourceFile: File, handle: FileSystemFileHandle): Promise<void> {
  const writer = (await handle.createWritable()) as unknown as WritableLike;
  try {
    for (let offset = 0; offset < sourceFile.size; offset += COPY_CHUNK_BYTES) {
      const length = Math.min(COPY_CHUNK_BYTES, sourceFile.size - offset);
      const buffer = await sourceFile.slice(offset, offset + length).arrayBuffer();
      if (buffer.byteLength !== length) fail('BACKUP_FILE_INSTALL_FAILED', '读取恢复暂存文件时字节数不符');
      await writer.write(new Uint8Array(buffer));
    }
    await writer.close();
  } catch (error) {
    try {
      if (typeof writer.abort === 'function') await writer.abort();
      else await writer.close();
    } catch {
      // Preserve the original installation failure.
    }
    if (error instanceof StorageError) throw error;
    fail('BACKUP_FILE_INSTALL_FAILED', '无法流式写入本地文件');
  }
}

async function copyIntoLivestreaming(
  sourceFile: File,
  targetDir: FileSystemDirectoryHandle,
  targetName: string,
  index: number,
): Promise<void> {
  const tempName = `.__zhiyu_install_${index}`;
  const tempHandle = await targetDir.getFileHandle(tempName, { create: true });
  await streamFileToHandle(sourceFile, tempHandle);
  if ((await tempHandle.getFile()).size !== sourceFile.size) {
    fail('BACKUP_FILE_INSTALL_FAILED', '本地临时文件大小不符');
  }

  const movable = tempHandle as MovableFileHandle;
  if (typeof movable.move === 'function') {
    try {
      await movable.move(targetDir, targetName);
      const finalFile = await (await targetDir.getFileHandle(targetName)).getFile();
      if (finalFile.size === sourceFile.size) return;
    } catch {
      // Older OPFS implementations (or an unsupported move) fall back to a streamed copy below.
    }
  }

  const finalHandle = await targetDir.getFileHandle(targetName, { create: true });
  await streamFileToHandle(sourceFile, finalHandle);
  if ((await finalHandle.getFile()).size !== sourceFile.size) {
    fail('BACKUP_FILE_INSTALL_FAILED', '本地文件大小核对失败');
  }
  await removeEntryIfExists(targetDir, tempName);
}

function parseStagingManifest(raw: string): {
  entries: Map<string, StagingEntry>;
  totalBytes: number;
  createdAt: number | null;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail('BACKUP_STAGING_CORRUPT', '恢复暂存清单损坏');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('BACKUP_STAGING_CORRUPT', '恢复暂存清单字段无效');
  }
  const record = parsed as Record<string, unknown>;
  const legacy = isExactRecord(record, ['format', 'version', 'entries'])
    && record.format === STAGING_MANIFEST_FORMAT
    && record.version === STAGING_MANIFEST_VERSION_LEGACY;
  const current = isExactRecord(record, ['format', 'version', 'createdAt', 'sealedAt', 'entries'])
    && record.format === STAGING_MANIFEST_FORMAT
    && record.version === STAGING_MANIFEST_VERSION
    && Number.isSafeInteger(record.createdAt)
    && (record.createdAt as number) >= 0
    && Number.isSafeInteger(record.sealedAt)
    && (record.sealedAt as number) >= 0;
  if ((!legacy && !current) || !Array.isArray(record.entries) || record.entries.length > DEFAULT_BACKUP_LIMITS.maxFiles) {
    fail('BACKUP_STAGING_CORRUPT', '恢复暂存清单版本或文件数量无效');
  }
  const entries = new Map<string, StagingEntry>();
  let totalBytes = 0;
  for (const rawEntry of record.entries) {
    if (!isExactRecord(rawEntry, ['key', 'kind', 'size'])) {
      fail('BACKUP_STAGING_CORRUPT', '恢复暂存条目无效');
    }
    let parsedKey: ParsedManagedKey;
    try {
      parsedKey = parseManagedKey(rawEntry.key);
    } catch {
      fail('BACKUP_STAGING_CORRUPT', '恢复暂存条目标识无效');
    }
    const size = rawEntry.size;
    if (
      rawEntry.kind !== parsedKey.kind
      || !Number.isSafeInteger(size)
      || (size as number) < 0
      || (size as number) > DEFAULT_BACKUP_LIMITS.maxFileBytes
      || entries.has(parsedKey.key)
    ) {
      fail('BACKUP_STAGING_CORRUPT', '恢复暂存条目内容无效');
    }
    totalBytes += size as number;
    if (totalBytes > DEFAULT_BACKUP_LIMITS.maxArchiveBytes) {
      fail('BACKUP_STAGING_CORRUPT', '恢复暂存清单超过大小上限');
    }
    entries.set(parsedKey.key, { ...parsedKey, size: size as number });
  }
  return {
    entries,
    totalBytes,
    createdAt: current ? (record.createdAt as number) : null,
  };
}

async function createStaging(token: string): Promise<BackupStagingArea> {
  validateToken(token);
  let dirs: StagingDirs | null;
  try {
    dirs = await readDirsForToken(token, true);
  } catch (error) {
    if (error instanceof StorageError) throw error;
    fail('BACKUP_STAGING_CREATE_FAILED', '无法创建恢复暂存区');
  }
  if (!dirs?.sourcesDir || !dirs.coversDir) fail('BACKUP_STAGING_CREATE_FAILED', '无法创建恢复暂存区');
  const begunAt = Date.now();
  try {
    await writeUtf8File(
      dirs.tokenDir,
      STAGING_BEGUN_FILE,
      JSON.stringify({
        format: STAGING_BEGUN_FORMAT,
        version: STAGING_BEGUN_VERSION,
        createdAt: begunAt,
      }),
    );
  } catch {
    try {
      await removeEntryIfExists(dirs.workRoot, token, true);
    } catch {
      // Preserve the staging creation failure.
    }
    fail('BACKUP_STAGING_CREATE_FAILED', '无法创建恢复暂存区');
  }
  const state: StagingState = {
    token,
    tokenDir: dirs.tokenDir,
    sourcesDir: dirs.sourcesDir,
    coversDir: dirs.coversDir,
    entries: new Map(),
    totalBytes: 0,
    begunAt,
    sealed: false,
    discarded: false,
  };
  return createStagingArea(state);
}

async function openStaging(token: string): Promise<BackupStagingArea | null> {
  validateToken(token);
  let dirs: StagingDirs | null;
  try {
    dirs = await readDirsForToken(token, false);
  } catch (error) {
    if (error instanceof StorageError) throw error;
    fail('BACKUP_STAGING_CORRUPT', '无法打开恢复暂存区');
  }
  if (!dirs) return null;

  let manifestHandle: FileSystemFileHandle;
  try {
    manifestHandle = await dirs.tokenDir.getFileHandle(STAGING_MANIFEST_FILE);
  } catch (error) {
    if (isNotFoundError(error)) return null;
    fail('BACKUP_STAGING_CORRUPT', '无法读取恢复暂存清单');
  }

  try {
    const manifestFile = await manifestHandle.getFile();
    if (manifestFile.size > MAX_STAGING_MANIFEST_BYTES) fail('BACKUP_STAGING_CORRUPT', '恢复暂存清单超过大小上限');
    if (!dirs.sourcesDir || !dirs.coversDir) fail('BACKUP_STAGING_CORRUPT', '恢复暂存目录不完整');
    const parsed = parseStagingManifest(await manifestFile.text());
    const state: StagingState = {
      token,
      tokenDir: dirs.tokenDir,
      sourcesDir: dirs.sourcesDir,
      coversDir: dirs.coversDir,
      entries: parsed.entries,
      totalBytes: parsed.totalBytes,
      begunAt: parsed.createdAt ?? 0,
      sealed: true,
      discarded: false,
    };
    return createStagingArea(state);
  } catch (error) {
    if (error instanceof StorageError && error.code === 'BACKUP_STAGING_CORRUPT') throw error;
    fail('BACKUP_STAGING_CORRUPT', '恢复暂存清单损坏');
  }
}

async function readChunk(key: string, offset: number, maxBytes: number): Promise<Uint8Array> {
  const parsed = parseManagedKey(key);
  if (
    !Number.isSafeInteger(offset)
    || offset < 0
    || !Number.isSafeInteger(maxBytes)
    || maxBytes <= 0
  ) {
    fail('BACKUP_FILE_READ_RANGE', '受管文件读取范围无效');
  }
  try {
    const opfsRoot = await getOpfsRoot();
    const filesRoot = await getSubdir(opfsRoot, FILES_DIR, false);
    if (!filesRoot) fail('BACKUP_FILE_MISSING', '受管文件不存在');
    const dir = await getSubdir(filesRoot, parsed.kind === 'cover' ? COVERS_DIR : SOURCES_DIR, false);
    if (!dir) fail('BACKUP_FILE_MISSING', '受管文件不存在');
    const handle = await dir.getFileHandle(parsed.id);
    const file = await handle.getFile();
    if (offset >= file.size) fail('BACKUP_FILE_READ_RANGE', '受管文件读取范围超出实际大小');
    const length = Math.min(maxBytes, file.size - offset);
    const buffer = await file.slice(offset, offset + length).arrayBuffer();
    if (buffer.byteLength !== length) fail('BACKUP_FILE_READ_FAILED', '读取受管文件失败');
    return new Uint8Array(buffer);
  } catch (error) {
    if (error instanceof StorageError) throw error;
    if (isNotFoundError(error)) fail('BACKUP_FILE_MISSING', '受管文件不存在');
    fail('BACKUP_FILE_READ_FAILED', '读取受管文件失败');
  }
}

/** OPFS backup filesystem: delegates listing/deletion to the existing live adapter and isolates staging. */
export function createWebBackupFileSystem(fileStore: FileStoreAdapter): BackupFileSystem {
  return {
    listFiles(): Promise<FileEntry[]> {
      return fileStore.listFiles();
    },
    deleteFiles(keys: string[]): Promise<void> {
      return fileStore.deleteFiles(keys);
    },
    estimateStorage() {
      return fileStore.estimateStorage ? fileStore.estimateStorage() : Promise.resolve(null);
    },
    databaseSizeBytes() {
      return fileStore.databaseSizeBytes ? fileStore.databaseSizeBytes() : Promise.resolve(0);
    },
    readChunk,
    createStaging,
    openStaging,
  };
}

export type OpfsBackupExportSink = {
  sink: BackupByteSink;
  toFile(): Promise<File>;
  discard(): Promise<void>;
};

function newExportToken(): string {
  try {
    const cryptoObj = globalThis.crypto as { randomUUID?: () => string } | undefined;
    if (typeof cryptoObj?.randomUUID === 'function') return `export_${cryptoObj.randomUUID().replace(/-/g, '')}`;
  } catch {
    // Fall through to the non-crypto identifier below.
  }
  return `export_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
}

/** Bounded OPFS temp archive sink used only by the export download flow. */
export function createOpfsBackupExportSink(): OpfsBackupExportSink {
  const token = newExportToken();
  const fileName = `${token}${BACKUP_FILE_EXTENSION}`;
  let dir: FileSystemDirectoryHandle | null = null;
  let fileHandle: FileSystemFileHandle | null = null;
  let writer: WritableLike | null = null;
  let discarded = false;
  let finalized = false;
  let failed = false;

  async function ensureWriter(): Promise<WritableLike> {
    if (discarded) fail('BACKUP_EXPORT_DISCARDED', '备份临时文件已清理');
    if (finalized) fail('BACKUP_EXPORT_FINALIZED', '备份文件已完成写入');
    if (writer) return writer;
    const opfsRoot = await getOpfsRoot();
    const workRoot = await opfsRoot.getDirectoryHandle(BACKUP_WORKING_DIR, { create: true });
    dir = await workRoot.getDirectoryHandle(EXPORTS_DIR, { create: true });
    fileHandle = await dir.getFileHandle(fileName, { create: true });
    writer = (await fileHandle.createWritable()) as unknown as WritableLike;
    return writer;
  }

  const sink: BackupByteSink = {
    async write(chunk: Uint8Array): Promise<void> {
      if (!(chunk instanceof Uint8Array)) fail('BACKUP_EXPORT_WRITE_FAILED', '备份输出分块无效');
      if (chunk.byteLength === 0) return;
      try {
        const active = await ensureWriter();
        await active.write(chunk);
      } catch (error) {
        failed = true;
        if (error instanceof StorageError) throw error;
        fail('BACKUP_EXPORT_WRITE_FAILED', '无法写入备份临时文件');
      }
    },
  };

  async function toFile(): Promise<File> {
    if (discarded) fail('BACKUP_EXPORT_DISCARDED', '备份临时文件已清理');
    if (failed) fail('BACKUP_EXPORT_FINALIZE_FAILED', '无法完成备份文件');
    try {
      if (writer) {
        const active = writer;
        writer = null;
        await active.close();
      }
      if (!fileHandle) {
        const opfsRoot = await getOpfsRoot();
        const workRoot = await opfsRoot.getDirectoryHandle(BACKUP_WORKING_DIR, { create: true });
        dir = await workRoot.getDirectoryHandle(EXPORTS_DIR, { create: true });
        fileHandle = await dir.getFileHandle(fileName, { create: true });
        const emptyWriter = (await fileHandle.createWritable()) as unknown as WritableLike;
        await emptyWriter.close();
      }
      finalized = true;
      return await fileHandle.getFile();
    } catch (error) {
      failed = true;
      if (error instanceof StorageError) throw error;
      fail('BACKUP_EXPORT_FINALIZE_FAILED', '无法完成备份文件');
    }
  }

  async function discard(): Promise<void> {
    if (discarded) return;
    discarded = true;
    if (writer) {
      const active = writer;
      writer = null;
      try {
        if (typeof active.abort === 'function') await active.abort();
        else await active.close();
      } catch {
        try {
          await active.close();
        } catch {
          // Best-effort rollback of an incomplete temporary export.
        }
      }
    }
    if (dir) {
      for (const candidate of [fileName, `${fileName}.crswap`]) {
        try {
          await removeEntryIfExists(dir, candidate);
        } catch {
          // The isolated work directory is never part of live data; a later cleanup can retry it.
        }
      }
    }
  }

  return { sink, toFile, discard };
}

async function latestFileModifiedTime(dir: FileSystemDirectoryHandle): Promise<number | null> {
  let latest: number | null = null;
  const iterable = dir as unknown as AsyncIterable<[string, FileSystemHandle]>;
  try {
    for await (const [, handle] of iterable) {
      if (handle.kind === 'file') {
        try {
          const modified = (await (handle as FileSystemFileHandle).getFile()).lastModified;
          if (latest === null || modified > latest) latest = modified;
        } catch {
          // A file removed concurrently is simply not considered.
        }
      } else if (handle.kind === 'directory') {
        const childLatest = await latestFileModifiedTime(handle as FileSystemDirectoryHandle);
        if (childLatest !== null && (latest === null || childLatest > latest)) latest = childLatest;
      }
    }
  } catch {
    // Fall back to the best timestamp already observed.
  }
  return latest;
}

async function readBoundedMetadata(
  dir: FileSystemDirectoryHandle,
  name: string,
  maxBytes: number,
): Promise<{ text: string; lastModified: number } | null> {
  try {
    const handle = await dir.getFileHandle(name);
    const file = await handle.getFile();
    if (file.size > maxBytes) return { text: '', lastModified: file.lastModified };
    return { text: await file.text(), lastModified: file.lastModified };
  } catch {
    return null;
  }
}

function validTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Logical age of a staging directory. Sealed manifests use their recorded seal time (sealed data is
 * immutable); unsealed drafts also account for the latest file write so an active multi-chunk write
 * in another tab is never mistaken for an abandoned directory.
 */
async function stagingActivityTime(dir: FileSystemDirectoryHandle): Promise<number | null> {
  const sealed = await readBoundedMetadata(dir, STAGING_MANIFEST_FILE, MAX_STAGING_MANIFEST_BYTES);
  if (sealed) {
    try {
      const parsed: unknown = JSON.parse(sealed.text);
      if (
        isExactRecord(parsed, ['format', 'version', 'createdAt', 'sealedAt', 'entries'])
        && parsed.format === STAGING_MANIFEST_FORMAT
        && parsed.version === STAGING_MANIFEST_VERSION
        && validTimestamp(parsed.createdAt)
        && validTimestamp(parsed.sealedAt)
      ) {
        return Math.max(parsed.createdAt, parsed.sealedAt);
      }
      if (
        isExactRecord(parsed, ['format', 'version', 'entries'])
        && parsed.format === STAGING_MANIFEST_FORMAT
        && parsed.version === STAGING_MANIFEST_VERSION_LEGACY
      ) {
        const latest = await latestFileModifiedTime(dir);
        return latest ?? sealed.lastModified;
      }
    } catch {
      // Corrupt sealed metadata: use actual file times below.
    }
    const latest = await latestFileModifiedTime(dir);
    return latest ?? sealed.lastModified;
  }

  let metadataTime: number | null = null;
  const begun = await readBoundedMetadata(dir, STAGING_BEGUN_FILE, 4096);
  if (begun) {
    metadataTime = begun.lastModified;
    try {
      const parsed: unknown = JSON.parse(begun.text);
      if (
        isExactRecord(parsed, ['format', 'version', 'createdAt'])
        && parsed.format === STAGING_BEGUN_FORMAT
        && parsed.version === STAGING_BEGUN_VERSION
        && validTimestamp(parsed.createdAt)
      ) {
        metadataTime = Math.max(metadataTime, parsed.createdAt);
      }
    } catch {
      // Keep the begun file's lastModified timestamp.
    }
  }
  const latest = await latestFileModifiedTime(dir);
  const timestamps = [metadataTime, latest].filter((value): value is number => value !== null);
  return timestamps.length > 0 ? Math.max(...timestamps) : null;
}

/**
 * Startup-only sweep for staging directories that are not referenced by a pending-restore marker.
 * Callers must finish recoverPendingRestore() first and skip this sweep when recovery is blocked.
 */
export async function cleanupOrphanedOpfsStaging(
  ttlMs: number = BACKUP_ORPHAN_STAGING_TTL_MS,
): Promise<void> {
  const effectiveTtl = Number.isFinite(ttlMs) && ttlMs >= 0 ? ttlMs : BACKUP_ORPHAN_STAGING_TTL_MS;
  try {
    const opfsRoot = await getOpfsRoot();
    const workRoot = await getSubdir(opfsRoot, BACKUP_WORKING_DIR, false);
    if (!workRoot) return;
    const candidates: Array<[string, FileSystemDirectoryHandle]> = [];
    const iterable = workRoot as unknown as AsyncIterable<[string, FileSystemHandle]>;
    for await (const [name, handle] of iterable) {
      if (
        handle.kind === 'directory'
        && name !== EXPORTS_DIR
        && RESTORE_TOKEN_PATTERN.test(name)
      ) {
        candidates.push([name, handle as FileSystemDirectoryHandle]);
      }
    }
    const now = Date.now();
    for (const [name, dir] of candidates) {
      try {
        const lastActivity = await stagingActivityTime(dir);
        if (lastActivity !== null && now - lastActivity > effectiveTtl) {
          await removeEntryIfExists(workRoot, name, true);
        }
      } catch {
        // One unreadable directory must not block startup or other cleanup candidates.
      }
    }
  } catch {
    // Orphan cleanup is best effort and never touches live data or pending markers.
  }
}

/** Best-effort startup cleanup for export temp files abandoned by an earlier page unload. */
export async function cleanupStaleOpfsBackupExports(maxAgeMs?: number): Promise<void> {
  const hook = typeof window !== 'undefined' ? window.__zhiyuBackupTestHooks : undefined;
  const testAge = hook?.exportStaleAgeMs;
  const fallbackAge = typeof testAge === 'number' && Number.isFinite(testAge) && testAge >= 0
    ? testAge
    : BACKUP_EXPORT_STALE_AGE_MS;
  const effectiveAge = typeof maxAgeMs === 'number' && Number.isFinite(maxAgeMs) && maxAgeMs >= 0
    ? maxAgeMs
    : fallbackAge;
  try {
    const opfsRoot = await getOpfsRoot();
    const workRoot = await getSubdir(opfsRoot, BACKUP_WORKING_DIR, false);
    if (!workRoot) return;
    const exportsDir = await getSubdir(workRoot, EXPORTS_DIR, false);
    if (!exportsDir) return;
    const now = Date.now();
    const iterable = exportsDir as unknown as AsyncIterable<[string, FileSystemHandle]>;
    for await (const [name, handle] of iterable) {
      if (handle.kind !== 'file') continue;
      try {
        const file = await (handle as FileSystemFileHandle).getFile();
        if (now - file.lastModified > effectiveAge) await exportsDir.removeEntry(name);
      } catch {
        // An active export in another tab or a just-removed file is harmless here.
      }
    }
  } catch {
    // Isolated export leftovers never block normal storage startup.
  }
}
