import { learning } from './workspace.js';
import { DEFAULT_MIGRATIONS, runMigrations } from './migrations.js';
import {
  normalizeAnnotation,
  serializeAnnotationLocator,
  sortAnnotations,
  type Annotation,
  type AnnotationInput,
} from './annotations.js';
import {
  normalizeReaderStore,
  withoutResourceReaderSettings,
  type ReaderPreferencesStore,
} from './reader-preferences.js';
import {
  deleteOrphanRecords,
  inspectOrphans,
  PROJECT_CHILD_TABLE_SPECS,
  readScopedChildCounts,
  readStorageSummary,
  THUMB_PREFIX,
} from './orphans.js';
import {
  generateId,
  normalizePermissionMode,
  rowToProject,
  StorageError,
  validateProjectTitle,
} from './project.js';
import type {
  CleanupResult,
  FileStoreAdapter,
  Migration,
  PermissionMode,
  Project,
  ProjectChildCounts,
  ProjectDeletionSummary,
  SqlDatabase,
  SqlQueryExecutor,
  StorageSummary,
} from './types.js';

export interface RepositoryOptions {
  migrations?: readonly Migration[];
  now?: () => number;
  fileStore?: FileStoreAdapter;
}

export interface CreateProjectInput {
  id?: string;
  title: string;
  permissionMode?: PermissionMode;
}

function sumCounts(counts: ProjectChildCounts): number {
  return (
    counts.sources
    + counts.chapters
    + counts.taskPoints
    + counts.decks
    + counts.cards
    + counts.quizzes
    + counts.questions
    + counts.attempts
    + counts.conversations
    + counts.messages
    + counts.annotations
  );
}

const READER_PREFERENCES_KEY = 'reader-preferences';

