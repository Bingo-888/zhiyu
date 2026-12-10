import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PERMISSION_MODE,
  MAX_PROJECT_TITLE_LENGTH,
  MAX_SOURCE_TITLE_LENGTH,
  PERMISSION_MODES,
  applyProjectOperation,
  createProjectExecutor,
  inverseProjectChanges,
  isDangerousOperation,
  normalizePermissionMode,
  normalizeProject,
  sourceReferences,
} from '../src/project-ops.js';
import {
  formatActivityTime,
  formatTaskProgress,
  projectSummary,
  sortProjects,
} from '../src/project-summary.js';

function outlineState(overrides = {}) {
  return emptyState({
    projects: [
      normalizeProject({ id: 'p1', title: '项目一', createdAt: 1000, updatedAt: 1000 }),
      normalizeProject({ id: 'p2', title: '项目二', createdAt: 1000, updatedAt: 1000 }),
    ],
    sources: [
      {
        id: 'pdf1', projectId: 'p1', kind: 'pdf', title: '讲义', filename: 'a.pdf',
        size: 10, pageCount: 20, created: 1000, updatedAt: 1000,
      },
      {
        id: 'book1', projectId: 'p1', kind: 'book', title: '电子书', filename: 'b.epub',
        size: 10, created: 1000, updatedAt: 1000,
      },
      {
        id: 'video1', projectId: 'p1', kind: 'video', title: '视频', filename: 'c.mp4',
        size: 10, duration: 300, created: 1000, updatedAt: 1000,
      },
      {
        id: 'other-source', projectId: 'p2', kind: 'pdf', title: '别的项目资料', filename: 'd.pdf',
        size: 10, pageCount: 5, created: 1000, updatedAt: 1000,
      },
    ],
    chapters: [
      { id: 'ch1', projectId: 'p1', parentId: null, title: '第一章', order: 0, createdAt: 1000, updatedAt: 1000 },
      { id: 'ch2', projectId: 'p1', parentId: null, title: '第二章', order: 1, createdAt: 1000, updatedAt: 1000 },
      { id: 'ch-other', projectId: 'p2', parentId: null, title: '别的章节', order: 0, createdAt: 1000, updatedAt: 1000 },
    ],
    ...overrides,
  });
}

function chapterIds(state) {
  return state.chapters.map(item => item.id);
}

function chapterOrders(state, parentId = null) {
  return state.chapters
    .filter(item => item.projectId === 'p1' && (item.parentId ?? null) === parentId)
    .sort((a, b) => a.order - b.order)
    .map(item => item.id + ':' + item.order);
}

test('chapter.create 支持三级章节并拒绝第四级', () => {
  const initial = outlineState();
  const root = applyProjectOperation(initial, {
    type: 'chapter.create', projectId: 'p1', id: 'root', title: '  第一章  ',
  }, { now: 2000 });
  assert.equal(root.ok, true);
  assert.equal(root.danger, false);
  assert.equal(root.chapter.title, '第一章');
  assert.equal(root.chapter.parentId, null);
  assert.equal(root.chapter.order, 2, '新顶级章节追加到同级末尾');
  assert.equal(root.chapter.createdAt, 2000);
  assert.deepEqual(root.changes.put.chapters, [root.chapter]);

  const third = applyProjectOperation(initial, {
    type: 'chapter.create', projectId: 'p1', id: 'lvl2', parentId: 'ch1', title: '第一节',
  }, { now: 3000 });
  assert.equal(third.ok, true);
  assert.equal(third.chapter.parentId, 'ch1');
  assert.equal(third.chapter.order, 0, '新章节追加到同级末尾');

  // 用三个连续层级验证深度：第一章 → 第一节 → 一、定义，第四级被拒绝。
  let state = initial;
  const chain = [
    { id: 'l1', title: '第一章', parentId: null },
    { id: 'l2', title: '第一节', parentId: 'l1' },
    { id: 'l3', title: '一、定义', parentId: 'l2' },
  ];
  for (const [index, spec] of chain.entries()) {
    const outcome = applyProjectOperation(state, {
      type: 'chapter.create', projectId: 'p1', ...spec,
    }, { now: 4000 + index });
    assert.equal(outcome.ok, true);
    state = outcome.nextState;
  }
  const fourth = applyProjectOperation(state, {
    type: 'chapter.create', projectId: 'p1', parentId: 'l3', title: '第四级',
  }, { now: 5000 });
  assert.equal(fourth.ok, false);
  assert.equal(fourth.code, 'MAX_CHAPTER_DEPTH');
  assert.match(fourth.error, /三级/);
  assert.equal(fourth.nextState, null);

  const failures = [
    [{ type: 'chapter.create', projectId: 'p1', title: '   ' }, 'INVALID_TITLE'],
    [{ type: 'chapter.create', projectId: 'p1', title: 'x'.repeat(121) }, 'INVALID_TITLE'],
    [{ type: 'chapter.create', projectId: '', title: '第一章' }, 'INVALID_PROJECT_ID'],
    [{ type: 'chapter.create', projectId: 'missing', title: '第一章' }, 'PROJECT_NOT_FOUND'],
    [{ type: 'chapter.create', projectId: 'p1', parentId: 'missing', title: '第一章' }, 'CHAPTER_NOT_FOUND'],
    [{ type: 'chapter.create', projectId: 'p1', parentId: 'ch-other', title: '第一章' }, 'CHAPTER_NOT_FOUND'],
    [{ type: 'chapter.create', projectId: 'p1', id: 'ch1', title: '重复' }, 'DUPLICATE_CHAPTER_ID'],
  ];
  for (const [op, code] of failures) {
    const outcome = applyProjectOperation(initial, op, { now: 6000 });
    assert.equal(outcome.ok, false, code);
    assert.equal(outcome.code, code);
  }
});

test('chapter.update 改名与跨父章节移动，拒绝成环和超深', () => {
  const initial = outlineState();
  const renamed = applyProjectOperation(initial, {
    type: 'chapter.update', chapterId: 'ch1', title: '  新第一章  ',
  }, { now: 5000 });
  assert.equal(renamed.ok, true);
  assert.equal(renamed.danger, false);
  assert.equal(renamed.chapter.title, '新第一章');
  assert.equal(renamed.chapter.updatedAt, 5000);
  assert.equal(renamed.changes.put.chapters[0].title, '新第一章');

  // 把第二章移动到第一章下：旧同级重新编号，新同级追加到末尾。
  const moved = applyProjectOperation(initial, {
    type: 'chapter.update', chapterId: 'ch2', parentId: 'ch1',
  }, { now: 6000 });
  assert.equal(moved.ok, true);
  assert.equal(moved.danger, true);
  assert.equal(moved.chapter.parentId, 'ch1');
  assert.equal(moved.chapter.order, 0);
  assert.deepEqual(chapterOrders(moved.nextState), ['ch1:0']);
  assert.deepEqual(chapterOrders(moved.nextState, 'ch1'), ['ch2:0']);
  assert.deepEqual(moved.changes.put.chapters.map(item => item.id).sort(), ['ch2']);
  assert.equal(initial.chapters.find(item => item.id === 'ch2').parentId, null, '操作不应修改传入状态');

  const backToRoot = applyProjectOperation(moved.nextState, {
    type: 'chapter.update', chapterId: 'ch2', parentId: null,
  }, { now: 6500 });
  assert.equal(backToRoot.ok, true);
  assert.equal(backToRoot.danger, true);
  assert.equal(backToRoot.chapter.parentId, null);
  assert.deepEqual(chapterOrders(backToRoot.nextState), ['ch1:0', 'ch2:1']);

  const toRoot = applyProjectOperation({
    ...initial,
    chapters: [{ ...initial.chapters[0], parentId: null }],
  }, { type: 'chapter.update', chapterId: 'ch1', parentId: null }, { now: 7000 });
  assert.equal(toRoot.code, 'NO_CHANGE');

  const cyclingInitial = outlineState({
    chapters: [
      { id: 'a', projectId: 'p1', parentId: null, title: 'A', order: 0 },
      { id: 'b', projectId: 'p1', parentId: 'a', title: 'B', order: 0 },
      { id: 'c', projectId: 'p1', parentId: 'b', title: 'C', order: 0 },
    ],
  });
  const cycle = applyProjectOperation(cyclingInitial, {
    type: 'chapter.update', chapterId: 'a', parentId: 'c',
  }, { now: 8000 });
  assert.equal(cycle.ok, false);
  assert.equal(cycle.code, 'INVALID_TARGET');
  const self = applyProjectOperation(cyclingInitial, {
    type: 'chapter.update', chapterId: 'a', parentId: 'a',
  }, { now: 8000 });
  assert.equal(self.ok, false);
  assert.equal(self.code, 'INVALID_TARGET');

  const tooDeep = applyProjectOperation({
    ...cyclingInitial,
    chapters: [...cyclingInitial.chapters, { id: 'd', projectId: 'p1', parentId: null, title: 'D', order: 1 }],
  }, { type: 'chapter.update', chapterId: 'a', parentId: 'd' }, { now: 9000 });
  assert.equal(tooDeep.ok, false);
  assert.equal(tooDeep.code, 'MAX_CHAPTER_DEPTH');
  assert.match(tooDeep.error, /三级/);

  const noChange = applyProjectOperation(initial, { type: 'chapter.update', chapterId: 'ch1' }, { now: 9000 });
  assert.equal(noChange.code, 'NO_CHANGE');
});

