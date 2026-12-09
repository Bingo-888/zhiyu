/**
 * 任务点完成规则与项目进度聚合（DOM-free，可在 Node 中单测）。
 *
 * 阅读器/播放器只上报资料进度；这里把「资料进度」翻译成「任务点完成度」：
 * - 视频：播放位置达到任务点范围的比例（默认 90%）。
 * - PDF：页码读到任务点范围的结束页（默认 100%）。
 * - 电子书：读到任务点章节的末尾；目录边界由书内目录的起始百分比推断。
 */

import { buildOutline, chapterTaskPoints } from './outline.js';

export const DEFAULT_VIDEO_TARGET = 90;
export const DEFAULT_READING_TARGET = 100;

const PERCENT_MAX = 100;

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
    const position = Number(source?.position);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !Number.isFinite(position)) {
      return 0;
    }
    // 任务点可能在视频时长未知时创建；拿到真实时长后按较短的结束时间判断。
    const duration = Number(source?.duration);
    const rangeEnd = Number.isFinite(duration) && duration > start ? Math.min(end, duration) : end;
    if (position <= start) return 0;
    return clampPercent(((position - start) / (rangeEnd - start)) * PERCENT_MAX);
  }
  if (locator?.kind === 'percent') {
    const start = Number(locator.start);
    const end = Number(locator.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
    const whole = wholeVideoPercent(source);
    if (whole <= start) return 0;
    return clampPercent(((whole - start) / (end - start)) * PERCENT_MAX);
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
  const span = end - start + 1;
  if (position < start) return 0;
  return clampPercent(((position - start + 1) / span) * PERCENT_MAX);
}

/**
 * 电子书章节在全书中的百分比边界。返回 null 表示目录里没有可用的边界，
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
  const start = Number(outline[index].start);
  if (!Number.isFinite(start)) return null;
  const next = outline.slice(index + 1)
    .map(entry => Number(entry?.start))
    .find(value => Number.isFinite(value) && value > start);
  return { start: clampPercent(start), end: next === undefined ? PERCENT_MAX : clampPercent(next) };
}

function bookProgress(material, source) {
  const percent = clampPercent(source?.percent);
  const bounds = chapterBounds(material, source);
  if (bounds) {
    if (bounds.end <= bounds.start) return 0;
    if (percent <= bounds.start) return 0;
    return clampPercent(((percent - bounds.start) / (bounds.end - bounds.start)) * PERCENT_MAX);
  }
  const chapter = typeof material?.locator?.chapter === 'string'
    ? material.locator.chapter.trim()
    : '';
  const current = typeof source?.chapter === 'string' ? source.chapter.trim() : '';
  return chapter && current === chapter ? percent : 0;
}

/**
 * 单个 material 任务点相对其学习范围的完成度。
 * percent 0–100（保留一位小数），complete 表示是否达到 target.percent。
 */
export function materialProgress(taskPoint, source) {
  if (!taskPoint || taskPoint.type !== 'material' || !source) {
    return { percent: 0, complete: false };
  }
  let percent = 0;
  if (source.kind === 'video') percent = videoProgress(taskPoint.material, source);
  else if (source.kind === 'pdf') percent = pdfProgress(taskPoint.material, source);
  else if (source.kind === 'book') percent = bookProgress(taskPoint.material, source);
  const target = targetPercent(taskPoint.material);
  const rounded = roundOne(percent);
  return { percent: rounded, complete: rounded >= target };
}

export function isMaterialComplete(taskPoint, source) {
  return materialProgress(taskPoint, source).complete;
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

/** 项目进度按全部任务点完成度聚合。 */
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
        return { taskPoint, chapter: node.chapter, path: nodePath };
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
 * 项目最近活动：完成/新建任务点、学习资料、新建章节，按时间倒序。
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
