import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  buildProjectExcerpts,
  buildProjectMoreSummary,
  createProjectRepository,
  DEFAULT_MIGRATIONS,
  excerptBasisLabel,
  excerptCardDraft,
  excerptLocationLabel,
  filterProjectExcerpts,
  normalizeAnnotation,
  runMigrations,
  validateExcerptCardDraft,
  type Annotation,
  type ProjectAnnotationRecord,
} from '../dist/index.js';
import { applyAiUndo, snapshotChapterDeletion } from '../dist/ai-undo.js';

function annotation(input: Record<string, unknown>): Annotation {
  const result = normalizeAnnotation({
    projectId: 'p1',
    sourceId: 's1',
    createdAt: 1000,
    updatedAt: 1000,
    ...input,
  });
  assert.ok(result, `测试标注应合法：${JSON.stringify(input)}`);
  return result;
}

test('摘录模型排除书签、派生位置与统计，并按最近修改稳定排序', () => {
  const now = new Date(2026, 11, 18, 12, 0, 0).getTime();
  const highlight = annotation({
    id: 'h1',
    kind: 'highlight',
    page: 2,
    chapter: '第一章',
    quote: 'The Limit of a function',
    color: 'yellow',
    percent: 22,
    rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.03 }],
    createdAt: now - 180_000,
    updatedAt: now - 60_000,
  });
  const note = annotation({
    id: 'n1',
    sourceId: 's1',
    kind: 'note',
    page: 3,
    chapter: '第二章',
    quote: '函数在某点的极限',
    note: '极限描述的是趋近过程，不要求在该点有定义。',
    percent: 42,
    rects: [{ x: 0.1, y: 0.3, w: 0.4, h: 0.04 }],
    createdAt: now - 240_000,
    updatedAt: now - 120_000,
  });
  const book = annotation({
    id: 'b1',
    sourceId: 's2',
    kind: 'highlight',
    cfi: 'epubcfi(/6/4!/4/2/2,/1:0,/1:12)',
    chapter: '第二章 函数',
    quote: '极限是微积分的地基',
    color: 'blue',
    percent: 51,
    createdAt: now - 300_000,
    updatedAt: now - 30_000,
  });
  const bookmark = annotation({
    id: 'bm1',
    kind: 'bookmark',
    page: 9,
    quote: '第 9 页',
    percent: 80,
  });
  const records: ProjectAnnotationRecord[] = [
    {
      annotation: highlight,
      sourceTitle: '高等数学',
      sourceKind: 'pdf',
      linkedCard: null,
    },
    {
      annotation: note,
      sourceTitle: '高等数学',
      sourceKind: 'pdf',
      linkedCard: { id: 'c9', deckId: 'd1', deckTitle: '极限牌组', front: '极限是什么？' },
    },
    {
      annotation: book,
      sourceTitle: '数学分析导论',
      sourceKind: 'book',
      linkedCard: null,
    },
    {
      annotation: bookmark,
      sourceTitle: '高等数学',
      sourceKind: 'pdf',
      linkedCard: null,
    },
  ];

  const model = buildProjectExcerpts(records, now);
  assert.deepEqual(model.items.map((item) => item.id), ['b1', 'h1', 'n1']);
  assert.equal(model.total, 3);
  assert.equal(model.highlightCount, 2);
  assert.equal(model.noteCount, 1);
  assert.equal(model.linkedCount, 1);
  assert.equal(model.unlinkedCount, 2);
  assert.equal(model.sourceCount, 2);
  assert.deepEqual(
    model.sources.map((source) => ({ id: source.sourceId, title: source.title, count: source.count })),
    [
      { id: 's2', title: '数学分析导论', count: 1 },
      { id: 's1', title: '高等数学', count: 2 },
    ],
  );
  const highlightItem = model.items.find((item) => item.id === 'h1')!;
  assert.equal(highlightItem.kindLabel, '高亮');
  assert.equal(highlightItem.locationLabel, '第 2 页');
  assert.equal(highlightItem.timeLabel, '1 分钟前');
  assert.equal(highlightItem.sourceKindLabel, 'PDF');
  assert.equal(highlightItem.linkedCard, null);
  const noteItem = model.items.find((item) => item.id === 'n1')!;
  assert.equal(noteItem.kindLabel, '笔记');
  assert.equal(noteItem.linkedCard?.deckTitle, '极限牌组');
  assert.equal(noteItem.linkedCard?.id, 'c9');
  const bookItem = model.items.find((item) => item.id === 'b1')!;
  assert.equal(bookItem.locationLabel, '第二章 函数');
  assert.equal(bookItem.sourceKindLabel, '电子书');

  assert.equal(excerptLocationLabel({ page: null, chapter: '', percent: 56 }, 'pdf'), '约 56%');
  assert.equal(excerptLocationLabel({ page: null, chapter: '', percent: 56 }, 'book'), '约 56%');
  assert.equal(excerptLocationLabel({ page: null, chapter: '', percent: 0 }, 'book'), '电子书');
  assert.deepEqual(buildProjectExcerpts([], now), {
    items: [],
    total: 0,
    highlightCount: 0,
    noteCount: 0,
    linkedCount: 0,
    unlinkedCount: 0,
    sourceCount: 0,
    sources: [],
  });
});

