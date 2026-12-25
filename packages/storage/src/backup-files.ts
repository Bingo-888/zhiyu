import type { FileStoreAdapter } from './types.js';


export interface BackupByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}


export interface BackupByteSink {
  write(chunk: Uint8Array): Promise<void>;
}





export interface BackupStagingArea {
  writeChunk(key: string, offset: number, bytes: Uint8Array): Promise<void>;
  seal(): Promise<void>;

  installManagedFiles(): Promise<void>;
  discard(): Promise<void>;
}





export interface BackupFileSystem extends FileStoreAdapter {
  readChunk(key: string, offset: number, maxBytes: number): Promise<Uint8Array>;
  createStaging(token: string): Promise<BackupStagingArea>;
  openStaging(token: string): Promise<BackupStagingArea | null>;
}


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
