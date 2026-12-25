import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  buildTodayReviewQueue,
  buildTodayReviewRound,
  createProjectRepository,
  formatUpcomingDue,
  summarizeTodayReviewItems,
  type ProjectRepository,
  type TodayReviewItem,
} from '../dist/index.js';

test('今日复习取有序队列的前 20 张，保留余量且不改动队列', () => {
  const queue = Object.freeze(Array.from({ length: 21 }, (_, index): TodayReviewItem => ({
    id: String(index),
    projectId: index < 19 ? 'linear' : 'english',
    projectTitle: index < 19 ? '线性代数' : '英语精读',
    deckId: 'deck',
    deckTitle: '第一章',
    front: String(index),
    back: '答案',
    schedule: { due: new Date(0) } as TodayReviewItem['schedule'],
    bucket: index < 19 ? 'review' : 'new',
    bucketLabel: index < 19 ? '待复习' : '新卡片',
    dueAt: 0,
    createdAt: index,
  })));
  assert.deepEqual(buildTodayReviewRound([]), { snapshot: [], deferredCount: 0 });
  assert.equal(buildTodayReviewRound(queue.slice(0, 20)).deferredCount, 0);
  const round = buildTodayReviewRound(queue);
  assert.equal(round.deferredCount, 1);
  assert.deepEqual(round.snapshot, queue.slice(0, 20));
  assert.equal(summarizeTodayReviewItems(round.snapshot).newCount, 1);
  assert.equal(queue.length, 21);
});

async function seedProject(
  repo: ProjectRepository,
  title: string,
  decks: readonly string[],
) {
  const project = await repo.createProject({ title });
  const chapter = await repo.chapter(project.id, '第一章');
  const deckIds: Record<string, string> = {};
  for (const deckTitle of decks) {
    const saved = await repo.saveDeckTask(project.id, { chapter, title: deckTitle });
    deckIds[deckTitle] = saved.deckId;
  }
  return { project, deckIds };
}

test('今日复习按统一时钟汇总多项目到期卡：已有学习记录的到期卡优先、新卡随后，并排除暂停与未到期', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  let clock = new Date(2026, 11, 18, 9, 0, 0).getTime();
  try {
    const repo = createProjectRepository(db, { now: () => clock });
    await repo.migrate();

    const algebra = await seedProject(repo, '线性代数', ['向量', '矩阵']);
    clock += 1000;
    const english = await seedProject(repo, '英语精读', ['核心词汇']);

    clock += 1000;
    const firstNew = await repo.createCard(algebra.project.id, {
      deckId: algebra.deckIds['向量'],
      front: '什么是向量？',
      back: '同时具有大小和方向的量。',
      basis: '讲义第 1 页',
    });
    clock += 1000;
    const reviewedDue = await repo.createCard(algebra.project.id, {
      deckId: algebra.deckIds['矩阵'],
      front: '矩阵乘法满足交换律吗？',
      back: '一般不满足。',
      basis: '讲义第 3 页',
    });
    clock += 1000;
    const paused = await repo.createCard(english.project.id, {
      deckId: english.deckIds['核心词汇'],
      front: 'abandon',
      back: '放弃',
    });
    clock += 1000;
    const reviewedLater = await repo.createCard(english.project.id, {
      deckId: english.deckIds['核心词汇'],
      front: 'ephemeral',
      back: '短暂的',
    });
    clock += 1000;
    const secondNew = await repo.createCard(english.project.id, {
      deckId: english.deckIds['核心词汇'],
      front: 'ubiquitous',
      back: '无处不在的',
    });

    await repo.suspendCard(english.project.id, paused.id, true);
    await repo.reviewCard(algebra.project.id, reviewedDue.id, 3);
    clock += 60_000;
    await repo.reviewCard(english.project.id, reviewedLater.id, 3);
    clock += 60_000;
    const firstLater = await repo.reviewCard(algebra.project.id, firstNew.id, 3);
    assert.ok(new Date(firstLater.card.schedule.due).getTime() > clock, '复习后的新卡应进入未来');


    const reviewedDueRow = (await repo.workspace(algebra.project.id)).cards.find(
      (card) => card.id === reviewedDue.id,
    );
    assert.ok(reviewedDueRow);
    const dueAt = new Date(reviewedDueRow.schedule.due).getTime();
    assert.ok(dueAt > clock);
    clock = dueAt + 1000;
    const reviewedLaterNow = (await repo.workspace(english.project.id)).cards.find(
      (card) => card.id === reviewedLater.id,
    );
    const laterDue = new Date(reviewedLaterNow!.schedule.due).getTime();
    assert.ok(laterDue > clock, '测试夹具应只让一张已有学习记录的卡到期');

    const queue = await repo.getTodayReviewQueue();
    assert.equal(queue.now, clock);
    assert.equal(queue.totalDue, 2);
    assert.equal(queue.reviewCount, 1);
    assert.equal(queue.newCount, 1);
    assert.equal(queue.projectCount, 2);
    assert.deepEqual(
      queue.items.map((item) => ({ id: item.id, bucket: item.bucket, project: item.projectTitle, deck: item.deckTitle })),
      [
        { id: reviewedDue.id, bucket: 'review', project: '线性代数', deck: '矩阵' },
        { id: secondNew.id, bucket: 'new', project: '英语精读', deck: '核心词汇' },
      ],
      '已有学习记录的到期卡排在新卡之前，同组内按到期与创建时间稳定排序',
    );
    assert.deepEqual(
      queue.projects.map((row) => ({ title: row.projectTitle, due: row.dueCount, review: row.reviewCount, fresh: row.newCount })),
      [
        { title: '线性代数', due: 1, review: 1, fresh: 0 },
        { title: '英语精读', due: 1, review: 0, fresh: 1 },
      ],
    );
    assert.equal(queue.items[0].basis, '讲义第 3 页');
    assert.equal(queue.items[0].bucketLabel, '待复习');
    assert.equal(queue.items[1].bucketLabel, '新卡片');
    assert.equal(queue.cardCount, 5);
    assert.equal(queue.pausedCount, 1);
    assert.equal(queue.upcomingCount, 2);
    assert.equal(queue.nextDue?.projectId, english.project.id);
    assert.equal(queue.nextDue?.projectTitle, '英语精读');
    assert.equal(queue.nextDue?.at, laterDue);

    const overviews = await repo.listProjectOverviews();
    assert.equal(
      overviews.reduce((total, row) => total + row.dueCardCount, 0),
      queue.totalDue,
      '今日队列总数应与各项目总览的到期数之和一致',
    );


    await repo.reviewCard(algebra.project.id, reviewedDue.id, 3);
    const after = await repo.getTodayReviewQueue();
    assert.equal(after.totalDue, 1);
    assert.deepEqual(after.items.map((item) => item.id), [secondNew.id]);
    assert.equal(after.reviewCount, 0);
    assert.equal(after.newCount, 1);
  } finally {
    await db.close?.();
  }
});

