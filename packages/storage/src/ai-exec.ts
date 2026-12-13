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
          const id = await actions.saveTask(projectId, {
            chapter: resolveId(refs, operation.chapterId),
            title: operation.title,
            source: operation.material.sourceId,
            range: materialRange(operation.material),
          });
          const [after] = await undoRows(tx, projectId, 'task_points', 'id', id);
          return { ok: true, result: { taskPoint: { id, title: operation.title } }, undo: [{ table: 'task_points', id, before: null, after }] };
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
