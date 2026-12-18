import type { Annotation } from './annotations.js';
import { MAX_CARD_BASIS_LENGTH, MAX_CARD_TEXT_LENGTH } from './decks.js';
import { formatRelativeTime } from './format.js';
import { sourceKindLabel, type ProjectSourceItem } from './sources.js';

export type ExcerptKind = 'highlight' | 'note';

export type ExcerptLinkedCard = {
  id: string;
  deckId: string;
  deckTitle: string;
  front: string;
};

export type ExcerptLinkReason = 'already-converted' | 'duplicate';

/**
 * 项目级标注视图：来源信息来自真实 sources 联结；关联卡只认同项目的
 * cards.source_annotation_id，不靠 basis 文案或正反面文本猜测。
 */
export type ProjectAnnotationRecord = {
  annotation: Annotation;
  sourceTitle: string;
  sourceKind: string;
  linkedCard: ExcerptLinkedCard | null;
};

export type ProjectExcerpt = {
  id: string;
  sourceId: string;
  sourceTitle: string;
  sourceKind: string;
  sourceKindLabel: ProjectSourceItem['kindLabel'];
  kind: ExcerptKind;
  kindLabel: '高亮' | '笔记';
  quote: string;
  note: string;
  chapter: string;
  page: number | null;
  percent: number;
  color: Annotation['color'];
  locationLabel: string;
  createdAt: number;
  updatedAt: number;
  timeLabel: string;
  linkedCard: ExcerptLinkedCard | null;
};

export type ProjectExcerptSource = {
  sourceId: string;
  title: string;
  kindLabel: ProjectSourceItem['kindLabel'];
  count: number;
};

export type ProjectExcerptsModel = {
  items: ProjectExcerpt[];
  total: number;
  highlightCount: number;
  noteCount: number;
  linkedCount: number;
  unlinkedCount: number;
  sourceCount: number;
  sources: ProjectExcerptSource[];
};

export type ExcerptKindFilter = 'all' | ExcerptKind;

export type ExcerptFilter = {
  query?: string;
  sourceId?: string;
  kind?: ExcerptKindFilter;
};

export type ExcerptCardDraft = {
  front: string;
  back: string;
  basis: string;
};

export type ExcerptCardField = 'front' | 'back' | 'basis';

export type ExcerptCardValidation =
  | { ok: true; values: ExcerptCardDraft }
  | { ok: false; field: ExcerptCardField; code: string; error: string };

function textOrder(left: string, right: string) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function clampPercent(value: unknown) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(100, Math.max(0, Math.round(number)));
}