test('今日队列在空库、暂停全部卡片与残留数据下保持可解释', () => {
  const empty = buildTodayReviewQueue({ projects: [], decks: [], cards: [] }, 1000);
  assert.equal(empty.totalDue, 0);
  assert.equal(empty.cardCount, 0);
  assert.equal(empty.nextDue, null);
  assert.deepEqual(empty.items, []);

  const now = 10_000;
  const baseCard = {
    id: 'orphan',
    projectId: 'missing-project',
    deckId: 'missing-deck',
    front: '残留卡片',
    back: '不应出现',
    suspended: false,
    schedule: { due: new Date(now - 1000) },
    reviews: [],
    createdAt: 1,
    updatedAt: 1,
  };
  const orphanOnly = buildTodayReviewQueue(
    {
      projects: [{ id: 'alive', title: '仍然存在' }],
      decks: [],
      cards: [baseCard] as never,
    },
    now,
  );
  assert.equal(orphanOnly.totalDue, 0, '已删除项目的残留卡不进入今日队列');
  assert.equal(orphanOnly.cardCount, 0);

  const pausedOnly = buildTodayReviewQueue(
    {
      projects: [{ id: 'alive', title: '仍然存在' }],
      decks: [{ id: 'deck', projectId: 'alive', title: '暂停牌组' }],
      cards: [
        {
          ...baseCard,
          id: 'paused',
          projectId: 'alive',
          deckId: 'deck',
          suspended: true,
        },
      ] as never,
    },
    now,
  );
  assert.equal(pausedOnly.totalDue, 0);
  assert.equal(pausedOnly.cardCount, 1);
  assert.equal(pausedOnly.pausedCount, 1);
  assert.equal(pausedOnly.upcomingCount, 0);
  assert.equal(pausedOnly.nextDue, null);
});

