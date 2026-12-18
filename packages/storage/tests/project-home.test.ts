import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  buildProjectActivity,
  buildProjectHome,
  buildProjectMoreSummary,
  createProjectRepository,
} from '../dist/index.js';

test('项目首页把资料范围写成完整中文目标，并保留章节路径和真实动作', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db, { now: () => 1_800_000_000_000 });
    await repo.migrate();
    const project = await repo.createProject({ title: '线性代数' });
    const chapter = await repo.chapter(project.id, '第一章 向量');
    await repo.chapter(project.id, '1.1 线性空间', chapter);
    const source = await repo.importSource(project.id, async () => ({
      filename: '线性代数讲义.pdf',
      size: 42,
    }));
    await repo.cover(project.id, source, { pages: 12 }, 42);
    await repo.saveTask(project.id, {
      chapter,
      title: '理解子空间',
      source,
      range: '2-5',
    });

    const home = buildProjectHome(await repo.workspace(project.id));
    assert.ok(home.next);
    assert.equal(home.state, 'active');
    assert.deepEqual(home.next.chapterPath, ['第一章 向量']);
    assert.equal(home.next.title, '理解子空间');
    assert.equal(home.next.kindLabel, '资料');
    assert.equal(home.next.detail, '阅读《线性代数讲义.pdf》第 2–5 页');
    assert.deepEqual(home.next.action, {
      label: '开始阅读',
      destination: 'reader',
      targetId: source,
    });
  } finally {
    await db.close?.();
  }
});

test('更多入口摘要统一派生资料、卡片、到期数与待完成测验', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const now = 1_800_000_000_000;
    const repo = createProjectRepository(db, { now: () => now });
    await repo.migrate();
    const project = await repo.createProject({ title: '概率论' });
    const chapter = await repo.chapter(project.id, '随机变量');
    await repo.importSource(project.id, async () => ({ filename: '讲义.pdf', size: 42 }));
    const deck = await repo.saveDeckTask(project.id, { chapter, title: '分布牌组' });
    await repo.createCard(project.id, {
      deckId: deck.deckId,
      front: '伯努利',
      back: '两种结果',
    });
    const quiz = await repo.createQuizTask(project.id, chapter, '期望测验');
    await repo.saveQuizQuestion(project.id, quiz.quizId, {
      type: 'boolean',
      prompt: '期望可以不存在',
      options: ['正确', '错误'],
      answer: [0],
      explanation: '期望为无穷时不存在。',
    });
    assert.deepEqual(
      buildProjectMoreSummary(await repo.workspace(project.id), now),
      {
        sourceCount: 1,
        excerptCount: 0,
        cardCount: 1,
        dueCardCount: 1,
        quizCount: 1,
        questionCount: 1,
        pendingQuizCount: 1,
      },
    );
  } finally {
    await db.close?.();
  }
});

test('最近活动说明对象类型，并为异常时间保留可读回退', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const now = 1_800_000_000_000;
    const repo = createProjectRepository(db, { now: () => now });
    await repo.migrate();
    const project = await repo.createProject({ title: '线性代数' });
    const chapter = await repo.chapter(project.id, '向量');
    const source = await repo.importSource(project.id, async () => ({
      filename: '讲义.pdf',
      size: 42,
    }));
    const deck = await repo.saveDeckTask(project.id, { chapter, title: '概念牌组' });
    const activity = buildProjectActivity(await repo.workspace(project.id), now);
    assert.deepEqual(
      activity.map(({ id, kind, typeLabel }) => ({ id, kind, typeLabel })).sort((a, b) => a.id.localeCompare(b.id)),
      [
        { id: chapter, kind: 'chapter', typeLabel: '章节' },
        { id: deck.taskPointId, kind: 'deck', typeLabel: '牌组任务' },
        { id: source, kind: 'source', typeLabel: '资料' },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
    assert.equal(activity[0].timeLabel, '刚刚');

    const broken = { ...(await repo.workspace(project.id)) };
    broken.recent = [{ ...broken.recent[0], updated_at: Number.NaN }];
    assert.equal(buildProjectActivity(broken, now)[0].timeLabel, '时间未知');
  } finally {
    await db.close?.();
  }
});

test('视频任务把起止秒数写成可读时间范围', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db, { now: () => 1_800_000_000_000 });
    await repo.migrate();
    const project = await repo.createProject({ title: '线性代数' });
    const chapter = await repo.chapter(project.id, '视频课');
    const source = await repo.importSource(project.id, async () => ({
      filename: '特征值演示.mp4',
      size: 42,
    }));
    await repo.cover(project.id, source, { duration: 240 }, 42);
    await repo.saveTask(project.id, {
      chapter,
      title: '观看导入片段',
      source,
      range: '0-90',
    });
    const home = buildProjectHome(await repo.workspace(project.id));
    assert.equal(home.next?.detail, '观看《特征值演示.mp4》0:00–1:30');
    assert.equal(home.next?.action.label, '开始播放');
  } finally {
    await db.close?.();
  }
});

test('下一项牌组与测验给出到期和题量摘要，全部完成后进入完成态', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    let clock = 1_800_000_000_000;
    const repo = createProjectRepository(db, { now: () => clock });
    await repo.migrate();
    const project = await repo.createProject({ title: '概率论' });
    const chapter = await repo.chapter(project.id, '随机变量');
    const deck = await repo.saveDeckTask(project.id, { chapter, title: '分布牌组' });
    await repo.createCard(project.id, {
      deckId: deck.deckId,
      front: '伯努利分布',
      back: '一次试验的两种结果',
    });

    const deckHome = buildProjectHome(await repo.workspace(project.id), clock);
    assert.equal(deckHome.dueCardCount, 1);
    assert.equal(deckHome.next?.kindLabel, '牌组');
    assert.equal(deckHome.next?.detail, '牌组共 1 张卡片，1 张到期');
    assert.deepEqual(deckHome.next?.action, {
      label: '前往复习',
      destination: 'review',
      targetId: deck.deckId,
    });

    const quiz = await repo.createQuizTask(project.id, chapter, '期望测验');
    const quizHome = buildProjectHome(await repo.workspace(project.id), clock);
    assert.equal(quizHome.next?.kindLabel, '牌组');
    await repo.reviewCard(
      project.id,
      (await repo.workspace(project.id)).cards[0].id,
      4,
    );
    const afterReview = buildProjectHome(await repo.workspace(project.id), clock);
    assert.equal(afterReview.next?.kindLabel, '测验');
    assert.equal(afterReview.next?.detail, '尚未添加题目');
    assert.deepEqual(afterReview.next?.action, {
      label: '添加题目',
      destination: 'quizzes',
      targetId: quiz.quizId,
    });
  } finally {
    await db.close?.();
  }
});
