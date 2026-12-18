import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProjectExcerpts,
  type Annotation,
  type ProjectAnnotationRecord,
} from '@zhiyu/storage';
import {
  createExcerptConversionState,
  DEFAULT_EXCERPT_FILTERS,
  deriveExcerptList,
  excerptCardFocusKey,
  excerptConversionCheck,
  excerptConversionFailureMessage,
  excerptConvertFocusKey,
  excerptEmptyCopy,
  excerptMessageOf,
  excerptNoteView,
  excerptSourceFocusKey,
  excerptSummaryText,
  EXCERPT_FRONT_HINT,
  EXCERPT_NO_RESULTS_COPY,
  EXCERPT_SEARCH_PLACEHOLDER,
  hasActiveExcerptFilters,
  initialExcerptDeckId,
  toggleExcerptNote,
} from '../src/excerpts-native.ts';

const now = new Date(2026, 11, 18, 9, 0, 0).getTime();
const longNote = `长笔记：${'需要完整保留的笔记内容。'.repeat(180)}结尾`;

function makeAnnotation(id: string, overrides: Partial<Annotation> = {}): Annotation {
  return {
    id,
    projectId: 'project-a',
    sourceId: 's1',
    kind: 'highlight',
    cfi: '',
    page: 12,
    chapter: '',
    quote: `引文 ${id}`,
    note: '',
    color: 'yellow',
    percent: 30,
    rects: [],
    createdAt: now - 300_000,
    updatedAt: now - 60_000,
    ...overrides,
  };
}

function makeRecord(
  id: string,
  overrides: Partial<Annotation> = {},
  extra: Partial<Omit<ProjectAnnotationRecord, 'annotation'>> = {},
): ProjectAnnotationRecord {
  return {
    annotation: makeAnnotation(id, overrides),
    sourceTitle: '线性代数讲义',
    sourceKind: 'pdf',
    linkedCard: null,
    ...extra,
  };
}

const records: ProjectAnnotationRecord[] = [
  makeRecord('a1', {
    quote: '矩阵的秩等于行空间的维数',
    page: 12,
    note: '',
    updatedAt: now - 60_000,
  }),
  makeRecord(
    'a2',
    {
      kind: 'note',
      sourceId: 's1',
      quote: '可逆矩阵的行列式不为零',
      note: '行列式非零时方阵可逆，需能求逆。',
      page: 15,
      percent: 40,
      color: 'blue',
      updatedAt: now - 120_000,
    },
    {
      linkedCard: {
        id: 'card-1',
        deckId: 'deck-1',
        deckTitle: '线性代数牌组',
        front: '方阵何时可逆？',
      },
    },
  ),
  makeRecord(
    'a3',
    {
      sourceId: 's2',
      kind: 'highlight',
      quote: 'The quick brown fox jumps',
      chapter: 'Chapter 3',
      page: null,
      percent: 48,
      updatedAt: now - 180_000,
    },
    { sourceTitle: '英语精读', sourceKind: 'book' },
  ),
  makeRecord(
    'a4',
    {
      sourceId: 's3',
      kind: 'note',
      quote: '长笔记的引文',
      note: longNote,
      page: 3,
      updatedAt: now - 240_000,
    },
    { sourceTitle: '长笔记资料', sourceKind: 'pdf' },
  ),
  // 书签不进入摘录本，也不计入统计。
  makeRecord('bookmark-1', { kind: 'bookmark', quote: '仅书签', page: 1, updatedAt: now }),
];

const model = buildProjectExcerpts(records, now);

test('共享摘录模型统计与原生摘要文案使用同一口径：总条数/来源/已转卡', () => {
  assert.equal(model.total, 4);
  assert.equal(model.sourceCount, 3);
  assert.equal(model.linkedCount, 1);
  assert.equal(model.highlightCount, 2);
  assert.equal(model.noteCount, 2);
  assert.deepEqual(
    model.items.map((item) => item.id),
    ['a1', 'a2', 'a3', 'a4'],
  );
  assert.equal(
    excerptSummaryText(model),
    '共 4 条摘录 · 来自 3 份资料 · 已转卡 1 条',
  );
  assert.equal(
    excerptSummaryText(buildProjectExcerpts([], now)),
    '共 0 条摘录 · 来自 0 份资料 · 已转卡 0 条',
  );
});