test('今日队列仅投影真实摘录转卡指针：摘录卡带 sourceAnnotationId，普通/AI/错题/Anki 卡无指针', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  const clock = new Date(2026, 11, 18, 9, 0, 0).getTime();
  try {
    const repo = createProjectRepository(db, { now: () => clock });
    await repo.migrate();
    const project = await repo.createProject({ title: '出处指针' });
    const chapter = await repo.chapter(project.id, '第一章');
    const deck = await repo.saveDeckTask(project.id, { chapter, title: '混合牌组' });
    const source = await repo.importSource(project.id, async () => ({
      filename: '原文.pdf',
      size: 10,
    }));
    const annotation = await repo.saveAnnotation(project.id, {
      sourceId: source,
      kind: 'highlight',
      page: 1,
      quote: '原句',
      color: 'yellow',
      percent: 10,
      rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.04 }],
    });
    const converted = await repo.createCardFromAnnotation(project.id, {
      annotationId: annotation.id,
      deckId: deck.deckId,
      front: '摘录转出的问题？',
      back: '摘录转出的答案。',
      basis: '《原文》· 第 1 页',
    });
    assert.equal(converted.created, true);
    const ordinary = await repo.createCard(project.id, {
      deckId: deck.deckId,
      front: '普通手写卡',
      back: '答案',
      basis: '《原文》· 第 1 页',
    });
    const ai = await repo.createManyCards(project.id, {
      taskPointId: deck.taskPointId,
      cards: [{ front: 'AI 生成卡', back: '答案', basis: 'AI 依据' }],
    });
    const quiz = await repo.createQuizTask(project.id, chapter, '错题小测');
    const question = await repo.saveQuizQuestion(project.id, quiz.quizId, {
      type: 'single',
      prompt: '哪项是偶数？',
      options: ['2', '3'],
      answer: [0],
      explanation: '2 是偶数。',
    });
    const attempt = await repo.submitQuiz(project.id, quiz.quizId, { [question.id]: [1] });
    const beforeQuizCards = (await repo.workspace(project.id)).cards.map((card) => card.id);
    assert.deepEqual(await repo.quizWrongToDeck(project.id, quiz.quizId, attempt.id, deck.deckId), {
      added: 1,
      skipped: 0,
    });
    const wrongCard = (await repo.workspace(project.id)).cards.find(
      (card) => !beforeQuizCards.includes(card.id),
    );
    assert.ok(wrongCard);
    const imported = await repo.importCards(project.id, deck.deckId, [
      { front: 'Anki 导入卡', back: '答案' },
    ]);

    const queue = await repo.getTodayReviewQueue();
    assert.equal(queue.totalDue, 5);
    assert.equal(queue.reviewCount, 0);
    assert.equal(queue.newCount, 5);
    const byId = new Map(queue.items.map((item) => [item.id, item]));
    const convertedItem = byId.get(converted.card.id);
    assert.ok(convertedItem);
    assert.equal(convertedItem.sourceAnnotationId, annotation.id);
    assert.equal('quote' in convertedItem, false, '今日队列只带指针，不附带摘录正文');
    assert.deepEqual(
      queue.items.map((item) => item.id),
      [...queue.items.map((item) => item.id)].sort(),
      '同一到期/创建时间下仍按 id 稳定排序，不因指针改变队列顺序',
    );
    for (const id of [
      ordinary.id,
      ai.cards[0].id,
      wrongCard!.id,
      imported.cards[0].id,
    ]) {
      const item = byId.get(id);
      assert.ok(item, `卡片 ${id} 应进入今日队列`);
      assert.equal(item.sourceAnnotationId, undefined);
      assert.equal('sourceAnnotationId' in item, false, '无真实关联的卡不输出空指针');
    }
  } finally {
    await db.close?.();
  }

  const now = 10_000;
  const pure = buildTodayReviewQueue(
    {
      projects: [{ id: 'p', title: '项目' }],
      decks: [{ id: 'd', projectId: 'p', title: '牌组' }],
      cards: [
        {
          id: 'blank-link',
          projectId: 'p',
          deckId: 'd',
          front: '正面',
          back: '背面',
          sourceAnnotationId: '   ',
          suspended: false,
          schedule: { due: new Date(now - 1000) },
          reviews: [],
          createdAt: now - 2000,
          updatedAt: now - 2000,
        },
      ] as never,
    },
    now,
  );
  assert.equal('sourceAnnotationId' in pure.items[0], false);
});

test('零到期提示用本地日历日表达今天、明天、跨年与无效时间', () => {
  const now = new Date(2026, 11, 18, 15, 0, 0).getTime();
  assert.equal(formatUpcomingDue(new Date(2026, 11, 18, 18, 5, 0).getTime(), now), '今天 18:05');
  assert.equal(formatUpcomingDue(new Date(2026, 11, 19, 9, 0, 0).getTime(), now), '明天 09:00');
  assert.equal(formatUpcomingDue(new Date(2026, 11, 20, 8, 30, 0).getTime(), now), '12月20日 08:30');
  assert.equal(
    formatUpcomingDue(new Date(2027, 0, 1, 0, 0, 0).getTime(), now),
    '2027年1月1日 00:00',
  );
  assert.equal(formatUpcomingDue(Number.NaN, now), '');
});

