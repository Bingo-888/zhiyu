// Versioned logical database snapshot contract for schema v5.
// Only fixed, compile-time table/column names are ever used as SQL identifiers.

import { AI_SETTINGS_KEY } from './ai-settings.js';
import { DEFAULT_MIGRATIONS } from './migrations.js';
import { StorageError } from './project.js';
import { normalizeReaderStore } from './reader-preferences.js';
import { sha256Hex, utf8Encode } from './backup-sha256.js';
import { validateStrictJson } from './backup-json.js';
import type { SqlQueryExecutor } from './types.js';

export const BACKUP_SCHEMA_VERSION = 5 as const;
export const BACKUP_SETTINGS_POLICY = 'device-local-ai-v1' as const;
export const READER_PREFERENCES_KEY = 'reader-preferences';
export const RESERVED_RESTORE_KEY = '__zhiyu_restore__';
export const BACKUP_DATABASE_ENCODING = 'zhiyu-db-json-v1' as const;
export const BACKUP_FORMAT = 'zhiyu-backup' as const;
export const BACKUP_CONTAINER_VERSION = 1 as const;
export const BACKUP_MAGIC = 'ZYBK' as const;

export const BACKUP_TABLES = [
  { name: 'projects', columns: ['id', 'title', 'permission_mode', 'created_at', 'updated_at', 'ai_undo_message_id'] },
  { name: 'chapters', columns: ['id', 'project_id', 'parent_id', 'title', 'sort_order', 'created_at', 'updated_at'] },
  {
    name: 'task_points',
    columns: [
      'id', 'project_id', 'chapter_id', 'title', 'task_type', 'source_id', 'material_json',
      'completed', 'completed_at', 'sort_order', 'created_at', 'updated_at',
    ],
  },
  {
    name: 'sources',
    columns: [
      'id', 'project_id', 'title', 'kind', 'filename', 'size_bytes', 'thumb_state', 'thumb_bytes',
      'position', 'percent', 'meta_json', 'created_at', 'updated_at', 'subtitles_json',
    ],
  },
  { name: 'decks', columns: ['id', 'project_id', 'task_point_id', 'title', 'created_at', 'updated_at'] },
  {
    name: 'cards',
    columns: [
      'id', 'project_id', 'deck_id', 'front', 'back', 'basis', 'suspended', 'due_at', 'reps',
      'lapses', 'state_json', 'logs_json', 'created_at', 'updated_at', 'anki_key', 'tags_json',
      'source_annotation_id',
    ],
  },
  {
    name: 'quizzes',
    columns: ['id', 'project_id', 'task_point_id', 'title', 'attempt_count', 'created_at', 'updated_at'],
  },
  {
    name: 'quiz_questions',
    columns: [
      'id', 'project_id', 'quiz_id', 'sort_order', 'question_type', 'prompt', 'options_json',
      'answer_json', 'explanation', 'created_at', 'updated_at',
    ],
  },
  {
    name: 'quiz_submissions',
    columns: ['id', 'project_id', 'quiz_id', 'submitted_at', 'score', 'total_questions', 'answers_json'],
  },
  { name: 'conversations', columns: ['id', 'project_id', 'title', 'created_at', 'updated_at'] },
  {
    name: 'messages',
    columns: ['id', 'project_id', 'conversation_id', 'seq', 'role', 'content', 'meta_json', 'created_at'],
  },
  {
    name: 'annotations',
    columns: ['id', 'project_id', 'source_id', 'kind', 'locator', 'quote', 'note', 'color', 'created_at', 'updated_at'],
  },
  { name: 'settings', columns: ['key', 'value_json', 'updated_at'] },
  { name: 'schema_migrations', columns: ['version', 'name', 'applied_at'] },
] as const;

export type BackupTableName = (typeof BACKUP_TABLES)[number]['name'];
export const BACKUP_TABLE_NAMES: readonly BackupTableName[] = BACKUP_TABLES.map((table) => table.name);

export const BACKUP_EXPLICIT_INDEXES = [
  { name: 'idx_chapters_project_id', table: 'chapters', unique: false, columns: ['project_id'] },
  { name: 'idx_task_points_project_id', table: 'task_points', unique: false, columns: ['project_id'] },
  { name: 'idx_task_points_chapter_id', table: 'task_points', unique: false, columns: ['chapter_id'] },
  { name: 'idx_sources_project_id', table: 'sources', unique: false, columns: ['project_id'] },
  { name: 'idx_decks_project_id', table: 'decks', unique: false, columns: ['project_id'] },
  { name: 'idx_decks_task_point_id', table: 'decks', unique: false, columns: ['task_point_id'] },
  { name: 'idx_cards_project_id', table: 'cards', unique: false, columns: ['project_id'] },
  { name: 'idx_cards_deck_id', table: 'cards', unique: false, columns: ['deck_id'] },
  { name: 'idx_quizzes_project_id', table: 'quizzes', unique: false, columns: ['project_id'] },
  { name: 'idx_quizzes_task_point_id', table: 'quizzes', unique: false, columns: ['task_point_id'] },
  { name: 'idx_quiz_questions_project_id', table: 'quiz_questions', unique: false, columns: ['project_id'] },
  { name: 'idx_quiz_questions_quiz_id', table: 'quiz_questions', unique: false, columns: ['quiz_id'] },
  { name: 'idx_quiz_submissions_project_id', table: 'quiz_submissions', unique: false, columns: ['project_id'] },
  { name: 'idx_quiz_submissions_quiz_id', table: 'quiz_submissions', unique: false, columns: ['quiz_id'] },
  { name: 'idx_conversations_project_id', table: 'conversations', unique: false, columns: ['project_id'] },
  { name: 'idx_messages_project_id', table: 'messages', unique: false, columns: ['project_id'] },
  { name: 'idx_messages_conversation_id', table: 'messages', unique: false, columns: ['conversation_id'] },
  { name: 'idx_annotations_project_id', table: 'annotations', unique: false, columns: ['project_id'] },
  { name: 'idx_annotations_source_id', table: 'annotations', unique: false, columns: ['source_id'] },
  {
    name: 'idx_cards_source_annotation',
    table: 'cards',
    unique: true,
    columns: ['project_id', 'source_annotation_id'],
  },
] as const;

