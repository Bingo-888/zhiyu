// Raw schema-v5 snapshot capture, transactional logical restore and managed-file journal orchestration.

import { AI_SETTINGS_KEY } from './ai-settings.js';
import { StorageError } from './project.js';
import { hexToBytes, utf8Encode } from './backup-sha256.js';
import {
  BACKUP_CONTAINER_VERSION,
  BACKUP_SCHEMA_FINGERPRINT,
  BACKUP_SCHEMA_VERSION,
  BACKUP_SETTINGS_POLICY,
  BACKUP_TABLES,
  READER_PREFERENCES_KEY,
  RESERVED_RESTORE_KEY,
  RESTORE_TOKEN_PATTERN,
  cellInteger,
  cellString,
  computeManagedFiles,
  isValidBlobHex,
  isValidIntegerString,
  normalizeReaderPreferencesJson,
  prepareDatabaseForRestore,
  resolveBackupLimits,
  validateDatabaseSnapshot,
  validateLiveSchema,
  type BackupCell,
  type BackupDatabaseSnapshot,
  type BackupLimits,
  type BackupTableName,
} from './backup-schema.js';
import {
  readBackupArchive,
  validateBackupManifest,
  writeBackupArchive,
  type BackupArchiveFileReader,
  type BackupManifest,
  type BackupReadResult,
} from './backup-format.js';
import type { BackupByteSink, BackupByteSource, BackupFileSystem, BackupStagingArea } from './backup-files.js';
import type { SqlDatabase, SqlQueryExecutor, SqlValue } from './types.js';

export interface BackupExportResult {
  manifest: BackupManifest;
  checksum: string;
  bytesWritten: number;
}

export interface BackupExportParams {
  db: SqlDatabase;
  files: BackupFileSystem;
  sink: BackupByteSink;
  appVersion?: string;
  now?: number;
  warnings?: readonly string[];
  limits?: Partial<BackupLimits>;
}

export interface BackupRestoreOptions {
  /** Only ai-providers is supported; the local row is always preserved regardless of this option. */
  preserveSettingsKeys?: readonly string[];
  markerToken?: string;
  now?: number;
}

export interface StagedBackupArchive extends BackupReadResult {
  token: string;
  staging: BackupStagingArea;
}

export interface RestoreBackupResult {
  manifest: BackupManifest;
  checksum: string;
  token: string;
}

export interface BackupServiceOptions {
  appVersion?: string;
  now?: () => number;
  limits?: Partial<BackupLimits>;
  generateToken?: () => string;
}

export interface BackupService {
  /** Stream a consistent full backup (DB snapshot + managed sources/covers) into sink. */
  exportBackup(sink: BackupByteSink, options?: { appVersion?: string; now?: number; warnings?: readonly string[] }): Promise<BackupExportResult>;
  /** Alias for exportBackup. */
  createBackup(sink: BackupByteSink, options?: { appVersion?: string; now?: number; warnings?: readonly string[] }): Promise<BackupExportResult>;
  /** Validate an archive, stream its files into isolated staging, seal it and return a preview model. */
  stageBackupArchive(source: BackupByteSource, options?: { token?: string; limits?: Partial<BackupLimits> }): Promise<StagedBackupArchive>;
  /** Commit the staged DB in one transaction with a journal marker, install files idempotently, then clear marker. */
  restoreBackup(staged: StagedBackupArchive, options?: { now?: number }): Promise<RestoreBackupResult>;
  /** Call during app startup before exposing normal UI; completes or blocks a pending file install. */
  recoverPendingRestore(): Promise<'none' | 'recovered'>;
}

function fail(code: string, message: string): never {
  throw new StorageError(code, message);
}

function tableByName(name: BackupTableName) {
  return BACKUP_TABLES.find((table) => table.name === name)!;
}

/**
 * Read each cell using SQLite's own dynamic typeof(), with exact decimal CAST for INTEGER and hex()
 * for BLOB. Never trusts JS number coercion for 64-bit integers and never reads columns by DTO.
 */