test('完成摘要按项目 id 聚合，同名项目的牌组不会合并成一项', () => {
  const now = new Date(2026, 11, 18, 9, 0, 0).getTime();
  const cards = ['p1-a', 'p1-b', 'p2-a'].map((id, index) => ({
    id,
    projectId: index < 2 ? 'p1' : 'p2',
    deckId: index < 2 ? 'deck-p1' : 'deck-p2',
    front: `正面 ${id}`,
    back: `背面 ${id}`,
    suspended: false,
    schedule: { due: new Date(now - 3000 + index) },
    reviews: [],
    createdAt: now - 4000 + index,
    updatedAt: now - 4000 + index,
  }));
  const queue = buildTodayReviewQueue(
    {
      projects: [
        { id: 'p1', title: '同名项目' },
        { id: 'p2', title: '同名项目' },
      ],
      decks: [
        { id: 'deck-p1', projectId: 'p1', title: '核心' },
        { id: 'deck-p2', projectId: 'p2', title: '核心' },
      ],
      cards: cards as never,
    },
    now,
  );
  const summary = summarizeTodayReviewItems(queue.items);
  assert.equal(summary.total, 3);
  assert.equal(summary.reviewCount, 0);
  assert.equal(summary.newCount, 3);
  assert.deepEqual(
    summary.origins.map((row) => ({ id: row.projectId, count: row.count })),
    [
      { id: 'p1', count: 2 },
      { id: 'p2', count: 1 },
    ],
    '两个同名项目仍按各自 id 统计',
  );
  assert.deepEqual(summarizeTodayReviewItems([]), {
    total: 0,
    reviewCount: 0,
    newCount: 0,
    origins: [],
  });
});

test('今日队列只投影仍存活且同项目的摘录关系，不信任卡片行里的失联或跨项目指针', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  const clock = new Date(2026, 11, 18, 9, 0, 0).getTime();
  try {
    const repo = createProjectRepository(db, { now: () => clock });
    await repo.migrate();
    const seedLinked = async (title: string, filename: string, quote: string) => {
      const project = await repo.createProject({ title });
      const chapter = await repo.chapter(project.id, '第一章');
      const deck = await repo.saveDeckTask(project.id, { chapter, title: '牌组' });
      const source = await repo.importSource(project.id, async () => ({ filename, size: 10 }));
      const annotation = await repo.saveAnnotation(project.id, {
        sourceId: source,
        kind: 'note',
        page: 1,
        quote,
        note: '笔记',
        color: 'blue',
        percent: 10,
        rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.04 }],
      });
      const converted = await repo.createCardFromAnnotation(project.id, {
        annotationId: annotation.id,
        deckId: deck.deckId,
        front: `问题：${title}`,
        back: `答案：${title}`,
        basis: `《${filename}》· 第 1 页`,
      });
      assert.equal(converted.created, true);
      return { project, annotation, cardId: converted.card.id };
    };
    const own = await seedLinked('本项目', '原文甲.pdf', '甲的原文');
    const foreign = await seedLinked('另一个项目', '原文乙.pdf', '乙的原文');
    const itemOf = async () => (await repo.getTodayReviewQueue()).items.find((item) => item.id === own.cardId);

    assert.equal((await itemOf())?.sourceAnnotationId, own.annotation.id, '真实同项目关联才进入投影');


    await db.run('UPDATE cards SET source_annotation_id = ? WHERE project_id = ? AND id = ?', [
      foreign.annotation.id,
      own.project.id,
      own.cardId,
    ]);
    let stale = await itemOf();
    assert.ok(stale);
    assert.equal('sourceAnnotationId' in stale, false);
    assert.equal((await repo.getCardProvenance(own.project.id, own.cardId)).status, 'unavailable');


    await db.run('UPDATE cards SET source_annotation_id = ? WHERE project_id = ? AND id = ?', [
      own.annotation.id,
      own.project.id,
      own.cardId,
    ]);
    await db.run('DELETE FROM annotations WHERE project_id = ? AND id = ?', [own.project.id, own.annotation.id]);
    stale = await itemOf();
    assert.ok(stale);
    assert.equal('sourceAnnotationId' in stale, false);
    assert.equal((await repo.getCardProvenance(own.project.id, own.cardId)).status, 'unavailable');
    assert.equal((await repo.getTodayReviewQueue()).totalDue, 2, '证明无效不改变到期队列与统计');
  } finally {
    await db.close?.();
  }
});
