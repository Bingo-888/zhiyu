export const MAX_CHAPTER_DEPTH = 3;
export const MAX_CHAPTER_TITLE_LENGTH = 120;
export const MAX_TASK_POINT_TITLE_LENGTH = 120;
export const MAX_BOOK_CHAPTER_LENGTH = 200;

const LOCATOR_LABELS = {
  time: '观看',
  percent: '观看',
  pages: '阅读',
  chapter: '阅读',
};

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function chapterMap(chapters) {
  const map = new Map();
  for (const chapter of asArray(chapters)) {
    if (chapter && typeof chapter.id === 'string' && chapter.id) map.set(chapter.id, chapter);
  }
  return map;
}

export function chapterDepth(chapters, chapterId) {
  const map = chapterMap(chapters);
  let id = typeof chapterId === 'string' ? chapterId : '';
  const seen = new Set();
  let depth = 0;
  while (id && map.has(id) && !seen.has(id)) {
    seen.add(id);
    depth += 1;
    id = map.get(id).parentId ?? '';
  }
  return depth;
}

export function chapterDescendantIds(chapters, chapterId) {
  const rootId = typeof chapterId === 'string' ? chapterId : '';
  if (!rootId) return [];
  const children = new Map();
  for (const chapter of asArray(chapters)) {
    if (!chapter?.id) continue;
    const parentId = chapter.parentId ?? null;
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(chapter.id);
  }
  const result = [];
  const queue = [...(children.get(rootId) || [])];
  const seen = new Set();
  while (queue.length) {
    const id = queue.shift();
    if (!id || id === rootId || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
    queue.push(...(children.get(id) || []));
  }
  return result;
}

export function chapterSubtreeHeight(chapters, chapterId) {
  const base = chapterDepth(chapters, chapterId);
  if (!base) return 0;
  let height = 1;
  for (const id of [chapterId, ...chapterDescendantIds(chapters, chapterId)]) {
    height = Math.max(height, chapterDepth(chapters, id) - base + 1);
  }
  return height;
}

function orderOf(item) {
  const value = Number(item?.order);
  return Number.isFinite(value) ? value : 0;
}

function createdOf(item) {
  const value = Number(item?.createdAt);
  return Number.isFinite(value) ? value : 0;
}

export function sortOrdered(items) {
  return [...asArray(items)].filter(Boolean).sort((a, b) =>
    orderOf(a) - orderOf(b)
    || createdOf(a) - createdOf(b)
    || String(a?.id ?? '').localeCompare(String(b?.id ?? '')));
}

export function chapterSiblings(chapters, projectId, parentId) {
  const normalized = parentId ?? null;
  return sortOrdered(asArray(chapters).filter(chapter =>
    chapter?.projectId === projectId && (chapter?.parentId ?? null) === normalized));
}

export function chapterTaskPoints(taskPoints, chapterId) {
  return sortOrdered(asArray(taskPoints).filter(taskPoint => taskPoint?.chapterId === chapterId));
}

export function buildOutline(state, projectId) {
  const chapters = asArray(state?.chapters).filter(chapter => chapter?.projectId === projectId);
  const taskPoints = asArray(state?.taskPoints).filter(taskPoint => taskPoint?.projectId === projectId);
  const nodes = new Map();
  for (const chapter of chapters) {
    nodes.set(chapter.id, {
      chapter,
      children: [],
      taskPoints: chapterTaskPoints(taskPoints, chapter.id),
    });
  }
  const roots = [];
  for (const chapter of chapters) {
    const node = nodes.get(chapter.id);
    const parentId = chapter.parentId ?? null;
    if (parentId && parentId !== chapter.id && nodes.has(parentId)) nodes.get(parentId).children.push(node);
    else roots.push(node);
  }
  const sortTree = list => sortOrdered(list.map(node => node.chapter))
    .map(chapter => {
      const node = nodes.get(chapter.id);
      node.children = sortTree(node.children);
      return node;
    });
  return sortTree(roots);
}

export function flatChapters(state, projectId) {
  const rows = [];
  const walk = (nodes, depth) => {
    for (const node of nodes) {
      rows.push({ chapter: node.chapter, depth });
      walk(node.children, depth + 1);
    }
  };
  walk(buildOutline(state, projectId), 1);
  return rows;
}

export function nodeTaskCount(node) {
  let total = asArray(node?.taskPoints).length;
  let completed = asArray(node?.taskPoints).filter(taskPoint => Boolean(taskPoint?.completedAt)).length;
  for (const child of asArray(node?.children)) {
    const childCount = nodeTaskCount(child);
    total += childCount.total;
    completed += childCount.completed;
  }
  return { total, completed };
}

export function outlineStats(state, projectId) {
  const taskPoints = asArray(state?.taskPoints).filter(item => item?.projectId === projectId);
  return {
    chapterCount: asArray(state?.chapters).filter(item => item?.projectId === projectId).length,
    taskPointCount: taskPoints.length,
    completedTaskCount: taskPoints.filter(item => Boolean(item?.completedAt)).length,
  };
}

export function formatSeconds(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return '00:00';
  const total = Math.round(value);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const tail = String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
  return hours ? hours + ':' + tail : tail;
}

export function parseTimeInput(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return Number.NaN;
  const parts = text.split(':');
  if (parts.length < 1 || parts.length > 3) return Number.NaN;
  if (parts.some(part => !/^\d{1,3}$/.test(part))) return Number.NaN;
  const numbers = parts.map(Number);
  if (parts.length === 1) return numbers[0];
  const seconds = numbers[numbers.length - 1];
  const minutes = numbers[numbers.length - 2];
  if (seconds >= 60) return Number.NaN;
  if (parts.length === 3) {
    if (minutes >= 60) return Number.NaN;
    return numbers[0] * 3600 + minutes * 60 + seconds;
  }
  return minutes * 60 + seconds;
}

const TASK_POINT_TYPE_LABELS = {
  material: '资料',
  deck: '牌组',
  quiz: '测验',
};

export function taskPointTypeLabel(type) {
  return TASK_POINT_TYPE_LABELS[type] || '任务点';
}

function roundOne(value) {
  return Math.round(value * 10) / 10;
}

function percentText(value) {
  const number = Number(value);
  return (Number.isInteger(number) ? String(number) : String(roundOne(number))) + '%';
}

export function formatMaterialLocator(material) {
  const locator = material?.locator;
  if (!locator || typeof locator !== 'object') return '';
  if (locator.kind === 'time') {
    return LOCATOR_LABELS.time + ' ' + formatSeconds(locator.start) + '–' + formatSeconds(locator.end);
  }
  if (locator.kind === 'percent') {
    return LOCATOR_LABELS.percent + ' ' + percentText(locator.start) + '–' + percentText(locator.end);
  }
  if (locator.kind === 'pages') {
    return '阅读第 ' + locator.start + '–' + locator.end + ' 页';
  }
  if (locator.kind === 'chapter') {
    return '阅读「' + String(locator.chapter ?? '') + '」';
  }
  return '';
}

export function formatMaterialTarget(source, material) {
  const percent = Number(material?.target?.percent);
  if (!Number.isFinite(percent)) return '';
  const video = source?.kind === 'video'
    || (!source && (material?.locator?.kind === 'time' || material?.locator?.kind === 'percent'));
  if (video) return '完成标准 ' + percentText(percent);
  return percent >= 100 ? '读到范围末尾' : '完成标准 ' + percentText(percent);
}

export function formatMaterialGoal(source, material) {
  const locator = formatMaterialLocator(material);
  if (!locator) return '未设置资料范围';
  const target = formatMaterialTarget(source, material);
  return locator + (target ? '（' + target + '）' : '');
}

function fail(code, error) {
  return { ok: false, code, error };
}

/**
 * 校验资料内的定位范围：视频时间/百分比、PDF 页码、电子书章节。
 * 任务点的完成范围和 AI 的资料读取共用这一套规则，错误文案保持一致。
 */
export function normalizeLocator(source, locator) {
  if (!source || typeof source !== 'object' || typeof source.id !== 'string' || !source.id) {
    return fail('SOURCE_NOT_FOUND', '找不到指定的资料');
  }
  if (!locator || typeof locator !== 'object' || Array.isArray(locator)) {
    return fail('INVALID_RANGE', '请设置资料范围');
  }
  const kind = source.kind;
  if (kind === 'video') {
    if (locator.kind === 'time') {
      const start = roundOne(Number(locator.start));
      const end = roundOne(Number(locator.end));
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
        return fail('INVALID_RANGE', '视频时间范围无效，结束时间需大于开始时间');
      }
      const duration = Number(source.duration) || Number(source.meta?.duration) || 0;
      if (duration > 0 && end > duration + 0.5) {
        return fail('INVALID_RANGE', '结束时间不能超过视频时长 ' + formatSeconds(duration));
      }
      return { ok: true, locator: { kind: 'time', start, end } };
    }
    if (locator.kind === 'percent') {
      const start = roundOne(Number(locator.start));
      const end = roundOne(Number(locator.end));
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 100 || end <= start) {
        return fail('INVALID_RANGE', '视频百分比范围需在 0–100 之间，且结束大于开始');
      }
      return { ok: true, locator: { kind: 'percent', start, end } };
    }
    return fail('RANGE_KIND_MISMATCH', '视频资料需设置时间或百分比范围');
  }
  if (kind === 'pdf') {
    if (locator.kind !== 'pages') return fail('RANGE_KIND_MISMATCH', 'PDF 资料需设置页码范围');
    const start = Math.round(Number(locator.start));
    const end = Math.round(Number(locator.end));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < start) {
      return fail('INVALID_RANGE', '页码范围无效，起始页需从 1 开始且结束页不小于起始页');
    }
    const pageCount = Number(source.pageCount) || Number(source.meta?.pages) || 0;
    if (pageCount > 0 && end > pageCount) {
      return fail('INVALID_RANGE', '结束页不能超过资料页数 ' + pageCount);
    }
    return { ok: true, locator: { kind: 'pages', start, end } };
  }
  if (kind === 'book') {
    if (locator.kind !== 'chapter') return fail('RANGE_KIND_MISMATCH', '电子书资料需设置章节');
    const chapter = typeof locator.chapter === 'string' ? locator.chapter.trim() : '';
    if (!chapter) return fail('INVALID_RANGE', '请填写电子书章节');
    if (chapter.length > MAX_BOOK_CHAPTER_LENGTH) {
      return fail('INVALID_RANGE', '电子书章节不能超过 ' + MAX_BOOK_CHAPTER_LENGTH + ' 个字');
    }
    return { ok: true, locator: { kind: 'chapter', chapter } };
  }
  return fail('UNSUPPORTED_SOURCE_KIND', '不支持的资料类型');
}