const FINGERPRINT_DESCRIPTION = JSON.stringify({
  schemaVersion: BACKUP_SCHEMA_VERSION,
  tables: BACKUP_TABLES.map((table) => ({ name: table.name, columns: table.columns })),
  indexes: [...BACKUP_EXPLICIT_INDEXES]
    .map((index) => ({ name: index.name, table: index.table, unique: index.unique, columns: index.columns }))
    .sort((a, b) => a.name.localeCompare(b.name)),
});

/** SHA-256 of the frozen v5 table/column/index contract (not of live row data). */
export const BACKUP_SCHEMA_FINGERPRINT = sha256Hex(utf8Encode(FINGERPRINT_DESCRIPTION));

export interface BackupLimits {
  maxManifestBytes: number;
  maxDatabaseBytes: number;
  maxFileBytes: number;
  maxFiles: number;
  maxArchiveBytes: number;
  chunkBytes: number;
}

export const DEFAULT_BACKUP_LIMITS: Readonly<BackupLimits> = Object.freeze({
  maxManifestBytes: 4 * 1024 * 1024,
  maxDatabaseBytes: 64 * 1024 * 1024,
  maxFileBytes: 1024 * 1024 * 1024,
  maxFiles: 10_000,
  maxArchiveBytes: 1024 * 1024 * 1024,
  chunkBytes: 1024 * 1024,
});

export function resolveBackupLimits(overrides?: Partial<BackupLimits>): BackupLimits {
  const limits = { ...DEFAULT_BACKUP_LIMITS, ...(overrides ?? {}) };
  for (const key of Object.keys(limits) as (keyof BackupLimits)[]) {
    const value = limits[key];
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new StorageError('BACKUP_INVALID_LIMIT', '备份限额配置无效');
    }
  }
  return limits;
}

export type BackupFileKind = 'source' | 'cover';
export interface BackupFileEntry {
  key: string;
  size: number;
  kind: BackupFileKind;
}

/** null | text | tagged integer (decimal string) | tagged real (finite number) | tagged blob (hex). */
export type BackupCell = null | string | readonly ['int', string] | readonly ['real', number] | readonly ['blob', string];

export interface BackupTableSnapshot {
  name: BackupTableName;
  columns: readonly string[];
  rows: readonly (readonly BackupCell[])[];
}

export interface BackupDatabaseSnapshot {
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  schemaFingerprint: string;
  tables: readonly BackupTableSnapshot[];
}

export const BACKUP_FILE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const RESTORE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const INTEGER_PATTERN = /^-?(0|[1-9][0-9]*)$/;
const BLOB_PATTERN = /^(?:[0-9a-f]{2})*$/;
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const REAL_AFFINITY_COLUMNS = new Set(['sources.percent']);
const INTEGER_AFFINITY_COLUMNS = new Set([
  'projects.created_at', 'projects.updated_at',
  'chapters.sort_order', 'chapters.created_at', 'chapters.updated_at',
  'task_points.completed', 'task_points.completed_at', 'task_points.sort_order', 'task_points.created_at', 'task_points.updated_at',
  'sources.size_bytes', 'sources.thumb_bytes', 'sources.created_at', 'sources.updated_at',
  'decks.created_at', 'decks.updated_at',
  'cards.suspended', 'cards.due_at', 'cards.reps', 'cards.lapses', 'cards.created_at', 'cards.updated_at',
  'quizzes.attempt_count', 'quizzes.created_at', 'quizzes.updated_at',
  'quiz_questions.sort_order', 'quiz_questions.created_at', 'quiz_questions.updated_at',
  'quiz_submissions.submitted_at', 'quiz_submissions.score', 'quiz_submissions.total_questions',
  'conversations.created_at', 'conversations.updated_at',
  'messages.seq', 'messages.created_at',
  'annotations.created_at', 'annotations.updated_at',
  'settings.updated_at',
  'schema_migrations.version', 'schema_migrations.applied_at',
]);

function fail(code: string, message: string): never {
  throw new StorageError(code, message);
}

export function isValidIntegerString(value: unknown): value is string {
  if (typeof value !== 'string' || !INTEGER_PATTERN.test(value)) return false;
  const negative = value.startsWith('-');
  const magnitude = negative ? value.slice(1) : value;
  const limit = negative ? '9223372036854775808' : '9223372036854775807';
  if (magnitude.length !== limit.length) return magnitude.length < limit.length;
  return magnitude <= limit;
}

export function isValidBlobHex(value: unknown): value is string {
  return typeof value === 'string' && BLOB_PATTERN.test(value);
}

export function isValidBackupCell(cell: unknown): cell is BackupCell {
  if (cell === null || typeof cell === 'string') return true;
  if (!Array.isArray(cell) || cell.length !== 2) return false;
  if (cell[0] === 'int') return isValidIntegerString(cell[1]);
  if (cell[0] === 'real') return typeof cell[1] === 'number' && Number.isFinite(cell[1]);
  if (cell[0] === 'blob') return isValidBlobHex(cell[1]);
  return false;
}

/**
 * SQLite column affinity silently converts incompatible storage classes on INSERT (for example an
 * integer placed in a TEXT-affinity column becomes TEXT). Those cells cannot round-trip exactly via
 * parameterized DML, so reject them instead of silently changing the restored value. BLOB and NULL
 * are affinity-neutral and accepted everywhere; TEXT-affinity columns accept TEXT/BLOB/NULL.
 */