test('chapter.move 上移下移保持同级顺序稳定', () => {
  const initial = outlineState({
    chapters: [
      { id: 'a', projectId: 'p1', parentId: null, title: 'A', order: 0 },
      { id: 'b', projectId: 'p1', parentId: null, title: 'B', order: 1 },
      { id: 'c', projectId: 'p1', parentId: null, title: 'C', order: 2 },
    ],
  });
  const down = applyProjectOperation(initial, {
    type: 'chapter.move', chapterId: 'a', direction: 'down',
  }, { now: 5000 });
  assert.equal(down.ok, true);
  assert.equal(down.danger, false);
  assert.deepEqual(chapterOrders(down.nextState), ['b:0', 'a:1', 'c:2']);
  assert.equal(down.chapter.updatedAt, 5000);

  const up = applyProjectOperation(down.nextState, {
    type: 'chapter.move', chapterId: 'c', direction: 'up',
  }, { now: 6000 });
  assert.deepEqual(chapterOrders(up.nextState), ['b:0', 'c:1', 'a:2']);

  const first = applyProjectOperation(initial, { type: 'chapter.move', chapterId: 'a', direction: 'up' });
  assert.equal(first.ok, false);
  assert.equal(first.code, 'ALREADY_FIRST');
  const last = applyProjectOperation(initial, { type: 'chapter.move', chapterId: 'c', direction: 'down' });
  assert.equal(last.code, 'ALREADY_LAST');
  const invalid = applyProjectOperation(initial, { type: 'chapter.move', chapterId: 'a', direction: 'sideways' });
  assert.equal(invalid.code, 'INVALID_MOVE');
});

test('chapter.delete 级联删除子章节与任务点并标记危险', () => {
  const initial = outlineState({
    chapters: [
      { id: 'ch1', projectId: 'p1', parentId: null, title: '第一章', order: 0 },
      { id: 'ch1a', projectId: 'p1', parentId: 'ch1', title: '第一节', order: 0 },
      { id: 'ch1a1', projectId: 'p1', parentId: 'ch1a', title: '一、定义', order: 0 },
      { id: 'ch2', projectId: 'p1', parentId: null, title: '第二章', order: 1 },
    ],
    taskPoints: [
      { id: 't1', projectId: 'p1', chapterId: 'ch1', title: '根任务', order: 0 },
      { id: 't2', projectId: 'p1', chapterId: 'ch1a1', title: '深层任务', order: 0 },
      { id: 't3', projectId: 'p1', chapterId: 'ch2', title: '保留任务', order: 0 },
    ],
  });
  assert.equal(isDangerousOperation({ type: 'chapter.delete', chapterId: 'ch1' }), true);

  const deleted = applyProjectOperation(initial, { type: 'chapter.delete', chapterId: 'ch1' }, { now: 5000 });
  assert.equal(deleted.ok, true);
  assert.equal(deleted.danger, true);
  assert.deepEqual(chapterIds(deleted.nextState), ['ch2']);
  assert.deepEqual(deleted.nextState.taskPoints.map(item => item.id), ['t3']);
  assert.deepEqual(deleted.changes.remove.chapters.sort(), ['ch1', 'ch1a', 'ch1a1']);
  assert.deepEqual(deleted.changes.remove.taskPoints.sort(), ['t1', 't2']);
  assert.equal(deleted.removedChapters, 3);
  assert.equal(deleted.removedTaskPoints, 2);
  assert.deepEqual(deleted.nextState.chapters.map(item => item.id + ':' + item.order), ['ch2:0'], '根章节剩余项重新编号');
  assert.deepEqual(deleted.changes.put.chapters.map(item => item.id + ':' + item.order), ['ch2:0'],
    '重新编号需要持久化');
  assert.match(deleted.warnings.join(''), /子章节/);

  const missing = applyProjectOperation(initial, { type: 'chapter.delete', chapterId: 'missing' });
  assert.equal(missing.code, 'CHAPTER_NOT_FOUND');
});

test('chapter 操作通过执行器提交并更新内存状态', async () => {
  const commits = [];
  const runOperation = createProjectExecutor(async changes => { commits.push(changes); });
  const state = outlineState();
  const created = await runOperation(state, {
    type: 'chapter.create', projectId: 'p1', title: '新章节',
  }, { now: 5000 });
  assert.equal(created.ok, true);
  assert.equal(state.chapters.filter(item => item.projectId === 'p1').length, 3);
  assert.equal(commits.length, 1);
  assert.deepEqual(commits[0].put.chapters.map(item => item.title), ['新章节']);

  await runOperation(state, { type: 'chapter.move', chapterId: created.chapter.id, direction: 'up' }, { now: 6000 });
  assert.equal(state.chapters.find(item => item.id === created.chapter.id).order, 1);
  assert.equal(commits.length, 2);

  await runOperation(state, { type: 'chapter.delete', chapterId: created.chapter.id });
  assert.equal(state.chapters.filter(item => item.projectId === 'p1').length, 2);
  assert.equal(commits.length, 3);
});

