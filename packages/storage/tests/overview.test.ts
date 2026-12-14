import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  createProjectRepository,
  formatRelativeTime,
} from '../dist/index.js';

test('相对时间按分钟、小时、天和绝对日期回退', () => {
  const now = new Date(2026, 11, 14, 21, 12, 0).getTime();
  assert.equal(formatRelativeTime(now, now), '刚刚');
  assert.equal(formatRelativeTime(now - 30_000, now), '刚刚');
  assert.equal(formatRelativeTime(now - 60_000, now), '1 分钟前');
  assert.equal(formatRelativeTime(now - 59 * 60_000, now), '59 分钟前');
  assert.equal(formatRelativeTime(now - 60 * 60_000, now), '1 小时前');
  assert.equal(formatRelativeTime(now - 23 * 60 * 60_000, now), '23 小时前');
  assert.equal(formatRelativeTime(now - 24 * 60 * 60_000, now), '1 天前');
  assert.equal(formatRelativeTime(now - 7 * 24 * 60 * 60_000, now), '7 天前');
  assert.equal(formatRelativeTime(now - 8 * 24 * 60 * 60_000, now), '2026年12月6日');
  assert.equal(formatRelativeTime(now + 60_000, now), '刚刚', '未来时间不应出现负数');
  assert.equal(formatRelativeTime(Number.NaN, now), '');
});

test('项目总览由现有数据派生任务、资料、章节、到期卡片与最近活动', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  let clock = new Date(2026, 11, 1, 9, 0, 0).getTime();
  try {
    const repo = createProjectRepository(db, { now: () => clock });
    await repo.migrate();

    const a = await repo.createProject({ title: '线性代数' });
    clock += 1000;
    const b = await repo.createProject({ title: '英语精读' });

    clock += 1000;
    const chapter = await repo.chapter(a.id, '向量');
    clock += 1000;
    await repo.chapter(a.id, '子章节', chapter);
    clock += 1000;
    const source = await repo.importSource(a.id, async () => ({ filename: '教材.pdf', size: 42 }));
    await repo.cover(a.id, source, { pages: 10 }, 42);
    clock += 1000;
    await repo.saveTask(a.id, { chapter, title: '读第一章', source, range: '1-2' });
    clock += 1000;
    const deck = await repo.saveDeckTask(a.id, { chapter, title: '概念牌组' });
    clock += 1000;
    await repo.createCard(a.id, { deckId: deck.deckId, front: 'A', back: '甲' });
    clock += 1000;
    const paused = await repo.createCard(a.id, { deckId: deck.deckId, front: 'B', back: '乙' });
    await repo.suspendCard(a.id, paused.id, true);
    clock += 1000;
    const reviewed = await repo.createCard(a.id, { deckId: deck.deckId, front: 'C', back: '丙' });
    await repo.reviewCard(a.id, reviewed.id, 4);
    clock += 1000;
    await repo.progress(a.id, source, 2);

    const beforeA = await repo.getProjectOverview(a.id);
    assert.ok(beforeA);
    assert.equal(beforeA.project.title, '线性代数');
    assert.equal(beforeA.totalTasks, 2);
    assert.equal(beforeA.completedTasks, 1, '资料任务点读到范围末尾即完成');
    assert.equal(beforeA.sourceCount, 1);
    assert.equal(beforeA.chapterCount, 2);
    assert.equal(beforeA.dueCardCount, 1, '已暂停与未到期卡片不计入到期数');

    const lastChapterAt = clock + 5000;
    clock = lastChapterAt;
    await repo.chapter(a.id, '最新活动');
    const afterA = await repo.getProjectOverview(a.id);
    assert.ok(afterA);
    assert.equal(afterA.chapterCount, 3);
    assert.equal(afterA.recentActivityAt, lastChapterAt);
    assert.ok(afterA.recentActivityAt >= afterA.project.updatedAt);

    const overviews = await repo.listProjectOverviews();
    const projects = await repo.listProjects();
    assert.deepEqual(
      overviews.map((row) => row.project.id),
      projects.map((project) => project.id),
      '总览顺序沿用项目列表顺序',
    );
    const empty = overviews.find((row) => row.project.id === b.id);
    assert.ok(empty);
    assert.deepEqual(
      {
        totalTasks: empty.totalTasks,
        completedTasks: empty.completedTasks,
        sourceCount: empty.sourceCount,
        chapterCount: empty.chapterCount,
        dueCardCount: empty.dueCardCount,
        recentActivityAt: empty.recentActivityAt,
      },
      { totalTasks: 0, completedTasks: 0, sourceCount: 0, chapterCount: 0, dueCardCount: 0, recentActivityAt: b.updatedAt },
    );

    assert.equal(await repo.getProjectOverview('missing'), null);
    await repo.deleteProject(b.id);
    assert.deepEqual((await repo.listProjectOverviews()).map((row) => row.project.id), [a.id]);
  } finally {
    await db.close?.();
  }
});