export function isCellRepresentableInColumn(table: string, column: string, cell: BackupCell): boolean {
  if (cell === null) return true;
  if (Array.isArray(cell) && cell[0] === 'blob') return true;
  const key = `${table}.${column}`;
  if (REAL_AFFINITY_COLUMNS.has(key)) return Array.isArray(cell) && cell[0] === 'real';
  if (INTEGER_AFFINITY_COLUMNS.has(key)) {
    if (Array.isArray(cell) && cell[0] === 'int') return true;
    if (!Array.isArray(cell) || cell[0] !== 'real') return false;
    const value = cell[1];
    // SQLite INTEGER affinity converts integer-valued REALs strictly inside (-2^63, +2^63) to
    // INTEGER. Exact endpoints ±2^63 and values outside the range stay REAL (verified via SQL REAL
    // literals on real Turso; note binding a JS number directly may instead hit driver integer clamp).
    const convertsToInteger = Number.isInteger(value)
      && value > -9223372036854775808
      && value < 9223372036854775808;
    return !convertsToInteger;
  }
  return typeof cell === 'string';
}

export function cellString(cell: BackupCell | undefined): string | null {
  return typeof cell === 'string' ? cell : null;
}

export function cellInteger(cell: BackupCell | undefined): string | null {
  return Array.isArray(cell) && cell[0] === 'int' ? (cell[1] as string) : null;
}

export function cellIntegerAsNumber(cell: BackupCell | undefined): number | null {
  const raw = cellInteger(cell);
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

export function cellBlobHex(cell: BackupCell | undefined): string | null {
  return Array.isArray(cell) && cell[0] === 'blob' ? (cell[1] as string) : null;
}

export function cellReal(cell: BackupCell | undefined): number | null {
  return Array.isArray(cell) && cell[0] === 'real' ? (cell[1] as number) : null;
}

function normalizeBoundUtf8(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value[i] + value[i + 1];
        i += 1;
      } else {
        out += '\ufffd';
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out += '\ufffd';
    } else {
      out += value[i];
    }
  }
  return out;
}

function cellIdentity(cell: BackupCell): string {
  if (cell === null) return 'null';
  // The driver encodes bound TEXT as UTF-8, replacing lone UTF-16 surrogates with U+FFFD.
  // Compare unique keys using that persisted form so precheck matches the real UNIQUE index.
  if (typeof cell === 'string') return JSON.stringify(['text', normalizeBoundUtf8(cell)]);
  return JSON.stringify([cell[0], cell[1]]);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Rejects own dangerous keys at every nesting level; bounded depth prevents parser abuse. */
export function assertNoDangerousKeys(value: unknown, maxDepth = 32): void {
  const stack: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  while (stack.length) {
    const current = stack.pop()!;
    if (current.depth > maxDepth) fail('BACKUP_UNSAFE_JSON', '备份 JSON 嵌套层级过深');
    const item = current.value;
    if (Array.isArray(item)) {
      for (const child of item) stack.push({ value: child, depth: current.depth + 1 });
    } else if (isPlainObject(item)) {
      for (const key of Object.keys(item)) {
        if (DANGEROUS_KEYS.has(key)) fail('BACKUP_UNSAFE_JSON', '备份包含不安全的 JSON 键');
        stack.push({ value: item[key], depth: current.depth + 1 });
      }
    }
  }
}

function sanitizeJsonValue(value: unknown, depth: number): unknown {
  if (depth > 32) fail('BACKUP_UNSAFE_JSON', '备份 JSON 嵌套层级过深');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map((item) => sanitizeJsonValue(item, depth + 1));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if (DANGEROUS_KEYS.has(key)) continue;
      out[key] = sanitizeJsonValue(value[key], depth + 1);
    }
    return out;
  }
  return null;
}

/** Parse, reject prototype-pollution keys, then rebuild canonical reader-preferences JSON. */
export function normalizeReaderPreferencesJson(raw: unknown): string {
  if (typeof raw !== 'string') fail('BACKUP_INVALID_READER_PREFERENCES', '阅读偏好不是有效文本');
  if (!validateStrictJson(raw)) fail('BACKUP_INVALID_READER_PREFERENCES', '阅读偏好不是有效 JSON');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail('BACKUP_INVALID_READER_PREFERENCES', '阅读偏好不是有效 JSON');
  }
  if (!isPlainObject(parsed)) fail('BACKUP_INVALID_READER_PREFERENCES', '阅读偏好结构无效');
  assertNoDangerousKeys(parsed);
  for (const field of ['global', 'pdf', 'ui'] as const) {
    if (parsed[field] !== undefined && !isPlainObject(parsed[field])) {
      fail('BACKUP_INVALID_READER_PREFERENCES', '阅读偏好结构无效');
    }
  }
  for (const field of ['perResource', 'perResourcePdf'] as const) {
    const map = parsed[field];
    if (map === undefined) continue;
    if (!isPlainObject(map)) fail('BACKUP_INVALID_READER_PREFERENCES', '阅读偏好结构无效');
    for (const key of Object.keys(map)) {
      if (!key || !isPlainObject(map[key])) {
        fail('BACKUP_INVALID_READER_PREFERENCES', '阅读偏好结构无效');
      }
    }
  }
  const normalized = normalizeReaderStore(parsed);
  assertNoDangerousKeys(normalized);
  return JSON.stringify(normalized);
}

/**
 * Restored AI messages are inert history: pending approvals, undo steps and review state are removed,
 * pending messages become failed, and all project undo pointers are cleared separately.
 */