test('taskPoint.create 引用资料范围并校验类型与范围', () => {
  const initial = outlineState();
  const pdf = applyProjectOperation(initial, {
    type: 'taskPoint.create', projectId: 'p1', chapterId: 'ch1', id: 't1',
    title: '  阅读讲义  ',
    material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 20 } },
  }, { now: 2000 });
  assert.equal(pdf.ok, true);
  assert.equal(pdf.danger, false);
  assert.equal(pdf.taskPoint.type, 'material');
  assert.equal(pdf.taskPoint.title, '阅读讲义');
  assert.equal(pdf.taskPoint.chapterId, 'ch1');
  assert.equal(pdf.taskPoint.order, 0);
  assert.equal(pdf.taskPoint.completedAt, null);
  assert.deepEqual(pdf.taskPoint.material, {
    sourceId: 'pdf1',
    locator: { kind: 'pages', start: 1, end: 20 },
    target: { percent: 100 },
  });
  assert.deepEqual(pdf.changes.put.taskPoints, [pdf.taskPoint]);

  const video = applyProjectOperation(initial, {
    type: 'taskPoint.create', projectId: 'p1', chapterId: 'ch2', title: '看视频',
    material: { sourceId: 'video1', locator: { kind: 'time', start: 0, end: 300 } },
  }, { now: 3000 });
  assert.equal(video.ok, true);
  assert.deepEqual(video.taskPoint.material.target, { percent: 90 });

  const book = applyProjectOperation(pdf.nextState, {
    type: 'taskPoint.create', projectId: 'p1', chapterId: 'ch1', title: '读第二章',
    material: { sourceId: 'book1', locator: { kind: 'chapter', chapter: '第二章' } },
  }, { now: 4000 });
  assert.equal(book.ok, true);
  assert.deepEqual(book.taskPoint.material.locator, { kind: 'chapter', chapter: '第二章' });
  assert.equal(book.taskPoint.order, 1, '同一章节的任务点按创建顺序追加');

  const failures = [
    [{ chapterId: 'missing', title: '任务', material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } } }, 'CHAPTER_NOT_FOUND'],
    [{ chapterId: 'ch-other', title: '任务', material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } } }, 'CHAPTER_NOT_FOUND'],
    [{ chapterId: 'ch1', title: '任务' }, 'INVALID_MATERIAL'],
    [{ chapterId: 'ch1', title: '任务', material: { sourceId: 'missing', locator: { kind: 'pages', start: 1, end: 2 } } }, 'SOURCE_NOT_FOUND'],
    [{ chapterId: 'ch1', title: '任务', material: { sourceId: 'other-source', locator: { kind: 'pages', start: 1, end: 2 } } }, 'SOURCE_NOT_FOUND'],
    [{ chapterId: 'ch1', title: '任务', material: { sourceId: 'pdf1', locator: { kind: 'chapter', chapter: '一' } } }, 'RANGE_KIND_MISMATCH'],
    [{ chapterId: 'ch1', title: '任务', material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 0, end: 2 } } }, 'INVALID_RANGE'],
    [{ chapterId: 'ch1', title: '任务', taskType: 'essay' }, 'UNSUPPORTED_TASK_TYPE'],
    [{ chapterId: 'ch1', title: '任务', taskType: 'deck', material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } } }, 'INVALID_MATERIAL'],
    [{ chapterId: 'ch1', title: '  ', material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } } }, 'INVALID_TITLE'],
  ];
  for (const [op, code] of failures) {
    const outcome = applyProjectOperation(initial, {
      type: 'taskPoint.create', projectId: 'p1', ...op,
    }, { now: 5000 });
    assert.equal(outcome.ok, false, code);
    assert.equal(outcome.code, code);
  }
  const duplicate = applyProjectOperation(pdf.nextState, {
    type: 'taskPoint.create', projectId: 'p1', chapterId: 'ch1', title: '重复', id: 't1',
    material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } },
  }, { now: 5000 });
  assert.equal(duplicate.code, 'DUPLICATE_TASK_POINT_ID');
});

test('taskPoint.update 改名、改范围与跨章节移动', () => {
  const initial = outlineState({
    taskPoints: [
      {
        id: 't1', projectId: 'p1', chapterId: 'ch1', title: '旧任务', order: 0, type: 'material',
        material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 5 }, target: { percent: 100 } },
        createdAt: 1000,
      },
      {
        id: 't2', projectId: 'p1', chapterId: 'ch1', title: '第二个任务', order: 1, type: 'material',
        material: { sourceId: 'book1', locator: { kind: 'chapter', chapter: '一' }, target: { percent: 100 } },
        createdAt: 2000,
      },
    ],
  });

  const renamed = applyProjectOperation(initial, {
    type: 'taskPoint.update', taskPointId: 't1', title: '  新任务  ',
  }, { now: 5000 });
  assert.equal(renamed.ok, true);
  assert.equal(renamed.danger, false);
  assert.equal(renamed.taskPoint.title, '新任务');
  assert.deepEqual(renamed.taskPoint.material, initial.taskPoints[0].material);
  assert.equal(renamed.taskPoint.updatedAt, 5000);

  const reranged = applyProjectOperation(initial, {
    type: 'taskPoint.update', taskPointId: 't1',
    material: { sourceId: 'video1', locator: { kind: 'percent', start: 0, end: 50 }, target: { percent: 80 } },
  }, { now: 6000 });
  assert.equal(reranged.ok, true);
  assert.equal(reranged.taskPoint.title, '旧任务');
  assert.deepEqual(reranged.taskPoint.material, {
    sourceId: 'video1',
    locator: { kind: 'percent', start: 0, end: 50 },
    target: { percent: 80 },
  });

  const moved = applyProjectOperation(initial, {
    type: 'taskPoint.update', taskPointId: 't1', chapterId: 'ch2',
  }, { now: 7000 });
  assert.equal(moved.ok, true);
  assert.equal(moved.danger, true);
  assert.equal(moved.taskPoint.chapterId, 'ch2');
  assert.equal(moved.taskPoint.order, 0);
  assert.deepEqual(
    moved.nextState.taskPoints.filter(item => item.chapterId === 'ch1').map(item => item.id + ':' + item.order),
    ['t2:0'],
  );

  const noChange = applyProjectOperation(initial, { type: 'taskPoint.update', taskPointId: 't1' }, { now: 8000 });
  assert.equal(noChange.code, 'NO_CHANGE');
  const missing = applyProjectOperation(initial, { type: 'taskPoint.update', taskPointId: 'missing', title: 'A' });
  assert.equal(missing.code, 'TASK_POINT_NOT_FOUND');
  const badChapter = applyProjectOperation(initial, {
    type: 'taskPoint.update', taskPointId: 't1', chapterId: 'missing',
  });
  assert.equal(badChapter.code, 'CHAPTER_NOT_FOUND');
  const badRange = applyProjectOperation(initial, {
    type: 'taskPoint.update', taskPointId: 't1',
    material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 2, end: 1 } },
  });
  assert.equal(badRange.code, 'INVALID_RANGE');
  const missingSource = applyProjectOperation(initial, {
    type: 'taskPoint.update', taskPointId: 't1', material: { sourceId: 'missing', locator: { kind: 'pages', start: 1, end: 2 } },
  });
  assert.equal(missingSource.code, 'SOURCE_NOT_FOUND');
});

test('taskPoint.move 上移下移稳定排序，taskPoint.delete 删除并重排', () => {
  const initial = outlineState({
    taskPoints: [
      { id: 't1', projectId: 'p1', chapterId: 'ch1', title: 'A', order: 0, type: 'material', material: {} },
      { id: 't2', projectId: 'p1', chapterId: 'ch1', title: 'B', order: 1, type: 'material', material: {} },
      { id: 't3', projectId: 'p1', chapterId: 'ch1', title: 'C', order: 2, type: 'material', material: {} },
    ],
  });
  const down = applyProjectOperation(initial, {
    type: 'taskPoint.move', taskPointId: 't1', direction: 'down',
  }, { now: 5000 });
  assert.equal(down.ok, true);
  assert.equal(down.danger, false);
  assert.deepEqual(
    down.nextState.taskPoints.sort((a, b) => a.order - b.order).map(item => item.id + ':' + item.order),
    ['t2:0', 't1:1', 't3:2'],
  );

  const first = applyProjectOperation(initial, { type: 'taskPoint.move', taskPointId: 't1', direction: 'up' });
  assert.equal(first.code, 'ALREADY_FIRST');
  const last = applyProjectOperation(initial, { type: 'taskPoint.move', taskPointId: 't3', direction: 'down' });
  assert.equal(last.code, 'ALREADY_LAST');

  assert.equal(isDangerousOperation({ type: 'taskPoint.delete', taskPointId: 't1' }), true);
  const deleted = applyProjectOperation(initial, { type: 'taskPoint.delete', taskPointId: 't1' }, { now: 6000 });
  assert.equal(deleted.ok, true);
  assert.equal(deleted.danger, true);
  assert.deepEqual(deleted.nextState.taskPoints.map(item => item.id + ':' + item.order), ['t2:0', 't3:1']);
  assert.deepEqual(deleted.changes.remove.taskPoints, ['t1']);
  assert.deepEqual(deleted.changes.put.taskPoints.map(item => item.id + ':' + item.order), ['t2:0', 't3:1'],
    '删除后的重排需要持久化');
});

