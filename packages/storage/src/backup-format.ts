// .zybk container codec: header | manifest JSON | database JSON | raw managed files | SHA-256 footer.
// Pure TypeScript, no compression and no dependency on platform crypto or ZIP libraries.

import { Sha256, bytesToHex, utf8Decode, utf8Encode } from './backup-sha256.js';
import { validateStrictJson } from './backup-json.js';
import {
  BACKUP_CONTAINER_VERSION,
  BACKUP_DATABASE_ENCODING,
  BACKUP_FILE_KEY_PATTERN,
  BACKUP_FORMAT,
  BACKUP_MAGIC,
  BACKUP_SCHEMA_FINGERPRINT,
  BACKUP_SCHEMA_VERSION,
  BACKUP_SETTINGS_POLICY,
  BACKUP_TABLE_NAMES,
  assertFileLedgerMatches,
  assertNoDangerousKeys,
  isPlainObject,
  resolveBackupLimits,
  validateBackupManifestShape,
  validateDatabaseSnapshot,
  prepareDatabaseForRestore,
  type BackupDatabaseSnapshot,
  type BackupFileEntry,
  type BackupFileKind,
  type BackupLimits,
  type BackupTableName,
} from './backup-schema.js';
import { StorageError } from './project.js';
import {
  createBytesBackupSource,
  type BackupByteSink,
  type BackupByteSource,
  type BackupStagingArea,
} from './backup-files.js';

export {
  BACKUP_DATABASE_ENCODING,
  BACKUP_FORMAT,
  BACKUP_SCHEMA_FINGERPRINT,
  BACKUP_SCHEMA_VERSION,
  BACKUP_SETTINGS_POLICY,
  DEFAULT_BACKUP_LIMITS,
  resolveBackupLimits,
  type BackupFileEntry,
  type BackupFileKind,
  type BackupLimits,
  type BackupTableName,
} from './backup-schema.js';

export const BACKUP_FILE_EXTENSION = '.zybk' as const;
export const BACKUP_HEADER_BYTES = 12;
export const BACKUP_FOOTER_BYTES = 32;
export const BACKUP_ALGORITHM = 'sha256' as const;
export const BACKUP_WORKING_DIR = 'zhiyu-backup-work' as const;

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_CONTAINER_VERSION;
  createdAt: number;
  appVersion: string;
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  schemaFingerprint: string;
  scope: 'full';
  settingsPolicy: typeof BACKUP_SETTINGS_POLICY;
  checksum: { algorithm: typeof BACKUP_ALGORITHM; footerBytes: typeof BACKUP_FOOTER_BYTES };
  database: {
    encoding: typeof BACKUP_DATABASE_ENCODING;
    byteLength: number;
    rowCounts: Record<BackupTableName, number>;
  };
  files: BackupFileEntry[];
  fileBytes: number;
  warnings: string[];
}

export interface BackupReadResult {
  manifest: BackupManifest;
  database: BackupDatabaseSnapshot;
  checksum: string;
}

export interface BackupReadOptions {
  limits?: Partial<BackupLimits>;
  /** Optional staging area that receives file chunks; sealed only after full validation succeeds. */
  sink?: BackupStagingArea;
}

export interface BackupArchiveFileReader {
  key: string;
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

function fail(code: string, message: string): never {
  throw new StorageError(code, message);
}

function isSafeNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

/** Validate all manifest fields and resource declarations before trusting any lengths. */
export function validateBackupManifest(input: unknown, limitsInput?: Partial<BackupLimits>): BackupManifest {
  const limits = resolveBackupLimits(limitsInput);
  if (!isPlainObject(input)) fail('BACKUP_INVALID_MANIFEST', '备份清单无效');
  const manifest = validateBackupManifestShape(input, limits);
  return manifest;
}

function readU16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset]
    + bytes[offset + 1] * 0x100
    + bytes[offset + 2] * 0x10000
    + bytes[offset + 3] * 0x1000000
  );
}

function writeU16(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
}

function writeU32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}

function checkedAdd(a: number, b: number, code: string, message: string): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b < 0 || a > Number.MAX_SAFE_INTEGER - b) {
    fail(code, message);
  }
  return a + b;
}