export function sanitizeAiMessageMeta(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') fail('BACKUP_INVALID_MESSAGE_META', '消息元数据无效');
  if (!raw) return null;
  if (!validateStrictJson(raw)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  assertNoDangerousKeys(parsed);
  const hadPending = parsed.status === 'pending' || Object.prototype.hasOwnProperty.call(parsed, 'pending');
  const rawStatus = parsed.status;
  const status = hadPending ? 'failed' : rawStatus === 'failed' ? 'failed' : 'done';
  const safe = sanitizeJsonValue(parsed, 0) as Record<string, unknown>;
  const operations = Array.isArray(safe.operations) ? safe.operations : [];
  const results = Array.isArray(safe.results) ? safe.results : [];
  const sourceIds = Array.isArray(safe.sourceIds)
    ? safe.sourceIds.filter((id): id is string => typeof id === 'string')
    : [];
  const error = typeof safe.error === 'string' && safe.error.trim()
    ? safe.error
    : hadPending ? '已从备份恢复，待确认操作未执行' : null;
  return JSON.stringify({ status, operations, results, sourceIds, error });
}

export function validateSchemaMigrationsRows(rows: readonly (readonly BackupCell[])[]): void {
  if (rows.length !== DEFAULT_MIGRATIONS.length) fail('BACKUP_INVALID_MIGRATIONS', '备份迁移记录与当前版本不一致');
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const version = cellIntegerAsNumber(row[0]);
    const name = cellString(row[1]);
    const appliedAt = cellInteger(row[2]);
    if (version !== i + 1 || name !== DEFAULT_MIGRATIONS[i].name || appliedAt === null) {
      fail('BACKUP_INVALID_MIGRATIONS', '备份迁移记录与当前版本不一致');
    }
  }
}

function validateSnapshotShape(input: unknown): BackupDatabaseSnapshot {
  if (!isPlainObject(input)) fail('BACKUP_INVALID_DATABASE', '备份数据库结构无效');
  if (input.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    fail('BACKUP_UNSUPPORTED_SCHEMA', '备份来自其他数据库版本，当前版本无法恢复');
  }
  if (input.schemaFingerprint !== BACKUP_SCHEMA_FINGERPRINT) {
    fail('BACKUP_SCHEMA_MISMATCH', '备份数据库结构与当前版本不一致');
  }
  if (!Array.isArray(input.tables) || input.tables.length !== BACKUP_TABLES.length) {
    fail('BACKUP_INVALID_DATABASE', '备份数据表数量无效');
  }
  for (let i = 0; i < BACKUP_TABLES.length; i += 1) {
    const expected = BACKUP_TABLES[i];
    const table = input.tables[i];
    if (!isPlainObject(table) || table.name !== expected.name) {
      fail('BACKUP_INVALID_DATABASE', '备份数据表不符合当前版本');
    }
    if (!Array.isArray(table.columns) || table.columns.length !== expected.columns.length) {
      fail('BACKUP_INVALID_DATABASE', '备份数据列不符合当前版本');
    }
    for (let c = 0; c < expected.columns.length; c += 1) {
      if (table.columns[c] !== expected.columns[c]) fail('BACKUP_INVALID_DATABASE', '备份数据列不符合当前版本');
    }
    if (!Array.isArray(table.rows)) fail('BACKUP_INVALID_DATABASE', '备份数据行无效');
    const primaryKeys = new Set<string>();
    for (const row of table.rows) {
      if (!Array.isArray(row) || row.length !== expected.columns.length) {
        fail('BACKUP_INVALID_DATABASE', '备份数据行列数无效');
      }
      for (let c = 0; c < row.length; c += 1) {
        const cell = row[c];
        if (!isValidBackupCell(cell)) fail('BACKUP_INVALID_CELL', '备份单元格类型或编码无效');
        if (!isCellRepresentableInColumn(expected.name, expected.columns[c], cell)) {
          fail('BACKUP_CELL_AFFINITY_MISMATCH', '备份单元格存储类型与列亲和性不兼容');
        }
      }
      const key = JSON.stringify(row[0]);
      if (row[0] === null || primaryKeys.has(key)) fail('BACKUP_INVALID_PRIMARY_KEY', '备份数据主键无效或重复');
      primaryKeys.add(key);
    }
  }
  return input as unknown as BackupDatabaseSnapshot;
}

function tableRows(snapshot: BackupDatabaseSnapshot, name: BackupTableName): readonly (readonly BackupCell[])[] {
  return snapshot.tables.find((table) => table.name === name)!.rows;
}

function rowObject(table: BackupTableSnapshot, row: readonly BackupCell[]): Record<string, BackupCell> {
  const out: Record<string, BackupCell> = {};
  for (let i = 0; i < table.columns.length; i += 1) out[table.columns[i]] = row[i];
  return out;
}

