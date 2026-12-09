import { resourceProgress } from './resource-progress.js';
import { timeLabel } from './subtitles.js';

export const LIBRARY_VIEW_KEY = 'zhiyu:library-view';

export const LIBRARY_MODES = Object.freeze([
  ['grid', '网格视图'],
  ['list', '列表视图'],
]);

export const LIBRARY_SORTS = Object.freeze([
  ['recent', '最近学习'],
  ['added', '最近添加'],
  ['title', '标题'],
  ['progress', '学习进度'],
]);

export const UNGROUPED = '未分组';

const MODE_IDS = new Set(LIBRARY_MODES.map(([id]) => id));
const SORT_IDS = new Set(LIBRARY_SORTS.map(([id]) => id));
const KIND_LABELS = Object.freeze({ video: '视频', pdf: 'PDF', book: '电子书' });

function localStore() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function normalizeLibraryView(value) {
  let raw = value;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    mode: MODE_IDS.has(source.mode) ? source.mode : 'grid',
    sort: SORT_IDS.has(source.sort) ? source.sort : 'recent',
  };
}

export function readLibraryView(storage = localStore()) {
  try {
    return normalizeLibraryView(storage?.getItem(LIBRARY_VIEW_KEY));
  } catch {
    return normalizeLibraryView(null);
  }
}

export function writeLibraryView(view, storage = localStore()) {
  const normalized = normalizeLibraryView(view);
  try { storage?.setItem(LIBRARY_VIEW_KEY, JSON.stringify(normalized)); } catch { /* best effort */ }
  return normalized;
}

export function kindLabel(kind) {
  return KIND_LABELS[kind] || '资料';
}

export const isReaderKind = kind => kind === 'book' || kind === 'pdf';

/**
 * Resolve a reading record by id. Project materials live in `sources`; the
 * legacy global library still lives in `resources` until the 0.5.0 cleanup.
 */
export function findReadingRecord(state, id) {
  const sources = Array.isArray(state?.sources) ? state.sources : [];
  const source = sources.find(item => item?.id === id);
  if (source) return source;
  const resources = Array.isArray(state?.resources) ? state.resources : [];
  return resources.find(item => item?.id === id) || null;
}

export function grouping(resource) {
  return String(resource?.collection || '').trim() || UNGROUPED;
}

export function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return '—';
  if (value < 1024) return value + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return (Math.round(size * 10) / 10).toFixed(1).replace('.0', '') + ' ' + units[index];
}

export function recentTime(resource) {
  return Number(resource?.lastOpened) || Number(resource?.created) || 0;
}

export function sortResources(resources, sort = 'recent') {
  const list = Array.isArray(resources) ? [...resources] : [];
  const byRecent = (a, b) => recentTime(b) - recentTime(a);
  if (sort === 'added') {
    list.sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0) || byRecent(a, b));
  } else if (sort === 'title') {
    list.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN') || byRecent(a, b));
  } else if (sort === 'progress') {
    list.sort((a, b) => resourceProgress(b).percent - resourceProgress(a).percent || byRecent(a, b));
  } else {
    list.sort(byRecent);
  }
  return list;
}

export function filterResources(resources, filters = {}) {
  const query = String(filters.query || '').trim().toLocaleLowerCase();
  const type = filters.type || 'all';
  const group = typeof filters.group === 'string' ? filters.group : '';
  return (Array.isArray(resources) ? resources : []).filter(resource => {
    if (type !== 'all' && resource.kind !== type) return false;
    if (group && grouping(resource) !== group) return false;
    if (!query) return true;
    const haystack = (String(resource.title || '') + ' ' + String(resource.filename || '')).toLocaleLowerCase();
    return haystack.includes(query);
  });
}

export function continueItems(resources, excludeId = '', limit = 8) {
  return sortResources((Array.isArray(resources) ? resources : [])
    .filter(resource => resource.lastOpened && resource.id !== excludeId), 'recent').slice(0, limit);
}

export function annotationCounts(records) {
  const counts = { bookmark: 0, highlight: 0, note: 0 };
  for (const record of Array.isArray(records) ? records : []) {
    if (record && record.type in counts) counts[record.type] += 1;
  }
  return counts;
}

export function lastOpenedLabel(value) {
  const timestamp = Number(value);
  if (!timestamp) return '尚未开始';
  try {
    return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(new Date(timestamp));
  } catch {
    return '—';
  }
}

function pageCountOf(resource) {
  return Number(resource?.pageCount) || Number(resource?.meta?.pages) || 0;
}

function durationOf(resource) {
  return Number(resource?.duration) || Number(resource?.meta?.duration) || 0;
}

function transcriptLength(resource) {
  return String(resource?.transcript || '').replace(/\s+/g, '').length;
}

export function detailStatItems(resource, counts = null) {
  const value = resource || {};
  const items = [
    { label: '格式', value: kindLabel(value.kind) },
    { label: '分组', value: grouping(value) },
    { label: '大小', value: formatSize(value.size) },
    { label: '最近学习', value: lastOpenedLabel(value.lastOpened) },
  ];
  if (value.kind === 'video') {
    const cues = Array.isArray(value.cues) ? value.cues.length : 0;
    items.push(
      { label: '时长', value: durationOf(value) > 0 ? timeLabel(durationOf(value)) : '—' },
      { label: '上次位置', value: value.lastOpened ? timeLabel(Number(value.position) || 0) : '尚未播放' },
      { label: '字幕', value: cues > 0 ? cues + ' 句' : '未导入' },
      { label: '逐字稿', value: transcriptLength(value) > 0 ? transcriptLength(value) + ' 字' : '未生成' },
    );
    return items;
  }
  items.push({ label: '页数', value: pageCountOf(value) > 0 ? pageCountOf(value) + ' 页' : '—' });
  const pending = counts === null || counts === undefined;
  const safe = counts || { bookmark: 0, highlight: 0, note: 0 };
  items.push(
    { label: '书签', value: pending ? '' : String(safe.bookmark), pending },
    { label: '高亮', value: pending ? '' : String(safe.highlight), pending },
    { label: '笔记', value: pending ? '' : String(safe.note), pending },
  );
  return items;
}
