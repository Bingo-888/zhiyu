import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  buildProjectCards,
  cardDeletionSummary,
  createProjectRepository,
  deckDeletionSummary,
} from '../dist/index.js';

test('卡片页按牌组派生真实摘要、学习进度与状态徽标，并按到期切换唯一主操作', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    let now = 1_800_000_000_000;
    const repo = createProjectRepository(db, { now: () => now });
    await repo.migrate();
    const project = await repo.createProject({ title: '线性代数' });
    const chapter = await repo.chapter(project.id, '第一章');
    const active = await repo.saveDeckTask(project.id, {
      chapter,
      title: '向量运算',
    });
    const complete = await repo.saveDeckTask(project.id, {
      chapter,
      title: '矩阵运算',
    });

    const due = await repo.createCard(project.id, {
      deckId: active.deckId,
      front: '什么是向量？',
      back: '同时具有大小和方向的量。',
    });
    const scheduled = await repo.createCard(project.id, {
      deckId: active.deckId,
      front: '如何判断线性相关？',
      back: '存在不全为零的线性组合等于零向量。',
      basis: '讲义第 2 页',
    });
    const paused = await repo.createCard(project.id, {
      deckId: active.deckId,
      front: '暂停的卡片',
      back: '暂时不复习。',
    });
    const completedCard = await repo.createCard(project.id, {
      deckId: complete.deckId,
      front: '矩阵乘法满足交换律吗？',
      back: '一般不满足。',
    });

    now += 1_000;
    await repo.reviewCard(project.id, scheduled.id, 3);
    await repo.reviewCard(project.id, completedCard.id, 3);
    await repo.suspendCard(project.id, paused.id, true);

    const model = buildProjectCards(await repo.workspace(project.id), now);
    assert.equal(model.primaryAction, 'review');
    assert.equal(model.primaryLabel, '开始复习');
    assert.equal(model.dueCount, 1);
    assert.equal(model.deckCount, 2);

    const activeView = model.decks.find((item) => item.id === active.deckId);
    assert.ok(activeView);
    assert.deepEqual(
      {
        title: activeView.title,
        cardCount: activeView.cardCount,
        dueCount: activeView.dueCount,
        reviewedCount: activeView.reviewedCount,
        suspendedCount: activeView.suspendedCount,
        remainingCount: activeView.remainingCount,
        progressLabel: activeView.progressLabel,
        statusLabel: activeView.statusLabel,
      },
      {
        title: '向量运算',
        cardCount: 3,
        dueCount: 1,
        reviewedCount: 1,
        suspendedCount: 1,
        remainingCount: 2,
        progressLabel: '已复习 1 / 3 张',
        statusLabel: '待复习 1 张',
      },
    );
    assert.deepEqual(
      Object.fromEntries(activeView.cards.map((card) => [card.front, card.statusLabel])),
      {
        '什么是向量？': '新卡片',
        '如何判断线性相关？': '未到期',
        暂停的卡片: '已暂停',
      },
    );
    assert.equal(activeView.cards.find((card) => card.front === '如何判断线性相关？')?.basis, '讲义第 2 页');

    const completeView = model.decks.find((item) => item.id === complete.deckId);
    assert.ok(completeView);
    assert.equal(completeView.statusLabel, '已完成');
    assert.equal(completeView.cards[0]?.status, 'completed');
    assert.equal(completeView.cards[0]?.statusLabel, '已完成');

    await repo.suspendCard(project.id, due.id, true);
    const withoutDue = buildProjectCards(await repo.workspace(project.id), now);
    assert.equal(withoutDue.dueCount, 0);
    assert.equal(withoutDue.primaryAction, 'createCard');
    assert.equal(withoutDue.primaryLabel, '新增卡片');
  } finally {
    await db.close?.();
  }
});

test('删除牌组和卡片先列出真实影响范围，供产品内确认', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db, { now: () => 1_800_000_000_000 });
    await repo.migrate();
    const project = await repo.createProject({ title: '删除后果' });
    const chapter = await repo.chapter(project.id, '第一章');
    const saved = await repo.saveDeckTask(project.id, {
      chapter,
      title: '边界牌组',
    });
    const card = await repo.createCard(project.id, {
      deckId: saved.deckId,
      front: '边界在哪里？',
      back: '闭区间包含端点。',
    });
    const workspace = await repo.workspace(project.id);

    const deckImpact = deckDeletionSummary(workspace, saved.deckId);
    assert.equal(deckImpact.cardCount, 1);
    assert.equal(deckImpact.taskPointCount, 1);
    assert.deepEqual(deckImpact.lines, [
      '目录任务点「边界牌组」1 个',
      '牌组内抽认卡 1 张',
      '删除后无法恢复',
    ]);

    const cardImpact = cardDeletionSummary(workspace, card.id);
    assert.equal(cardImpact.deckTitle, '边界牌组');
    assert.deepEqual(cardImpact.lines, [
      '抽认卡「边界在哪里？」1 张',
      '牌组和其他卡片保留',
      '删除后无法恢复',
    ]);
  } finally {
    await db.close?.();
  }
});