function validateDomainRows(snapshot: BackupDatabaseSnapshot): void {
  const projects = snapshot.tables.find((table) => table.name === 'projects')!;
  const projectIds = new Set<string>();
  for (const raw of projects.rows) {
    const row = rowObject(projects, raw);
    const id = cellString(row.id);
    const title = cellString(row.title);
    const mode = cellString(row.permission_mode);
    if (!id || !title || (mode !== 'confirm' && mode !== 'review' && mode !== 'trust')) {
      fail('BACKUP_INVALID_PROJECT', '备份项目行无效');
    }
    projectIds.add(id);
  }

  const sources = snapshot.tables.find((table) => table.name === 'sources')!;
  for (const raw of sources.rows) {
    const row = rowObject(sources, raw);
    const id = cellString(row.id);
    const projectId = cellString(row.project_id);
    const size = cellInteger(row.size_bytes);
    const thumbBytes = cellInteger(row.thumb_bytes);
    const thumbState = row.thumb_state === null ? null : cellString(row.thumb_state);
    if (!id || !projectId || size === null || thumbBytes === null || (row.thumb_state !== null && thumbState === null)) {
      fail('BACKUP_INVALID_SOURCE', '备份资料行无效');
    }
    if (!/^-?[0-9]+$/.test(size) || !/^-?[0-9]+$/.test(thumbBytes)) fail('BACKUP_INVALID_SOURCE', '备份资料大小无效');
    if (projectIds.has(projectId)) {
      if (!BACKUP_FILE_KEY_PATTERN.test(id)) fail('BACKUP_INVALID_FILE_KEY', '备份资料文件标识无效');
      if (thumbState === 'deleting') fail('BACKUP_SOURCE_DELETING', '备份包含正在移除的资料');
      const sourceSize = cellIntegerAsNumber(row.size_bytes);
      const thumbSize = cellIntegerAsNumber(row.thumb_bytes);
      if (sourceSize === null || thumbSize === null || sourceSize < 0 || thumbSize < 0) {
        fail('BACKUP_INVALID_SOURCE_SIZE', '备份资料大小无效');
      }
      if (sourceSize === 0) fail('BACKUP_EMPTY_MANAGED_FILE', '受管资料原件大小必须大于 0');
      if (thumbState === 'ready' && thumbSize === 0) {
        fail('BACKUP_EMPTY_MANAGED_FILE', '就绪封面大小必须大于 0');
      }
    }
  }

  const messages = snapshot.tables.find((table) => table.name === 'messages')!;
  for (const raw of messages.rows) {
    const row = rowObject(messages, raw);
    const role = cellString(row.role);
    if (role !== 'user' && role !== 'assistant') fail('BACKUP_INVALID_MESSAGE', '备份消息角色无效');
    if (row.meta_json !== null && typeof row.meta_json !== 'string') {
      fail('BACKUP_INVALID_MESSAGE_META', '消息元数据无效');
    }
    if (typeof row.meta_json === 'string' && row.meta_json) {
      // Strict JSON / dangerous-key validation happens before staging, not only at restore.
      sanitizeAiMessageMeta(row.meta_json);
    }
  }

  // SQLite's UNIQUE(project_id, source_annotation_id) ignores rows with either side NULL, but
  // compares every non-NULL value by storage class/value (BLOB must not be coerced to text).
  const cards = snapshot.tables.find((table) => table.name === 'cards')!;
  const annotationLinks = new Set<string>();
  for (const raw of cards.rows) {
    const row = rowObject(cards, raw);
    const projectId = row.project_id;
    const annotationId = row.source_annotation_id;
    if (projectId === null || projectId === undefined || annotationId === null || annotationId === undefined) continue;
    const key = `${cellIdentity(projectId)}\u0000${cellIdentity(annotationId)}`;
    if (annotationLinks.has(key)) {
      fail('BACKUP_DUPLICATE_ANNOTATION_LINK', '备份卡片包含重复的摘录关联');
    }
    annotationLinks.add(key);
  }

  const settings = snapshot.tables.find((table) => table.name === 'settings')!;
  const seenKeys = new Set<string>();
  for (const raw of settings.rows) {
    const row = rowObject(settings, raw);
    const key = cellString(row.key);
    const value = cellString(row.value_json);
    if (!key || value === null || cellInteger(row.updated_at) === null) fail('BACKUP_INVALID_SETTING', '备份设置行无效');
    if (key === AI_SETTINGS_KEY || key === RESERVED_RESTORE_KEY) {
      fail('BACKUP_FORBIDDEN_SETTING', '备份不得包含设备本地模型配置或恢复标记');
    }
    if (key !== READER_PREFERENCES_KEY) fail('BACKUP_UNKNOWN_SETTING', '备份包含未知设置项');
    if (seenKeys.has(key)) fail('BACKUP_INVALID_SETTING', '备份设置项重复');
    seenKeys.add(key);
    normalizeReaderPreferencesJson(value);
  }

  validateSchemaMigrationsRows(tableRows(snapshot, 'schema_migrations'));
}

/** Validate full logical snapshot structure, types, settings policy and fixed migration rows. */
export function validateDatabaseSnapshot(input: unknown): BackupDatabaseSnapshot {
  const snapshot = validateSnapshotShape(input);
  validateDomainRows(snapshot);
  return snapshot;
}

/** Managed files are only live-project sources (not deleting) and ready non-empty covers. */
export function computeManagedFiles(
  snapshot: BackupDatabaseSnapshot,
  limits: BackupLimits = resolveBackupLimits(),
): BackupFileEntry[] {
  const projects = snapshot.tables.find((table) => table.name === 'projects')!;
  const projectIds = new Set<string>();
  for (const row of projects.rows) {
    const id = cellString(row[0]);
    if (id) projectIds.add(id);
  }
  const sourcesTable = snapshot.tables.find((table) => table.name === 'sources')!;
  const files: BackupFileEntry[] = [];
  for (const raw of sourcesTable.rows) {
    const row = rowObject(sourcesTable, raw);
    const id = cellString(row.id);
    const projectId = cellString(row.project_id);
    if (!id || !projectId || !projectIds.has(projectId)) continue; // orphan rows stay in DB, never in file ledger
    if (!BACKUP_FILE_KEY_PATTERN.test(id)) fail('BACKUP_INVALID_FILE_KEY', '备份资料文件标识无效');
    const thumbState = row.thumb_state === null ? null : cellString(row.thumb_state);
    if (thumbState === 'deleting') fail('BACKUP_SOURCE_DELETING', '备份包含正在移除的资料');
    const sourceSize = cellIntegerAsNumber(row.size_bytes);
    const thumbSize = cellIntegerAsNumber(row.thumb_bytes);
    if (sourceSize === null || sourceSize < 0 || thumbSize === null || thumbSize < 0) {
      fail('BACKUP_INVALID_SOURCE_SIZE', '备份资料大小无效');
    }
    if (sourceSize === 0) fail('BACKUP_EMPTY_MANAGED_FILE', '受管资料原件大小必须大于 0');
    if (thumbState === 'ready' && thumbSize === 0) {
      fail('BACKUP_EMPTY_MANAGED_FILE', '就绪封面大小必须大于 0');
    }
    if (sourceSize > limits.maxFileBytes || thumbSize > limits.maxFileBytes) {
      fail('BACKUP_FILE_TOO_LARGE', '备份文件超过单文件大小上限');
    }
    files.push({ key: id, size: sourceSize, kind: 'source' });
    if (thumbState === 'ready' && thumbSize > 0) {
      files.push({ key: `thumb:${id}`, size: thumbSize, kind: 'cover' });
    }
    if (files.length > limits.maxFiles) fail('BACKUP_TOO_MANY_FILES', '备份文件数量超过上限');
  }
  return files;
}

