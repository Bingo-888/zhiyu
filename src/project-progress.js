/**
 * 任务点完成规则与项目进度聚合（DOM-free，可在 Node 中单测）。
 *
 * 阅读器/播放器只上报资料进度；这里把「资料进度」翻译成「任务点完成度」：
 * - 视频：播放位置达到任务点范围的比例（默认 90%）。
 * - PDF：页码读到任务点范围的结束页（默认 100%）。
 * - 电子书：读到任务点章节的末尾；章节边界来自阅读器上报的目录起始百分比，
 *   进入下一章即视为读完本章，最后一章需要读到全书末尾。
 */

import { buildOutline, chapterTaskPoints } from './outline.js';

export const DEFAULT_VIDEO_TARGET = 90;
export const DEFAULT_READING_TARGET = 100;
export const MAX_BOOK_OUTLINE_DEPTH = 9;

const PERCENT_MAX = 100;
const EPSILON = 1e-9;

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function clampPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(PERCENT_MAX, number));
}

function roundOne(value) {
  return Math.round(value * 10) / 10;
}

function projectRecords(state, name, projectId) {
  return asArray(state?.[name]).filter(item => item?.projectId === projectId);
}

function targetPercent(material) {
  const raw = Number(material?.target?.percent);
  const fallback = material?.locator?.kind === 'time' || material?.locator?.kind === 'percent'
    ? DEFAULT_VIDEO_TARGET
    : DEFAULT_READING_TARGET;
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(1, Math.min(PERCENT_MAX, raw));
}

/** 位置在 [start, end] 范围内的百分比，范围外夹到 0/100。 */
function rangePercent(start, end, value) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start
    || !Number.isFinite(value) || value <= start) return 0;
  return clampPercent(((value - start) / (end - start)) * PERCENT_MAX);
}

/** 视频全片进度：优先用已存的 percent，否则用 position/duration 推算。 */
function wholeVideoPercent(source) {
  const stored = Number(source?.percent);
  if (Number.isFinite(stored)) return clampPercent(stored);
  const position = Number(source?.position);
  const duration = Number(source?.duration);
  if (Number.isFinite(position) && Number.isFinite(duration) && duration > 0) {
    return clampPercent((position / duration) * PERCENT_MAX);
  }
  return 0;
}

function videoProgress(material, source) {
  const locator = material?.locator;
  if (locator?.kind === 'time') {
    const start = Number(locator.start);
    const end = Number(locator.end);
    // 任务点可能在视频时长未知时创建；拿到真实时长后按较短的结束时间判断。
    const duration = Number(source?.duration);
    const rangeEnd = Number.isFinite(duration) && duration > start ? Math.min(end, duration) : end;
    return rangePercent(start, rangeEnd, Number(source?.position));
  }
  if (locator?.kind === 'percent') {
    return rangePercent(Number(locator.start), Number(locator.end), wholeVideoPercent(source));
  }
  return 0;
}

function pdfProgress(material, source) {
  const locator = material?.locator;
  if (locator?.kind !== 'pages') return 0;
  const start = Math.round(Number(locator.start));
  const end = Math.round(Number(locator.end));
  const position = Math.round(Number(source?.position));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || !Number.isFinite(position)) return 0;
  // 页码是包含端点的，用 start-1 作为范围起点即可复用比例计算。
  return rangePercent(start - 1, end, position);
}

function outlineRowDepth(row) {
  const depth = Number(row?.depth);
  return Number.isFinite(depth) ? Math.max(0, Math.min(MAX_BOOK_OUTLINE_DEPTH, Math.round(depth))) : 0;
}

function outlineRowStart(row) {
  if (row?.start === null || row?.start === undefined) return null;
  const start = Number(row.start);
  return Number.isFinite(start) ? clampPercent(start) : null;
}

/**
 * 电子书章节在全书中的范围。返回 null 表示目录里没有可用的边界，
 * 此时退化为“当前章节匹配 + 达到完成标准”。
 */
function chapterBounds(material, source) {
  const target = typeof material?.locator?.chapter === 'string'
    ? material.locator.chapter.trim()
    : '';
  if (!target) return null;
  const outline = asArray(source?.outline);
  const index = outline.findIndex(entry => typeof entry?.chapter === 'string'
    && entry.chapter.trim() === target);
  if (index === -1) return null;
  const start = outlineRowStart(outline[index]);
  if (start === null) return null;
  const depth = outlineRowDepth(outline[index]);
  // 只把同级或更浅的下一个目录项当作本章的结束；更深的是本章的子小节。
  let next = null;
  for (const entry of outline.slice(index + 1)) {
    const entryStart = outlineRowStart(entry);
    if (outlineRowDepth(entry) <= depth && entryStart !== null && entryStart > start) {
      next = entryStart;
      break;
    }
  }
  return { index, start, end: next === null ? PERCENT_MAX : next, hasNext: next !== null };
}

function chapterIndex(source, outline) {
  const current = typeof source?.chapter === 'string' ? source.chapter.trim() : '';
  if (!current) return -1;
  return outline.findIndex(entry => typeof entry?.chapter === 'string'
    && entry.chapter.trim() === current);
}