test('deriveExcerptList 用共享 filterProjectExcerpts 搜索引文/笔记/章节/资料，query 原样保留', () => {
  assert.equal(EXCERPT_SEARCH_PLACEHOLDER, '搜索引文、笔记、章节或资料名');
  const all = deriveExcerptList(model, DEFAULT_EXCERPT_FILTERS);
  assert.deepEqual(
    all.filtered.map((item) => item.id),
    ['a1', 'a2', 'a3', 'a4'],
  );
  assert.equal(all.active, false);
  assert.equal(all.empty, false);
  assert.equal(all.noResults, false);

  const byNote = deriveExcerptList(model, { query: '  行列式  非零  ', sourceId: 'all', kind: 'all' });
  assert.deepEqual(byNote.filtered.map((item) => item.id), ['a2']);
  assert.equal(byNote.filters.query, '  行列式  非零  ', '不改写输入法/用户原始查询串');
  assert.equal(byNote.active, true);

  const byChapter = deriveExcerptList(model, { query: 'chapter 3', sourceId: 'all', kind: 'all' });
  assert.deepEqual(byChapter.filtered.map((item) => item.id), ['a3']);

  const bySourceTitle = deriveExcerptList(model, { query: '英语精读', sourceId: 'all', kind: 'all' });
  assert.deepEqual(bySourceTitle.filtered.map((item) => item.id), ['a3']);

  const byLocation = deriveExcerptList(model, { query: '第 12 页', sourceId: 'all', kind: 'all' });
  assert.deepEqual(byLocation.filtered.map((item) => item.id), ['a1']);
  assert.equal(byLocation.active, true);
  assert.equal(hasActiveExcerptFilters(DEFAULT_EXCERPT_FILTERS), false);
  assert.equal(hasActiveExcerptFilters({ ...DEFAULT_EXCERPT_FILTERS, query: '   ' }), false);
});

test('deriveExcerptList 按资料和类型叠加筛选，失效资料筛选回落全部，无结果与无摘录区分', () => {
  const bySource = deriveExcerptList(model, { query: '', sourceId: 's2', kind: 'all' });
  assert.deepEqual(bySource.filtered.map((item) => item.id), ['a3']);
  assert.equal(bySource.active, true);

  const byNoteKind = deriveExcerptList(model, { query: '', sourceId: 'all', kind: 'note' });
  assert.deepEqual(byNoteKind.filtered.map((item) => item.id), ['a2', 'a4']);
  const byHighlight = deriveExcerptList(model, { query: '', sourceId: 'all', kind: 'highlight' });
  assert.deepEqual(byHighlight.filtered.map((item) => item.id), ['a1', 'a3']);

  const combinedEmpty = deriveExcerptList(model, { query: 'quick', sourceId: 's1', kind: 'highlight' });
  assert.deepEqual(combinedEmpty.filtered, []);
  assert.equal(combinedEmpty.noResults, true);
  assert.equal(combinedEmpty.empty, false);
  assert.equal(combinedEmpty.active, true);

  const staleSource = deriveExcerptList(model, { query: '', sourceId: 's-missing', kind: 'all' });
  assert.equal(staleSource.filters.sourceId, 'all');
  assert.equal(staleSource.filtered.length, 4);
  assert.equal(staleSource.active, false);

  const staleSourceWithQuery = deriveExcerptList(model, { query: '行列式', sourceId: 's-missing', kind: 'all' });
  assert.equal(staleSourceWithQuery.filters.sourceId, 'all');
  assert.equal(staleSourceWithQuery.filters.query, '行列式');
  assert.deepEqual(staleSourceWithQuery.filtered.map((item) => item.id), ['a2']);
  assert.equal(staleSourceWithQuery.active, true);

  const emptyModel = buildProjectExcerpts([], now);
  const empty = deriveExcerptList(emptyModel, DEFAULT_EXCERPT_FILTERS);
  assert.equal(empty.empty, true);
  assert.equal(empty.noResults, false);
  assert.deepEqual(empty.filtered, []);
});

test('空态文案区分无摘录（去阅读/导入）与无结果（清除条件）', () => {
  const withSources = excerptEmptyCopy(true);
  assert.equal(withSources.title, '还没有摘录');
  assert.equal(withSources.actionLabel, '去资料页阅读');
  assert.match(withSources.description, /高亮|笔记/);

  const withoutSources = excerptEmptyCopy(false);
  assert.equal(withoutSources.title, '还没有摘录');
  assert.equal(withoutSources.actionLabel, '导入资料');
  assert.match(withoutSources.description, /导入/);

  assert.notEqual(withSources.description, withoutSources.description);
  assert.equal(EXCERPT_NO_RESULTS_COPY.title, '没有匹配的摘录');
  assert.equal(EXCERPT_NO_RESULTS_COPY.actionLabel, '清除搜索和筛选');
  assert.match(EXCERPT_NO_RESULTS_COPY.description, /清除条件/);
});