async function readTypedRows(
  tx: SqlQueryExecutor,
  table: { name: string; columns: readonly string[] },
): Promise<BackupCell[][]> {
  const select = table.columns
    .map((column, index) => {
      const quoted = `"${column}"`;
      return `typeof(${quoted}) AS "t${index}", CASE typeof(${quoted}) `
        + `WHEN 'integer' THEN CAST(${quoted} AS TEXT) `
        + `WHEN 'blob' THEN hex(${quoted}) `
        + `ELSE ${quoted} END AS "v${index}"`;
    })
    .join(', ');
  const rows = await tx.all<Record<string, unknown>>(
    `SELECT ${select} FROM "${table.name}" ORDER BY "${table.columns[0]}"`,
  );
  return rows.map((row) => table.columns.map((_, index) => {
    const type = String(row[`t${index}`]);
    const value = row[`v${index}`];
    if (type === 'null') return null;
    if (type === 'text') {
      if (typeof value !== 'string') fail('BACKUP_INVALID_CELL', '读取数据库文本值失败');
      return value;
    }
    if (type === 'integer') {
      if (!isValidIntegerString(value)) fail('BACKUP_INVALID_CELL', '读取数据库整数失败');
      return ['int', value] as const;
    }
    if (type === 'real') {
      if (typeof value !== 'number' || !Number.isFinite(value)) fail('BACKUP_INVALID_CELL', '数据库包含非有限实数');
      return ['real', value] as const;
    }
    if (type === 'blob') {
      const hex = typeof value === 'string' ? value.toLowerCase() : value;
      if (!isValidBlobHex(hex)) fail('BACKUP_INVALID_CELL', '读取数据库二进制值失败');
      return ['blob', hex] as const;
    }
    fail('BACKUP_INVALID_CELL', '数据库包含未知存储类型');
  }));
}

/**
 * Capture all 14 fixed tables inside the caller's transaction. Unknown settings keys, unexpected
 * schema/index/migration shape and unsafe reader preferences fail instead of producing a partial backup.
 * Device-local ai-providers and the reserved restore marker are never included in the snapshot.
 */
export async function captureDatabaseSnapshot(tx: SqlQueryExecutor): Promise<BackupDatabaseSnapshot> {
  await validateLiveSchema(tx);
  const tables: BackupDatabaseSnapshot['tables'][number][] = [];
  for (const table of BACKUP_TABLES) {
    let rows = await readTypedRows(tx, table);
    if (table.name === 'settings') {
      const filtered: BackupCell[][] = [];
      for (const row of rows) {
        const key = cellString(row[0]);
        if (!key) fail('BACKUP_INVALID_SETTING', '设置项缺少键名');
        if (key === AI_SETTINGS_KEY || key === RESERVED_RESTORE_KEY) continue;
        if (key !== READER_PREFERENCES_KEY) fail('BACKUP_UNKNOWN_SETTING', '数据库包含未知设置项，无法安全备份');
        if (cellInteger(row[2]) === null) fail('BACKUP_INVALID_SETTING', '阅读偏好时间无效');
        const next = [...row];
        next[1] = normalizeReaderPreferencesJson(row[1]);
        filtered.push(next);
      }
      rows = filtered;
    }
    tables.push({ name: table.name, columns: table.columns, rows });
  }
  const snapshot: BackupDatabaseSnapshot = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    schemaFingerprint: BACKUP_SCHEMA_FINGERPRINT,
    tables,
  };
  validateDatabaseSnapshot(snapshot);
  computeManagedFiles(snapshot); // rejects deleting sources / invalid sizes / too many files
  return snapshot;
}

function validateListedFiles(list: unknown): Map<string, number> {
  if (!Array.isArray(list)) fail('BACKUP_FILE_LIST_FAILED', '无法枚举本机受管文件');
  const map = new Map<string, number>();
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') fail('BACKUP_FILE_LIST_FAILED', '本机文件清单无效');
    const { key, size } = entry as { key?: unknown; size?: unknown };
    if (typeof key !== 'string' || !key || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
      fail('BACKUP_FILE_LIST_FAILED', '本机文件清单无效');
    }
    if (map.has(key)) fail('BACKUP_FILE_LIST_FAILED', '本机文件清单包含重复标识');
    map.set(key, size);
  }
  return map;
}

/**
 * Export DB + managed files as one consistent transaction: schema and rows are read with tx, then
 * managed file chunks are read and streamed into the archive while the immediate transaction holds
 * the writer lock. Missing/mismatched files abort before any archive is sealed.
 */
