import { createHash } from 'node:crypto';
import {
  BACKUP_SCHEMA_FINGERPRINT,
  BACKUP_SCHEMA_VERSION,
  BACKUP_TABLES,
  DEFAULT_MIGRATIONS,
  type BackupCell,
  type BackupDatabaseSnapshot,
  type BackupFileEntry,
  type BackupFileSystem,
  type BackupManifest,
  type BackupStagingArea,
  type FileEntry,
} from '../dist/index.js';

export function nodeSha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function makeEmptySnapshot(): BackupDatabaseSnapshot {
  const tables = BACKUP_TABLES.map((table) => {
    if (table.name !== 'schema_migrations') return { name: table.name, columns: table.columns, rows: [] };
    const rows = DEFAULT_MIGRATIONS.map((migration) => [
      ['int', String(migration.version)] as const,
      migration.name,
      ['int', String(1000 + migration.version)] as const,
    ]);
    return { name: table.name, columns: table.columns, rows };
  });
  return { schemaVersion: BACKUP_SCHEMA_VERSION, schemaFingerprint: BACKUP_SCHEMA_FINGERPRINT, tables };
}

export function makeManifest(
  snapshot: BackupDatabaseSnapshot,
  databaseBytes: Uint8Array,
  files: BackupFileEntry[],
  overrides: Partial<BackupManifest> = {},
): BackupManifest {
  const rowCounts = Object.fromEntries(snapshot.tables.map((table) => [table.name, table.rows.length]));
  return {
    format: 'zhiyu-backup',
    version: 1,
    createdAt: 1_790_000_000_000,
    appVersion: '0.8.0-test',
    schemaVersion: 5,
    schemaFingerprint: BACKUP_SCHEMA_FINGERPRINT,
    scope: 'full',
    settingsPolicy: 'device-local-ai-v1',
    checksum: { algorithm: 'sha256', footerBytes: 32 },
    database: {
      encoding: 'zhiyu-db-json-v1',
      byteLength: databaseBytes.length,
      rowCounts: rowCounts as BackupManifest['database']['rowCounts'],
    },
    files,
    fileBytes: files.reduce((sum, file) => sum + file.size, 0),
    warnings: [],
    ...overrides,
  } as BackupManifest;
}

/** Test-only packer that always produces a valid footer for arbitrary manifest/snapshot bytes. */
export function packArchive(
  manifest: BackupManifest,
  databaseBytes: Uint8Array,
  fileBytes: ReadonlyMap<string, Uint8Array> = new Map(),
): Uint8Array {
  const manifestBytes = Buffer.from(JSON.stringify(manifest), 'utf8');
  const header = Buffer.alloc(12);
  header.write('ZYBK', 0, 'ascii');
  header.writeUInt16LE(manifest.version, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt32LE(manifestBytes.length, 8);
  const parts: Buffer[] = [header, manifestBytes, Buffer.from(databaseBytes)];
  for (const file of manifest.files) {
    const bytes = fileBytes.get(file.key);
    parts.push(Buffer.from(bytes ?? new Uint8Array(file.size)));
  }
  const body = Buffer.concat(parts);
  return new Uint8Array(Buffer.concat([body, createHash('sha256').update(body).digest()]));
}

export class FakeBackupFileSystem implements BackupFileSystem {
  readonly live = new Map<string, Uint8Array>();
  readonly stagings = new Map<string, FakeBackupStaging>();
  failNextInstall = 0;
  installCalls = 0;
  readCalls: { key: string; offset: number; maxBytes: number }[] = [];
  readDelay: (() => Promise<void>) | null = null;
  discardCalls = 0;

  seed(key: string, bytes: Uint8Array): void {
    this.live.set(key, bytes.slice());
  }

  liveSnapshot(): Record<string, number[]> {
    return Object.fromEntries([...this.live.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, bytes]) => [key, [...bytes]]));
  }

  async listFiles(): Promise<FileEntry[]> {
    return [...this.live.entries()]
      .map(([key, bytes]) => ({ key, size: bytes.length }))
      .sort((a, b) => a.key.localeCompare(b.key));
  }

  async deleteFiles(keys: string[]): Promise<void> {
    for (const key of keys) this.live.delete(key);
  }

  async readChunk(key: string, offset: number, maxBytes: number): Promise<Uint8Array> {
    this.readCalls.push({ key, offset, maxBytes });
    if (this.readDelay) await this.readDelay();
    const bytes = this.live.get(key);
    if (!bytes) throw new Error(`Missing fake file ${key}`);
    return bytes.slice(offset, offset + maxBytes);
  }

  async createStaging(token: string): Promise<BackupStagingArea> {
    if (this.stagings.has(token)) throw new Error('Staging token already exists');
    const staging = new FakeBackupStaging(this, token);
    this.stagings.set(token, staging);
    return staging;
  }

  async openStaging(token: string): Promise<BackupStagingArea | null> {
    const staging = this.stagings.get(token);
    return staging && !staging.discarded ? staging : null;
  }
}

export class FakeBackupStaging implements BackupStagingArea {
  sealed = false;
  discarded = false;
  installCalls = 0;
  readonly chunks = new Map<string, { offset: number; bytes: Uint8Array }[]>();
  readonly files = new Map<string, Uint8Array>();
  private readonly fs: FakeBackupFileSystem;
  readonly token: string;

  constructor(fs: FakeBackupFileSystem, token: string) {
    this.fs = fs;
    this.token = token;
  }

  async writeChunk(key: string, offset: number, bytes: Uint8Array): Promise<void> {
    if (this.discarded || this.sealed) throw new Error('Staging is not writable');
    if (!Number.isSafeInteger(offset) || offset < 0 || !(bytes instanceof Uint8Array) || bytes.length === 0) {
      throw new Error('Invalid staging chunk');
    }
    const list = this.chunks.get(key) ?? [];
    list.push({ offset, bytes: bytes.slice() });
    this.chunks.set(key, list);
  }

  async seal(): Promise<void> {
    if (this.discarded) throw new Error('Staging was discarded');
    if (this.sealed) return;
    this.files.clear();
    for (const [key, list] of this.chunks) {
      const sorted = [...list].sort((a, b) => a.offset - b.offset);
      let cursor = 0;
      const parts: Uint8Array[] = [];
      for (const chunk of sorted) {
        if (chunk.offset !== cursor) throw new Error(`Non-contiguous staged file ${key}`);
        parts.push(chunk.bytes);
        cursor += chunk.bytes.length;
      }
      const joined = new Uint8Array(cursor);
      let at = 0;
      for (const part of parts) {
        joined.set(part, at);
        at += part.length;
      }
      this.files.set(key, joined);
    }
    this.sealed = true;
  }

  async installManagedFiles(): Promise<void> {
    this.installCalls += 1;
    if (this.fs.failNextInstall > 0) {
      this.fs.failNextInstall -= 1;
      throw new Error('Injected install failure');
    }
    if (!this.sealed || this.discarded) throw new Error('Staging is not sealed');
    this.fs.installCalls += 1;
    this.fs.live.clear();
    for (const [key, bytes] of this.files) this.fs.live.set(key, bytes.slice());
  }

  async discard(): Promise<void> {
    this.discarded = true;
    this.fs.discardCalls += 1;
    this.fs.stagings.delete(this.token);
  }
}

export function cellsEqual(a: readonly BackupCell[], b: readonly BackupCell[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