test('摘录搜索按 NFKC/空白归一匹配引文、笔记、章节与资料名，并可组合筛选', () => {
  const now = 5000;
  const make = (id: string, sourceId: string, sourceTitle: string, quote: string, note = '', extra = {}) =>
    ({
      annotation: annotation({
        id,
        sourceId,
        kind: note ? 'note' : 'highlight',
        cfi: `epubcfi(${id})`,
        quote,
        note,
        chapter: '',
        color: note ? '' : 'yellow',
        createdAt: now,
        updatedAt: now,
        ...extra,
      }),
      sourceTitle,
      sourceKind: 'book',
      linkedCard: null,
    }) as ProjectAnnotationRecord;
  const records = [
    make('1', 's1', '线性代数', 'Ｖector　space', '', { chapter: '第一章 向量空间' }),
    make('2', 's2', 'Linear Algebra', 'Norm', '长度与距离的度量', { chapter: '第二章 范数' }),
  ];
  const model = buildProjectExcerpts(records, now);
  assert.deepEqual(filterProjectExcerpts(model.items, { query: 'vector 第一章' }).map((i) => i.id), ['1']);
  assert.deepEqual(filterProjectExcerpts(model.items, { query: 'linear 范数' }).map((i) => i.id), ['2']);
  assert.deepEqual(filterProjectExcerpts(model.items, { sourceId: 's1' }).map((i) => i.id), ['1']);
  assert.deepEqual(filterProjectExcerpts(model.items, { kind: 'note' }).map((i) => i.id), ['2']);
  assert.deepEqual(
    filterProjectExcerpts(model.items, { query: '不存在', sourceId: 's1', kind: 'highlight' }),
    [],
  );
  assert.equal(model.items.length, 2, '筛选不改写输入数组');
});