function bookProgress(material, source, target) {
  const percent = clampPercent(source?.percent);
  const bounds = chapterBounds(material, source);
  if (!bounds) {
    const chapter = typeof material?.locator?.chapter === 'string'
      ? material.locator.chapter.trim()
      : '';
    const current = typeof source?.chapter === 'string' ? source.chapter.trim() : '';
    const within = chapter && current === chapter ? percent : 0;
    return { percent: within, reached: within + EPSILON >= target };
  }
  const within = rangePercent(bounds.start, bounds.end, percent);
  if (!bounds.hasNext) {
    return { percent: within, reached: within + EPSILON >= target };
  }
  const currentIndex = chapterIndex(source, asArray(source?.outline));
  // 章节标签滞后或缺失时，仍可用整本书的比例判断是否读到了范围末尾。
  const passed = currentIndex > bounds.index;
  return {
    percent: passed ? PERCENT_MAX : within,
    reached: passed || within + EPSILON >= target,
  };
}

/**
 * 单个 material 任务点相对其学习范围的完成度。
 * percent 0–100（保留一位小数，仅用于显示），complete 用未取整的比例判断，
 * 避免 89.95% 被四舍五入成 90% 而提前完成。
 */
export function materialProgress(taskPoint, source) {
  if (!taskPoint || taskPoint.type !== 'material' || !source) {
    return { percent: 0, complete: false };
  }
  const target = targetPercent(taskPoint.material);
  let percent = 0;
  let complete = false;
  if (source.kind === 'video') {
    percent = videoProgress(taskPoint.material, source);
    complete = percent + EPSILON >= target;
  } else if (source.kind === 'pdf') {
    percent = pdfProgress(taskPoint.material, source);
    complete = percent + EPSILON >= target;
  } else if (source.kind === 'book') {
    const book = bookProgress(taskPoint.material, source, target);
    percent = book.percent;
    complete = book.reached;
  }
  return { percent: roundOne(percent), complete };
}

function chapterIdsOf(state, chapterId) {
  const ids = new Set([chapterId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const chapter of asArray(state?.chapters)) {
      if (!chapter?.id || ids.has(chapter.id)) continue;
      if (chapter.parentId && ids.has(chapter.parentId)) {
        ids.add(chapter.id);
        changed = true;
      }
    }
  }
  return ids;
}

function countTaskPoints(taskPoints) {
  const total = taskPoints.length;
  const completed = taskPoints.filter(item => Boolean(item?.completedAt)).length;
  return { total, completed, percent: total ? Math.round((completed / total) * 100) : 0 };
}

/** 章节进度聚合直接子任务点与全部子章节的任务点。 */
export function chapterProgress(state, chapterId) {
  const ids = chapterIdsOf(state, chapterId);
  const taskPoints = asArray(state?.taskPoints).filter(item => ids.has(item?.chapterId));
  return countTaskPoints(taskPoints);
}

/** 项目进度按全部任务点完成度聚合（目录页的章节进度同样按任务点计数）。 */
export function projectProgress(state, projectId) {
  return countTaskPoints(projectRecords(state, 'taskPoints', projectId));
}

/**
 * 目录顺序中的第一个未完成任务点（先章节内任务点，再子章节），
 * 附带章节路径，便于首页显示“下一步学什么”。
 */
export function nextIncompleteTask(state, projectId) {
  const walk = (nodes, path) => {
    for (const node of nodes) {
      const nodePath = [...path, node.chapter.title];
      const taskPoints = chapterTaskPoints(state?.taskPoints, node.chapter.id);
      for (const taskPoint of taskPoints) {
        if (taskPoint?.completedAt) continue;
        return { taskPoint, path: nodePath };
      }
      const nested = walk(node.children, nodePath);
      if (nested) return nested;
    }
    return null;
  };
  return walk(buildOutline(state, projectId), []);
}

function activityKindLabel(source) {
  return source?.kind === 'video' ? '观看' : '阅读';
}

/**
 * 项目最近活动：创建项目、新建章节/任务点、完成/学习资料，按时间倒序。
 * 返回 [{ id, kind, label, at }]，不做中文时间格式化（由界面负责）。
 */
export function recentActivity(state, projectId, limit = 4) {
  const events = [];
  const push = (id, kind, label, at) => {
    const timestamp = Number(at);
    if (!id || !Number.isFinite(timestamp) || timestamp <= 0) return;
    events.push({ id, kind, label, at: timestamp });
  };

  const project = asArray(state?.projects).find(item => item?.id === projectId);
  if (project) push('project:' + project.id, 'project', '创建项目', project.createdAt);

  for (const chapter of projectRecords(state, 'chapters', projectId)) {
    push('chapter:' + chapter.id, 'chapter', '新建章节「' + String(chapter.title ?? '') + '」', chapter.createdAt);
  }
  for (const taskPoint of projectRecords(state, 'taskPoints', projectId)) {
    const title = String(taskPoint?.title ?? '');
    push('taskPoint:' + taskPoint.id, 'task', '新建任务点「' + title + '」', taskPoint.createdAt);
    push('taskPoint:' + taskPoint.id + ':done', 'task', '完成「' + title + '」', taskPoint.completedAt);
  }
  for (const source of projectRecords(state, 'sources', projectId)) {
    if (!source.lastOpened) {
      push('source:' + source.id + ':import', 'source',
        '导入「' + String(source.title ?? '') + '」', source.created);
    }
    push('source:' + source.id, 'source',
      activityKindLabel(source) + '「' + String(source.title ?? '') + '」', source.lastOpened);
  }

  return events
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, Number(limit) || 0));
}
