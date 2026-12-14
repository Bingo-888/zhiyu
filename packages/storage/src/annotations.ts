export const ANNOTATION_KINDS = ['bookmark', 'highlight', 'note'] as const;
export type AnnotationKind = (typeof ANNOTATION_KINDS)[number];

export const HIGHLIGHT_COLORS = [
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
] as const;

export type HighlightColorId = (typeof HIGHLIGHT_COLORS)[number]['id'];

export interface AnnotationRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Annotation {
  id: string;
  projectId: string;
  sourceId: string;
  kind: AnnotationKind;
  cfi: string;
  page: number | null;
  chapter: string;
  quote: string;
  note: string;
  color: HighlightColorId | '';
  percent: number;
  rects: AnnotationRect[];
  createdAt: number;
  updatedAt: number;
}

export type AnnotationInput = Partial<Omit<Annotation, 'quote' | 'rects'>> & {
  excerpt?: string;
  quote?: string;
  rects?: readonly unknown[];
  locator?: string;
};

const kindSet = new Set<string>(ANNOTATION_KINDS);
const colorSet = new Set<string>(HIGHLIGHT_COLORS.map((c) => c.id));
const LIMITS = { id: 200, chapter: 240, quote: 500, note: 4000, rects: 200 } as const;

export function annotationColor(id: string, dark = false): string {
  const found = HIGHLIGHT_COLORS.find((item) => item.id === id);
  if (!found) return '';
  return dark ? found.dark : found.light;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function cleanTimestamp(value: unknown, fallback: number): number {
  const num = value instanceof Date ? value.getTime() : Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : fallback;
}

function cleanPage(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num >= 1 ? Math.round(num) : null;
}

function cleanPercent(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(Math.min(100, Math.max(0, num)) * 100) / 100;
}

function cleanRects(value: unknown): AnnotationRect[] {
  if (!Array.isArray(value)) return [];
  const result: AnnotationRect[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const x = Number(raw.x);
    const y = Number(raw.y);
    const w = Number(raw.w);
    const h = Number(raw.h);
    if (![x, y, w, h].every(Number.isFinite)) continue;
    if (w <= 0 || h <= 0) continue;
    const cx = Math.min(1, Math.max(0, x));
    const cy = Math.min(1, Math.max(0, y));
    const cw = Math.min(1 - cx, w);
    const ch = Math.min(1 - cy, h);
    if (cw <= 0 || ch <= 0) continue;
    result.push({
      x: Math.round(cx * 10000) / 10000,
      y: Math.round(cy * 10000) / 10000,
      w: Math.round(cw * 10000) / 10000,
      h: Math.round(ch * 10000) / 10000,
    });
    if (result.length >= LIMITS.rects) break;
  }
  return result;
}

export function parseAnnotationLocator(locator: unknown): {
  cfi?: string;
  page?: number | null;
  chapter?: string;
  percent?: number;
  rects?: AnnotationRect[];
} {
  if (typeof locator !== 'string') return {};
  const trimmed = locator.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return {
          cfi: typeof parsed.cfi === 'string' ? parsed.cfi.trim() : '',
          page: cleanPage(parsed.page),
          chapter: cleanText(parsed.chapter, LIMITS.chapter),
          percent: cleanPercent(parsed.percent),
          rects: cleanRects(parsed.rects),
        };
      }
    } catch {
      return {};
    }
  }
  const pageMatch = /^page=(\d+)$/i.exec(trimmed);
  if (pageMatch) {
    return { page: cleanPage(Number(pageMatch[1])) };
  }
  return { cfi: trimmed };
}

export function serializeAnnotationLocator(annotation: Pick<Annotation, 'cfi' | 'page' | 'chapter' | 'percent' | 'rects'>): string {
  const payload: Record<string, unknown> = {};
  if (annotation.cfi) payload.cfi = annotation.cfi;
  if (annotation.page !== null) payload.page = annotation.page;
  if (annotation.chapter) payload.chapter = annotation.chapter;
  if (annotation.percent > 0) payload.percent = annotation.percent;
  if (annotation.rects.length > 0) payload.rects = annotation.rects;
  return JSON.stringify(payload);
}