test('outline 操作通过执行器提交，失败时不写入', async () => {
  const commits = [];
  const runOperation = createProjectExecutor(async changes => { commits.push(changes); });
  const state = outlineState();
  const created = await runOperation(state, {
    type: 'taskPoint.create', projectId: 'p1', chapterId: 'ch1', title: '阅读讲义',
    material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } },
  }, { now: 5000 });
  assert.equal(created.ok, true);
  assert.equal(state.taskPoints.length, 1);
  assert.equal(commits.length, 1);
  await assert.rejects(runOperation(state, {
    type: 'taskPoint.create', projectId: 'p1', chapterId: 'ch1', title: '坏范围',
    material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 0, end: 2 } },
  }), /页码范围/);
  assert.equal(state.taskPoints.length, 1);
  assert.equal(commits.length, 1);
});

function emptyState(overrides = {}) {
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

test('project.create 创建项目并校验标题与重复标识', () => {
  assert.equal(normalizeProject(null), null);
  assert.equal(normalizeProject({ title: '缺少 ID' }), null);
  const initial = emptyState();
  const created = applyProjectOperation(
    initial,
    { type: 'project.create', id: 'p1', title: '  线性代数  ' },
    { now: 1000 },
  );
  assert.equal(created.ok, true);
  assert.equal(created.danger, false);
  assert.equal(created.project.id, 'p1');
  assert.equal(created.project.title, '线性代数');
  assert.equal(created.project.createdAt, 1000);
  assert.equal(created.project.updatedAt, 1000);
  assert.equal(created.changes.put.projects.length, 1);
  assert.equal(initial.projects.length, 0);

  const failures = [
    [{ type: 'project.create', title: '' }, 'INVALID_TITLE'],
    [{ type: 'project.create', title: '   ' }, 'INVALID_TITLE'],
    [{ type: 'project.create', title: null }, 'INVALID_TITLE'],
    [{ type: 'project.create', title: 'a'.repeat(MAX_PROJECT_TITLE_LENGTH + 1) }, 'INVALID_TITLE'],
    [{ type: 'project.create', id: 'p1', title: '重复 ID' }, 'DUPLICATE_PROJECT_ID'],
  ];
  for (const [op, code] of failures) {
    const outcome = applyProjectOperation(created.nextState, op, { now: 3000 });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, code);
    assert.equal(outcome.nextState, null);
  }
});

test('project.rename 修改项目名称并更新最近活动时间', () => {
  const initial = emptyState({
    projects: [normalizeProject({ id: 'p1', title: '旧名称', createdAt: 1000, updatedAt: 1000 })],
  });

  const renamed = applyProjectOperation(
    initial,
    { type: 'project.rename', projectId: 'p1', title: '  新名称  ' },
    { now: 5000 },
  );
  assert.equal(renamed.ok, true);
  assert.equal(renamed.danger, false);
  assert.equal(renamed.project.title, '新名称');
  assert.equal(renamed.project.updatedAt, 5000);
  assert.equal(renamed.changes.put.projects[0].title, '新名称');
  assert.equal(initial.projects[0].title, '旧名称');

  for (const op of [
    { type: 'project.rename', projectId: '', title: 'A' },
    { type: 'project.rename', projectId: 'missing', title: 'A' },
    { type: 'project.rename', projectId: 'p1', title: '   ' },
    { type: 'project.rename', projectId: 'p1', title: 'x'.repeat(MAX_PROJECT_TITLE_LENGTH + 1) },
  ]) {
    const failed = applyProjectOperation(initial, op, { now: 7000 });
    assert.equal(failed.ok, false);
  }
});

test('project.delete 标记为危险操作并级联清理项目数据', () => {
  const state = emptyState({
    projects: [
      normalizeProject({ id: 'p1', title: '项目一', createdAt: 1000, updatedAt: 1000 }),
      normalizeProject({ id: 'p2', title: '项目二', createdAt: 2000, updatedAt: 2000 }),
    ],
    chapters: [
      { id: 'ch1', projectId: 'p1', title: '第一章' },
      { id: 'ch2', projectId: 'p2', title: '保留章节' },
    ],
    taskPoints: [
      { id: 'tp1', projectId: 'p1', chapterId: 'ch1', title: '任务点 1' },
      { id: 'tp2', projectId: 'p2', chapterId: 'ch2', title: '保留任务点' },
    ],
    sources: [
      { id: 's1', projectId: 'p1', title: '教材.pdf' },
      { id: 's2', projectId: 'p2', title: '保留教材.pdf' },
    ],
    decks: [
      { id: 'd1', projectId: 'p1', taskPointId: 'tp1', title: '牌组 1' },
      { id: 'd2', projectId: 'p2', taskPointId: 'tp2', title: '保留牌组' },
    ],
    cards: [
      { id: 'c1', projectId: 'p1', deckId: 'd1', front: 'Q', back: 'A' },
      { id: 'c2', projectId: 'p2', deckId: 'd2', front: 'Q2', back: 'A2' },
    ],
    quizzes: [
      {
        id: 'q1', projectId: 'p1', taskPointId: 'tp1', title: '测验 1',
        questions: [{ id: 'qq1', prompt: '题干', answer: [0] }],
        submissions: [{ id: 'sub1', score: 1, total: 1 }],
      },
      {
        id: 'q2', projectId: 'p2', taskPointId: 'tp2', title: '保留测验',
        questions: [{ id: 'qq2', prompt: '题干 2', answer: [0] }],
        submissions: [{ id: 'sub2', score: 1, total: 1 }],
      },
    ],
    conversations: [
      { id: 'conv1', projectId: 'p1', title: '项目一对话' },
      { id: 'conv2', projectId: 'p2', title: '保留对话' },
    ],
    messages: [
      { id: 'msg1', projectId: 'p1', conversationId: 'conv1', role: 'user', text: '生成目录' },
      { id: 'msg2', projectId: 'p2', conversationId: 'conv2', role: 'user', text: '保留消息' },
    ],
  });

  assert.equal(isDangerousOperation({ type: 'project.delete', projectId: 'p1' }), true);
  assert.equal(isDangerousOperation({ type: 'project.create', title: 'x' }), false);

  const deleted = applyProjectOperation(state, { type: 'project.delete', projectId: 'p1' });
  assert.equal(deleted.ok, true);
  assert.equal(deleted.danger, true);
  assert.deepEqual(deleted.nextState.projects.map(p => p.id), ['p2']);
  assert.deepEqual(deleted.nextState.chapters.map(c => c.id), ['ch2']);
  assert.deepEqual(deleted.nextState.taskPoints.map(t => t.id), ['tp2']);
  assert.deepEqual(deleted.nextState.sources.map(s => s.id), ['s2']);
  assert.deepEqual(deleted.nextState.decks.map(d => d.id), ['d2']);
  assert.deepEqual(deleted.nextState.cards.map(c => c.id), ['c2']);
  assert.deepEqual(deleted.nextState.quizzes.map(q => q.id), ['q2']);
  assert.deepEqual(deleted.nextState.conversations.map(c => c.id), ['conv2']);
  assert.deepEqual(deleted.nextState.messages.map(m => m.id), ['msg2']);
  assert.equal(deleted.nextState.quizzes.some(quiz =>
    (quiz.submissions || []).some(submission => submission.id === 'sub1')), false,
  '删除项目应连同测验作答记录一起清理');
  assert.deepEqual(deleted.changes.remove.projects, ['p1']);
  assert.deepEqual(deleted.changes.remove.chapters, ['ch1']);
  assert.deepEqual(deleted.changes.remove.taskPoints, ['tp1']);
  assert.deepEqual(deleted.changes.remove.sources, ['s1']);
  assert.deepEqual(deleted.changes.remove.decks, ['d1']);
  assert.deepEqual(deleted.changes.remove.cards, ['c1']);
  assert.deepEqual(deleted.changes.remove.quizzes, ['q1']);
  assert.deepEqual(deleted.changes.remove.conversations, ['conv1']);
  assert.deepEqual(deleted.changes.remove.messages, ['msg1']);
  assert.deepEqual(deleted.changes.remove.files, ['s1', 'thumb:s1']);
  assert.deepEqual(deleted.changes.removeAnnotationsFor, ['s1']);

  const missing = applyProjectOperation(state, { type: 'project.delete', projectId: 'unknown' });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'PROJECT_NOT_FOUND');
});