test('制卡初值来自共享 excerptCardDraft：单牌组预选、多牌组空手选、无牌组留空', () => {
  const a1 = model.items.find((item) => item.id === 'a1')!;
  const a2 = model.items.find((item) => item.id === 'a2')!;
  const a4 = model.items.find((item) => item.id === 'a4')!;

  assert.equal(initialExcerptDeckId([]), '');
  assert.equal(initialExcerptDeckId(['deck-1']), 'deck-1');
  assert.equal(initialExcerptDeckId(['deck-1', 'deck-2']), '');

  const single = createExcerptConversionState(a2, ['deck-1']);
  assert.equal(single.deckId, 'deck-1');
  assert.equal(single.front, '', '正面不预填原文，由用户改写成问题或提示');
  assert.equal(single.back, '行列式非零时方阵可逆，需能求逆。');
  assert.equal(single.basis, '《线性代数讲义》 · 第 15 页');
  assert.equal(single.deckError, '');
  assert.equal(single.fieldError, null);
  assert.equal(single.formError, '');

  const multi = createExcerptConversionState(a1, ['deck-1', 'deck-2']);
  assert.equal(multi.deckId, '', '多个牌组必须手选');
  assert.equal(multi.front, '');
  assert.equal(multi.back, '', '无笔记时背面留空');
  assert.equal(multi.basis, '《线性代数讲义》 · 第 12 页');
  assert.equal(createExcerptConversionState(a1, []).deckId, '');

  const longState = createExcerptConversionState(a4, ['deck-1']);
  assert.ok(longNote.length > 2000);
  assert.equal(longState.back.length, 2000, '背面预填按卡片 2000 字上限截取');
  assert.equal(longState.back, longNote.slice(0, 2000));
  assert.equal(longState.item.note, longNote, '不改写源摘录数据');
  assert.equal(EXCERPT_FRONT_HINT, '改写成问题或提示，勿照抄原文');
});

test('excerptConversionCheck 用共享校验：缺牌组归属牌组区域，字段错误归属对应字段', () => {
  const a2 = model.items.find((item) => item.id === 'a2')!;
  const base = {
    ...createExcerptConversionState(a2, ['deck-1']),
    front: '  方阵可逆的充要条件是什么？  ',
    back: '  行列式不为零。  ',
    basis: '  线性代数讲义 · 第 15 页  ',
  };
  const ok = excerptConversionCheck(base, ['deck-1']);
  assert.deepEqual(ok, {
    ok: true,
    deckId: 'deck-1',
    deckError: '',
    fieldError: null,
    values: {
      front: '方阵可逆的充要条件是什么？',
      back: '行列式不为零。',
      basis: '线性代数讲义 · 第 15 页',
    },
  });

  const missingDeck = excerptConversionCheck({ ...base, deckId: '' }, ['deck-1']);
  assert.equal(missingDeck.ok, false);
  assert.equal(missingDeck.deckError, '请选择目标牌组');
  assert.equal(missingDeck.fieldError, null);
  assert.equal(missingDeck.values, null);

  const removedDeck = excerptConversionCheck({ ...base, deckId: 'deck-old' }, ['deck-1', 'deck-2']);
  assert.equal(removedDeck.ok, false);
  assert.equal(removedDeck.deckId, '');
  assert.equal(removedDeck.deckError, '请选择目标牌组');

  const emptyFront = excerptConversionCheck({ ...base, front: '   ' }, ['deck-1']);
  assert.equal(emptyFront.ok, false);
  assert.deepEqual(emptyFront.fieldError, {
    field: 'front',
    message: '请把正面改写成问题或提示',
  });
  assert.equal(emptyFront.deckError, '');

  const a3 = model.items.find((item) => item.id === 'a3')!;
  const copiedFront = excerptConversionCheck(
    { ...base, item: a3, front: '  THE QUICK   BROWN FOX JUMPS ' },
    ['deck-1'],
  );
  assert.equal(copiedFront.ok, false);
  assert.equal(copiedFront.fieldError?.field, 'front');
  assert.equal(copiedFront.fieldError?.message, '请把正面改写成问题或提示，不要直接使用原文');
  // 换一条引文作为对照：引文与正面不同即可通过，不设伪智能“改写度”校验。
  const differentFront = excerptConversionCheck(
    { ...base, item: a3, front: 'the quick brown fox jumps 之后怎样了？' },
    ['deck-1'],
  );
  assert.equal(differentFront.ok, true, '只拒绝与引文归一后相同的正面');

  const emptyBack = excerptConversionCheck({ ...base, back: '  ' }, ['deck-1']);
  assert.deepEqual(emptyBack.fieldError, { field: 'back', message: '请填写卡片背面' });
  const emptyBasis = excerptConversionCheck({ ...base, basis: ' ' }, ['deck-1']);
  assert.deepEqual(emptyBasis.fieldError, { field: 'basis', message: '请填写卡片依据' });

  const both = excerptConversionCheck(
    { ...base, deckId: '', front: '', back: '', basis: '' },
    ['deck-1', 'deck-2'],
  );
  assert.equal(both.ok, false);
  assert.equal(both.deckError, '请选择目标牌组');
  assert.equal(both.fieldError?.field, 'front');
  const overBasis = excerptConversionCheck({ ...base, basis: '依'.repeat(301) }, ['deck-1']);
  assert.equal(overBasis.fieldError?.field, 'basis');
  assert.equal(overBasis.fieldError?.message, '卡片依据不能超过 300 个字');
});