export function normalizeAnnotation(input: unknown): Annotation | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as AnnotationInput;
  const id = cleanText(raw.id, LIMITS.id);
  const projectId = cleanText(raw.projectId, LIMITS.id);
  const sourceId = cleanText(raw.sourceId, LIMITS.id);
  const kind = raw.kind;
  if (!id || !projectId || !sourceId || typeof kind !== 'string' || !kindSet.has(kind)) return null;

  const fromLocator = parseAnnotationLocator(raw.locator);
  const cfi = typeof raw.cfi === 'string' ? raw.cfi.trim() : (fromLocator.cfi ?? '');
  const page = raw.page !== undefined ? cleanPage(raw.page) : (fromLocator.page ?? null);
  const rects = raw.rects !== undefined ? cleanRects(raw.rects) : (fromLocator.rects ?? []);
  const color = typeof raw.color === 'string' && colorSet.has(raw.color) ? (raw.color as HighlightColorId) : '';
  const note = cleanText(raw.note, LIMITS.note);
  const quote = cleanText(raw.quote ?? raw.excerpt, LIMITS.quote);
  const chapter = cleanText(raw.chapter ?? fromLocator.chapter, LIMITS.chapter);
  const percent = cleanPercent(raw.percent ?? fromLocator.percent);

  if (kind === 'bookmark' && !cfi && page === null) return null;
  if (kind === 'highlight') {
    if (!color) return null;
    if (!cfi && (page === null || rects.length === 0)) return null;
  }
  if (kind === 'note') {
    if (!note) return null;
    if (!cfi && page === null) return null;
  }

  const now = Date.now();
  const createdAt = cleanTimestamp(raw.createdAt, now);
  const updatedAt = cleanTimestamp(raw.updatedAt, createdAt);

  return {
    id,
    projectId,
    sourceId,
    kind: kind as AnnotationKind,
    cfi,
    page: kind === 'bookmark' || !cfi ? page : null,
    chapter,
    quote,
    note: kind === 'bookmark' ? '' : note,
    color: kind === 'highlight' ? color : '',
    percent,
    rects: kind === 'bookmark' || cfi ? [] : rects,
    createdAt,
    updatedAt,
  };
}

export function sortAnnotations(list: readonly Annotation[]): Annotation[] {
  if (!Array.isArray(list)) return [];
  return [...list].sort((left, right) =>
    (left.percent || 0) - (right.percent || 0)
    || (left.page ?? 0) - (right.page ?? 0)
    || left.createdAt - right.createdAt,
  );
}

export function groupAnnotations(list: readonly Annotation[]): {
  bookmarks: Annotation[];
  highlights: Annotation[];
  notes: Annotation[];
} {
  const bookmarks: Annotation[] = [];
  const highlights: Annotation[] = [];
  const notes: Annotation[] = [];
  for (const record of sortAnnotations(list)) {
    if (record.kind === 'bookmark') bookmarks.push(record);
    else if (record.kind === 'highlight') highlights.push(record);
    else if (record.kind === 'note') notes.push(record);
  }
  return { bookmarks, highlights, notes };
}

export function findBookmark(
  list: readonly Annotation[],
  target: { cfi?: string; page?: number | null } = {},
): Annotation | null {
  if (!Array.isArray(list)) return null;
  const wantedPage = cleanPage(target.page);
  const wantedCfi = typeof target.cfi === 'string' ? target.cfi.trim() : '';
  if (wantedPage === null && !wantedCfi) return null;
  return list.find((record) => {
    if (record.kind !== 'bookmark') return false;
    if (wantedPage !== null) return record.page === wantedPage;
    return record.cfi === wantedCfi;
  }) ?? null;
}