test('摘录转卡草稿正面留空引导改写、笔记预填为背面，共用校验拒绝照抄并守住长度', () => {
  const quote = 'The Limit of a function';
  const draft = excerptCardDraft({
    sourceTitle: '高等数学',
    locationLabel: '第 2 页',
    note: '  极限描述趋近过程。 ',
  });
  assert.deepEqual(draft, { front: '', back: '极限描述趋近过程。', basis: '《高等数学》 · 第 2 页' });
  assert.equal(excerptCardDraft({ sourceTitle: 'A', locationLabel: '第 1 页', note: '' }).back, '');
  assert.equal(
    excerptCardDraft({ sourceTitle: 'A', locationLabel: '第 1 页', note: '字'.repeat(2500) }).back.length,
    2000,
  );
  const longBasis = excerptBasisLabel({ sourceTitle: '长'.repeat(400), locationLabel: '第 1 页' });
  assert.equal(longBasis.length, 300);
  assert.ok(longBasis.endsWith('…'));

  assert.deepEqual(validateExcerptCardDraft({ ...draft, front: '  ' }, quote), {
    ok: false,
    field: 'front',
    code: 'INVALID_CARD_TEXT',
    error: '请把正面改写成问题或提示',
  });
  const copied = validateExcerptCardDraft({ ...draft, front: '  the LIMIT of a function ' }, quote);
  assert.equal(copied.ok, false);
  if (!copied.ok) assert.equal(copied.field, 'front');
  const missingBack = validateExcerptCardDraft({ front: '极限是什么？', back: '', basis: draft.basis }, '');
  assert.equal(missingBack.ok, false);
  if (!missingBack.ok) assert.equal(missingBack.field, 'back');
  const missingBasis = validateExcerptCardDraft({ front: '极限是什么？', back: '答案', basis: ' ' }, '');
  assert.equal(missingBasis.ok, false);
  if (!missingBasis.ok) assert.equal(missingBasis.field, 'basis');
  const tooLong = validateExcerptCardDraft({ ...draft, front: '问'.repeat(2001) }, quote);
  assert.equal(tooLong.ok, false);
  const valid = validateExcerptCardDraft(
    { front: '  ε–δ 语言怎样定义函数极限？ ', back: ' 对任意 ε… ', basis: '  《高等数学》· 第 2 页 ' },
    quote,
  );
  assert.deepEqual(valid, {
    ok: true,
    values: {
      front: 'ε–δ 语言怎样定义函数极限？',
      back: '对任意 ε…',
      basis: '《高等数学》· 第 2 页',
    },
  });
});

test('真实 Turso v4→v5 仅新增可空关联列与同项目唯一索引，旧卡保留且迁移幂等', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const v4 = DEFAULT_MIGRATIONS.filter((migration) => migration.version <= 4);
    assert.deepEqual(await runMigrations(db, v4, () => 1000), [1, 2, 3, 4]);
    await db.run("INSERT INTO projects (id,title,created_at,updated_at) VALUES ('p1','旧项目',1,1)");
    await db.run("INSERT INTO decks (id,project_id,task_point_id,title,created_at,updated_at) VALUES ('d1','p1','t1','牌组',1,1)");
    await db.run(
      "INSERT INTO cards (id,project_id,deck_id,front,back,created_at,updated_at) VALUES ('c1','p1','d1','旧正面','旧背面',1,1)",
    );
    assert.deepEqual(await runMigrations(db, DEFAULT_MIGRATIONS, () => 2000), [5]);
    assert.deepEqual(await runMigrations(db, DEFAULT_MIGRATIONS, () => 3000), []);
    const columns = await db.all<{ name: string }>('PRAGMA table_info(cards)');
    assert.ok(columns.some((column) => column.name === 'source_annotation_id'));
    const oldCard = await db.get<{ front: string; source_annotation_id: unknown }>(
      "SELECT front, source_annotation_id FROM cards WHERE id='c1'",
    );
    assert.equal(oldCard?.front, '旧正面');
    assert.equal(oldCard?.source_annotation_id ?? null, null);

    await db.run("UPDATE cards SET source_annotation_id='ann1' WHERE id='c1'");
    await db.run(
      "INSERT INTO cards (id,project_id,deck_id,front,back,source_annotation_id,created_at,updated_at) VALUES ('c2','p1','d1','重复关联','背面','ann1',2,2)",
    ).then(
      () => assert.fail('同一项目不应允许两张卡关联同一条摘录'),
      (error: unknown) => assert.match(String(error), /UNIQUE|constraint/i),
    );
    // SQLite/Turso 唯一索引允许多个 NULL，普通旧卡与导入卡不受影响。
    await db.run(
      "INSERT INTO cards (id,project_id,deck_id,front,back,created_at,updated_at) VALUES ('c3','p1','d1','普通卡','背面',3,3)",
    );
  } finally {
    await db.close?.();
  }
});