export async function exportBackupToSink(params: BackupExportParams): Promise<BackupExportResult> {
  const { db, files, sink } = params;
  const limits = resolveBackupLimits(params.limits);
  const appVersion = params.appVersion ?? '0.0.0';
  if (typeof appVersion !== 'string' || !appVersion || appVersion.length > 128) {
    fail('BACKUP_INVALID_APP_VERSION', '应用版本无效');
  }
  const now = params.now ?? Date.now();
  if (!Number.isSafeInteger(now) || now < 0) fail('BACKUP_INVALID_TIME', '备份时间无效');
  const warnings = [...(params.warnings ?? [])];
  if (warnings.length > 50 || warnings.some((item) => typeof item !== 'string' || item.length > 500)) {
    fail('BACKUP_INVALID_WARNINGS', '备份警告无效');
  }
  return db.transaction(async (tx) => {
    const pendingRestore = await tx.get<{ key: string }>(
      'SELECT key FROM settings WHERE key = ?',
      [RESERVED_RESTORE_KEY],
    );
    if (pendingRestore) fail('BACKUP_RECOVERY_PENDING', '上次恢复尚未完成，无法导出备份');
    const snapshot = await captureDatabaseSnapshot(tx);
    const entries = computeManagedFiles(snapshot, limits);
    const listed = validateListedFiles(await files.listFiles());
    const readers: BackupArchiveFileReader[] = entries.map((entry) => {
      const listedSize = listed.get(entry.key);
      if (listedSize === undefined) fail('BACKUP_FILE_MISSING', `缺少受管文件：${entry.key}`);
      if (listedSize !== entry.size) fail('BACKUP_FILE_SIZE_MISMATCH', `受管文件大小与数据库记录不一致：${entry.key}`);
      return {
        key: entry.key,
        size: entry.size,
        read: async (offset: number, length: number): Promise<Uint8Array> => {
          const chunk = await files.readChunk(entry.key, offset, length);
          if (!(chunk instanceof Uint8Array)) fail('BACKUP_FILE_READ_FAILED', `读取受管文件失败：${entry.key}`);
          return chunk;
        },
      };
    });
    const rowCounts = Object.fromEntries(
      snapshot.tables.map((table) => [table.name, table.rows.length]),
    ) as Record<BackupTableName, number>;
    const manifest: BackupManifest = {
      format: 'zhiyu-backup',
      version: BACKUP_CONTAINER_VERSION,
      createdAt: now,
      appVersion,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      schemaFingerprint: BACKUP_SCHEMA_FINGERPRINT,
      scope: 'full',
      settingsPolicy: BACKUP_SETTINGS_POLICY,
      checksum: { algorithm: 'sha256', footerBytes: 32 },
      database: {
        encoding: 'zhiyu-db-json-v1',
        byteLength: 0,
        rowCounts,
      },
      files: entries,
      fileBytes: entries.reduce((sum, entry) => sum + entry.size, 0),
      warnings,
    };
    const databaseBytes = utf8Encode(JSON.stringify(snapshot));
    if (databaseBytes.length > limits.maxDatabaseBytes) fail('BACKUP_DATABASE_TOO_LARGE', '数据库快照超过大小上限');
    manifest.database.byteLength = databaseBytes.length;
    validateBackupManifest(manifest, limits);
    const written = await writeBackupArchive({ manifest, databaseBytes, files: readers, sink, limits });
    return { manifest, checksum: written.checksum, bytesWritten: written.bytesWritten };
  });
}

function cellToSqlValue(cell: BackupCell): SqlValue {
  if (cell === null || typeof cell === 'string') return cell;
  if (cell[0] === 'int') return cell[1];
  // Bind the shortest round-trip decimal and CAST in SQLite: binding some integer-valued JS
  // numbers directly can be clamped as INTEGER by the driver instead of remaining REAL.
  if (cell[0] === 'real') return String(cell[1]);
  return hexToBytes(cell[1]);
}

function cellPlaceholder(cell: BackupCell): string {
  // Integer affinity columns can turn large JS numbers into imprecise reals; CAST keeps exact int64.
  if (Array.isArray(cell) && cell[0] === 'int') return 'CAST(? AS INTEGER)';
  if (Array.isArray(cell) && cell[0] === 'real') return 'CAST(? AS REAL)';
  return '?';
}

async function insertTypedRow(
  tx: SqlQueryExecutor,
  table: { name: string; columns: readonly string[] },
  row: readonly BackupCell[],
): Promise<void> {
  const columns = table.columns.map((column) => `"${column}"`).join(', ');
  const placeholders = row.map(cellPlaceholder).join(', ');
  const params = row.map(cellToSqlValue);
  await tx.run(`INSERT INTO "${table.name}" (${columns}) VALUES (${placeholders})`, params);
}

