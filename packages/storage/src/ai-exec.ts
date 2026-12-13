// 项目仓储快照与 AI 操作执行器。

import { materialRange, type AiOperationOutcome, type AiProjectSource, type AiProjectState, type AssistantExecute } from './ai-project.js';
import { snapshotChapterDeletion, undoRows } from './ai-undo.js';
import type { ProjectRepository } from './repository.js';
import type { Project } from './types.js';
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
            const [taskAfter] = await undoRows(tx, projectId, 'task_points', 'id', created.taskPointId);
            const [deckAfter] = await undoRows(tx, projectId, 'decks', 'id', created.deckId);
            return {
              ok: true,
              result: {
                taskPoint: { id: created.taskPointId, title: operation.title },
                deck: { id: created.deckId, title: operation.title },
              },
              undo: [
                { table: 'task_points', id: created.taskPointId, before: null, after: taskAfter },
                { table: 'decks', id: created.deckId, before: null, after: deckAfter },
              ],
            };
          }
          if (operation.taskType === 'quiz') {
            const created = await actions.createQuizTask(projectId, chapterId, operation.title);
            const [taskAfter] = await undoRows(tx, projectId, 'task_points', 'id', created.taskPointId);
            const [quizAfter] = await undoRows(tx, projectId, 'quizzes', 'id', created.quizId);
            return {
              ok: true,
              result: {
                taskPoint: { id: created.taskPointId, title: operation.title },
                quiz: { id: created.quizId, title: operation.title },
              },
              undo: [
                { table: 'task_points', id: created.taskPointId, before: null, after: taskAfter },
                { table: 'quizzes', id: created.quizId, before: null, after: quizAfter },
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
          const undo = [];
          for (const card of created.cards) {
            const [after] = await undoRows(tx, projectId, 'cards', 'id', card.id);
            undo.push({ table: 'cards' as const, id: card.id, before: null, after });
          }
          if (deckBefore) {
            const [deckAfter] = await undoRows(tx, projectId, 'decks', 'id', created.deck.id);
            undo.push({ table: 'decks' as const, id: created.deck.id, before: deckBefore, after: deckAfter });
          }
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
          const undo = [];
          for (const question of created.questions) {
            const [after] = await undoRows(tx, projectId, 'quiz_questions', 'id', question.id);
            undo.push({ table: 'quiz_questions' as const, id: question.id, before: null, after });
          }
          if (quizBefore) {
            const [quizAfter] = await undoRows(tx, projectId, 'quizzes', 'id', created.quiz.id);
            undo.push({ table: 'quizzes' as const, id: created.quiz.id, before: quizBefore, after: quizAfter });
          }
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