async function readExact(source: BackupByteSource, offset: number, length: number, code = 'BACKUP_TRUNCATED'): Promise<Uint8Array> {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0) {
    fail(code, '备份读取范围无效');
  }
  const end = checkedAdd(offset, length, code, '备份读取范围溢出');
  if (end > source.size) fail(code, '备份文件被截断');
  const out = new Uint8Array(length);
  let filled = 0;
  while (filled < length) {
    const part = await source.read(offset + filled, length - filled);
    if (!(part instanceof Uint8Array)) fail(code, '备份读取源返回了无效数据');
    if (part.length === 0) fail(code, '备份文件被截断');
    if (part.length > length - filled) fail(code, '备份读取源返回了越界数据');
    out.set(part, filled);
    filled += part.length;
  }
  return out;
}

export interface WriteBackupArchiveInput {
  manifest: BackupManifest;
  databaseBytes: Uint8Array;
  files: readonly BackupArchiveFileReader[];
  sink: BackupByteSink;
  limits?: Partial<BackupLimits>;
}

/**
 * Low-level streaming writer. Files are read and emitted in manifest order in bounded chunks while
 * a single incremental SHA-256 covers every preceding byte.
 */
export async function writeBackupArchive(input: WriteBackupArchiveInput): Promise<{ checksum: string; bytesWritten: number }> {
  const limits = resolveBackupLimits(input.limits);
  const manifest = validateBackupManifest(input.manifest, limits);
  const databaseBytes = input.databaseBytes;
  if (!(databaseBytes instanceof Uint8Array)) fail('BACKUP_INVALID_DATABASE', '备份数据库载荷无效');
  if (databaseBytes.length !== manifest.database.byteLength) fail('BACKUP_INVALID_DATABASE', '备份数据库长度与清单不一致');
  if (databaseBytes.length > limits.maxDatabaseBytes) fail('BACKUP_DATABASE_TOO_LARGE', '数据库快照超过大小上限');
  if (!Array.isArray(input.files) || input.files.length !== manifest.files.length) {
    fail('BACKUP_FILE_LEDGER_MISMATCH', '待写入文件与备份清单不一致');
  }
  const manifestBytes = utf8Encode(JSON.stringify(manifest));
  if (manifestBytes.length > limits.maxManifestBytes) fail('BACKUP_MANIFEST_TOO_LARGE', '备份清单超过大小上限');
  const total = checkedAdd(
    checkedAdd(BACKUP_HEADER_BYTES + manifestBytes.length, databaseBytes.length, 'BACKUP_TOO_LARGE', '备份超过总大小上限'),
    checkedAdd(manifest.fileBytes, BACKUP_FOOTER_BYTES, 'BACKUP_TOO_LARGE', '备份超过总大小上限'),
    'BACKUP_TOO_LARGE',
    '备份超过总大小上限',
  );
  if (total > limits.maxArchiveBytes) fail('BACKUP_TOO_LARGE', '备份超过总大小上限');
  const header = new Uint8Array(BACKUP_HEADER_BYTES);
  header[0] = 0x5a; // Z
  header[1] = 0x59; // Y
  header[2] = 0x42; // B
  header[3] = 0x4b; // K
  writeU16(header, 4, BACKUP_CONTAINER_VERSION);
  writeU16(header, 6, 0);
  writeU32(header, 8, manifestBytes.length);
  const hash = new Sha256();
  let bytesWritten = 0;
  const emit = async (chunk: Uint8Array) => {
    hash.update(chunk);
    await input.sink.write(chunk);
    bytesWritten += chunk.length;
  };
  await emit(header);
  await emit(manifestBytes);
  await emit(databaseBytes);
  for (let i = 0; i < manifest.files.length; i += 1) {
    const expected = manifest.files[i];
    const reader = input.files[i];
    if (!reader || reader.key !== expected.key || reader.size !== expected.size) {
      fail('BACKUP_FILE_LEDGER_MISMATCH', '待写入文件与备份清单不一致');
    }
    let offset = 0;
    while (offset < expected.size) {
      const want = Math.min(limits.chunkBytes, expected.size - offset);
      const chunk = await reader.read(offset, want);
      if (!(chunk instanceof Uint8Array)) fail('BACKUP_FILE_READ_FAILED', '读取受管文件失败');
      if (chunk.length === 0) fail('BACKUP_FILE_SIZE_MISMATCH', '受管文件大小与数据库记录不一致');
      if (chunk.length > want) fail('BACKUP_FILE_READ_FAILED', '文件读取返回了越界数据');
      await emit(chunk);
      offset += chunk.length;
    }
  }
  const digest = hash.digestBytes();
  await input.sink.write(digest);
  bytesWritten += digest.length;
  if (bytesWritten !== total) fail('BACKUP_INVALID_LENGTH', '备份写入长度异常');
  return { checksum: bytesToHex(digest), bytesWritten };
}

