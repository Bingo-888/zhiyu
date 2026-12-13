// 项目仓储快照与 AI 操作执行器。

import { materialRange, type AiOperation, type AiOperationOutcome, type AiProjectSource, type AiProjectState } from './ai-project.js';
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
    project: { id: project.id, title: project.title },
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
): (operation: AiOperation, refs: Map<string, string>) => Promise<AiOperationOutcome> {
  // refs：同批临时 id → 真实 id。
  return async (operation, refs) => {
    try {
      if (operation.type === 'chapter.create') {
        const parentId = operation.parentId ? resolveId(refs, operation.parentId) : null;
        const id = await repo.chapter(projectId, operation.title, parentId);
        if (operation.id) refs.set(operation.id, id);
        return { ok: true, result: { chapter: { id, title: operation.title } } };
      }
      if (operation.type === 'chapter.update') {
        const workspace = await repo.workspace(projectId);
        const chapter = workspace.chapters.find((item) => item.id === operation.chapterId);
        if (!chapter) return { ok: false, code: 'CHAPTER_NOT_FOUND', error: '章节不存在' };
        const title = operation.title ?? chapter.title;
        const parentId = 'parentId' in operation
          ? operation.parentId
            ? resolveId(refs, operation.parentId)
            : null
          : chapter.parent_id;
        await repo.chapter(projectId, title, parentId, chapter.id);
        return { ok: true, result: { chapter: { id: chapter.id, title } } };
      }
      if (operation.type === 'taskPoint.create') {
        const chapterId = resolveId(refs, operation.chapterId);
        const range = materialRange(operation.material);
        const id = await repo.saveTask(projectId, {
          chapter: chapterId,
          title: operation.title,
          source: operation.material.sourceId,
          range,
        });
        if (operation.id) refs.set(operation.id, id);
        return { ok: true, result: { taskPoint: { id, title: operation.title } } };
      }
      return { ok: false, code: 'UNSUPPORTED_OPERATION', error: '当前环境不支持这个项目操作' };
    } catch (error) {
      return {
        ok: false,
        code: 'EXECUTION_FAILED',
        error: error instanceof Error ? error.message : '执行项目操作失败',
      };
    }
  };
}