test('项目摘录视图联结来源和关联卡，真实转卡校验归属/重复并在删标注、删资料与孤儿清理后保留卡片解除关系', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  let clock = new Date(2026, 11, 18, 9, 0, 0).getTime();
  try {
    const repo = createProjectRepository(db, { now: () => clock });
    await repo.migrate();
    const project = await repo.createProject({ title: '高等数学' });
    const other = await repo.createProject({ title: '其他项目' });
    const chapter = await repo.chapter(project.id, '第一章 极限');
    const otherChapter = await repo.chapter(other.id, '第一章');
    const deckA = await repo.saveDeckTask(project.id, { chapter, title: '极限牌组' });
    const deckB = await repo.saveDeckTask(project.id, { chapter, title: '另一牌组' });
    const otherDeck = await repo.saveDeckTask(other.id, { chapter: otherChapter, title: '别项目牌组' });
    const sourceA = await repo.importSource(project.id, async () => ({ filename: '高等数学.pdf', size: 10 }));
    const sourceB = await repo.importSource(project.id, async () => ({ filename: '习题册.pdf', size: 8 }));

    clock += 1000;
    const highlight = await repo.saveAnnotation(project.id, {
      sourceId: sourceA,
      kind: 'highlight',
      page: 2,
      chapter: '第一章 极限',
      quote: '极限的 ε–δ 定义',
      color: 'yellow',
      percent: 20,
      rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.03 }],
    });
    const note = await repo.saveAnnotation(project.id, {
      sourceId: sourceB,
      kind: 'note',
      page: 5,
      chapter: '第二章 连续',
      quote: '连续的定义',
      note: '连续要求极限值等于函数值。',
      percent: 50,
      rects: [{ x: 0.1, y: 0.4, w: 0.3, h: 0.03 }],
    });
    const bookmark = await repo.saveAnnotation(project.id, {
      sourceId: sourceA,
      kind: 'bookmark',
      page: 7,
      quote: '第 7 页',
      percent: 70,
    });

    let records = await repo.listProjectAnnotations(project.id);
    assert.equal(records.length, 3, '项目级原始视图含书签，由纯模型排除');
    let model = buildProjectExcerpts(records, clock);
    assert.equal(model.total, 2);
    assert.equal(model.highlightCount, 1);
    assert.equal(model.noteCount, 1);
    assert.equal(model.linkedCount, 0);
    assert.equal(model.items.every((item) => item.linkedCard === null), true);
    assert.equal((await repo.workspace(project.id)).excerptCount, 2);
    assert.equal(buildProjectMoreSummary(await repo.workspace(project.id), clock).excerptCount, 2);
    assert.equal(records.some((row) => row.annotation.id === bookmark.id), true);

    // 校验归属、草稿规则与重复；失败不写入。
    await assert.rejects(
      () =>
        repo.createCardFromAnnotation(project.id, {
          annotationId: highlight.id,
          deckId: otherDeck.deckId,
          front: '极限的 ε–δ 定义是什么？',
          back: '对任意 ε…',
          basis: '《高等数学》· 第 2 页',
        }),
      /找不到指定的牌组/,
    );
    await assert.rejects(
      () =>
        repo.createCardFromAnnotation(project.id, {
          annotationId: 'missing-annotation',
          deckId: deckA.deckId,
          front: '问题',
          back: '答案',
          basis: '依据',
        }),
      /找不到这条摘录/,
    );
    await assert.rejects(
      () =>
        repo.createCardFromAnnotation(project.id, {
          annotationId: bookmark.id,
          deckId: deckA.deckId,
          front: '问题',
          back: '答案',
          basis: '依据',
        }),
      /找不到这条摘录/,
    );
    await assert.rejects(
      () =>
        repo.createCardFromAnnotation(project.id, {
          annotationId: highlight.id,
          deckId: deckA.deckId,
          front: '  极限的 ε–δ 定义 ',
          back: '答案',
          basis: '依据',
        }),
      /不要直接使用原文/,
    );
    await assert.rejects(
      () =>
        repo.createCardFromAnnotation(other.id, {
          annotationId: highlight.id,
          deckId: otherDeck.deckId,
          front: '问题',
          back: '答案',
          basis: '依据',
        }),
      /找不到这条摘录/,
    );
    assert.equal((await repo.workspace(project.id)).cards.length, 0, '校验失败不产生卡片');

    const created = await repo.createCardFromAnnotation(project.id, {
      annotationId: highlight.id,
      deckId: deckA.deckId,
      front: '怎样用 ε–δ 语言定义函数极限？',
      back: '对任意 ε>0，存在 δ>0…',
      basis: '《高等数学》· 第 2 页',
    });
    assert.equal(created.created, true);
    assert.equal(created.reason, null);
    assert.equal(created.card.sourceAnnotationId, highlight.id);
    assert.equal(created.card.basis, '《高等数学》· 第 2 页');
    assert.equal(created.card.front, '怎样用 ε–δ 语言定义函数极限？');

    // 已有真实关联：即使换牌组/换题面也不重复写入，返回既有卡。
    const again = await repo.createCardFromAnnotation(project.id, {
      annotationId: highlight.id,
      deckId: deckB.deckId,
      front: '换一个题面',
      back: '换一个答案',
      basis: '另一个依据',
    });
    assert.equal(again.created, false);
    if (!again.created) assert.equal(again.reason, 'already-converted');
    assert.equal(again.card.id, created.card.id);
    assert.equal((await repo.workspace(project.id)).cards.length, 1);

    // 目标牌组同正反面去重也不写卡，另一条摘录保持未转卡。
    const duplicate = await repo.createCardFromAnnotation(project.id, {
      annotationId: note.id,
      deckId: deckA.deckId,
      front: '怎样用 ε–δ 语言定义函数极限？',
      back: '对任意 ε>0，存在 δ>0…',
      basis: '《高等数学》· 第 5 页',
    });
    assert.equal(duplicate.created, false);
    if (!duplicate.created) assert.equal(duplicate.reason, 'duplicate');
    assert.equal(duplicate.card.id, created.card.id);
    records = await repo.listProjectAnnotations(project.id);
    model = buildProjectExcerpts(records, clock);
    assert.equal(model.linkedCount, 1);
    assert.equal(model.items.find((item) => item.id === highlight.id)?.linkedCard?.id, created.card.id);
    assert.equal(model.items.find((item) => item.id === highlight.id)?.linkedCard?.deckTitle, '极限牌组');
    assert.equal(model.items.find((item) => item.id === note.id)?.linkedCard, null);

    clock += 1000;
    const createdNote = await repo.createCardFromAnnotation(project.id, {
      annotationId: note.id,
      deckId: deckB.deckId,
      front: '函数在一点连续需要满足什么条件？',
      back: '该点极限存在且等于函数值。',
      basis: '《习题册》· 第 5 页',
    });
    assert.equal(createdNote.created, true);
    // 编辑、暂停、复习与改名不丢真实关联；关系不靠依据文本。
    await repo.updateCard(project.id, createdNote.card.id, { front: '连续的条件是什么？', basis: '新依据' });
    await repo.reviewCard(project.id, createdNote.card.id, 3);
    records = await repo.listProjectAnnotations(project.id);
    const linkedNote = buildProjectExcerpts(records, clock).items.find((item) => item.id === note.id);
    assert.equal(linkedNote?.linkedCard?.id, createdNote.card.id);
    assert.equal(linkedNote?.linkedCard?.front, '连续的条件是什么？');
    assert.equal(buildProjectExcerpts(records, clock).linkedCount, 2);

    // 删除标注：卡片与复习状态保留，只解除来源。
    await repo.deleteAnnotation(project.id, highlight.id);
    let cards = (await repo.workspace(project.id)).cards;
    const keptHighlightCard = cards.find((card) => card.id === created.card.id);
    assert.ok(keptHighlightCard, '删除标注不删除用户的卡片');
    assert.equal(keptHighlightCard.sourceAnnotationId, undefined);
    assert.equal(keptHighlightCard.front, created.card.front);
    records = await repo.listProjectAnnotations(project.id);
    assert.equal(records.some((row) => row.annotation.id === highlight.id), false);
    assert.equal(buildProjectExcerpts(records, clock).linkedCount, 1);

    // 删除资料：关联卡保留且解除关系，FSRS 复习历史不被清空。
    const reviewedBefore = keptHighlightCard.reviews.length;
    await repo.reviewCard(project.id, createdNote.card.id, 3);
    await repo.removeSource(project.id, sourceB);
    cards = (await repo.workspace(project.id)).cards;
    const keptNoteCard = cards.find((card) => card.id === createdNote.card.id);
    assert.ok(keptNoteCard);
    assert.equal(keptNoteCard.sourceAnnotationId, undefined);
    assert.ok(keptNoteCard.reviews.length >= 2, '保留复习历史');
    assert.equal(cards.find((card) => card.id === created.card.id)?.reviews.length, reviewedBefore);
    records = await repo.listProjectAnnotations(project.id);
    assert.equal(records.every((row) => row.annotation.kind === 'bookmark'), true, '来源移除后只余另一来源的书签');
    assert.equal(buildProjectExcerpts(records, clock).total, 0, '高亮/笔记摘录已随来源移除');
    assert.equal((await repo.workspace(project.id)).excerptCount, 0);

    // 删除卡后释放关系：同一标注仍可再次转卡（在新卡上）。
    const sourceC = await repo.importSource(project.id, async () => ({ filename: '第三册.pdf', size: 4 }));
    const third = await repo.saveAnnotation(project.id, {
      sourceId: sourceC,
      kind: 'highlight',
      page: 1,
      quote: '可导必连续',
      color: 'green',
      percent: 10,
      rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.03 }],
    });
    const first = await repo.createCardFromAnnotation(project.id, {
      annotationId: third.id,
      deckId: deckA.deckId,
      front: '可导与连续有什么关系？',
      back: '可导必连续，连续不一定可导。',
      basis: '《第三册》· 第 1 页',
    });
    assert.equal(first.created, true);
    await repo.deleteCard(project.id, first.card.id);
    const second = await repo.createCardFromAnnotation(project.id, {
      annotationId: third.id,
      deckId: deckA.deckId,
      front: '可导一定连续吗？',
      back: '一定；反之不成立。',
      basis: '《第三册》· 第 1 页',
    });
    assert.equal(second.created, true);
    assert.notEqual(second.card.id, first.card.id);

    // 异常残留：来源已丢失的标注被清理时同样先解除关系、保留卡片。
    await db.run("UPDATE annotations SET source_id = 'missing-source' WHERE id = ?", [third.id]);
    await repo.cleanupOrphans();
    const afterCleanup = (await repo.workspace(project.id)).cards.find((card) => card.id === second.card.id);
    assert.ok(afterCleanup, '清理孤儿标注不删除卡片');
    assert.equal(afterCleanup.sourceAnnotationId, undefined);
    assert.equal(buildProjectExcerpts(await repo.listProjectAnnotations(project.id), clock).total, 0);
  } finally {
    await db.close?.();
  }
});