/**
 * Random-access bounded reader. Verifies container layout, all limits, strict UTF-8/JSON, footer
 * SHA-256, full snapshot structure, row counts, settings policy and DB/file ledger. If a sink is
 * supplied, file chunks are written there in manifest order and seal() runs only after validation.
 */
export async function readBackupArchive(
  source: BackupByteSource,
  options: BackupReadOptions = {},
): Promise<BackupReadResult> {
  const limits = resolveBackupLimits(options.limits);
  if (!source || typeof source.read !== 'function' || !isSafeNonNegativeInt(source.size)) {
    fail('BACKUP_INVALID_SOURCE', '备份读取源无效');
  }
  if (source.size > limits.maxArchiveBytes) fail('BACKUP_TOO_LARGE', '备份超过总大小上限');
  const minimum = BACKUP_HEADER_BYTES + 2 + BACKUP_FOOTER_BYTES;
  if (source.size < minimum) fail('BACKUP_TRUNCATED', '备份文件不完整');
  const header = await readExact(source, 0, BACKUP_HEADER_BYTES, 'BACKUP_INVALID_HEADER');
  if (header[0] !== 0x5a || header[1] !== 0x59 || header[2] !== 0x42 || header[3] !== 0x4b) {
    fail('BACKUP_INVALID_MAGIC', '不是知屿备份文件');
  }
  const version = readU16(header, 4);
  const flags = readU16(header, 6);
  if (version !== BACKUP_CONTAINER_VERSION) fail('BACKUP_UNSUPPORTED_VERSION', '备份容器版本不受支持');
  if (flags !== 0) fail('BACKUP_INVALID_HEADER', '备份容器包含不支持的标志');
  const manifestLength = readU32(header, 8);
  if (manifestLength < 2) fail('BACKUP_INVALID_HEADER', '备份清单长度无效');
  if (manifestLength > limits.maxManifestBytes) fail('BACKUP_MANIFEST_TOO_LARGE', '备份清单超过大小上限');
  const afterManifest = checkedAdd(BACKUP_HEADER_BYTES, manifestLength, 'BACKUP_INVALID_LENGTH', '备份长度溢出');
  if (afterManifest + BACKUP_FOOTER_BYTES > source.size) fail('BACKUP_TRUNCATED', '备份文件被截断');

  const hash = new Sha256();
  hash.update(header);
  const manifestBytes = await readExact(source, BACKUP_HEADER_BYTES, manifestLength, 'BACKUP_TRUNCATED');
  hash.update(manifestBytes);
  let manifestText: string;
  try {
    manifestText = utf8Decode(manifestBytes);
  } catch {
    fail('BACKUP_INVALID_JSON', '备份清单不是有效的 UTF-8 JSON');
  }
  if (!validateStrictJson(manifestText)) fail('BACKUP_INVALID_JSON', '备份清单不是有效的 UTF-8 JSON');
  let manifestRaw: unknown;
  try {
    manifestRaw = JSON.parse(manifestText);
  } catch {
    fail('BACKUP_INVALID_JSON', '备份清单不是有效的 UTF-8 JSON');
  }
  assertNoDangerousKeys(manifestRaw);
  const manifest = validateBackupManifest(manifestRaw, limits);
  if (manifest.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    fail('BACKUP_UNSUPPORTED_SCHEMA', '备份来自其他数据库版本，当前版本无法恢复');
  }
  if (manifest.schemaFingerprint !== BACKUP_SCHEMA_FINGERPRINT) {
    fail('BACKUP_SCHEMA_MISMATCH', '备份数据库结构与当前版本不一致');
  }

  const payloadEnd = source.size - BACKUP_FOOTER_BYTES;
  const remaining = payloadEnd - afterManifest;
  if (manifest.fileBytes > remaining) fail('BACKUP_INVALID_LENGTH', '备份文件长度声明超出容器');
  const databaseLength = remaining - manifest.fileBytes;
  if (databaseLength <= 0 || databaseLength !== manifest.database.byteLength) {
    fail('BACKUP_INVALID_LENGTH', '备份数据库长度与清单不一致');
  }
  if (databaseLength > limits.maxDatabaseBytes) fail('BACKUP_DATABASE_TOO_LARGE', '数据库快照超过大小上限');
  const databaseBytes = await readExact(source, afterManifest, databaseLength, 'BACKUP_TRUNCATED');
  hash.update(databaseBytes);
  let offset = afterManifest + databaseLength;
  for (const file of manifest.files) {
    let fileOffset = 0;
    while (fileOffset < file.size) {
      const want = Math.min(limits.chunkBytes, file.size - fileOffset);
      const chunk = await source.read(offset, want);
      if (!(chunk instanceof Uint8Array)) fail('BACKUP_TRUNCATED', '备份读取源返回了无效数据');
      if (chunk.length === 0) fail('BACKUP_TRUNCATED', '备份文件被截断');
      if (chunk.length > want) fail('BACKUP_INVALID_LENGTH', '备份读取源返回了越界数据');
      hash.update(chunk);
      if (options.sink) await options.sink.writeChunk(file.key, fileOffset, chunk);
      fileOffset += chunk.length;
      offset += chunk.length;
    }
  }
  if (offset !== payloadEnd) fail('BACKUP_TRAILING_DATA', '备份长度与声明不一致');
  const footer = await readExact(source, payloadEnd, BACKUP_FOOTER_BYTES, 'BACKUP_TRUNCATED');
  const computed = hash.digestBytes();
  let difference = 0;
  for (let i = 0; i < BACKUP_FOOTER_BYTES; i += 1) difference |= computed[i] ^ footer[i];
  if (difference !== 0) fail('BACKUP_CHECKSUM_MISMATCH', '备份校验失败，文件可能已损坏');

  let databaseText: string;
  try {
    databaseText = utf8Decode(databaseBytes);
  } catch {
    fail('BACKUP_INVALID_JSON', '备份数据库不是有效的 UTF-8 JSON');
  }
  if (!validateStrictJson(databaseText)) fail('BACKUP_INVALID_JSON', '备份数据库不是有效的 UTF-8 JSON');
  let databaseRaw: unknown;
  try {
    databaseRaw = JSON.parse(databaseText);
  } catch {
    fail('BACKUP_INVALID_JSON', '备份数据库不是有效的 UTF-8 JSON');
  }
  assertNoDangerousKeys(databaseRaw);
  const database = validateDatabaseSnapshot(databaseRaw);
  if (database.schemaFingerprint !== manifest.schemaFingerprint) {
    fail('BACKUP_SCHEMA_MISMATCH', '备份数据库结构与清单不一致');
  }
  for (const table of database.tables) {
    if (manifest.database.rowCounts[table.name] !== table.rows.length) {
      fail('BACKUP_ROW_COUNT_MISMATCH', '备份行数与清单不一致');
    }
  }
  assertFileLedgerMatches(database, manifest.files, limits);
  // Also prove the restore sanitizer can process every message/settings row before sealing staging.
  validateDatabaseSnapshot(prepareDatabaseForRestore(database));
  if (options.sink) await options.sink.seal();
  return { manifest, database, checksum: bytesToHex(computed) };
}

/** Convenience wrapper for already-in-memory archives (tests and small callers). */
export function readBackupArchiveBytes(
  bytes: Uint8Array,
  options: BackupReadOptions = {},
): Promise<BackupReadResult> {
  return readBackupArchive(createBytesBackupSource(bytes), options);
}