function parseRestoreMarkerValue(raw: unknown): { token: string; createdAt: number } {
  if (typeof raw !== 'string') fail('BACKUP_RECOVERY_BLOCKED', '恢复标记损坏，无法继续文件恢复');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail('BACKUP_RECOVERY_BLOCKED', '恢复标记损坏，无法继续文件恢复');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('BACKUP_RECOVERY_BLOCKED', '恢复标记损坏，无法继续文件恢复');
  }
  const marker = parsed as Record<string, unknown>;
  if (
    marker.kind !== 'zhiyu-restore-marker'
    || typeof marker.token !== 'string'
    || !RESTORE_TOKEN_PATTERN.test(marker.token)
    || marker.schemaVersion !== BACKUP_SCHEMA_VERSION
    || marker.settingsPolicy !== BACKUP_SETTINGS_POLICY
    || typeof marker.createdAt !== 'number'
    || !Number.isFinite(marker.createdAt)
  ) {
    fail('BACKUP_RECOVERY_BLOCKED', '恢复标记损坏，无法继续文件恢复');
  }
  return { token: marker.token, createdAt: marker.createdAt };
}

function isSqliteConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  const cause = record.cause && typeof record.cause === 'object'
    ? record.cause as Record<string, unknown>
    : null;
  const text = [record.code, record.message, record.errstr, record.name, cause?.code, cause?.message]
    .filter((part): part is string => typeof part === 'string')
    .join(' ');
  return /constraint failed|constraint violation|SQLITE_CONSTRAINT(?:_[A-Z0-9_]+)?|UNIQUE constraint|NOT NULL constraint|CHECK constraint|FOREIGN KEY constraint|PRIMARY KEY constraint/i.test(text);
}

/**
 * Replace all 14 fixed tables in one transaction using parameterized DML only. No archive SQL/DDL
 * is executed. AI permission modes are downgraded to confirm, pending/undo message metadata is
 * neutralized, reader-preferences is normalized, local ai-providers is restored verbatim, and an
 * optional reserved journal marker is written atomically with the new rows. Any failure rolls back.
 */
export async function replaceDatabaseFromSnapshot(
  db: SqlDatabase,
  database: BackupDatabaseSnapshot,
  options: BackupRestoreOptions = {},
): Promise<void> {
  for (const key of options.preserveSettingsKeys ?? [AI_SETTINGS_KEY]) {
    if (key !== AI_SETTINGS_KEY) fail('BACKUP_INVALID_PRESERVE_KEY', '仅支持保留设备本地模型配置');
  }
  if (options.markerToken !== undefined && !RESTORE_TOKEN_PATTERN.test(options.markerToken)) {
    fail('BACKUP_INVALID_TOKEN', '恢复令牌格式无效');
  }
  const validated = validateDatabaseSnapshot(database);
  const sanitized = validateDatabaseSnapshot(prepareDatabaseForRestore(validated));
  const markerAt = options.now ?? Date.now();
  if (!Number.isSafeInteger(markerAt) || markerAt < 0) fail('BACKUP_INVALID_TIME', '恢复时间无效');
  const markerValue = options.markerToken
    ? JSON.stringify({
        kind: 'zhiyu-restore-marker',
        token: options.markerToken,
        createdAt: markerAt,
        schemaVersion: BACKUP_SCHEMA_VERSION,
        settingsPolicy: BACKUP_SETTINGS_POLICY,
      })
    : null;
  const settingsTable = tableByName('settings');

  try {
    await db.transaction(async (tx) => {
    await validateLiveSchema(tx);
    const existingMarker = await tx.get<{ key: string }>('SELECT key FROM settings WHERE key = ?', [RESERVED_RESTORE_KEY]);
    if (existingMarker) fail('BACKUP_RECOVERY_PENDING', '上次恢复尚未完成，请先完成文件恢复');

    const localSettingsRows = await readTypedRows(tx, settingsTable);
    const localAiRow = localSettingsRows.find((row) => cellString(row[0]) === AI_SETTINGS_KEY) ?? null;
    for (let i = BACKUP_TABLES.length - 1; i >= 0; i -= 1) {
      await tx.run(`DELETE FROM "${BACKUP_TABLES[i].name}"`);
    }

    for (const table of sanitized.tables) {
      for (const row of table.rows) await insertTypedRow(tx, table, row);
    }
    if (localAiRow) await insertTypedRow(tx, settingsTable, localAiRow);
    if (markerValue !== null) {
      await insertTypedRow(tx, settingsTable, [
        RESERVED_RESTORE_KEY,
        markerValue,
        ['int', String(markerAt)],
      ]);
    }

    for (const table of sanitized.tables) {
      const extra = table.name === 'settings'
        ? (localAiRow ? 1 : 0) + (markerValue !== null ? 1 : 0)
        : 0;
      const expected = table.rows.length + extra;
      const countRow = await tx.get<{ count: number | bigint }>(`SELECT COUNT(*) AS "count" FROM "${table.name}"`);
      if (!countRow || Number(countRow.count) !== expected) {
        fail('BACKUP_RESTORE_COUNT_MISMATCH', '恢复后的数据行数核对失败');
      }
    }
    // Compare the complete typed row (key/value_json/updated_at), so legal BLOB or malformed text
    // local settings are preserved exactly instead of being compared as untyped strings.
    const aiAfterRows = (await readTypedRows(tx, settingsTable))
      .filter((row) => cellString(row[0]) === AI_SETTINGS_KEY);
    if (localAiRow) {
      if (aiAfterRows.length !== 1 || JSON.stringify(aiAfterRows[0]) !== JSON.stringify(localAiRow)) {
        fail('BACKUP_RESTORE_AI_MISMATCH', '本机模型配置保留校验失败');
      }
    } else if (aiAfterRows.length !== 0) {
      fail('BACKUP_RESTORE_AI_MISMATCH', '本机模型配置保留校验失败');
    }
    const settingKeys = await tx.all<{ key: string }>('SELECT key FROM settings');
    const allowed = new Set<string>([READER_PREFERENCES_KEY, AI_SETTINGS_KEY, RESERVED_RESTORE_KEY]);
    if (settingKeys.some((row) => !allowed.has(String(row.key)))) {
      fail('BACKUP_RESTORE_SETTINGS_MISMATCH', '恢复后的设置项核对失败');
    }
    });
  } catch (error) {
    if (error instanceof StorageError) throw error;
    if (isSqliteConstraintError(error)) {
      fail('BACKUP_RESTORE_CONSTRAINT_FAILED', '恢复数据违反数据库约束，已回滚，原数据未改变');
    }
    throw error;
  }
}

