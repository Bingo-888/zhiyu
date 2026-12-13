// 项目仓储快照与 AI 操作执行器。

import { materialRange, type AiOperationOutcome, type AiProjectSource, type AiProjectState, type AssistantExecute } from './ai-project.js';
import { snapshotChapterDeletion, undoRows, type AiUndoStep } from './ai-undo.js';
import type { ProjectRepository } from './repository.js';
import type { Project, SqlQueryExecutor } from './types.js';
import type { Workspace } from './workspace.js';

function parseObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string' || !value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function sourceFromRow(row: Workspace['sources'][number]): AiProjectSource | null {
  const kind = row.kind === 'pdf' || row.kind === 'book' || row.kind === 'video' ? row.kind : null;
  if (!kind) return null;
  const meta = parseObject(row.meta_json);
  const position = parseObject(row.position);
  const titles = Array.isArray(position.titles)
    ? position.titles.filter((title): title is string => typeof title === 'string' && Boolean(title))
    : [];
  let subtitleCues = 0;
  if (row.subtitles_json) {
    try {
      const parsed = JSON.parse(row.subtitles_json);
      subtitleCues = Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      subtitleCues = 0;
    }
  }
  return {
    id: row.id,
    title: row.title,
    kind,
    pages: Number(meta.pages) > 0 ? Number(meta.pages) : undefined,
    duration: Number(meta.duration) > 0 ? Number(meta.duration) : undefined,
    chapters: Number(meta.chapters) > 0 ? Number(meta.chapters) : titles.length,
    outline: titles.map((chapter) => ({ chapter })),
    subtitleCues,
    transcript: typeof meta.transcript === 'string' ? meta.transcript : '',
  };
}

export function buildAiProjectState(project: Project, workspace: Workspace): AiProjectState {
  return {
    project: { id: project.id, title: project.title, permissionMode: project.permissionMode },
    chapters: workspace.chapters.map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      parentId: chapter.parent_id,
    })),
    taskPoints: workspace.tasks.map((taskPoint) => ({
      id: taskPoint.id,
      chapterId: taskPoint.chapter_id,
      title: taskPoint.title,
      taskType: taskPoint.task_type,
      sourceId: taskPoint.source_id || null,
      completed: Boolean(Number(taskPoint.completed)),
    })),
    sources: workspace.sources
      .map(sourceFromRow)
      .filter((source): source is AiProjectSource => source !== null),
  };
}

function resolveId(refs: Map<string, string>, id: string): string {
  return refs.get(id) ?? id;
}

type UndoTableName = AiUndoStep['table'];

async function createdRowUndo(
  tx: SqlQueryExecutor,
  projectId: string,
  table: UndoTableName,
  id: string,
): Promise<AiUndoStep> {
  const [after] = await undoRows(tx, projectId, table, 'id', id);
  return { table, id, before: null, after };
}

// 批量写入的撤销：子行整批新建（before 为 null），父行只还原批量写入带来的变化。
async function batchCreateUndo(
  tx: SqlQueryExecutor,
  projectId: string,
  parent: { table: UndoTableName; id: string; before: AiUndoStep['before'] },
  childTable: UndoTableName,
  childIds: readonly string[],
): Promise<AiUndoStep[]> {
  const undo: AiUndoStep[] = [];
  for (const childId of childIds) undo.push(await createdRowUndo(tx, projectId, childTable, childId));
  if (parent.before) {
    const [after] = await undoRows(tx, projectId, parent.table, 'id', parent.id);
    undo.push({ table: parent.table, id: parent.id, before: parent.before, after });
  }
  return undo;
}

