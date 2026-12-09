import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chapterProgress,
  materialProgress,
  nextIncompleteTask,
  projectProgress,
  recentActivity,
} from '../src/project-progress.js';

function state(overrides = {}) {
  return {
    projects: [],
    chapters: [],
    taskPoints: [],
    sources: [],
    decks: [],
    cards: [],
    quizzes: [],
    ...overrides,
  };
}

function materialTask(overrides = {}) {
  return {
    id: 'tp1',
    projectId: 'p1',
    chapterId: 'ch1',
    title: '任务点',
    order: 0,
    type: 'material',
    completedAt: null,
    material: {
      sourceId: 's1',
      locator: { kind: 'pages', start: 1, end: 2 },
      target: { percent: 100 },
    },
    ...overrides,
  };
}

test('视频任务点按指定进度完成', () => {
  const source = { id: 'v1', projectId: 'p1', kind: 'video', duration: 600 };
  const time = materialTask({
    material: { sourceId: 'v1', locator: { kind: 'time', start: 0, end: 300 }, target: { percent: 90 } },
  });
  assert.deepEqual(materialProgress(time, { ...source, position: 269 }), { percent: 89.7, complete: false });
  assert.deepEqual(materialProgress(time, { ...source, position: 270 }), { percent: 90, complete: true });
  assert.deepEqual(materialProgress(time, { ...source, position: 300 }), { percent: 100, complete: true });
  // 播放位置在范围内时按比例折算，起点之前为 0。
  assert.deepEqual(materialProgress(time, { ...source, position: 30 }), { percent: 10, complete: false });
  assert.deepEqual(materialProgress(time, { ...source, position: 0 }), { percent: 0, complete: false });
  assert.equal(materialProgress(time, { ...source, position: 300 }).complete, true);
  // 89.95% 会四舍五入成 90%，但完成判断使用未取整的比例，不能提前完成任务点。
  assert.deepEqual(materialProgress(time, { ...source, position: 269.9 }), { percent: 90, complete: false });

  const part = materialTask({
    material: { sourceId: 'v1', locator: { kind: 'time', start: 60, end: 120 }, target: { percent: 50 } },
  });
  assert.deepEqual(materialProgress(part, { ...source, position: 90 }), { percent: 50, complete: true });
  assert.equal(materialProgress(part, { ...source, position: 89.5 }).complete, false);

  const percent = materialTask({
    material: { sourceId: 'v1', locator: { kind: 'percent', start: 0, end: 50 }, target: { percent: 80 } },
  });
  assert.deepEqual(materialProgress(percent, { ...source, percent: 40 }), { percent: 80, complete: true });
  assert.equal(materialProgress(percent, { ...source, percent: 39 }).complete, false);
  // 只有播放位置和时长时，按 位置/时长 推算出全片百分比再判断。
  const derived = { id: 'v1', projectId: 'p1', kind: 'video', duration: 300, position: 150 };
  assert.deepEqual(materialProgress(percent, derived), { percent: 100, complete: true });
  // 创建任务点时还不知道时长（默认结束时间 300 秒）；拿到真实时长后按 8 秒判断。
  const lateDuration = materialTask({
    material: { sourceId: 'v1', locator: { kind: 'time', start: 0, end: 300 }, target: { percent: 90 } },
  });
  assert.deepEqual(
    materialProgress(lateDuration, { id: 'v1', projectId: 'p1', kind: 'video', duration: 8, position: 8 }),
    { percent: 100, complete: true },
  );
});

test('PDF 任务点读到结束页后完成', () => {
  const source = { id: 'p1', projectId: 'p1', kind: 'pdf', pageCount: 20 };
  const whole = materialTask();
  assert.deepEqual(materialProgress(whole, { ...source, position: 1 }), { percent: 50, complete: false });
  assert.deepEqual(materialProgress(whole, { ...source, position: 2 }), { percent: 100, complete: true });
  // 跳到范围之后仍是 100%，不会超过进度条上限。
  assert.deepEqual(materialProgress(whole, { ...source, position: 9 }), { percent: 100, complete: true });

  const half = materialTask({
    material: { sourceId: 'p1', locator: { kind: 'pages', start: 5, end: 10 }, target: { percent: 50 } },
  });
  assert.equal(materialProgress(half, { ...source, position: 6 }).complete, false);
  assert.deepEqual(materialProgress(half, { ...source, position: 7 }), { percent: 50, complete: true });

  assert.deepEqual(materialProgress(whole, { ...source }), { percent: 0, complete: false });
  assert.equal(materialProgress(whole, { ...source, position: 20 }).complete, true);
});