export async function readPendingRestoreMarker(db: SqlQueryExecutor): Promise<{ token: string; createdAt: number } | null> {
  const row = await db.get<{ value_json: string }>(
    'SELECT value_json FROM settings WHERE key = ?',
    [RESERVED_RESTORE_KEY],
  );
  if (!row) return null;
  return parseRestoreMarkerValue(row.value_json);
}

export async function clearPendingRestoreMarker(db: SqlDatabase, token: string): Promise<void> {
  if (!RESTORE_TOKEN_PATTERN.test(token)) fail('BACKUP_INVALID_TOKEN', '恢复令牌格式无效');
  await db.transaction(async (tx) => {
    const row = await tx.get<{ value_json: string }>(
      'SELECT value_json FROM settings WHERE key = ?',
      [RESERVED_RESTORE_KEY],
    );
    if (!row) return;
    const marker = parseRestoreMarkerValue(row.value_json);
    if (marker.token !== token) fail('BACKUP_RECOVERY_BLOCKED', '恢复标记已被其他操作改变');
    await tx.run('DELETE FROM settings WHERE key = ?', [RESERVED_RESTORE_KEY]);
  });
}

/**
 * Startup recovery gate. With a marker present, installs/reinstalls the sealed staging files
 * idempotently, clears the marker only after success and discards staging. Missing staging or any
 * install failure throws BACKUP_RECOVERY_BLOCKED and leaves the marker for a safe retry.
 */
export async function recoverPendingRestore(
  db: SqlDatabase,
  files: BackupFileSystem,
): Promise<'none' | 'recovered'> {
  const marker = await readPendingRestoreMarker(db);
  if (!marker) return 'none';
  let staging: BackupStagingArea | null;
  try {
    staging = await files.openStaging(marker.token);
  } catch {
    fail('BACKUP_RECOVERY_BLOCKED', '无法打开恢复暂存区，应用保持恢复阻塞状态');
  }
  if (!staging) fail('BACKUP_RECOVERY_BLOCKED', '恢复暂存区缺失，应用保持恢复阻塞状态');
  try {
    await staging.installManagedFiles();
  } catch {
    fail('BACKUP_RECOVERY_BLOCKED', '恢复文件安装未完成，请重试');
  }
  try {
    await clearPendingRestoreMarker(db, marker.token);
  } catch (error) {
    if (error instanceof StorageError) throw error;
    fail('BACKUP_RECOVERY_BLOCKED', '恢复文件已安装，但恢复标记清理失败，请重试');
  }
  try {
    await staging.discard();
  } catch {
    // The live DB/files are consistent; leftover isolated staging can be cleaned on a later launch.
  }
  return 'recovered';
}

