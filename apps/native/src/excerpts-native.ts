import {
  MAX_CARD_BASIS_LENGTH,
  MAX_CARD_TEXT_LENGTH,
  excerptCardDraft,
  filterProjectExcerpts,
  validateExcerptCardDraft,
  type ExcerptCardDraft,
  type ExcerptCardField,
  type ExcerptKindFilter,
  type ExcerptLinkReason,
  type ProjectExcerpt,
  type ProjectExcerptsModel,
} from '@zhiyu/storage';

/** 摘录本搜索/资料/类型筛选状态；query 保留用户原始输入，不在输入法组合态改写。 */
export type ExcerptFilterState = {
  query: string;
  sourceId: string;
  kind: ExcerptKindFilter;
};

export type ExcerptFocusRequest = {
  key: string;
  seq: number;
};

export type ExcerptConversionFieldError = {
  field: ExcerptCardField;
  message: string;
};

export type ExcerptConversionState = {
  item: ProjectExcerpt;
  deckId: string;
  deckError: string;
  front: string;
  back: string;
  basis: string;
  fieldError: ExcerptConversionFieldError | null;
  formError: string;
};

export const DEFAULT_EXCERPT_FILTERS: ExcerptFilterState = {
  query: '',
  sourceId: 'all',
  kind: 'all',
};

export const EXCERPT_KIND_OPTIONS: readonly { value: ExcerptKindFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'highlight', label: '仅高亮' },
  { value: 'note', label: '带笔记' },
];

export const EXCERPT_SEARCH_PLACEHOLDER = '搜索引文、笔记、章节或资料名';
export const EXCERPT_FRONT_HINT = '改写成问题或提示，勿照抄原文';
export const EXCERPT_NOTE_PREVIEW_LIMIT = 180;
export const EXCERPT_TEXT_MAX_LENGTH = MAX_CARD_TEXT_LENGTH;
export const EXCERPT_BASIS_MAX_LENGTH = MAX_CARD_BASIS_LENGTH;
export const EXCERPT_DECK_REQUIRED_ERROR = '请选择目标牌组';
export const EXCERPT_CREATE_FALLBACK_ERROR = '无法加入牌组，请重试';

export const EXCERPT_NO_RESULTS_COPY = {
  title: '没有匹配的摘录',
  description: '没有找到符合当前搜索和筛选的摘录，可以换个关键词、切换资料或清除条件后再试。',
  actionLabel: '清除搜索和筛选',
} as const;

export function excerptMessageOf(cause: unknown, fallback: string): string {
  const message =
    cause instanceof Error
      ? cause.message
      : typeof cause === 'string'
        ? cause
        : '';
  return message.trim() || fallback;
}

export function excerptSourceFocusKey(excerptId: string): string {
  return `excerpt:source:${excerptId}`;
}

export function excerptConvertFocusKey(excerptId: string): string {
  return `excerpt:convert:${excerptId}`;
}

export function excerptCardFocusKey(excerptId: string): string {
  return `excerpt:card:${excerptId}`;
}

export function excerptSummaryText(model: ProjectExcerptsModel): string {
  return `共 ${model.total} 条摘录 · 来自 ${model.sourceCount} 份资料 · 已转卡 ${model.linkedCount} 条`;
}

export function hasActiveExcerptFilters(filters: ExcerptFilterState): boolean {
  return filters.query.trim().length > 0 || filters.sourceId !== 'all' || filters.kind !== 'all';
}

/**
 * 由共享模型派生实际生效的筛选与列表：资料已不存在或类型值非法时回落到全部，
 * 输入中的原始 query 始终原样交给共享 filterProjectExcerpts 做搜索归一。
 */
export function deriveExcerptList(
  model: ProjectExcerptsModel,
  filters: ExcerptFilterState,
): {
  filters: ExcerptFilterState;
  filtered: ProjectExcerpt[];
  active: boolean;
  empty: boolean;
  noResults: boolean;
} {
  const validKind = EXCERPT_KIND_OPTIONS.some((option) => option.value === filters.kind)
    ? filters.kind
    : 'all';
  const sourceExists =
    filters.sourceId !== 'all' && model.sources.some((source) => source.sourceId === filters.sourceId);
  const effective: ExcerptFilterState = {
    query: filters.query,
    sourceId: sourceExists ? filters.sourceId : 'all',
    kind: validKind,
  };
  const filtered = filterProjectExcerpts(model.items, {
    query: effective.query,
    sourceId: effective.sourceId,
    kind: effective.kind,
  });
  return {
    filters: effective,
    filtered,
    active: hasActiveExcerptFilters(effective),
    empty: model.total === 0,
    noResults: model.total > 0 && filtered.length === 0,
  };
}