test('所有项目写入通过操作层执行器提交，失败时不触发存储写入', async () => {
  const commits = [];
  const runOperation = createProjectExecutor(async changes => {
    commits.push(changes);
  });
  const state = emptyState();

  const created = await runOperation(
    state,
    { type: 'project.create', id: 'p1', title: '深度学习' },
    { now: 1000 },
  );
  assert.equal(created.ok, true);
  assert.equal(state.projects.length, 1);
  assert.equal(commits.length, 1);

  await assert.rejects(
    runOperation(state, { type: 'project.rename', projectId: 'p1', title: '' }),
    /请输入项目名称/,
  );
  assert.equal(commits.length, 1);
  assert.equal(state.projects[0].title, '深度学习');

  await runOperation(
    state,
    { type: 'project.rename', projectId: 'p1', title: '深度学习进阶' },
    { now: 2000 },
  );
  assert.equal(state.projects[0].title, '深度学习进阶');
  assert.equal(commits.length, 2);

  await runOperation(state, { type: 'project.delete', projectId: 'p1' });
  assert.equal(state.projects.length, 0);
  assert.equal(commits.length, 3);
});

test('source.create 把同一文件导入不同项目会得到独立资料拷贝', () => {
  const state = emptyState({
    projects: [
      normalizeProject({ id: 'p1', title: '项目一', createdAt: 1000, updatedAt: 1000 }),
      normalizeProject({ id: 'p2', title: '项目二', createdAt: 1000, updatedAt: 1000 }),
    ],
  });
  const file = new Blob(['synthetic-pdf-bytes'], { type: 'application/pdf' });

  const first = applyProjectOperation(state, {
    type: 'source.create', projectId: 'p1', id: 's1', title: '讲义',
    filename: '讲义.pdf', size: file.size, modified: 1700000000000, kind: 'pdf',
  }, { now: 2000, file });
  assert.equal(first.ok, true);
  assert.equal(first.danger, false);
  assert.equal(first.source.id, 's1');
  assert.equal(first.source.projectId, 'p1');
  assert.equal(first.source.title, '讲义');
  assert.equal(first.source.kind, 'pdf');
  assert.equal(first.source.size, file.size);
  assert.equal(first.source.created, 2000);
  assert.equal(first.source.updatedAt, 2000);
  assert.equal(first.changes.put.sources.length, 1);
  assert.deepEqual(first.changes.files.put, [{ key: 's1', value: file }]);
  assert.equal(state.sources.length, 0, '操作不应修改传入状态');

  const secondFile = new Blob(['synthetic-pdf-bytes'], { type: 'application/pdf' });
  const second = applyProjectOperation(first.nextState, {
    type: 'source.create', projectId: 'p2', title: '讲义',
    filename: '讲义.pdf', size: secondFile.size, modified: 1700000000000, kind: 'pdf',
  }, { now: 3000, file: secondFile });
  assert.equal(second.ok, true);
  assert.notEqual(second.source.id, first.source.id, '不同项目应生成不同资料标识');
  assert.equal(second.source.projectId, 'p2');
  assert.equal(first.nextState.sources.length, 1);
  assert.equal(second.nextState.sources.length, 2);
  assert.deepEqual(second.nextState.sources.map(item => item.projectId), ['p1', 'p2']);
});

test('source.create 校验项目、类型、标题、文件名、大小与文件', () => {
  const state = emptyState({
    projects: [normalizeProject({ id: 'p1', title: '项目一', createdAt: 1000, updatedAt: 1000 })],
    sources: [{ id: 's1', projectId: 'p1', title: '已存在', kind: 'book', filename: 'a.epub', size: 10 }],
  });
  const file = new Blob(['x']);
  const base = {
    type: 'source.create', projectId: 'p1', filename: 'b.pdf', size: 10, kind: 'pdf',
  };
  const failures = [
    [{ ...base, projectId: '' }, 'INVALID_PROJECT_ID'],
    [{ ...base, projectId: 'missing' }, 'PROJECT_NOT_FOUND'],
    [{ ...base, kind: 'audio' }, 'INVALID_KIND'],
    [{ ...base, kind: null }, 'INVALID_KIND'],
    [{ ...base, filename: '  ' }, 'INVALID_FILENAME'],
    [{ ...base, size: 0 }, 'INVALID_SIZE'],
    [{ ...base, size: -1 }, 'INVALID_SIZE'],
    [{ ...base, title: 'x'.repeat(MAX_SOURCE_TITLE_LENGTH + 1) }, 'INVALID_TITLE'],
    [{ ...base, id: 's1' }, 'DUPLICATE_SOURCE_ID'],
  ];
  for (const [op, code] of failures) {
    const outcome = applyProjectOperation(state, op, { now: 2000, file });
    assert.equal(outcome.ok, false, code);
    assert.equal(outcome.code, code);
    assert.equal(outcome.nextState, null);
  }
  const noFile = applyProjectOperation(state, base, { now: 2000 });
  assert.equal(noFile.ok, false);
  assert.equal(noFile.code, 'INVALID_FILE');

  const untitled = applyProjectOperation(state, {
    type: 'source.create', projectId: 'p1', filename: '代数讲义.pdf', size: 10, kind: 'pdf',
  }, { now: 2000, file });
  assert.equal(untitled.ok, true);
  assert.equal(untitled.source.title, '代数讲义', '缺省标题应去掉扩展名');

  const longName = applyProjectOperation(state, {
    type: 'source.create', projectId: 'p1', filename: 'x'.repeat(300) + '.pdf', size: 10, kind: 'pdf',
  }, { now: 2000, file });
  assert.equal(longName.ok, true);
  assert.equal(longName.source.title.length, MAX_SOURCE_TITLE_LENGTH, '超长文件名应截断成合法标题');
});

test('source.progress 写回最新进度并夹取异常值', () => {
  const state = emptyState({
    projects: [normalizeProject({ id: 'p1', title: '项目一', createdAt: 1000, updatedAt: 1000 })],
    sources: [{
      id: 's1', projectId: 'p1', title: '讲义', kind: 'pdf', filename: 'a.pdf', size: 10,
      created: 1000, updatedAt: 1000,
    }],
  });

  const updated = applyProjectOperation(state, {
    type: 'source.progress', projectId: 'p1', sourceId: 's1',
    changes: { position: -3, pageCount: 12.4, percent: 130, chapter: '  第二章  ' },
  }, { now: 5000 });
  assert.equal(updated.ok, true);
  assert.equal(updated.danger, false);
  assert.equal(updated.source.position, 0);
  assert.equal(updated.source.pageCount, 12);
  assert.equal(updated.source.percent, 100);
  assert.equal(updated.source.chapter, '第二章');
  assert.equal(updated.source.lastOpened, 5000);
  assert.equal(updated.source.updatedAt, 5000);
  assert.equal(updated.changes.put.sources[0].position, 0);
  assert.equal(state.sources[0].position, undefined, '操作不应修改传入状态');

  const video = applyProjectOperation(updated.nextState, {
    type: 'source.progress', projectId: 'p1', sourceId: 's1',
    changes: { position: 42.5, duration: 300, rate: 1.5, cues: [{ start: 1, end: 2, text: '字幕' }] },
  }, { now: 6000 });
  assert.equal(video.ok, true);
  assert.equal(video.source.position, 42.5);
  assert.equal(video.source.duration, 300);
  assert.equal(video.source.rate, 1.5);
  assert.equal(video.source.cues.length, 1);

  const opened = applyProjectOperation(state, {
    type: 'source.progress', sourceId: 's1', changes: { lastOpened: 4000 },
  }, { now: 9000 });
  assert.equal(opened.ok, true);
  assert.equal(opened.source.lastOpened, 4000);
  assert.equal(opened.source.updatedAt, 9000);

  const bookState = emptyState({
    sources: [{ id: 'b1', projectId: 'p1', title: '电子书', kind: 'book', filename: 'a.epub', size: 10 }],
  });
  const cfi = applyProjectOperation(bookState, {
    type: 'source.progress', sourceId: 'b1',
    changes: { position: 'epubcfi(/6/14!/4/2/2)', percent: 37.5 },
  }, { now: 9000 });
  assert.equal(cfi.ok, true);
  assert.equal(cfi.source.position, 'epubcfi(/6/14!/4/2/2)', '电子书位置应保留 CFI 字符串');
  assert.equal(cfi.source.percent, 37.5);

  const failures = [
    [{ type: 'source.progress', sourceId: '', changes: { position: 1 } }, 'INVALID_SOURCE_ID'],
    [{ type: 'source.progress', sourceId: 'missing', changes: { position: 1 } }, 'SOURCE_NOT_FOUND'],
    [{ type: 'source.progress', sourceId: 's1', projectId: 'p2', changes: { position: 1 } }, 'SOURCE_NOT_FOUND'],
    [{ type: 'source.progress', sourceId: 's1' }, 'INVALID_CHANGES'],
    [{ type: 'source.progress', sourceId: 's1', changes: { position: Number.NaN } }, 'INVALID_CHANGES'],
    [{ type: 'source.progress', sourceId: 's1', changes: { unknown: 1 } }, 'INVALID_CHANGES'],
  ];
  for (const [op, code] of failures) {
    const outcome = applyProjectOperation(state, op, { now: 7000 });
    assert.equal(outcome.ok, false, code);
    assert.equal(outcome.code, code);
  }
});