test('next-step：created:false 文案保留草稿并提示改题面/换牌组，未知异常有可读兜底', () => {
  assert.match(excerptConversionFailureMessage('already-converted'), /已转卡/);
  assert.match(excerptConversionFailureMessage('already-converted'), /草稿已保留/);
  const duplicate = excerptConversionFailureMessage('duplicate');
  assert.match(duplicate, /该牌组已有相同正反面/);
  assert.match(duplicate, /修改题面或换牌组/);
  assert.equal(excerptMessageOf(new Error('  找不到指定的牌组  '), '兜底'), '找不到指定的牌组');
  assert.equal(excerptMessageOf(new Error('   '), '兜底'), '兜底');
  assert.equal(excerptMessageOf(null, '兜底'), '兜底');
  assert.equal(excerptMessageOf(' 自定义 ', '兜底'), '自定义');
});

test('长笔记超过约 180 字折叠摘要，展开返回完整原文；状态按 id 独立', () => {
  const short = '短笔记，完整显示。';
  assert.deepEqual(excerptNoteView(short, false), { collapsible: false, text: short });
  assert.deepEqual(excerptNoteView(short, true), { collapsible: false, text: short });

  const exactly = '记'.repeat(180);
  assert.deepEqual(excerptNoteView(exactly, false), { collapsible: false, text: exactly });

  const long = `${'记'.repeat(180)}后面的内容`;
  const collapsed = excerptNoteView(long, false);
  assert.equal(collapsed.collapsible, true);
  assert.equal(collapsed.text, `${'记'.repeat(180)}…`);
  assert.equal(Array.from(collapsed.text).length, 181);
  const expanded = excerptNoteView(long, true);
  assert.equal(expanded.collapsible, true);
  assert.equal(expanded.text, long, '展开后不截断任何正文');
  assert.equal(excerptNoteView(long, false).text.length < long.length, true);

  const emoji = '📚'.repeat(181);
  const emojiCollapsed = excerptNoteView(emoji, false);
  assert.equal(emojiCollapsed.collapsible, true);
  assert.equal(emojiCollapsed.text, `${'📚'.repeat(180)}…`, '按码点计数，不拆开代理对');
  assert.equal(excerptNoteView(emoji, true).text, emoji);

  const initial: ReadonlySet<string> = new Set();
  const first = toggleExcerptNote(initial, 'a4');
  assert.deepEqual([...first], ['a4']);
  assert.equal(initial.size, 0, '不修改旧集合');
  const both = toggleExcerptNote(first, 'a2');
  assert.deepEqual([...both].sort(), ['a2', 'a4']);
  const closedFirst = toggleExcerptNote(both, 'a4');
  assert.deepEqual([...closedFirst], ['a2'], '多条笔记可独立展开/收起');
  assert.deepEqual([...both].sort(), ['a2', 'a4']);
});

test('摘录稳定焦点键按行区分，供回到原文/转为卡片/查看卡片各自恢复', () => {
  assert.equal(excerptSourceFocusKey('ann-1'), 'excerpt:source:ann-1');
  assert.equal(excerptConvertFocusKey('ann-1'), 'excerpt:convert:ann-1');
  assert.equal(excerptCardFocusKey('ann-1'), 'excerpt:card:ann-1');
  assert.notEqual(excerptSourceFocusKey('ann-1'), excerptSourceFocusKey('ann-2'));
  assert.notEqual(excerptSourceFocusKey('ann-1'), excerptConvertFocusKey('ann-1'));
});