export function excerptEmptyCopy(hasSources: boolean): {
  title: string;
  description: string;
  actionLabel: string;
} {
  return hasSources
    ? {
        title: '还没有摘录',
        description: '打开资料阅读，选中文字添加高亮或笔记后，就能在这里搜索、回看并转为卡片。',
        actionLabel: '去资料页阅读',
      }
    : {
        title: '还没有摘录',
        description: '先导入 PDF、电子书或视频资料；阅读时添加的高亮与笔记会汇总到摘录本。',
        actionLabel: '导入资料',
      };
}

/** 长笔记只折叠显示摘要；展开返回完整原文，绝不改写或截断已保存的数据。 */
export function excerptNoteView(
  note: string,
  expanded: boolean,
  limit: number = EXCERPT_NOTE_PREVIEW_LIMIT,
): { collapsible: boolean; text: string } {
  const characters = Array.from(typeof note === 'string' ? note : '');
  if (characters.length <= limit) return { collapsible: false, text: typeof note === 'string' ? note : '' };
  return {
    collapsible: true,
    text: expanded ? characters.join('') : `${characters.slice(0, limit).join('')}…`,
  };
}

/** 多条长笔记的展开状态按摘录 id 独立保存，返回新集合不修改旧状态。 */
export function toggleExcerptNote(
  expanded: ReadonlySet<string>,
  id: string,
): ReadonlySet<string> {
  const next = new Set(expanded);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** 只有一个牌组时预选；多个牌组必须由用户手选，默认留空。 */
export function initialExcerptDeckId(deckIds: readonly string[]): string {
  return deckIds.length === 1 ? deckIds[0] : '';
}

/** 弹窗初值来自共享 excerptCardDraft：正面留空，背面有笔记时预填，依据默认出处。 */
export function createExcerptConversionState(
  item: ProjectExcerpt,
  deckIds: readonly string[],
): ExcerptConversionState {
  const draft = excerptCardDraft(item);
  return {
    item,
    deckId: initialExcerptDeckId(deckIds),
    deckError: '',
    front: draft.front,
    back: draft.back,
    basis: draft.basis,
    fieldError: null,
    formError: '',
  };
}

/**
 * 弹窗提交前的共享校验封装：目标牌组缺失单独归属牌组区域，
 * 正背面与依据完全交给共享 validateExcerptCardDraft，返回对应字段错误或裁剪后的值。
 */
export function excerptConversionCheck(
  state: ExcerptConversionState,
  deckIds: readonly string[],
):
  | {
      ok: true;
      deckId: string;
      deckError: '';
      fieldError: null;
      values: ExcerptCardDraft;
    }
  | {
      ok: false;
      deckId: string;
      deckError: string;
      fieldError: ExcerptConversionFieldError | null;
      values: null;
    } {
  const deckId = state.deckId && deckIds.includes(state.deckId) ? state.deckId : '';
  const checked = validateExcerptCardDraft(
    { front: state.front, back: state.back, basis: state.basis },
    state.item.quote,
  );
  const deckError = deckId ? '' : EXCERPT_DECK_REQUIRED_ERROR;
  const fieldError = checked.ok ? null : { field: checked.field, message: checked.error };
  if (!checked.ok || !deckId) {
    return { ok: false, deckId, deckError, fieldError, values: null };
  }
  return { ok: true, deckId, deckError: '', fieldError: null, values: checked.values };
}

/** repo.createCardFromAnnotation 返回 created:false 时的产品内可读说明。 */
export function excerptConversionFailureMessage(reason: ExcerptLinkReason): string {
  if (reason === 'already-converted') {
    return '这条摘录已转卡，无需重复加入；当前草稿已保留，可取消后刷新列表查看。';
  }
  return '该牌组已有相同正反面，请修改题面或换牌组后重试。';
}
