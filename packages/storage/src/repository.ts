import { learning } from './workspace.js';
import { readProjectOverview, readProjectOverviews } from './overview.js';
import { readTodayReviewQueue } from './today-query.js';
import { readCardProvenance, type CardProvenance } from './provenance.js';
import { resolveInsightRange, type InsightRangePreset } from './insights.js';
import { readLearningInsights } from './insights-query.js';
import type { UnifiedSearchFacts } from './search.js';
import { readSearchCorpus } from './search-query.js';
import { excerptOperations } from './excerpts-repo.js';
import { applyAiUndo } from './ai-undo.js';
import { DEFAULT_MIGRATIONS, runMigrations } from './migrations.js';
import {
  AI_SETTINGS_KEY,
  DEFAULT_AI_SETTINGS,
  MAX_AI_PROVIDERS,
  normalizeAiSettings,
  type AiSettings,
} from './ai-settings.js';
import {
  conversationTitleFromText,
  conversationsOf,
  DEFAULT_CONVERSATION_TITLE,
  messagesOf,
  rowToAiMessage,
  rowToConversation,
  serializeAiMessageMeta,
  validateConversationTitle,
  type AiMessage,
  type AiMessageInput,
  type Conversation,
} from './conversations.js';
import type { SubtitleCue } from './subtitles.js';
import {
  normalizeAnnotation,
  serializeAnnotationLocator,
  sortAnnotations,
  type Annotation,
  type AnnotationInput,
} from './annotations.js';
import {
  normalizeReaderStore,
  pruneSourcePreferences,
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
  PERMISSION_MODES,
} from './project.js';
import type {
  CleanupResult,
  FileStoreAdapter,
  Migration,
  PermissionMode,
  Project,
  ProjectChildCounts,
  ProjectDeletionSummary,
  ProjectOverview,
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
const MAX_SOURCE_SUBTITLE_CUES = 20000;

function validateMessageInput(input: AiMessageInput): AiMessageInput {
  if (!input || typeof input !== 'object') {
    throw new StorageError('INVALID_MESSAGE', '消息内容无效');
  }
  if (input.role !== 'user' && input.role !== 'assistant') {
    throw new StorageError('INVALID_MESSAGE', '消息角色无效');
  }
  if (typeof input.text !== 'string') {
    throw new StorageError('INVALID_MESSAGE', '消息正文无效');
  }
  return input;
}

function normalizeSubtitleCues(raw: unknown): SubtitleCue[] {
  if (!Array.isArray(raw)) {
    throw new StorageError('INVALID_SUBTITLES', '字幕内容无效');
  }
  const cues: SubtitleCue[] = [];
  for (const item of raw.slice(0, MAX_SOURCE_SUBTITLE_CUES)) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const start = Number(row.start);
    const end = Number(row.end);
    const text = typeof row.text === 'string' ? row.text.trim() : '';
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || !text) {
      continue;
    }
    cues.push({ start, end, text: text.slice(0, 4000) });
  }
  if (!cues.length) throw new StorageError('INVALID_SUBTITLES', '字幕中没有可用的时间轴');
  return cues.sort((a, b) => a.start - b.start);
}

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

  async function requireConversation(
    executor: SqlQueryExecutor,
    project: Project,
    rawId: string,
  ): Promise<Conversation> {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id) throw new StorageError('INVALID_CONVERSATION_ID', '缺少对话标识');
    const row = await executor.get(
      'SELECT id, project_id, title, created_at, updated_at FROM conversations WHERE id = ? AND project_id = ?',
      [id, project.id],
    );
    const conversation = row ? rowToConversation(row, now()) : null;
    if (!conversation) throw new StorageError('CONVERSATION_NOT_FOUND', '找不到项目内的指定对话');
    return conversation;
  }

  async function requireMessage(tx: SqlQueryExecutor, projectId: string, conversationId: string, messageId: string) {
    const row = await tx.get('SELECT * FROM messages WHERE id=? AND project_id=? AND conversation_id=?', [messageId, projectId, conversationId]);
    const message = row && rowToAiMessage(row, now());
    if (!message || message.role !== 'assistant') throw new StorageError('MESSAGE_NOT_FOUND', '找不到指定的 AI 消息');
    return message;
  }

  async function updateMessage(tx: SqlQueryExecutor, message: AiMessage) {
    await tx.run('UPDATE messages SET meta_json=? WHERE id=? AND project_id=?', [serializeAiMessageMeta(message), message.id, message.projectId]);
  }

  async function setLatestUndo(tx: SqlQueryExecutor, projectId: string, messageId: string | null) {
    await tx.run('UPDATE projects SET ai_undo_message_id=? WHERE id=?', [messageId, projectId]);
  }

  async function appendMessageIn(tx: SqlQueryExecutor, rawProjectId: string, rawConversationId: string, rawInput: AiMessageInput) {
    const input = validateMessageInput(rawInput);
    const project = await requireProject(tx, rawProjectId);
    const conversation = await requireConversation(tx, project, rawConversationId);
    const row = await tx.get<{ max_seq: number | null }>(
      'SELECT MAX(seq) AS max_seq FROM messages WHERE project_id=? AND conversation_id=?', [project.id, conversation.id],
    );
    const timestamp = now();
    const message: AiMessage = {
      id: generateId(), projectId: project.id, conversationId: conversation.id,
      seq: Math.max(0, Number(row?.max_seq) || 0) + 1,
      role: input.role, text: input.text ?? '',
      status: input.status === 'failed' || input.status === 'pending' ? input.status : 'done',
      operations: Array.isArray(input.operations) ? input.operations : [],
      results: Array.isArray(input.results) ? input.results : [],
      sourceIds: Array.isArray(input.sourceIds) ? [...new Set(input.sourceIds)] : [],
      error: typeof input.error === 'string' ? input.error.trim() || null : null,
      createdAt: timestamp,
      ...(input.role === 'assistant' ? { pending: input.pending, review: input.review, undo: input.undo } : {}),
    };
    await tx.run('INSERT INTO messages (id,project_id,conversation_id,seq,role,content,meta_json,created_at) VALUES (?,?,?,?,?,?,?,?)',
      [message.id, project.id, conversation.id, message.seq, message.role, message.text, serializeAiMessageMeta(message), timestamp]);
    if (message.undo?.length) await setLatestUndo(tx, project.id, message.id);
    const title = conversation.title === DEFAULT_CONVERSATION_TITLE && message.role === 'user' && message.text.trim()
      ? conversationTitleFromText(message.text) : conversation.title;
    await tx.run('UPDATE conversations SET title=?, updated_at=? WHERE id=?', [title, Math.max(timestamp, conversation.updatedAt), conversation.id]);
    return message;
  }

  return {
    ...learning(db, now, importing, fileStore),
    ...excerptOperations(db, now),
    executeAiChange<T>(change: (tx: SqlQueryExecutor, actions: ReturnType<typeof learning>) => Promise<T>, tx?: SqlQueryExecutor): Promise<T> {
      const run = (executor: SqlQueryExecutor) => change(executor, learning({
        ...executor,
        transaction: (fn) => fn(executor),
      }, now, importing));
      return tx ? run(tx) : db.transaction(run);
    },
    migrate(): Promise<number[]> {
      return runMigrations(db, migrations, now);
    },

    async listProjects(): Promise<Project[]> {
      const rows = await db.all(
        'SELECT id, title, permission_mode, created_at, updated_at FROM projects ORDER BY updated_at DESC, created_at DESC, id ASC',
      );
      return rows.map(rowToProject);
    },

    async listProjectOverviews(): Promise<ProjectOverview[]> {
      return readProjectOverviews(db, now);
    },

    async getProjectOverview(rawId: string): Promise<ProjectOverview | null> {
      return readProjectOverview(db, rawId, now);
    },

    async getTodayReviewQueue() {
      return readTodayReviewQueue(db, now);
    },

    /** 按项目与卡片实时回查同项目摘录/资料；无关联或已失效返回 unavailable，读故障向上抛。 */
    getCardProvenance(projectId: string, cardId: string): Promise<CardProvenance> {
      return readCardProvenance(db, projectId, cardId);
    },

    async getLearningInsights(preset: InsightRangePreset = 'thisWeek') {
      return readLearningInsights(db, resolveInsightRange(now(), preset));
    },

    /** 只读结构化检索语料；后续内存过滤由共享纯模型完成，不写搜索历史或缓存。 */
    async getSearchCorpus(): Promise<UnifiedSearchFacts> {
      try {
        return await readSearchCorpus(db);
      } catch (error) {
        if (error instanceof StorageError) throw error;
        throw new StorageError('SEARCH_FAILED', '搜索暂时不可用，请重试');
      }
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

    async setProjectPermissionMode(rawId: string, permissionMode: PermissionMode): Promise<Project> {
      if (!PERMISSION_MODES.includes(permissionMode)) throw new StorageError('INVALID_PERMISSION_MODE', '无效的权限模式');
      return db.transaction(async (tx) => {
        const project = await requireProject(tx, rawId);
        const updatedAt = Math.max(now(), project.updatedAt + 1);
        await tx.run('UPDATE projects SET permission_mode=?, updated_at=? WHERE id=?', [permissionMode, updatedAt, project.id]);
        return { ...project, permissionMode, updatedAt };
      });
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
          await pruneSourcePreferences(tx, sourceIds, now());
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
      return db.transaction(async (tx) => {
        const project = await requireProject(tx, rawProjectId);
        const sourceId = typeof input?.sourceId === 'string' ? input.sourceId.trim() : '';
        if (!sourceId) {
          throw new StorageError('INVALID_SOURCE_ID', '缺少资料标识');
        }
        const sourceRow = await tx.get<{ id: string }>(
          'SELECT id FROM sources WHERE id = ? AND project_id = ?',
          [sourceId, project.id],
        );
        if (!sourceRow) {
          throw new StorageError('SOURCE_NOT_FOUND', '找不到项目内的指定资料');
        }

        const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : generateId();
        const existingRow = await tx.get(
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
        await tx.run(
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
      });
    },

    async deleteAnnotation(rawProjectId: string, rawId: string): Promise<void> {
      const id = typeof rawId === 'string' ? rawId.trim() : '';
      if (!id) return;
      await db.transaction(async (tx) => {
        const project = await requireProject(tx, rawProjectId);
        // 删标注不删除用户复习资产：关联卡只解除来源关系，保留正文、依据与 FSRS 状态。
        await tx.run(
          'UPDATE cards SET source_annotation_id = NULL WHERE project_id = ? AND source_annotation_id = ?',
          [project.id, id],
        );
        await tx.run('DELETE FROM annotations WHERE id = ? AND project_id = ?', [id, project.id]);
      });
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

    async getAiSettings(): Promise<AiSettings> {
      const row = await db.get<{ value_json: string }>(
        'SELECT value_json FROM settings WHERE key = ?',
        [AI_SETTINGS_KEY],
      );
      if (!row?.value_json) return { ...DEFAULT_AI_SETTINGS, providers: [] };
      try {
        return normalizeAiSettings(JSON.parse(row.value_json));
      } catch {
        return { ...DEFAULT_AI_SETTINGS, providers: [] };
      }
    },

    async saveAiSettings(input: unknown): Promise<AiSettings> {
      const providers = input && typeof input === 'object'
        ? (input as { providers?: unknown }).providers
        : undefined;
      if (Array.isArray(providers) && providers.length > MAX_AI_PROVIDERS) {
        throw new StorageError('TOO_MANY_PROVIDERS', `最多配置 ${MAX_AI_PROVIDERS} 个模型接口`);
      }
      const normalized = normalizeAiSettings(input);
      await db.run(
        'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
        [AI_SETTINGS_KEY, JSON.stringify(normalized), now()],
      );
      return normalized;
    },

    async listConversations(rawProjectId: string): Promise<Conversation[]> {
      const project = await requireProject(db, rawProjectId);
      const rows = await db.all(
        'SELECT id, project_id, title, created_at, updated_at FROM conversations WHERE project_id = ?',
        [project.id],
      );
      return conversationsOf(
        rows
          .map((row) => rowToConversation(row, now()))
          .filter((item): item is Conversation => item !== null),
        project.id,
      );
    },

    async createConversation(rawProjectId: string, rawTitle?: string): Promise<Conversation> {
      const project = await requireProject(db, rawProjectId);
      const title = rawTitle === undefined || rawTitle === null || rawTitle === ''
        ? DEFAULT_CONVERSATION_TITLE
        : validateConversationTitle(rawTitle);
      const timestamp = now();
      const conversation: Conversation = {
        id: generateId(),
        projectId: project.id,
        title,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await db.run(
        'INSERT INTO conversations (id, project_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        [conversation.id, conversation.projectId, conversation.title, conversation.createdAt, conversation.updatedAt],
      );
      return conversation;
    },

    async renameConversation(
      rawProjectId: string,
      rawConversationId: string,
      rawTitle: string,
    ): Promise<Conversation> {
      return db.transaction(async (tx) => {
        const project = await requireProject(tx, rawProjectId);
        const conversation = await requireConversation(tx, project, rawConversationId);
        const title = validateConversationTitle(rawTitle);
        const updatedAt = Math.max(now(), conversation.updatedAt + 1);
        await tx.run('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?', [
          title,
          updatedAt,
          conversation.id,
        ]);
        return { ...conversation, title, updatedAt };
      });
    },

    async deleteConversation(rawProjectId: string, rawConversationId: string): Promise<void> {
      await db.transaction(async (tx) => {
        const project = await requireProject(tx, rawProjectId);
        const conversation = await requireConversation(tx, project, rawConversationId);
        await tx.run('DELETE FROM messages WHERE project_id = ? AND conversation_id = ?', [
          project.id,
          conversation.id,
        ]);
        await tx.run('UPDATE projects SET ai_undo_message_id=NULL WHERE id=? AND ai_undo_message_id NOT IN (SELECT id FROM messages WHERE project_id=?)', [project.id, project.id]);
        await tx.run('DELETE FROM conversations WHERE id = ? AND project_id = ?', [
          conversation.id,
          project.id,
        ]);
      });
    },

    async listMessages(rawProjectId: string, rawConversationId: string): Promise<AiMessage[]> {
      const project = await requireProject(db, rawProjectId);
      const conversationId = typeof rawConversationId === 'string' ? rawConversationId.trim() : '';
      if (!conversationId) return [];
      const conversationRow = await db.get(
        'SELECT id FROM conversations WHERE id = ? AND project_id = ?',
        [conversationId, project.id],
      );
      if (!conversationRow) return [];
      const rows = await db.all(
        'SELECT id, project_id, conversation_id, seq, role, content, meta_json, created_at FROM messages WHERE project_id = ? AND conversation_id = ?',
        [project.id, conversationId],
      );
      return messagesOf(
        rows
          .map((row) => rowToAiMessage(row, now()))
          .filter((item): item is AiMessage => item !== null),
        conversationId,
      );
    },

    async appendMessage(
      rawProjectId: string,
      rawConversationId: string,
      rawInput: AiMessageInput,
    ): Promise<AiMessage> {
      return db.transaction((tx) => appendMessageIn(tx, rawProjectId, rawConversationId, rawInput));
    },

    async recordAiBatch(projectId: string, conversationId: string, mode: PermissionMode,
      plan: (tx: SqlQueryExecutor) => Promise<AiMessageInput>,
    ): Promise<AiMessage> {
      return db.transaction(async (tx) => {
        const project = await requireProject(tx, projectId);
        if (project.permissionMode !== mode) throw new StorageError('PERMISSION_CHANGED', '项目权限模式已变化，未执行这批操作，请重试');
        await requireConversation(tx, project, conversationId);
        return appendMessageIn(tx, projectId, conversationId, await plan(tx));
      });
    },

    async resolvePendingAiMessage(projectId: string, conversationId: string, messageId: string,
      resolve: (message: AiMessage, tx: SqlQueryExecutor) => Promise<Pick<AiMessage, 'results' | 'undo'>>,
    ): Promise<AiMessage> {
      return db.transaction(async (tx) => {
        const message = await requireMessage(tx, projectId, conversationId, messageId);
        if (message.status !== 'pending' || !message.pending) throw new StorageError('NOT_PENDING', '这批操作已经处理');
        const outcome = await resolve(message, tx);
        const updated: AiMessage = { ...message, ...outcome, status: 'done', pending: undefined };
        await updateMessage(tx, updated);
        if ((updated.undo?.length ?? 0) > (message.undo?.length ?? 0)) await setLatestUndo(tx, projectId, messageId);
        return updated;
      });
    },

    async latestAiUndoMessageId(projectId: string): Promise<string | null> {
      const row = await db.get<{ ai_undo_message_id: string | null }>(
        'SELECT ai_undo_message_id FROM projects WHERE id=?', [projectId],
      );
      return row?.ai_undo_message_id ?? null;
    },

    async undoAiMessage(projectId: string, conversationId: string, messageId: string): Promise<AiMessage> {
      return db.transaction(async (tx) => {
        const message = await requireMessage(tx, projectId, conversationId, messageId);
        const project = await tx.get('SELECT ai_undo_message_id FROM projects WHERE id=?', [projectId]);
        if (project?.ai_undo_message_id !== messageId || message.status === 'pending' || message.undoneAt || !message.undo?.length) {
          throw new StorageError('NOT_LATEST_UNDO', '只能撤销最近一批已执行且不再等待确认的 AI 操作');
        }
        const undoRestored = await applyAiUndo(tx, projectId, message.undo);
        const updated: AiMessage = { ...message, undoneAt: now(), undoRestored };
        await updateMessage(tx, updated);
        await setLatestUndo(tx, projectId, null);
        return updated;
      });
    },

    async saveSourceSubtitles(
      rawProjectId: string,
      rawSourceId: string,
      rawCues: unknown,
    ): Promise<SubtitleCue[]> {
      const project = await requireProject(db, rawProjectId);
      const sourceId = typeof rawSourceId === 'string' ? rawSourceId.trim() : '';
      if (!sourceId) throw new StorageError('INVALID_SOURCE_ID', '缺少资料标识');
      const source = await db.get<{ id: string }>(
        'SELECT id FROM sources WHERE id = ? AND project_id = ?',
        [sourceId, project.id],
      );
      if (!source) throw new StorageError('SOURCE_NOT_FOUND', '找不到项目内的指定资料');
      const cues = normalizeSubtitleCues(rawCues);
      await db.run('UPDATE sources SET subtitles_json = ?, updated_at = ? WHERE id = ? AND project_id = ?', [
        JSON.stringify(cues),
        now(),
        sourceId,
        project.id,
      ]);
      return cues;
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