export function normalizeMaterial(source, raw) {
  if (!source || typeof source !== 'object' || typeof source.id !== 'string' || !source.id) {
    return fail('SOURCE_NOT_FOUND', '找不到任务点引用的资料');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fail('INVALID_MATERIAL', '请选择任务点引用的资料');
  }
  if (!raw.locator || typeof raw.locator !== 'object' || Array.isArray(raw.locator)) {
    return fail('INVALID_MATERIAL', '请设置任务点的资料范围');
  }
  const checked = normalizeLocator(source, raw.locator);
  if (!checked.ok) return checked;

  const provided = raw.target && typeof raw.target === 'object' ? Number(raw.target.percent) : Number.NaN;
  const targetPercent = Number.isFinite(provided) ? Math.round(provided) : (source.kind === 'video' ? 90 : 100);
  if (!Number.isFinite(targetPercent) || targetPercent < 1 || targetPercent > 100) {
    return fail('INVALID_TARGET', '完成标准需在 1–100 之间');
  }
  return {
    ok: true,
    material: {
      sourceId: source.id,
      locator: checked.locator,
      target: { percent: targetPercent },
    },
  };
}

function validateTitle(rawTitle, maxLength, message) {
  if (typeof rawTitle !== 'string') return fail('INVALID_TITLE', message);
  const title = rawTitle.trim();
  if (!title) return fail('INVALID_TITLE', message);
  if (title.length > maxLength) {
    return fail('INVALID_TITLE', '标题不能超过 ' + maxLength + ' 个字');
  }
  return { ok: true, title };
}

export function validateChapterTitle(rawTitle) {
  return validateTitle(rawTitle, MAX_CHAPTER_TITLE_LENGTH, '请输入章节名称');
}

export function validateTaskPointTitle(rawTitle) {
  return validateTitle(rawTitle, MAX_TASK_POINT_TITLE_LENGTH, '请输入任务点名称');
}