/** Validate that manifest file entries exactly match the DB-derived managed-file ledger. */
export function assertFileLedgerMatches(
  snapshot: BackupDatabaseSnapshot,
  files: readonly BackupFileEntry[],
  limits: BackupLimits = resolveBackupLimits(),
): void {
  const expected = computeManagedFiles(snapshot, limits);
  if (expected.length !== files.length) fail('BACKUP_FILE_LEDGER_MISMATCH', '备份文件清单与数据库记录不一致');
  for (let i = 0; i < expected.length; i += 1) {
    const a = expected[i];
    const b = files[i];
    if (a.key !== b.key || a.size !== b.size || a.kind !== b.kind) {
      fail('BACKUP_FILE_LEDGER_MISMATCH', '备份文件清单与数据库记录不一致');
    }
  }
}

/** Structural manifest validation shared by the container writer and reader. */
export function validateBackupManifestShape(input: unknown, limits: BackupLimits): {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_CONTAINER_VERSION;
  createdAt: number;
  appVersion: string;
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  schemaFingerprint: string;
  scope: 'full';
  settingsPolicy: typeof BACKUP_SETTINGS_POLICY;
  checksum: { algorithm: 'sha256'; footerBytes: 32 };
  database: {
    encoding: typeof BACKUP_DATABASE_ENCODING;
    byteLength: number;
    rowCounts: Record<BackupTableName, number>;
  };
  files: BackupFileEntry[];
  fileBytes: number;
  warnings: string[];
} {
  if (!isPlainObject(input)) fail('BACKUP_INVALID_MANIFEST', '备份清单无效');
  const expectedKeys = [
    'format', 'version', 'createdAt', 'appVersion', 'schemaVersion', 'schemaFingerprint',
    'scope', 'settingsPolicy', 'checksum', 'database', 'files', 'fileBytes', 'warnings',
  ];
  if (
    Object.keys(input).length !== expectedKeys.length
    || expectedKeys.some((key) => !Object.prototype.hasOwnProperty.call(input, key))
  ) {
    fail('BACKUP_INVALID_MANIFEST', '备份清单字段不完整或包含未知字段');
  }
  if (input.format !== BACKUP_FORMAT) fail('BACKUP_INVALID_MANIFEST', '备份格式标识无效');
  if (input.version !== BACKUP_CONTAINER_VERSION) fail('BACKUP_UNSUPPORTED_VERSION', '备份格式版本不受支持');
  if (!Number.isSafeInteger(input.createdAt) || (input.createdAt as number) < 0) {
    fail('BACKUP_INVALID_MANIFEST', '备份创建时间无效');
  }
  if (typeof input.appVersion !== 'string' || !input.appVersion || input.appVersion.length > 128) {
    fail('BACKUP_INVALID_MANIFEST', '备份应用版本无效');
  }
  if (input.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    fail('BACKUP_UNSUPPORTED_SCHEMA', '备份来自其他数据库版本，当前版本无法恢复');
  }
  if (typeof input.schemaFingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(input.schemaFingerprint)) {
    fail('BACKUP_INVALID_MANIFEST', '备份结构指纹无效');
  }
  if (input.scope !== 'full') fail('BACKUP_INVALID_MANIFEST', '仅支持整库备份');
  if (input.settingsPolicy !== BACKUP_SETTINGS_POLICY) fail('BACKUP_INVALID_MANIFEST', '备份凭据策略不受支持');
  if (!isPlainObject(input.checksum) || Object.keys(input.checksum).length !== 2
    || input.checksum.algorithm !== 'sha256' || input.checksum.footerBytes !== 32) {
    fail('BACKUP_INVALID_MANIFEST', '备份校验声明无效');
  }
  if (!isPlainObject(input.database) || Object.keys(input.database).length !== 3
    || input.database.encoding !== BACKUP_DATABASE_ENCODING) {
    fail('BACKUP_INVALID_MANIFEST', '备份数据库声明无效');
  }
  const dbLength = input.database.byteLength;
  if (!Number.isSafeInteger(dbLength) || (dbLength as number) < 2 || (dbLength as number) > limits.maxDatabaseBytes) {
    fail('BACKUP_INVALID_MANIFEST', '备份数据库长度无效或超过上限');
  }
  const rowCounts = input.database.rowCounts;
  if (!isPlainObject(rowCounts) || Object.keys(rowCounts).length !== BACKUP_TABLE_NAMES.length) {
    fail('BACKUP_INVALID_MANIFEST', '备份行数清单无效');
  }
  const normalizedCounts: Record<string, number> = {};
  for (const name of BACKUP_TABLE_NAMES) {
    const count = rowCounts[name];
    if (!Number.isSafeInteger(count) || (count as number) < 0) fail('BACKUP_INVALID_MANIFEST', '备份行数清单无效');
    normalizedCounts[name] = count as number;
  }
  if (!Array.isArray(input.files) || input.files.length > limits.maxFiles) {
    fail('BACKUP_TOO_MANY_FILES', '备份文件数量超过上限');
  }
  const files: BackupFileEntry[] = [];
  const seen = new Set<string>();
  let fileBytes = 0;
  for (const raw of input.files) {
    if (!isPlainObject(raw) || Object.keys(raw).length !== 3) fail('BACKUP_INVALID_MANIFEST', '备份文件条目无效');
    const { key, size, kind } = raw;
    if (kind !== 'source' && kind !== 'cover') fail('BACKUP_INVALID_FILE_KIND', '备份文件类型无效');
    if (typeof key !== 'string' || !key) fail('BACKUP_INVALID_FILE_KEY', '备份文件标识无效');
    if (kind === 'source') {
      if (!BACKUP_FILE_KEY_PATTERN.test(key)) fail('BACKUP_INVALID_FILE_KEY', '备份文件标识无效');
    } else {
      if (!key.startsWith('thumb:') || !BACKUP_FILE_KEY_PATTERN.test(key.slice(6))) {
        fail('BACKUP_INVALID_FILE_KEY', '备份封面标识无效');
      }
    }
    if (seen.has(key)) fail('BACKUP_DUPLICATE_FILE_KEY', '备份文件标识重复');
    seen.add(key);
    if (!Number.isSafeInteger(size) || (size as number) < 0) fail('BACKUP_INVALID_MANIFEST', '备份文件大小无效');
    if (size === 0) fail('BACKUP_EMPTY_MANAGED_FILE', '受管文件大小必须大于 0');
    if ((size as number) > limits.maxFileBytes) fail('BACKUP_FILE_TOO_LARGE', '备份文件超过单文件大小上限');
    const nextTotal = fileBytes + (size as number);
    if (!Number.isSafeInteger(nextTotal) || nextTotal > limits.maxArchiveBytes) {
      fail('BACKUP_TOO_LARGE', '备份文件总大小超过上限');
    }
    fileBytes = nextTotal;
    files.push({ key, size: size as number, kind: kind as BackupFileKind });
  }
  if (input.fileBytes !== fileBytes) fail('BACKUP_INVALID_MANIFEST', '备份文件总大小与清单不一致');
  if (!Array.isArray(input.warnings) || input.warnings.length > 50
    || input.warnings.some((item) => typeof item !== 'string' || item.length > 500)) {
    fail('BACKUP_INVALID_MANIFEST', '备份警告字段无效');
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_CONTAINER_VERSION,
    createdAt: input.createdAt as number,
    appVersion: input.appVersion,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    schemaFingerprint: input.schemaFingerprint,
    scope: 'full',
    settingsPolicy: BACKUP_SETTINGS_POLICY,
    checksum: { algorithm: 'sha256', footerBytes: 32 },
    database: {
      encoding: BACKUP_DATABASE_ENCODING,
      byteLength: dbLength as number,
      rowCounts: normalizedCounts as Record<BackupTableName, number>,
    },
    files,
    fileBytes,
    warnings: [...(input.warnings as string[])],
  };
}