test('电子书任务点读到章节范围末尾后完成', () => {
  const outline = [
    { chapter: '第一章', start: 0, depth: 0 },
    { chapter: '第二章', start: 25, depth: 0 },
    { chapter: '第三章', start: 60, depth: 0 },
  ];
  const source = {
    id: 'b1', projectId: 'p1', kind: 'book', percent: 30, chapter: '第二章', outline,
  };
  const chapter = materialTask({
    material: { sourceId: 'b1', locator: { kind: 'chapter', chapter: '第二章' }, target: { percent: 100 } },
  });
  assert.equal(materialProgress(chapter, source).complete, false);
  assert.deepEqual(materialProgress(chapter, { ...source, percent: 42.5 }), { percent: 50, complete: false });
  assert.deepEqual(materialProgress(chapter, { ...source, percent: 60 }), { percent: 100, complete: true });
  // 最后一章读到全书末尾才算完成。
  const last = materialTask({
    material: { sourceId: 'b1', locator: { kind: 'chapter', chapter: '第三章' }, target: { percent: 100 } },
  });
  assert.equal(materialProgress(last, { ...source, percent: 99 }).complete, false);
  assert.deepEqual(materialProgress(last, { ...source, percent: 100 }), { percent: 100, complete: true });

  // 已经进入下一章时，即使整书百分比因四舍五入没跨过边界也算读完。
  const rounded = [
    { chapter: '第一章', start: 0, depth: 0 },
    { chapter: '第二章', start: 25, depth: 0 },
    { chapter: '第三章', start: 50.4, depth: 0 },
    { chapter: '第四章', start: 80, depth: 0 },
  ];
  assert.equal(materialProgress(chapter, {
    ...source, outline: rounded, percent: 50, chapter: '第三章',
  }).complete, true);
  assert.equal(materialProgress(chapter, {
    ...source, outline: rounded, percent: 50, chapter: '第二章',
  }).complete, false);

  // 嵌套目录：子小节不是本章的结束边界，同级下一章才是。
  const nested = [
    { chapter: '第一章', start: 0, depth: 0 },
    { chapter: '第一节', start: 0, depth: 1 },
    { chapter: '第二章', start: 50, depth: 0 },
  ];
  const first = materialTask({
    material: { sourceId: 'b1', locator: { kind: 'chapter', chapter: '第一章' }, target: { percent: 100 } },
  });
  assert.deepEqual(materialProgress(first, {
    ...source, outline: nested, percent: 25, chapter: '第一章',
  }), { percent: 50, complete: false });
  assert.deepEqual(materialProgress(first, {
    ...source, outline: nested, percent: 50, chapter: '第二章',
  }), { percent: 100, complete: true });

  // 无法解析起始百分比的目录项保留 null，不能当成从 0% 开始。
  const withNull = [
    { chapter: '第一章', start: 0, depth: 0 },
    { chapter: '第二章', start: null, depth: 0 },
  ];
  const second = materialTask({
    material: { sourceId: 'b1', locator: { kind: 'chapter', chapter: '第二章' }, target: { percent: 100 } },
  });
  assert.equal(materialProgress(second, {
    ...source, outline: withNull, percent: 100, chapter: '第二章',
  }).complete, true);
  assert.equal(materialProgress(second, {
    ...source, outline: withNull, percent: 60, chapter: '第二章',
  }).complete, false);

  // 没有目录边界时退化为：当前章节匹配且进度达到完成标准。
  const fallback = { ...source, outline: [] };
  assert.equal(materialProgress(chapter, { ...fallback, percent: 10 }).complete, false);
  assert.equal(materialProgress(chapter, { ...fallback, percent: 100 }).complete, true);
  assert.equal(materialProgress(chapter, { ...fallback, percent: 100, chapter: '第一章' }).complete, false);
});