test('source.remove 标记危险操作并清理文件、封面、标注与进度', () => {
  const p1Source = {
    id: 's1', projectId: 'p1', title: '讲义', kind: 'pdf', filename: 'a.pdf', size: 10,
    created: 1000, updatedAt: 2000, lastOpened: 2000, position: 3, percent: 50,
  };
  const p2Source = { ...p1Source, id: 's2', projectId: 'p2' };
  const state = emptyState({
    projects: [
      normalizeProject({ id: 'p1', title: '项目一', createdAt: 1000, updatedAt: 1000 }),
      normalizeProject({ id: 'p2', title: '项目二', createdAt: 1000, updatedAt: 1000 }),
    ],
    sources: [p1Source, p2Source],
    taskPoints: [
      { id: 't1', projectId: 'p1', type: 'material', material: { sourceId: 's1' } },
      { id: 't2', projectId: 'p1', type: 'material', material: { sourceId: 's2' } },
    ],
  });

  assert.equal(isDangerousOperation({ type: 'source.remove', sourceId: 's1' }), true);
  assert.equal(sourceReferences(state, 's1').length, 1);
  assert.equal(sourceReferences(state, 'missing').length, 0);

  const removed = applyProjectOperation(state, {
    type: 'source.remove', projectId: 'p1', sourceId: 's1',
  }, { now: 5000 });
  assert.equal(removed.ok, true);
  assert.equal(removed.danger, true);
  assert.equal(removed.references, 1);
  assert.match(removed.warnings[0], /1 个任务点/);
  assert.deepEqual(removed.nextState.sources.map(item => item.id), ['s2']);
  assert.deepEqual(removed.nextState.taskPoints.map(item => item.id), ['t1', 't2'], '移除资料不删除任务点');
  assert.deepEqual(removed.changes.remove.sources, ['s1']);
  assert.deepEqual(removed.changes.remove.files, ['s1', 'thumb:s1']);
  assert.deepEqual(removed.changes.removeAnnotationsFor, ['s1']);

  const missing = applyProjectOperation(state, { type: 'source.remove', sourceId: 'missing' });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'SOURCE_NOT_FOUND');
});

test('资料操作通过执行器提交，文件与资料记录一起写入', async () => {
  const commits = [];
  const runOperation = createProjectExecutor(async changes => { commits.push(changes); });
  const state = emptyState({
    projects: [normalizeProject({ id: 'p1', title: '项目一', createdAt: 1000, updatedAt: 1000 })],
  });
  const file = new Blob(['bytes']);

  const created = await runOperation(state, {
    type: 'source.create', projectId: 'p1', title: '讲义', filename: 'a.pdf', size: file.size, kind: 'pdf',
  }, { now: 1000, file });
  assert.equal(created.ok, true);
  assert.equal(state.sources.length, 1);
  assert.equal(commits.length, 1);
  assert.deepEqual(commits[0].files.put, [{ key: created.source.id, value: file }]);

  await runOperation(state, {
    type: 'source.progress', sourceId: created.source.id, changes: { position: 4, percent: 20 },
  }, { now: 3000 });
  assert.equal(state.sources[0].position, 4);
  assert.equal(state.sources[0].lastOpened, 3000);
  assert.equal(commits.length, 2);

  await runOperation(state, { type: 'source.remove', sourceId: created.source.id });
  assert.equal(state.sources.length, 0);
  assert.equal(commits.length, 3);
});

test('项目摘要计算进度百分比、最近活动时间与排序', () => {
  const now = 1_700_000_000_000;
  const state = emptyState({
    projects: [
      normalizeProject({ id: 'old', title: '旧项目', createdAt: now - 7200_000, updatedAt: now - 7200_000 }),
      normalizeProject({ id: 'active', title: '活跃项目', createdAt: now - 86_400_000, updatedAt: now - 3600_000 }),
    ],
    chapters: [{ id: 'c1', projectId: 'active', title: '一' }],
    sources: [{ id: 's1', projectId: 'active', title: '讲义' }],
    taskPoints: [
      { id: 't1', projectId: 'active', chapterId: 'c1', completedAt: now - 600_000 },
      { id: 't2', projectId: 'active', chapterId: 'c1', completedAt: null },
    ],
    cards: [
      { id: 'card1', projectId: 'active', schedule: { last_review: new Date(now - 120_000).toISOString() } },
    ],
    quizzes: [
      { id: 'q1', projectId: 'old', updatedAt: now - 300_000 },
    ],
  });

  const sorted = sortProjects(state.projects, state, now);
  assert.deepEqual(sorted.map(p => p.id), ['active', 'old']);

  const summary = projectSummary(sorted[0], state, now);
  assert.equal(summary.totalTasks, 2);
  assert.equal(summary.completedTasks, 1);
  assert.equal(summary.percent, 50);
  assert.equal(summary.sourceCount, 1);
  assert.equal(summary.chapterCount, 1);
  assert.equal(summary.lastActivityLabel, '2 分钟前');
  assert.equal(formatTaskProgress(summary), '已完成 1 / 2 个任务点');
  assert.equal(formatTaskProgress({ totalTasks: 0, completedTasks: 0 }), '暂无任务点');
  assert.equal(projectSummary(sorted[1], state, now).lastActivityLabel, '5 分钟前');
  assert.equal(formatActivityTime(now - 20_000, now), '刚刚');
});

