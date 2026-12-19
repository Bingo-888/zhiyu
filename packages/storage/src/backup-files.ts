import type { FileStoreAdapter } from './types.js';

/** Random-access archive input (for example a browser File.slice()-backed source). */
export interface BackupByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** Sequential archive output (for example a FileSystemWritableFileStream adapter). */
export interface BackupByteSink {
  write(chunk: Uint8Array): Promise<void>;
}

/**
 * Isolated staging area outside the live managed-file root. The archive is fully validated and
 * sealed here before any database transaction or live file change occurs.
 */
export interface BackupStagingArea {
  writeChunk(key: string, offset: number, bytes: Uint8Array): Promise<void>;
  seal(): Promise<void>;
  /** Idempotent: clears live managed sources/covers and rebuilds them from the sealed staging set. */
  installManagedFiles(): Promise<void>;
  discard(): Promise<void>;
}

/**
 * Platform file capability used by the shared backup service. Implementations must place staging
 * outside the directory scanned by listFiles()/orphan cleanup and must validate keys themselves too.
 */
export interface BackupFileSystem extends FileStoreAdapter {
  readChunk(key: string, offset: number, maxBytes: number): Promise<Uint8Array>;
  createStaging(token: string): Promise<BackupStagingArea>;
  openStaging(token: string): Promise<BackupStagingArea | null>;
}

/** Small in-memory convenience helpers for tests and small pure-TS callers, never for large live files. */
export function createBytesBackupSource(bytes: Uint8Array): BackupByteSource {
  const owned = bytes.slice();
  return {
    size: owned.length,
    async read(offset: number, length: number): Promise<Uint8Array> {
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > owned.length) {
        throw new RangeError('Backup byte source read is out of bounds');
      }
      return owned.slice(offset, offset + length);
    },
  };
}

export interface MemoryBackupByteSink extends BackupByteSink {
  readonly bytesWritten: number;
  toBytes(): Uint8Array;
}

export function createMemoryBackupSink(): MemoryBackupByteSink {
  const chunks: Uint8Array[] = [];
  let length = 0;
  return {
    get bytesWritten() {
      return length;
    },
    async write(chunk: Uint8Array): Promise<void> {
      if (!(chunk instanceof Uint8Array)) throw new TypeError('Backup sink only accepts Uint8Array');
      chunks.push(chunk.slice());
      length += chunk.length;
    },
    toBytes(): Uint8Array {
      const out = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
      return out;
    },
  };
}