/** Produce a restore-only copy with AI authorization, pending actions and undo history neutralized. */
export function prepareDatabaseForRestore(snapshot: BackupDatabaseSnapshot): BackupDatabaseSnapshot {
  const tables = snapshot.tables.map((table) => {
    if (table.name === 'projects') {
      const permissionAt = table.columns.indexOf('permission_mode');
      const undoAt = table.columns.indexOf('ai_undo_message_id');
      return {
        ...table,
        rows: table.rows.map((row) => {
          const next = [...row];
          next[permissionAt] = 'confirm';
          next[undoAt] = null;
          return next;
        }),
      };
    }
    if (table.name === 'messages') {
      const metaAt = table.columns.indexOf('meta_json');
      return {
        ...table,
        rows: table.rows.map((row) => {
          const next = [...row];
          next[metaAt] = sanitizeAiMessageMeta(next[metaAt]);
          return next;
        }),
      };
    }
    if (table.name === 'settings') {
      const valueAt = table.columns.indexOf('value_json');
      return {
        ...table,
        rows: table.rows.map((row) => {
          const next = [...row];
          next[valueAt] = normalizeReaderPreferencesJson(next[valueAt]);
          return next;
        }),
      };
    }
    return table;
  });
  return { ...snapshot, tables };
}

function normalizePragmaType(value: unknown): string {
  return String(value ?? '').toUpperCase();
}

function expectedColumnType(table: string, column: string): string {
  const key = `${table}.${column}`;
  if (REAL_AFFINITY_COLUMNS.has(key)) return 'REAL';
  if (INTEGER_AFFINITY_COLUMNS.has(key)) return 'INTEGER';
  return 'TEXT';
}