test('source.progress 自动完成引用该资料的任务点，各自按范围判断', () => {
  const state = emptyState({
    projects: [normalizeProject({ id: 'p1', title: '项目一', createdAt: 1000, updatedAt: 1000 })],
    chapters: [{ id: 'c1', projectId: 'p1', parentId: null, title: '第一章', order: 0 }],
    sources: [
      {
        id: 'pdf1', projectId: 'p1', kind: 'pdf', title: '讲义', filename: 'a.pdf', size: 10,
        pageCount: 20, created: 1000, updatedAt: 1000,
      },
      {
        id: 'video1', projectId: 'p1', kind: 'video', title: '视频', filename: 'b.mp4', size: 10,
        duration: 600, created: 1000, updatedAt: 1000,
      },
    ],
    taskPoints: [
      {
        id: 't1', projectId: 'p1', chapterId: 'c1', title: '读前两页', order: 0, type: 'material',
        completedAt: null,
        material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 }, target: { percent: 100 } },
      },
      {
        id: 't2', projectId: 'p1', chapterId: 'c1', title: '读第五六页', order: 1, type: 'material',
        completedAt: null,
        material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 5, end: 6 }, target: { percent: 100 } },
      },
      {
        id: 't3', projectId: 'p1', chapterId: 'c1', title: '看视频', order: 2, type: 'material',
        completedAt: null,
        material: { sourceId: 'video1', locator: { kind: 'time', start: 0, end: 60 }, target: { percent: 90 } },
      },
    ],
  });

  const halfway = applyProjectOperation(state, {
    type: 'source.progress', projectId: 'p1', sourceId: 'pdf1', changes: { position: 1 },
  }, { now: 2000 });
  assert.equal(halfway.ok, true);
  assert.deepEqual(halfway.completedTaskPoints, [], '读到范围中间不应完成任务点');
  assert.equal(halfway.changes.put.taskPoints, undefined);

  const firstDone = applyProjectOperation(halfway.nextState, {
    type: 'source.progress', projectId: 'p1', sourceId: 'pdf1', changes: { position: 2 },
  }, { now: 3000 });
  assert.deepEqual(firstDone.completedTaskPoints.map(item => item.id), ['t1']);
  assert.equal(firstDone.completedTaskPoints[0].completedAt, 3000);
  assert.deepEqual(firstDone.changes.put.taskPoints.map(item => item.id), ['t1']);
  assert.equal(firstDone.nextState.taskPoints.find(item => item.id === 't2').completedAt, null,
    '同一资料的另一个任务点按自己的范围判断');

  const secondDone = applyProjectOperation(firstDone.nextState, {
    type: 'source.progress', projectId: 'p1', sourceId: 'pdf1', changes: { position: 6 },
  }, { now: 4000 });
  assert.deepEqual(secondDone.completedTaskPoints.map(item => item.id), ['t2']);
  assert.equal(secondDone.nextState.taskPoints.find(item => item.id === 't1').completedAt, 3000,
    '已完成的任务点不会被重复写入');

  const videoHalf = applyProjectOperation(secondDone.nextState, {
    type: 'source.progress', sourceId: 'video1', changes: { position: 53 },
  }, { now: 5000 });
  assert.deepEqual(videoHalf.completedTaskPoints, [], '视频达到 90% 前不完成');
  const videoDone = applyProjectOperation(videoHalf.nextState, {
    type: 'source.progress', sourceId: 'video1', changes: { position: 54 },
  }, { now: 6000 });
  assert.deepEqual(videoDone.completedTaskPoints.map(item => item.id), ['t3']);
  assert.equal(state.taskPoints.every(item => !item.completedAt), true, '操作不应修改传入状态');
});

test('source.progress 接收电子书目录边界，按章节末尾完成任务点', () => {
  const state = emptyState({
    projects: [normalizeProject({ id: 'p1', title: '项目一', createdAt: 1000, updatedAt: 1000 })],
    chapters: [{ id: 'c1', projectId: 'p1', parentId: null, title: '第一章', order: 0 }],
    sources: [{
      id: 'b1', projectId: 'p1', kind: 'book', title: '电子书', filename: 'a.epub', size: 10,
      created: 1000, updatedAt: 1000,
    }],
    taskPoints: [{
      id: 't1', projectId: 'p1', chapterId: 'c1', title: '读第二章', order: 0, type: 'material',
      completedAt: null,
      material: { sourceId: 'b1', locator: { kind: 'chapter', chapter: '第二章' }, target: { percent: 100 } },
    }],
  });
  const outline = [
    { chapter: '第一章', start: 0, depth: 0 },
    { chapter: '第二章', start: 25, depth: 0 },
    { chapter: '第三章', start: 60, depth: 0 },
  ];
  const opened = applyProjectOperation(state, {
    type: 'source.progress', sourceId: 'b1',
    changes: { percent: 30, chapter: '第二章', outline },
  }, { now: 2000 });
  assert.equal(opened.ok, true);
  assert.deepEqual(opened.source.outline, outline);
  assert.deepEqual(opened.completedTaskPoints, []);

  const done = applyProjectOperation(opened.nextState, {
    type: 'source.progress', sourceId: 'b1', changes: { percent: 60, chapter: '第二章' },
  }, { now: 3000 });
  assert.deepEqual(done.completedTaskPoints.map(item => item.id), ['t1']);
  assert.equal(done.completedTaskPoints[0].completedAt, 3000);

  // 无法解析起始位置的目录项保留 null，嵌套深度也要原样保存。
  const nested = applyProjectOperation(done.nextState, {
    type: 'source.progress', sourceId: 'b1',
    changes: {
      outline: [
        { chapter: '第一章', start: 0, depth: 0 },
        { chapter: '第一节', start: 0, depth: 1 },
        { chapter: '第二章', start: null, depth: 0 },
      ],
    },
  }, { now: 3500 });
  assert.deepEqual(nested.source.outline, [
    { chapter: '第一章', start: 0, depth: 0 },
    { chapter: '第一节', start: 0, depth: 1 },
    { chapter: '第二章', start: null, depth: 0 },
  ]);

  const invalid = applyProjectOperation(state, {
    type: 'source.progress', sourceId: 'b1', changes: { outline: '不是数组' },
  }, { now: 2000 });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'INVALID_CHANGES');
});

// --- 权限模式与撤销 -------------------------------------------------------

test('项目权限模式：默认逐次确认，可切换三档并随项目保存', () => {
  assert.deepEqual(PERMISSION_MODES, ['confirm', 'review', 'trust']);
  assert.equal(DEFAULT_PERMISSION_MODE, 'confirm');
  assert.equal(normalizePermissionMode('trust'), 'trust');
  assert.equal(normalizePermissionMode('auto'), 'confirm', '未知模式回落到逐次确认');
  assert.equal(normalizePermissionMode(undefined), 'confirm');
  assert.equal(normalizeProject({ id: 'p9', title: '旧项目' }).permissionMode, 'confirm',
    '缺字段的旧项目默认逐次确认');

  const created = applyProjectOperation(emptyState(), {
    type: 'project.create', id: 'p1', title: '项目一',
  }, { now: 1000 });
  assert.equal(created.project.permissionMode, 'confirm');
  assert.equal(created.changes.put.projects[0].permissionMode, 'confirm');

  const reviewed = applyProjectOperation(created.nextState, {
    type: 'project.permission', projectId: 'p1', permissionMode: 'review',
  }, { now: 2000 });
  assert.equal(reviewed.ok, true);
  assert.equal(reviewed.danger, false, '切换权限模式不是危险操作');
  assert.equal(reviewed.project.permissionMode, 'review');
  assert.equal(reviewed.project.updatedAt, 2000);
  assert.deepEqual(reviewed.changes.put.projects.map(project => project.id), ['p1']);
  assert.equal(normalizeProject(reviewed.changes.put.projects[0]).permissionMode, 'review',
    '写入存储的记录保留权限模式，刷新后仍然有效');

  for (const permissionMode of ['', 'auto', null, 42]) {
    const rejected = applyProjectOperation(reviewed.nextState, {
      type: 'project.permission', projectId: 'p1', permissionMode,
    }, { now: 3000 });
    assert.equal(rejected.ok, false, String(permissionMode));
    assert.equal(rejected.code, 'INVALID_PERMISSION_MODE');
  }
  const missing = applyProjectOperation(reviewed.nextState, {
    type: 'project.permission', projectId: 'missing', permissionMode: 'trust',
  }, { now: 3000 });
  assert.equal(missing.code, 'PROJECT_NOT_FOUND');
});