/** 与卡片查验一致的搜索归一：NFKC、小写、压缩空白。 */
export function normalizeExcerptSearch(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** 位置文案只描述主定位：PDF 用有效页码，电子书用章节或约百分比。 */
export function excerptLocationLabel(
  annotation: Pick<Annotation, 'page' | 'chapter' | 'percent'>,
  sourceKind: string,
): string {
  const page = Number(annotation.page);
  const validPage = Number.isInteger(page) && page >= 1 ? page : null;
  const percent = clampPercent(annotation.percent);
  const chapter = typeof annotation.chapter === 'string' ? annotation.chapter.trim() : '';
  if (sourceKind === 'pdf') {
    if (validPage !== null) return `第 ${validPage} 页`;
    return percent > 0 ? `约 ${percent}%` : 'PDF 文档';
  }
  if (sourceKind === 'book') {
    if (chapter) return chapter;
    return percent > 0 ? `约 ${percent}%` : '电子书';
  }
  if (validPage !== null) return `第 ${validPage} 页`;
  if (chapter) return chapter;
  return percent > 0 ? `约 ${percent}%` : '资料';
}

/**
 * 项目摘录本唯一纯读取模型：只纳入本项目现存资料的 highlight / note，
 * 书签留给阅读器；按最近修改倒序，来源筛选成员按资料标题稳定排序。
 */
export function buildProjectExcerpts(
  records: readonly ProjectAnnotationRecord[],
  nowMs: number = Date.now(),
): ProjectExcerptsModel {
  const items: ProjectExcerpt[] = [];
  for (const record of records ?? []) {
    const annotation = record?.annotation;
    if (!annotation || (annotation.kind !== 'highlight' && annotation.kind !== 'note')) continue;
    const kind: ExcerptKind = annotation.kind;
    const sourceKind = String(record.sourceKind || '');
    const sourceTitle = record.sourceTitle.trim() || '未命名资料';
    const linkedCard = record.linkedCard
      ? {
          id: record.linkedCard.id,
          deckId: record.linkedCard.deckId,
          deckTitle: record.linkedCard.deckTitle.trim() || '未命名牌组',
          front: record.linkedCard.front,
        }
      : null;
    items.push({
      id: annotation.id,
      sourceId: annotation.sourceId,
      sourceTitle,
      sourceKind,
      sourceKindLabel: sourceKindLabel(sourceKind),
      kind,
      kindLabel: kind === 'note' ? '笔记' : '高亮',
      quote: annotation.quote,
      note: annotation.note,
      chapter: annotation.chapter,
      page: annotation.page,
      percent: annotation.percent,
      color: annotation.color,
      locationLabel: excerptLocationLabel(annotation, sourceKind),
      createdAt: annotation.createdAt,
      updatedAt: annotation.updatedAt,
      timeLabel: formatRelativeTime(annotation.updatedAt, nowMs) || '时间未知',
      linkedCard,
    });
  }
  items.sort(
    (left, right) =>
      right.updatedAt - left.updatedAt ||
      right.createdAt - left.createdAt ||
      textOrder(left.id, right.id),
  );

  const sourceMap = new Map<string, ProjectExcerptSource>();
  let highlightCount = 0;
  let noteCount = 0;
  let linkedCount = 0;
  for (const item of items) {
    if (item.kind === 'note') noteCount += 1;
    else highlightCount += 1;
    if (item.linkedCard) linkedCount += 1;
    const existing = sourceMap.get(item.sourceId);
    if (existing) existing.count += 1;
    else {
      sourceMap.set(item.sourceId, {
        sourceId: item.sourceId,
        title: item.sourceTitle,
        kindLabel: item.sourceKindLabel,
        count: 1,
      });
    }
  }
  const sources = [...sourceMap.values()].sort(
    (left, right) =>
      textOrder(left.title, right.title) || textOrder(left.sourceId, right.sourceId),
  );
  return {
    items,
    total: items.length,
    highlightCount,
    noteCount,
    linkedCount,
    unlinkedCount: items.length - linkedCount,
    sourceCount: sources.length,
    sources,
  };
}

/** 组合搜索、资料与类型筛选；结果保持模型输入顺序，不改写输入数组。 */
export function filterProjectExcerpts(
  items: readonly ProjectExcerpt[],
  filter: ExcerptFilter = {},
): ProjectExcerpt[] {
  const tokens = normalizeExcerptSearch(filter.query).split(' ').filter(Boolean);
  const kind = filter.kind ?? 'all';
  const sourceId = filter.sourceId && filter.sourceId !== 'all' ? filter.sourceId : '';
  return items.filter((item) => {
    if (kind !== 'all' && item.kind !== kind) return false;
    if (sourceId && item.sourceId !== sourceId) return false;
    if (tokens.length === 0) return true;
    const haystack = normalizeExcerptSearch(
      [
        item.quote,
        item.note,
        item.chapter,
        item.sourceTitle,
        item.locationLabel,
        item.sourceKindLabel,
      ].join(' '),
    );
    return tokens.every((token) => haystack.includes(token));
  });
}

/** 依据默认保留资料名与主位置，受 300 字上限约束。 */
export function excerptBasisLabel(item: Pick<ProjectExcerpt, 'sourceTitle' | 'locationLabel'>): string {
  const text = `《${item.sourceTitle}》 · ${item.locationLabel}`;
  if (text.length <= MAX_CARD_BASIS_LENGTH) return text;
  return `${text.slice(0, MAX_CARD_BASIS_LENGTH - 1)}…`;
}

/**
 * 制卡草稿不替用户伪造问题：正面留空并提示改写成问题或提示；
 * 有笔记时把笔记预填为背面（按卡片上限截取），依据给出可编辑出处。
 */
export function excerptCardDraft(
  item: Pick<ProjectExcerpt, 'sourceTitle' | 'locationLabel' | 'note'>,
): ExcerptCardDraft {
  return {
    front: '',
    back: item.note.trim().slice(0, MAX_CARD_TEXT_LENGTH),
    basis: excerptBasisLabel(item),
  };
}

/**
 * 摘录转卡的跨端同一校验。正面不得与原文引文完全相同（归一后比较），
 * 避免一键把整段高亮原句照搬成低质量抽认卡；不设伪智能的「改写度」分数。
 */
export function validateExcerptCardDraft(
  draft: Partial<ExcerptCardDraft> | null | undefined,
  quote: string,
): ExcerptCardValidation {
  const front = typeof draft?.front === 'string' ? draft.front.trim() : '';
  const back = typeof draft?.back === 'string' ? draft.back.trim() : '';
  const basis = typeof draft?.basis === 'string' ? draft.basis.trim() : '';
  if (!front) {
    return { ok: false, field: 'front', code: 'INVALID_CARD_TEXT', error: '请把正面改写成问题或提示' };
  }
  if (front.length > MAX_CARD_TEXT_LENGTH) {
    return {
      ok: false,
      field: 'front',
      code: 'INVALID_CARD_TEXT',
      error: `卡片正面不能超过 ${MAX_CARD_TEXT_LENGTH} 个字`,
    };
  }
  const sourceQuote = normalizeExcerptSearch(quote);
  if (sourceQuote && normalizeExcerptSearch(front) === sourceQuote) {
    return {
      ok: false,
      field: 'front',
      code: 'EXCERPT_FRONT_COPY',
      error: '请把正面改写成问题或提示，不要直接使用原文',
    };
  }
  if (!back) {
    return { ok: false, field: 'back', code: 'INVALID_CARD_TEXT', error: '请填写卡片背面' };
  }
  if (back.length > MAX_CARD_TEXT_LENGTH) {
    return {
      ok: false,
      field: 'back',
      code: 'INVALID_CARD_TEXT',
      error: `卡片背面不能超过 ${MAX_CARD_TEXT_LENGTH} 个字`,
    };
  }
  if (!basis) {
    return { ok: false, field: 'basis', code: 'INVALID_CARD_BASIS', error: '请填写卡片依据' };
  }
  if (basis.length > MAX_CARD_BASIS_LENGTH) {
    return {
      ok: false,
      field: 'basis',
      code: 'INVALID_CARD_BASIS',
      error: `卡片依据不能超过 ${MAX_CARD_BASIS_LENGTH} 个字`,
    };
  }
  return { ok: true, values: { front, back, basis } };
}