function normalizeIndexSql(sql: unknown): string | null {
  if (typeof sql !== 'string') return null;
  return sql
    .toLowerCase()
    .replace(/\[([a-z_][a-z0-9_]*)\]/g, '$1')
    .replace(/["`]/g, '')
    .replace(/\bif\s+not\s+exists\b/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([(),])\s*/g, '$1')
    .trim();
}

function expectedIndexSql(index: (typeof BACKUP_EXPLICIT_INDEXES)[number]): string {
  return normalizeIndexSql(
    `create ${index.unique ? 'unique ' : ''}index ${index.name} on ${index.table} (${index.columns.join(', ')})`,
  )!;
}

/**
 * Export/restore precondition: the live schema must be exactly the frozen v5 contract:
 * 14 user tables, exact ordered non-hidden columns/types, 20 canonical explicit indexes
 * (normalized DDL, non-partial, BINARY collation, ascending key columns, no expressions) and no
 * views/triggers/extra objects.
 */
export async function validateLiveSchema(tx: SqlQueryExecutor): Promise<void> {
  const internalTables = await tx.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'sqlite_%'",
  );
  if (internalTables.length > 0) fail('BACKUP_SCHEMA_MISMATCH', '当前数据库包含不受支持的内部表');
  const objects = await tx.all<{ type: string; name: string; tbl_name: string; sql: string | null }>(
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'",
  );
  const tables = objects.filter((row) => row.type === 'table').map((row) => String(row.name)).sort();
  const expectedTables = [...BACKUP_TABLE_NAMES].sort();
  if (tables.length !== expectedTables.length || tables.some((name, i) => name !== expectedTables[i])) {
    fail('BACKUP_SCHEMA_MISMATCH', '当前数据库结构与 v5 备份契约不一致');
  }
  const explicitIndexes = objects.filter((row) => row.type === 'index').map((row) => String(row.name)).sort();
  const expectedIndexes = BACKUP_EXPLICIT_INDEXES.map((index) => index.name).sort();
  if (
    explicitIndexes.length !== expectedIndexes.length
    || explicitIndexes.some((name, i) => name !== expectedIndexes[i])
    || objects.some((row) => row.type !== 'table' && row.type !== 'index')
  ) {
    fail('BACKUP_SCHEMA_MISMATCH', '当前数据库索引或对象与 v5 备份契约不一致');
  }
  const tableIndexLists = new Map<string, { name: string; unique: number | bigint; origin: string; partial: number | bigint }[]>();
  for (const table of BACKUP_TABLES) {
    const info = await tx.all<{ name: string; type: string; pk: number; hidden: number }>(
      `PRAGMA table_xinfo("${table.name}")`,
    );
    if (info.length !== table.columns.length) fail('BACKUP_SCHEMA_MISMATCH', '当前数据库列结构与 v5 备份契约不一致');
    for (let i = 0; i < table.columns.length; i += 1) {
      if (
        String(info[i].name) !== table.columns[i]
        || normalizePragmaType(info[i].type) !== expectedColumnType(table.name, table.columns[i])
        || Number(info[i].hidden) !== 0
        || Number(info[i].pk) !== (i === 0 ? 1 : 0)
      ) {
        fail('BACKUP_SCHEMA_MISMATCH', '当前数据库列结构与 v5 备份契约不一致');
      }
    }
    tableIndexLists.set(
      table.name,
      await tx.all<{ name: string; unique: number | bigint; origin: string; partial: number | bigint }>(
        `PRAGMA index_list("${table.name}")`,
      ),
    );
  }
  const indexRows = new Map(objects.filter((row) => row.type === 'index').map((row) => [String(row.name), row]));
  for (const expected of BACKUP_EXPLICIT_INDEXES) {
    const row = indexRows.get(expected.name);
    if (!row || row.tbl_name !== expected.table) fail('BACKUP_SCHEMA_MISMATCH', '当前数据库索引结构与 v5 备份契约不一致');
    if (normalizeIndexSql(row.sql) !== expectedIndexSql(expected)) {
      fail('BACKUP_SCHEMA_MISMATCH', '当前数据库索引结构与 v5 备份契约不一致');
    }
    const listed = tableIndexLists.get(expected.table)?.find((item) => String(item.name) === expected.name);
    if (
      !listed
      || Boolean(Number(listed.unique)) !== expected.unique
      || String(listed.origin) !== 'c'
      || Number(listed.partial) !== 0
    ) {
      fail('BACKUP_SCHEMA_MISMATCH', '当前数据库索引结构与 v5 备份契约不一致');
    }
    const xinfo = await tx.all<{
      seqno: number;
      cid: number;
      name: string | null;
      desc: number;
      coll: string | null;
      key: number;
    }>(`PRAGMA index_xinfo("${expected.name}")`);
    const ordered = [...xinfo].sort((a, b) => Number(a.seqno) - Number(b.seqno));
    if (ordered.some((item) => Number(item.cid) === -2)) {
      fail('BACKUP_SCHEMA_MISMATCH', '当前数据库索引结构与 v5 备份契约不一致');
    }
    const keyRows = ordered.filter((item) => Number(item.key) === 1);
    if (keyRows.length !== expected.columns.length) {
      fail('BACKUP_SCHEMA_MISMATCH', '当前数据库索引结构与 v5 备份契约不一致');
    }
    for (let i = 0; i < keyRows.length; i += 1) {
      const item = keyRows[i];
      if (
        String(item.name ?? '') !== expected.columns[i]
        || Number(item.cid) < 0
        || Number(item.desc) !== 0
        || String(item.coll ?? '').toUpperCase() !== 'BINARY'
      ) {
        fail('BACKUP_SCHEMA_MISMATCH', '当前数据库索引结构与 v5 备份契约不一致');
      }
    }
  }
  for (const table of BACKUP_TABLES) {
    const list = tableIndexLists.get(table.name) ?? [];
    const explicit = new Set<string>(
      BACKUP_EXPLICIT_INDEXES.filter((index) => index.table === table.name).map((index) => index.name),
    );
    let autoIndexes = 0;
    for (const item of list) {
      const name = String(item.name);
      if (explicit.has(name)) continue;
      if (String(item.origin) === 'pk' && name.startsWith('sqlite_autoindex_')) {
        autoIndexes += 1;
        continue;
      }
      fail('BACKUP_SCHEMA_MISMATCH', '当前数据库索引结构与 v5 备份契约不一致');
    }
    if (autoIndexes !== (table.name === 'schema_migrations' ? 0 : 1)) {
      fail('BACKUP_SCHEMA_MISMATCH', '当前数据库索引结构与 v5 备份契约不一致');
    }
  }
}