test('AI 撤销恢复被删章节的卡片时：标注已删则关联为空，标注已被重新占用则按冲突整体回滚', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  let clock = new Date(2026, 11, 18, 10, 0, 0).getTime();
  try {
    const repo = createProjectRepository(db, { now: () => ++clock });
    await repo.migrate();
    const project = await repo.createProject({ title: 'AI 撤销与摘录关联' });
    const chapter = await repo.chapter(project.id, '第一章');
    const deck = await repo.saveDeckTask(project.id, { chapter, title: '摘录牌组' });
    const source = await repo.importSource(project.id, async () => ({ filename: '撤销.pdf', size: 10 }));
    const annotation = await repo.saveAnnotation(project.id, {
      sourceId: source,
      kind: 'highlight',
      page: 1,
      quote: '撤销前留下的高亮',
      color: 'yellow',
      percent: 10,
      rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.03 }],
    });
    const converted = await repo.createCardFromAnnotation(project.id, {
      annotationId: annotation.id,
      deckId: deck.deckId,
      front: '撤销章节后，关联卡应该怎样恢复？',
      back: '标注还在就保留真实关联；标注已删就作为普通卡恢复。',
      basis: '《撤销.pdf》· 第 1 页',
    });
    assert.equal(converted.created, true);

    // 模拟 AI 删除章节：快照包含 cards.source_annotation_id，随后章节/牌组/卡片被删除。
    const steps = await snapshotChapterDeletion(db, project.id, chapter);
    await repo.removeNode(project.id, chapter);
    await repo.deleteAnnotation(project.id, annotation.id);
    const changed = await db.transaction((tx) => applyAiUndo(tx, project.id, steps));
    assert.ok(changed > 0);
    const restored = (await repo.workspace(project.id)).cards.find((card) => card.id === converted.card.id);
    assert.ok(restored, '撤销恢复被删章节的卡片');
    assert.equal(restored.front, '撤销章节后，关联卡应该怎样恢复？');
    assert.equal(restored.reviews.length, 0);
    assert.equal(restored.sourceAnnotationId, undefined, '已删除标注不可被撤销复活为悬空关联');

    // 第二个章节：删除后用户把同一标注重新转到仍存在的牌组，再撤销旧删除必须整体冲突回滚。
    const chapterTwo = await repo.chapter(project.id, '第二章');
    const deckTwo = await repo.saveDeckTask(project.id, { chapter: chapterTwo, title: '现有牌组' });
    const annotationTwo = await repo.saveAnnotation(project.id, {
      sourceId: source,
      kind: 'highlight',
      page: 2,
      quote: '重新转卡前的高亮',
      color: 'green',
      percent: 20,
      rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.03 }],
    });
    const oldCard = await repo.createCardFromAnnotation(project.id, {
      annotationId: annotationTwo.id,
      deckId: deck.deckId,
      front: '旧牌组里的问题？',
      back: '旧答案',
      basis: '《撤销.pdf》· 第 2 页',
    });
    const oldSteps = await snapshotChapterDeletion(db, project.id, chapter);
    await repo.removeNode(project.id, chapter);
    const newCard = await repo.createCardFromAnnotation(project.id, {
      annotationId: annotationTwo.id,
      deckId: deckTwo.deckId,
      front: '新牌组里的问题？',
      back: '新答案',
      basis: '《撤销.pdf》· 第 2 页',
    });
    assert.equal(newCard.created, true);
    await assert.rejects(
      () => db.transaction((tx) => applyAiUndo(tx, project.id, oldSteps)),
      /无法撤销/,
    );
    const afterConflict = await repo.workspace(project.id);
    assert.equal(afterConflict.chapters.some((row) => row.id === chapter), false, '失败撤销整体回滚，不恢复旧章节');
    assert.equal(afterConflict.cards.some((card) => card.id === oldCard.card.id), false);
    assert.equal(afterConflict.cards.length, 1, '仍只有用户重新转成的一张卡');
    assert.equal(afterConflict.cards[0].id, newCard.card.id);
    assert.equal(afterConflict.cards[0].sourceAnnotationId, annotationTwo.id);
  } finally {
    await db.close?.();
  }
});