export function generateRestoreToken(): string {
  const cryptoObj = (globalThis as unknown as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof cryptoObj?.randomUUID === 'function') return cryptoObj.randomUUID();
  let token = 'restore_';
  while (token.length < 36) token += Math.random().toString(36).slice(2);
  return token.slice(0, 40);
}

export async function stageBackupArchive(
  files: BackupFileSystem,
  source: BackupByteSource,
  options: { token?: string; limits?: Partial<BackupLimits> } = {},
): Promise<StagedBackupArchive> {
  const token = options.token ?? generateRestoreToken();
  if (!RESTORE_TOKEN_PATTERN.test(token)) fail('BACKUP_INVALID_TOKEN', '恢复令牌格式无效');
  const staging = await files.createStaging(token);
  try {
    const result = await readBackupArchive(source, { sink: staging, limits: options.limits });
    return { ...result, token, staging };
  } catch (error) {
    try {
      await staging.discard();
    } catch {
      // Preserve the original validation/staging error.
    }
    throw error;
  }
}

/**
 * Finish a staged restore after user confirmation: one DB transaction commits new rows + marker,
 * then idempotent file install, then marker cleanup. Failure before commit leaves live untouched;
 * failure after commit keeps the marker so startup recovery can finish safely.
 */
export async function restoreStagedBackup(
  db: SqlDatabase,
  staged: StagedBackupArchive,
  options: { markerToken?: string; now?: number } = {},
): Promise<RestoreBackupResult> {
  const token = options.markerToken ?? staged.token;
  if (token !== staged.token) fail('BACKUP_INVALID_TOKEN', '恢复令牌与暂存区不一致');
  if (!RESTORE_TOKEN_PATTERN.test(token)) fail('BACKUP_INVALID_TOKEN', '恢复令牌格式无效');
  await replaceDatabaseFromSnapshot(db, staged.database, { markerToken: token, now: options.now });
  try {
    await staged.staging.installManagedFiles();
  } catch {
    fail('BACKUP_FILE_INSTALL_FAILED', '恢复数据已提交，但文件安装未完成；请重新启动应用继续恢复');
  }
  try {
    await clearPendingRestoreMarker(db, token);
  } catch (error) {
    if (error instanceof StorageError) throw error;
    fail('BACKUP_RECOVERY_BLOCKED', '恢复文件已安装，但清理恢复标记失败；请重新启动应用继续恢复');
  }
  try {
    await staged.staging.discard();
  } catch {
    // Live state is complete; isolated staging leftovers are harmless.
  }
  return { manifest: staged.manifest, checksum: staged.checksum, token };
}

export function createBackupService(
  db: SqlDatabase,
  files: BackupFileSystem,
  options: BackupServiceOptions = {},
): BackupService {
  const now = options.now ?? (() => Date.now());
  const appVersion = options.appVersion ?? '0.0.0';
  const generateToken = options.generateToken ?? generateRestoreToken;
  return {
    async exportBackup(sink, exportOptions = {}) {
      return exportBackupToSink({
        db,
        files,
        sink,
        appVersion: exportOptions.appVersion ?? appVersion,
        now: exportOptions.now ?? now(),
        warnings: exportOptions.warnings,
        limits: options.limits,
      });
    },
    async createBackup(sink, exportOptions = {}) {
      return exportBackupToSink({
        db,
        files,
        sink,
        appVersion: exportOptions.appVersion ?? appVersion,
        now: exportOptions.now ?? now(),
        warnings: exportOptions.warnings,
        limits: options.limits,
      });
    },
    async stageBackupArchive(source, stageOptions = {}) {
      return stageBackupArchive(files, source, {
        token: stageOptions.token ?? generateToken(),
        limits: stageOptions.limits ?? options.limits,
      });
    },
    async restoreBackup(staged, restoreOptions = {}) {
      return restoreStagedBackup(db, staged, { now: restoreOptions.now ?? now() });
    },
    recoverPendingRestore() {
      return recoverPendingRestore(db, files);
    },
  };
}