function rowToAnnotation(row: Record<string, unknown>): Annotation | null {
  return normalizeAnnotation({
    id: row.id,
    projectId: row.project_id,
    sourceId: row.source_id,
    kind: row.kind,
    locator: row.locator,
    quote: row.quote,
    note: row.note,
    color: row.color,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

async function readPreferencesFrom(executor: SqlQueryExecutor): Promise<ReaderPreferencesStore> {
  const row = await executor.get<{ value_json: string }>(
    'SELECT value_json FROM settings WHERE key = ?',
    [READER_PREFERENCES_KEY],
  );
  if (!row?.value_json) return normalizeReaderStore(null);
  try {
    return normalizeReaderStore(JSON.parse(row.value_json));
  } catch {
    return normalizeReaderStore(null);
  }
}

export function createProjectRepository(db: SqlDatabase, options: RepositoryOptions = {}) {
  const migrations = options.migrations ?? DEFAULT_MIGRATIONS;
  const now = options.now ?? (() => Date.now());
  const fileStore = options.fileStore;
  const importing = new Set<string>();

  async function requireProject(executor: SqlQueryExecutor, rawId: string): Promise<Project> {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id) {
      throw new StorageError('INVALID_PROJECT_ID', '缺少项目标识');
    }
    const row = await executor.get(
      'SELECT id, title, permission_mode, created_at, updated_at FROM projects WHERE id = ?',
      [id],
    );
    if (!row) {
      throw new StorageError('PROJECT_NOT_FOUND', '找不到指定的项目');
    }
    return rowToProject(row);
  }

  return {
    ...learning(db, now, importing, fileStore),
    migrate(): Promise<number[]> {
      return runMigrations(db, migrations, now);
    },

    async listProjects(): Promise<Project[]> {
      const rows = await db.all(
        'SELECT id, title, permission_mode, created_at, updated_at FROM projects ORDER BY updated_at DESC, created_at DESC, id ASC',
      );
      return rows.map(rowToProject);
    },

    async getProject(rawId: string): Promise<Project | null> {
      const id = typeof rawId === 'string' ? rawId.trim() : '';
      if (!id) return null;
      const row = await db.get(
        'SELECT id, title, permission_mode, created_at, updated_at FROM projects WHERE id = ?',
        [id],
      );
      return row ? rowToProject(row) : null;
    },

    async createProject(input: CreateProjectInput): Promise<Project> {
      const checked = validateProjectTitle(input.title);
      if (!checked.ok) {
        throw new StorageError(checked.code, checked.error);
      }
      const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : generateId();
      const permissionMode = normalizePermissionMode(input.permissionMode);
      const timestamp = now();

      const existing = await db.get('SELECT id FROM projects WHERE id = ?', [id]);
      if (existing) {
        throw new StorageError('DUPLICATE_PROJECT_ID', '项目标识已存在');
      }

      await db.run(
        'INSERT INTO projects (id, title, permission_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        [id, checked.title, permissionMode, timestamp, timestamp],
      );

      return {
        id,
        title: checked.title,
        permissionMode,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
    },

    async renameProject(rawId: string, rawTitle: string): Promise<Project> {
      const existing = await requireProject(db, rawId);
      const checked = validateProjectTitle(rawTitle);
      if (!checked.ok) {
        throw new StorageError(checked.code, checked.error);
      }

      const updatedAt = Math.max(now(), existing.updatedAt + 1);
      await db.run(
        'UPDATE projects SET title = ?, updated_at = ? WHERE id = ?',
        [checked.title, updatedAt, existing.id],
      );

      return {
        ...existing,
        title: checked.title,
        updatedAt,
      };
    },

    async getProjectDeletionSummary(rawId: string): Promise<ProjectDeletionSummary> {
      const project = await requireProject(db, rawId);
      const counts = await readScopedChildCounts(db, project.id);
      return {
        project,
        counts,
        totalRelated: sumCounts(counts),
      };
    },

    async deleteProject(rawId: string): Promise<ProjectDeletionSummary> {
      const result = await db.transaction(async (tx) => {
        const project = await requireProject(tx, rawId);
        const counts = await readScopedChildCounts(tx, project.id);
        const sourceRows = await tx.all<{ id: string }>(
          'SELECT id FROM sources WHERE project_id = ?',
          [project.id],
        );
        const sourceIds = sourceRows.map((row) => String(row.id)).filter(Boolean);

        if (sourceIds.length > 0) {
          const placeholders = sourceIds.map(() => '?').join(', ');
          await tx.run(
            `DELETE FROM annotations WHERE source_id IN (${placeholders})`,
            sourceIds,
          );
          let prefs = await readPreferencesFrom(tx);
          let changed = false;
          for (const sourceId of sourceIds) {
            if (Object.hasOwn(prefs.perResource, sourceId)) {
              prefs = withoutResourceReaderSettings(prefs, sourceId);
              changed = true;
            }
          }
          if (changed) {
            await tx.run(
              'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
              [READER_PREFERENCES_KEY, JSON.stringify(prefs), now()],
            );
          }
        }

        for (const { table } of PROJECT_CHILD_TABLE_SPECS) {
          await tx.run(`DELETE FROM ${table} WHERE project_id = ?`, [project.id]);
        }

        await tx.run('DELETE FROM projects WHERE id = ?', [project.id]);

        const fileKeys = sourceIds.flatMap((sourceId) => [sourceId, `${THUMB_PREFIX}${sourceId}`]);
        return {
          summary: {
            project,
            counts,
            totalRelated: sumCounts(counts),
          },
          fileKeys,
        };
      });

      if (fileStore && result.fileKeys.length > 0) {
        await fileStore.deleteFiles(result.fileKeys);
      }

      return result.summary;
    },

    getStorageSummary(): Promise<StorageSummary> {
      return readStorageSummary(db, fileStore);
    },

    async listAnnotations(rawProjectId: string, rawSourceId: string): Promise<Annotation[]> {
      const project = await requireProject(db, rawProjectId);
      const sourceId = typeof rawSourceId === 'string' ? rawSourceId.trim() : '';
      if (!sourceId) return [];
      const rows = await db.all(
        'SELECT id, project_id, source_id, kind, locator, quote, note, color, created_at, updated_at FROM annotations WHERE project_id = ? AND source_id = ?',
        [project.id, sourceId],
      );
      return sortAnnotations(rows.map(rowToAnnotation).filter((item): item is Annotation => item !== null));
    },

    async saveAnnotation(rawProjectId: string, input: AnnotationInput): Promise<Annotation> {
      const project = await requireProject(db, rawProjectId);
      const sourceId = typeof input?.sourceId === 'string' ? input.sourceId.trim() : '';
      if (!sourceId) {
        throw new StorageError('INVALID_SOURCE_ID', '缺少资料标识');
      }
      const sourceRow = await db.get<{ id: string }>(
        'SELECT id FROM sources WHERE id = ? AND project_id = ?',
        [sourceId, project.id],
      );
      if (!sourceRow) {
        throw new StorageError('SOURCE_NOT_FOUND', '找不到项目内的指定资料');
      }

      const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : generateId();
      const existingRow = await db.get(
        'SELECT id, project_id, source_id, kind, locator, quote, note, color, created_at, updated_at FROM annotations WHERE id = ? AND project_id = ?',
        [id, project.id],
      );
      const existing = existingRow ? rowToAnnotation(existingRow) : null;
      const timestamp = now();
      const normalized = normalizeAnnotation({
        ...(existing ?? {}),
        ...input,
        id,
        projectId: project.id,
        sourceId,
        createdAt: existing?.createdAt ?? input.createdAt ?? timestamp,
        updatedAt: timestamp,
      });
      if (!normalized) {
        throw new StorageError('INVALID_ANNOTATION', '标注内容或定位无效');
      }
      const locator = serializeAnnotationLocator(normalized);
      await db.run(
        `INSERT INTO annotations (id, project_id, source_id, kind, locator, quote, note, color, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           kind = excluded.kind,
           locator = excluded.locator,
           quote = excluded.quote,
           note = excluded.note,
           color = excluded.color,
           updated_at = excluded.updated_at`,
        [
          normalized.id,
          normalized.projectId,
          normalized.sourceId,
          normalized.kind,
          locator,
          normalized.quote || null,
          normalized.note || null,
          normalized.color || null,
          normalized.createdAt,
          normalized.updatedAt,
        ],
      );
      return normalized;
    },

    async deleteAnnotation(rawProjectId: string, rawId: string): Promise<void> {
      const project = await requireProject(db, rawProjectId);
      const id = typeof rawId === 'string' ? rawId.trim() : '';
      if (!id) return;
      await db.run('DELETE FROM annotations WHERE id = ? AND project_id = ?', [id, project.id]);
    },

    getReaderPreferences(): Promise<ReaderPreferencesStore> {
      return readPreferencesFrom(db);
    },

    async saveReaderPreferences(input: unknown): Promise<ReaderPreferencesStore> {
      const normalized = normalizeReaderStore(input);
      await db.run(
        'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
        [READER_PREFERENCES_KEY, JSON.stringify(normalized), now()],
      );
      return normalized;
    },

    async cleanupOrphans(): Promise<CleanupResult> {
      const fileEntries = fileStore ? await fileStore.listFiles() : [];
      const orphans = await db.transaction(async (tx) => {
        const detected = await inspectOrphans(tx, fileEntries.filter(entry => !importing.has(entry.key)));
        await deleteOrphanRecords(tx);
        return detected;
      });

      if (fileStore && orphans.files.length > 0) {
        await fileStore.deleteFiles(orphans.files);
      }

      return {
        removedRecords: orphans.total - orphans.files.length,
        removedFiles: orphans.files.length,
        freedBytes: orphans.bytes,
        orphans,
      };
    },
  };
}

export type ProjectRepository = ReturnType<typeof createProjectRepository>;