export function createAiOperationExecutor(
  repo: ProjectRepository,
  projectId: string,
): AssistantExecute {
  // refs：同批临时 id → 真实 id。
  return async (operation, refs, transaction, allowDangerous = true) => {
    try {
      if (operation.projectId !== projectId) throw new Error('不能操作其他项目');
      const outcome = await repo.executeAiChange<AiOperationOutcome>(async (tx, actions) => {
        if (operation.type === 'chapter.create') {
          const parentId = operation.parentId ? resolveId(refs, operation.parentId) : null;
          const id = await actions.chapter(projectId, operation.title, parentId);
          const [after] = await undoRows(tx, projectId, 'chapters', 'id', id);
          return { ok: true, result: { chapter: { id, title: operation.title } }, undo: [{ table: 'chapters', id, before: null, after }] };
        }
        if (operation.type === 'chapter.update') {
          const id = operation.chapterId;
          const [before] = await undoRows(tx, projectId, 'chapters', 'id', id);
          if (!before) return { ok: false, code: 'CHAPTER_NOT_FOUND', error: '章节不存在' };
          const title = operation.title ?? String(before.title);
          const oldParent = before.parent_id === null ? null : String(before.parent_id);
          const parentId = 'parentId' in operation
            ? operation.parentId ? resolveId(refs, operation.parentId) : null
            : oldParent;
          if (!allowDangerous && parentId !== oldParent) throw new Error('跨父章节移动需要确认');
          await actions.chapter(projectId, title, parentId, id);
          const [after] = await undoRows(tx, projectId, 'chapters', 'id', id);
          return { ok: true, result: { chapter: { id, title } }, undo: [{ table: 'chapters', id, before, after }] };
        }
        if (operation.type === 'chapter.delete') {
          if (!allowDangerous) throw new Error('删除章节需要确认');
          const undo = await snapshotChapterDeletion(tx, projectId, operation.chapterId);
          await actions.removeNode(projectId, operation.chapterId);
          return { ok: true, result: { chapter: { id: operation.chapterId, title: String(undo[0].before?.title) } }, undo };
        }
        if (operation.type === 'taskPoint.create') {
          const chapterId = resolveId(refs, operation.chapterId);
          if (operation.taskType === 'deck') {
            const created = await actions.saveDeckTask(projectId, { chapter: chapterId, title: operation.title });
            return {
              ok: true,
              result: {
                taskPoint: { id: created.taskPointId, title: operation.title },
                deck: { id: created.deckId, title: operation.title },
              },
              undo: [
                await createdRowUndo(tx, projectId, 'task_points', created.taskPointId),
                await createdRowUndo(tx, projectId, 'decks', created.deckId),
              ],
            };
          }
          if (operation.taskType === 'quiz') {
            const created = await actions.createQuizTask(projectId, chapterId, operation.title);
            return {
              ok: true,
              result: {
                taskPoint: { id: created.taskPointId, title: operation.title },
                quiz: { id: created.quizId, title: operation.title },
              },
              undo: [
                await createdRowUndo(tx, projectId, 'task_points', created.taskPointId),
                await createdRowUndo(tx, projectId, 'quizzes', created.quizId),
              ],
            };
          }
          if (!operation.material) throw new Error('资料任务点缺少资料范围');
          const id = await actions.saveTask(projectId, {
            chapter: chapterId,
            title: operation.title,
            source: operation.material.sourceId,
            range: materialRange(operation.material),
          });
          const [after] = await undoRows(tx, projectId, 'task_points', 'id', id);
          return { ok: true, result: { taskPoint: { id, title: operation.title } }, undo: [{ table: 'task_points', id, before: null, after }] };
        }
        if (operation.type === 'card.createMany') {
          const taskPointId = resolveId(refs, operation.taskPointId);
          // 牌组更新时间会随写入变化，先快照，撤销时一并还原。
          const deckRow = await tx.get<{ id: string }>(
            'SELECT id FROM decks WHERE project_id=? AND task_point_id=?', [projectId, taskPointId],
          );
          const [deckBefore] = deckRow ? await undoRows(tx, projectId, 'decks', 'id', deckRow.id) : [];
          const created = await actions.createManyCards(projectId, { taskPointId, cards: operation.cards });
          const undo = await batchCreateUndo(
            tx, projectId,
            { table: 'decks', id: created.deck.id, before: deckBefore ?? null },
            'cards', created.cards.map((card) => card.id),
          );
          return {
            ok: true,
            result: {
              deck: { id: created.deck.id, title: created.deck.title },
              cards: created.cards,
              skipped: created.skipped,
            },
            undo,
          };
        }
        if (operation.type === 'quiz.createMany') {
          const taskPointId = resolveId(refs, operation.taskPointId);
          const quizRow = await tx.get<{ id: string }>(
            'SELECT id FROM quizzes WHERE project_id=? AND task_point_id=?', [projectId, taskPointId],
          );
          const [quizBefore] = quizRow ? await undoRows(tx, projectId, 'quizzes', 'id', quizRow.id) : [];
          const created = await actions.createManyQuestions(projectId, { taskPointId, questions: operation.questions });
          const undo = await batchCreateUndo(
            tx, projectId,
            { table: 'quizzes', id: created.quiz.id, before: quizBefore ?? null },
            'quiz_questions', created.questions.map((question) => question.id),
          );
          return {
            ok: true,
            result: { quiz: created.quiz, questions: created.questions },
            undo,
          };
        }
        return { ok: false, code: 'UNSUPPORTED_OPERATION', error: '当前环境不支持这个项目操作' };
      }, transaction);
      if (outcome.ok && (operation.type === 'chapter.create' || operation.type === 'taskPoint.create') && operation.id) {
        const id = outcome.result?.chapter?.id ?? outcome.result?.taskPoint?.id;
        if (id) refs.set(operation.id, id);
      }
      return outcome;
    } catch (error) {
      // 续行与消息更新处于同一事务，异常必须交给外层回滚。
      if (transaction) throw error;
      return {
        ok: false,
        code: 'EXECUTION_FAILED',
        error: error instanceof Error ? error.message : '执行项目操作失败',
      };
    }
  };
}