test('project.undo 通过逆变更恢复创建、改名、删除和同级顺序', async () => {
  const runOperation = createProjectExecutor();
  const state = outlineState({
    chapters: [
      { id: 'ch1', projectId: 'p1', parentId: null, title: '第一章', order: 0, createdAt: 1000, updatedAt: 1000 },
      { id: 'ch2', projectId: 'p1', parentId: null, title: '第二章', order: 1, createdAt: 1000, updatedAt: 1000 },
      { id: 'ch3', projectId: 'p1', parentId: null, title: '第三章', order: 2, createdAt: 1000, updatedAt: 1000 },
    ],
  });

  // 创建章节：逆操作是删除这个新 id。
  const created = await runOperation(state, {
    type: 'chapter.create', projectId: 'p1', id: 'ch4', title: '第四章',
  }, { now: 2000 });
  assert.deepEqual(created.undo.remove.chapters, ['ch4']);
  const afterCreate = await runOperation(state, {
    type: 'project.undo', projectId: 'p1', steps: [created.undo],
  }, { now: 3000 });
  assert.equal(afterCreate.ok, true);
  assert.equal(afterCreate.danger, false);
  assert.deepEqual(chapterIds(state), ['ch1', 'ch2', 'ch3']);

  // 删除章节：逆操作恢复被删章节，并把被重新编号的同级章节恢复原顺序。
  const deleted = await runOperation(state, { type: 'chapter.delete', chapterId: 'ch2' }, { now: 4000 });
  assert.deepEqual(chapterIds(state), ['ch1', 'ch3']);
  const afterDelete = await runOperation(state, {
    type: 'project.undo', projectId: 'p1', steps: [deleted.undo],
  }, { now: 5000 });
  assert.equal(afterDelete.ok, true);
  assert.deepEqual(chapterOrders(state), ['ch1:0', 'ch2:1', 'ch3:2']);
  assert.equal(state.chapters.find(chapter => chapter.id === 'ch2').title, '第二章');

  // 改名：逆操作恢复旧标题。
  const renamed = await runOperation(state, {
    type: 'chapter.update', chapterId: 'ch1', title: '第一章（改）',
  }, { now: 6000 });
  assert.deepEqual(renamed.undo.put.chapters.map(chapter => chapter.title), ['第一章']);
  await runOperation(state, {
    type: 'project.undo', projectId: 'p1', steps: [renamed.undo],
  }, { now: 7000 });
  assert.equal(state.chapters.find(chapter => chapter.id === 'ch1').title, '第一章');
});

test('project.undo 按操作顺序依次还原同一批的多个改动', async () => {
  const runOperation = createProjectExecutor();
  const state = outlineState();
  const first = await runOperation(state, {
    type: 'chapter.create', projectId: 'p1', id: 'ch-new', title: '新章节',
  }, { now: 2000 });
  const second = await runOperation(state, {
    type: 'chapter.update', chapterId: 'ch-new', title: '新章节（改）',
  }, { now: 3000 });
  assert.equal(state.chapters.find(chapter => chapter.id === 'ch-new').title, '新章节（改）');

  await runOperation(state, {
    type: 'project.undo', projectId: 'p1', steps: [first.undo, second.undo],
  }, { now: 4000 });
  assert.equal(state.chapters.some(chapter => chapter.id === 'ch-new'), false,
    '整批撤销后新建的章节不再存在');
});

test('project.undo 不会回退权限模式，也拒绝失效或跨项目的逆操作', async () => {
  const runOperation = createProjectExecutor();
  const state = outlineState({
    projects: [normalizeProject({ id: 'p1', title: '项目一', createdAt: 1000, updatedAt: 1000 })],
  });

  const renamed = await runOperation(state, {
    type: 'project.rename', projectId: 'p1', title: '项目一（改）',
  }, { now: 2000 });
  const changed = await runOperation(state, {
    type: 'project.permission', projectId: 'p1', permissionMode: 'trust',
  }, { now: 2500 });
  assert.equal(changed.project.permissionMode, 'trust');
  await runOperation(state, {
    type: 'project.undo', projectId: 'p1', steps: [renamed.undo],
  }, { now: 3000 });
  assert.equal(state.projects[0].title, '项目一');
  assert.equal(state.projects[0].permissionMode, 'trust',
    '撤销改名不应悄悄改回权限模式');

  const nothing = applyProjectOperation(state, { type: 'project.undo', projectId: 'p1', steps: [] });
  assert.equal(nothing.ok, false);
  assert.equal(nothing.code, 'NOTHING_TO_UNDO');

  const missing = applyProjectOperation(state, {
    type: 'project.undo', projectId: 'p1',
    steps: [{ remove: { chapters: ['ghost'] } }],
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'UNDO_CONFLICT');

  const foreign = applyProjectOperation(state, {
    type: 'project.undo', projectId: 'p1',
    steps: [{ remove: { chapters: ['ch-other'] } }],
  });
  assert.equal(foreign.ok, false, '不能借撤销删除其他项目的数据');
  assert.equal(foreign.code, 'UNDO_CONFLICT');

  const forged = applyProjectOperation(state, {
    type: 'project.undo', projectId: 'p1',
    steps: [{ put: { chapters: [{ id: 'evil', projectId: 'p2', title: '注入' }] } }],
  });
  assert.equal(forged.ok, false, '不能借撤销写入其他项目的记录');
  assert.equal(forged.code, 'UNDO_CONFLICT');

  assert.equal(isDangerousOperation({ type: 'project.undo', projectId: 'p1', steps: [] }), false);
});

test('project.undo 拒绝会留下孤立章节或任务点的撤销', async () => {
  const runOperation = createProjectExecutor();
  const state = outlineState();
  const created = await runOperation(state, {
    type: 'chapter.create', projectId: 'p1', id: 'ch-new', title: '新章节',
  }, { now: 2000 });
  // 撤销前用户手动把任务点挂到这批新建的章节下：撤销必须拒绝，不能留下孤儿。
  await runOperation(state, {
    type: 'taskPoint.create', projectId: 'p1', chapterId: 'ch-new', title: '后加的任务点',
    material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 1 } },
  }, { now: 3000 });
  const before = JSON.stringify(state.chapters);
  await assert.rejects(
    runOperation(state, { type: 'project.undo', projectId: 'p1', steps: [created.undo] }),
    /新的改动/,
  );
  assert.equal(JSON.stringify(state.chapters), before, '冲突时不做任何改动');
  assert.ok(state.taskPoints.some(taskPoint => taskPoint.title === '后加的任务点'));
  assert.ok(state.chapters.some(chapter => chapter.id === 'ch-new'));

  // 子章节同理。
  const childState = outlineState();
  const childCreated = await runOperation(childState, {
    type: 'chapter.create', projectId: 'p1', id: 'ch-parent-new', title: '新父章节',
  }, { now: 4000 });
  await runOperation(childState, {
    type: 'chapter.create', projectId: 'p1', parentId: 'ch-parent-new', title: '后加的子章节',
  }, { now: 5000 });
  await assert.rejects(
    runOperation(childState, {
      type: 'project.undo', projectId: 'p1', steps: [childCreated.undo],
    }),
    /新的改动/,
  );
});

test('inverseProjectChanges 为写入和删除都保留执行前的版本', () => {
  const state = outlineState();
  const outcome = applyProjectOperation(state, { type: 'chapter.delete', chapterId: 'ch2' }, { now: 2000 });
  const inverse = inverseProjectChanges(state, outcome.changes);
  assert.deepEqual(inverse.remove.chapters, undefined, '删除章节的逆操作只恢复，不删除');
  assert.deepEqual(inverse.put.chapters.map(chapter => chapter.id), ['ch2']);

  const created = applyProjectOperation(state, {
    type: 'chapter.create', projectId: 'p1', id: 'ch-new', title: '新章节',
  }, { now: 3000 });
  assert.deepEqual(inverseProjectChanges(state, created.changes).remove.chapters, ['ch-new']);
  assert.deepEqual(inverseProjectChanges(state, created.changes).put, {});
  assert.deepEqual(inverseProjectChanges(state, { put: {}, remove: {} }), { put: {}, remove: {} });
});
