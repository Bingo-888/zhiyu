import { DEFAULT_MIGRATIONS, runMigrations } from './migrations.js';
import { deleteOrphanRecords, inspectOrphans, readStorageSummary } from './orphans.js';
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

const PROJECT_CHILD_TABLES = [
  'annotations',
  'messages',
  'conversations',
  'quiz_submissions',
  'quiz_questions',
  'quizzes',
  'cards',
  'decks',
  'task_points',
  'sources',
  'chapters',
] as const;

const THUMB_PREFIX = 'thumb:';

async function countWhere(
  executor: SqlQueryExecutor,
  table: string,
  column: string,
  value: string,
): Promise<number> {
  const row = await executor.get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM ${table} WHERE ${column} = ?`,
    [value],
  );
  return Number(row?.count) || 0;
}

async function readProjectChildCounts(
  executor: SqlQueryExecutor,
  projectId: string,
): Promise<ProjectChildCounts> {
  const [
    sources,
    chapters,
    taskPoints,
    decks,
    cards,
    quizzes,
    questions,
    submissionCount,
    attemptRow,
    conversations,
    messages,
    annotations,
  ] = await Promise.all([
    countWhere(executor, 'sources', 'project_id', projectId),
    countWhere(executor, 'chapters', 'project_id', projectId),
    countWhere(executor, 'task_points', 'project_id', projectId),
    countWhere(executor, 'decks', 'project_id', projectId),
    countWhere(executor, 'cards', 'project_id', projectId),
    countWhere(executor, 'quizzes', 'project_id', projectId),
    countWhere(executor, 'quiz_questions', 'project_id', projectId),
    countWhere(executor, 'quiz_submissions', 'project_id', projectId),
    executor.get<{ total: number }>(
      'SELECT COALESCE(SUM(attempt_count), 0) AS total FROM quizzes WHERE project_id = ?',
      [projectId],
    ),
    countWhere(executor, 'conversations', 'project_id', projectId),
    countWhere(executor, 'messages', 'project_id', projectId),
    countWhere(executor, 'annotations', 'project_id', projectId),
  ]);

  const attempts = Math.max(Number(attemptRow?.total) || 0, submissionCount);

  return {
    sources,
    chapters,
    taskPoints,
    decks,
    cards,
    quizzes,
    questions,
    attempts,
    conversations,
    messages,
    annotations,
  };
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

export function createProjectRepository(db: SqlDatabase, options: RepositoryOptions = {}) {
  const migrations = options.migrations ?? DEFAULT_MIGRATIONS;
  const now = options.now ?? (() => Date.now());
  const fileStore = options.fileStore;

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
      const counts = await readProjectChildCounts(db, project.id);
      return {
        project,
        counts,
        totalRelated: sumCounts(counts),
      };
    },

    async deleteProject(rawId: string): Promise<ProjectDeletionSummary> {
      const result = await db.transaction(async (tx) => {
        const project = await requireProject(tx, rawId);
        const counts = await readProjectChildCounts(tx, project.id);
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
        }

        for (const table of PROJECT_CHILD_TABLES) {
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

    async cleanupOrphans(): Promise<CleanupResult> {
      const fileEntries = fileStore ? await fileStore.listFiles() : [];
      const orphans = await db.transaction(async (tx) => {
        const detected = await inspectOrphans(tx, fileEntries);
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
