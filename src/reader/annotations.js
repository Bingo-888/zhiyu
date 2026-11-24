export const ANNOTATION_TYPES = Object.freeze(['bookmark', 'highlight', 'note']);

export const HIGHLIGHT_COLORS = Object.freeze([
  {
    id: 'yellow',
    label: '黄色',
    light: 'rgba(250, 204, 21, .45)',
    dark: 'rgba(250, 204, 21, .28)',
  },
  {
    id: 'green',
    label: '绿色',
    light: 'rgba(74, 222, 128, .4)',
    dark: 'rgba(74, 222, 128, .26)',
  },
  {
    id: 'blue',
    label: '蓝色',
    light: 'rgba(96, 165, 250, .4)',
    dark: 'rgba(96, 165, 250, .28)',
  },
  {
    id: 'pink',
    label: '粉色',
    light: 'rgba(244, 114, 182, .38)',
    dark: 'rgba(244, 114, 182, .26)',
  },
]);

export const HIGHLIGHT_COLOR_IDS = Object.freeze(HIGHLIGHT_COLORS.map(color => color.id));

const colorIds = new Set(HIGHLIGHT_COLOR_IDS);
const typeIds = new Set(ANNOTATION_TYPES);
const limits = Object.freeze({ chapter: 240, excerpt: 500, note: 4000 });

export function annotationColor(id, dark = false) {
  const color = HIGHLIGHT_COLORS.find(item => item.id === id);
  if (!color) return '';
  return dark ? color.dark : color.light;
}

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function timestamp(value, fallback) {
  const number = value instanceof Date ? value.getTime() : Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function pageNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 1 ? Math.round(number) : null;
}

function percentNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round(Math.min(100, Math.max(0, number)) * 100) / 100;
}

export function normalizeAnnotation(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return null;
  const id = text(input.id, 200);
  const resourceId = text(input.resourceId, 200);
  const type = input.type;
  if (!id || !resourceId || !typeIds.has(type)) return null;

  const cfi = typeof input.cfi === 'string' ? input.cfi.trim() : '';
  const page = pageNumber(input.page);
  const color = colorIds.has(input.color) ? input.color : '';
  const note = text(input.note, limits.note);

  if (type === 'bookmark' && !cfi && !page) return null;
  if (type === 'highlight' && (!cfi || !color)) return null;
  if (type === 'note' && (!cfi || !note)) return null;

  const createdAt = timestamp(input.createdAt, Date.now());
  const updatedAt = timestamp(input.updatedAt, createdAt);
  return {
    id,
    resourceId,
    type,
    cfi,
    page: type === 'bookmark' ? page : null,
    chapter: text(input.chapter, limits.chapter),
    excerpt: text(input.excerpt, limits.excerpt),
    note,
    color: type === 'highlight' ? color : '',
    percent: percentNumber(input.percent),
    createdAt,
    updatedAt,
  };
}

function orderValue(record, field) {
  const number = Number(record?.[field]);
  return Number.isFinite(number) ? number : 0;
}

export function sortAnnotations(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(record => record !== null && typeof record === 'object')
    .sort((left, right) =>
      orderValue(left, 'percent') - orderValue(right, 'percent')
      || orderValue(left, 'page') - orderValue(right, 'page')
      || orderValue(left, 'createdAt') - orderValue(right, 'createdAt'));
}

export function groupAnnotations(list) {
  const groups = { bookmarks: [], highlights: [], notes: [] };
  for (const record of sortAnnotations(list)) {
    if (record.type === 'bookmark') groups.bookmarks.push(record);
    else if (record.type === 'highlight') groups.highlights.push(record);
    else if (record.type === 'note') groups.notes.push(record);
  }
  return groups;
}

export function findBookmark(list, { cfi = '', page = null } = {}) {
  if (!Array.isArray(list)) return null;
  const wantedPage = pageNumber(page);
  const wantedCfi = typeof cfi === 'string' ? cfi.trim() : '';
  if (!wantedPage && !wantedCfi) return null;
  return list.find(record => {
    if (!record || record.type !== 'bookmark') return false;
    if (wantedPage) return pageNumber(record.page) === wantedPage;
    return record.cfi === wantedCfi;
  }) ?? null;
}

let fallbackId = 0;

export function createAnnotation(input = {}) {
  const value = input !== null && typeof input === 'object' ? input : {};
  const now = Date.now();
  const generated = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : 'annotation-' + now.toString(36) + '-' + (++fallbackId).toString(36);
  return normalizeAnnotation({
    createdAt: now,
    updatedAt: now,
    ...value,
    id: typeof value.id === 'string' && value.id.trim() ? value.id : generated,
  });
}