test('章节与项目进度按任务点完成度聚合', () => {
  const s = state({
    chapters: [
      { id: 'ch1', projectId: 'p1', parentId: null, title: '第一章', order: 0 },
      { id: 'ch1-1', projectId: 'p1', parentId: 'ch1', title: '第一节', order: 0 },
      { id: 'ch2', projectId: 'p1', parentId: null, title: '第二章', order: 1 },
      { id: 'other', projectId: 'p2', parentId: null, title: '别处', order: 0 },
    ],
    taskPoints: [
      materialTask({ id: 'a', chapterId: 'ch1', completedAt: 100 }),
      materialTask({ id: 'b', chapterId: 'ch1-1' }),
      materialTask({ id: 'c', chapterId: 'ch1-1', completedAt: 100 }),
      materialTask({ id: 'd', chapterId: 'ch2' }),
      materialTask({ id: 'e', projectId: 'p2', chapterId: 'other', completedAt: 100 }),
    ],
  });

  assert.deepEqual(chapterProgress(s, 'ch1'), { total: 3, completed: 2, percent: 67 });
  assert.deepEqual(chapterProgress(s, 'ch1-1'), { total: 2, completed: 1, percent: 50 });
  assert.deepEqual(chapterProgress(s, 'ch2'), { total: 1, completed: 0, percent: 0 });
  assert.deepEqual(chapterProgress(s, 'other'), { total: 1, completed: 1, percent: 100 });
  assert.deepEqual(chapterProgress(s, 'missing'), { total: 0, completed: 0, percent: 0 });

  assert.deepEqual(projectProgress(s, 'p1'), { total: 4, completed: 2, percent: 50 });
  assert.deepEqual(projectProgress(s, 'p2'), { total: 1, completed: 1, percent: 100 });
  assert.deepEqual(projectProgress(s, 'missing'), { total: 0, completed: 0, percent: 0 });
});

test('下一个未完成任务按目录顺序选取', () => {
  const s = state({
    chapters: [
      { id: 'ch1', projectId: 'p1', parentId: null, title: '第一章', order: 0 },
      { id: 'ch1-1', projectId: 'p1', parentId: 'ch1', title: '第一节', order: 0 },
      { id: 'ch2', projectId: 'p1', parentId: null, title: '第二章', order: 1 },
      { id: 'other', projectId: 'p2', parentId: null, title: '别处', order: 0 },
    ],
    taskPoints: [
      materialTask({ id: 'a', chapterId: 'ch1', title: '第一章任务', order: 0, completedAt: 100 }),
      materialTask({ id: 'b', chapterId: 'ch1-1', title: '第一节任务', order: 0 }),
      materialTask({ id: 'c', chapterId: 'ch2', title: '第二章任务', order: 0 }),
      materialTask({ id: 'd', projectId: 'p2', chapterId: 'other', title: '别处任务', order: 0 }),
    ],
  });

  const next = nextIncompleteTask(s, 'p1');
  assert.equal(next.taskPoint.id, 'b');
  assert.deepEqual(next.path, ['第一章', '第一节']);

  s.taskPoints[1].completedAt = 200;
  assert.equal(nextIncompleteTask(s, 'p1').taskPoint.id, 'c');
  s.taskPoints[2].completedAt = 200;
  assert.equal(nextIncompleteTask(s, 'p1'), null);
  assert.equal(nextIncompleteTask(s, 'p2').taskPoint.id, 'd');
});

test('最近活动按时间倒序汇总资料学习与任务完成', () => {
  const now = 1_700_000_000_000;
  const s = state({
    projects: [{ id: 'p1', title: '项目', createdAt: now - 90_000, updatedAt: now - 90_000 }],
    chapters: [
      { id: 'ch1', projectId: 'p1', parentId: null, title: '第一章', order: 0, createdAt: now - 80_000 },
      { id: 'ch2', projectId: 'p1', parentId: null, title: '第二章', order: 1, createdAt: now - 70_000 },
    ],
    taskPoints: [
      materialTask({ id: 'a', chapterId: 'ch1', title: '看视频', completedAt: now - 10_000 }),
      materialTask({ id: 'b', chapterId: 'ch2', title: '读讲义', createdAt: now - 60_000, order: 1 }),
    ],
    sources: [
      { id: 's1', projectId: 'p1', title: '讲义', kind: 'pdf', lastOpened: now - 20_000 },
      { id: 's2', projectId: 'p1', title: '视频', kind: 'video', lastOpened: now - 30_000 },
      { id: 's3', projectId: 'p2', title: '别处资料', kind: 'pdf', lastOpened: now - 1_000 },
    ],
  });

  const activity = recentActivity(s, 'p1', 4);
  assert.deepEqual(activity.map(item => item.label), [
    '完成「看视频」',
    '阅读「讲义」',
    '观看「视频」',
    '新建任务点「读讲义」',
  ]);
  assert.deepEqual(activity.map(item => item.at), [now - 10_000, now - 20_000, now - 30_000, now - 60_000]);
  assert.equal(recentActivity(s, 'p1', 2).length, 2);
  assert.deepEqual(recentActivity(s, 'missing'), []);
});
