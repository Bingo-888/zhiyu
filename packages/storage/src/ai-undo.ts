import { StorageError } from './project.js';
import type { SqlQueryExecutor, SqlValue } from './types.js';

const CARD_COLUMNS = ['deck_id', 'front', 'back', 'basis', 'suspended', 'due_at', 'reps', 'lapses', 'state_json', 'logs_json', 'created_at', 'updated_at', 'anki_key', 'tags_json', 'source_annotation_id'] as const;

const TABLES = {
  chapters: ['parent_id', 'title', 'sort_order', 'created_at', 'updated_at'],
  task_points: ['chapter_id', 'title', 'task_type', 'source_id', 'material_json', 'completed', 'completed_at', 'sort_order', 'created_at', 'updated_at'],
  decks: ['task_point_id', 'title', 'created_at', 'updated_at'],
  cards: CARD_COLUMNS,
  quizzes: ['task_point_id', 'title', 'attempt_count', 'created_at', 'updated_at'],
  quiz_questions: ['quiz_id', 'sort_order', 'question_type', 'prompt', 'options_json', 'answer_json', 'explanation', 'created_at', 'updated_at'],
  quiz_submissions: ['quiz_id', 'submitted_at', 'score', 'total_questions', 'answers_json'],
} as const;

type UndoTable = keyof typeof TABLES;
type UndoRow = Record<string, string | number | null>;

export interface AiUndoStep {
  table: UndoTable;
  id: string;
  before: UndoRow | null;
  after: UndoRow | null;
}

export async function undoRows(tx: SqlQueryExecutor, projectId: string, table: UndoTable, field: string, id: string) {
  if (field !== 'id' && !(TABLES[table] as readonly string[]).includes(field)) throw new Error('无效的撤销范围');
  return tx.all<UndoRow>(`SELECT id, ${TABLES[table].join(', ')} FROM ${table} WHERE project_id=? AND ${field}=?`, [projectId, id]);
}

export async function snapshotChapterDeletion(tx: SqlQueryExecutor, projectId: string, chapterId: string): Promise<AiUndoStep[]> {
  const steps: AiUndoStep[] = [];
  const collect = async (table: UndoTable, field: string, id: string) => {
    const rows = await undoRows(tx, projectId, table, field, id);
    for (const row of rows) steps.push({ table, id: String(row.id), before: row, after: null });
    return rows;
  };
  const roots = await collect('chapters', 'id', chapterId);
  if (!roots.length) throw new Error('章节不存在');
  const seen = new Set<string>();
  async function visit(id: string) {
    if (seen.has(id)) throw new Error('目录包含循环');
    seen.add(id);
    for (const task of await collect('task_points', 'chapter_id', id)) {
      for (const deck of await collect('decks', 'task_point_id', String(task.id))) await collect('cards', 'deck_id', String(deck.id));
      for (const quiz of await collect('quizzes', 'task_point_id', String(task.id))) {
        await collect('quiz_questions', 'quiz_id', String(quiz.id));
        await collect('quiz_submissions', 'quiz_id', String(quiz.id));
      }
    }
    for (const child of await collect('chapters', 'parent_id', id)) await visit(String(child.id));
  }
  await visit(chapterId);
  return steps;
}

function undoConflict(): never {
  throw new StorageError('UNDO_CONFLICT', '无法撤销：相关内容在 AI 操作后已发生变化');
}

export async function applyAiUndo(tx: SqlQueryExecutor, projectId: string, steps: readonly AiUndoStep[]): Promise<number> {
  const changed = new Set<string>();
  for (const { table, id, before, after } of [...steps].reverse()) {
    if (!Object.hasOwn(TABLES, table) || typeof id !== 'string' || (!before && !after)) undoConflict();
    const columns = TABLES[table];
    const [current] = await undoRows(tx, projectId, table, 'id', id);
    if (after && !current) undoConflict();
    if (!after && (current || await tx.get(`SELECT id FROM ${table} WHERE id=?`, [id]))) undoConflict();
    if (after && current && columns.some((column) => current[column] !== after[column])) undoConflict();
    if (!before) {
      await tx.run(`DELETE FROM ${table} WHERE project_id=? AND id=?`, [projectId, id]);
    } else {
      const values: SqlValue[] = columns.map((column) => {
        const value = before[column];
        if (value === null || typeof value === 'string' || typeof value === 'number') return value;
        return undoConflict();
      });
      if (table === 'cards' && before.source_annotation_id !== null) {
        const annotationId = String(before.source_annotation_id || '').trim();
        const linkIndex = CARD_COLUMNS.indexOf('source_annotation_id');
        if (annotationId && linkIndex >= 0) {
          // 撤销期间标注可能已被用户删除：卡片仍恢复，但绝不复活指向不存在摘录的关联。
          const annotation = await tx.get(
            `SELECT a.id FROM annotations a
               JOIN sources s ON s.id = a.source_id AND s.project_id = a.project_id
              WHERE a.project_id = ? AND a.id = ?`,
            [projectId, annotationId],
          );
          if (!annotation) {
            values[linkIndex] = null;
          } else {
            // 标注仍在但用户已重新转卡：唯一索引会冲突，按撤销冲突整体回滚而不是
            // 静默覆盖新卡或泄露底层约束错误。
            const holder = await tx.get<{ id: string }>(
              'SELECT id FROM cards WHERE project_id = ? AND source_annotation_id = ? AND id <> ? LIMIT 1',
              [projectId, annotationId, id],
            );
            if (holder) undoConflict();
          }
        }
      }
      if (after) {
        await tx.run(`UPDATE ${table} SET ${columns.map((column) => `${column}=?`).join(', ')} WHERE project_id=? AND id=?`, [...values, projectId, id]);
      } else {
        await tx.run(`INSERT INTO ${table} (id, project_id, ${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}, ?, ?)`, [id, projectId, ...values]);
      }
    }
    changed.add(`${table}:${id}`);
  }
  const orphan = await tx.get(`SELECT c.id FROM chapters c WHERE c.project_id=? AND c.parent_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM chapters p WHERE p.project_id=c.project_id AND p.id=c.parent_id)
    UNION ALL SELECT t.id FROM task_points t WHERE t.project_id=? AND
    (NOT EXISTS (SELECT 1 FROM chapters c WHERE c.project_id=t.project_id AND c.id=t.chapter_id)
      OR (t.task_type='material' AND NOT EXISTS (SELECT 1 FROM sources s WHERE s.project_id=t.project_id AND s.id=t.source_id)))
    LIMIT 1`, [projectId, projectId]);
  if (orphan) throw new StorageError('UNDO_ORPHAN', '无法撤销：撤销会留下孤儿章节或任务点');
  const invalidDepth = await tx.get(`WITH RECURSIVE tree(id, depth) AS (
    SELECT id, 1 FROM chapters WHERE project_id=? AND parent_id IS NULL
    UNION ALL SELECT c.id, tree.depth+1 FROM chapters c JOIN tree ON c.parent_id=tree.id
    WHERE c.project_id=? AND tree.depth<3
  ) SELECT id FROM chapters WHERE project_id=? AND id NOT IN (SELECT id FROM tree) LIMIT 1`, [projectId, projectId, projectId]);
  if (invalidDepth) throw new StorageError('UNDO_INVALID_TREE', '无法撤销：撤销会产生循环或超过三级的章节');
  return changed.size;
}
