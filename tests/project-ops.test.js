import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PROJECT_TITLE_LENGTH,
  MAX_SOURCE_TITLE_LENGTH,
  applyProjectOperation,
  createProjectExecutor,
  isDangerousOperation,
  normalizeProject,
  sourceReferences,
} from '../src/project-ops.js';
import {
  formatActivityTime,
  formatTaskProgress,
  projectSummary,
  sortProjects,
} from '../src/project-summary.js';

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
    decks: [{ id: 'd1', projectId: 'p1', title: '牌组 1' }],
    cards: [{ id: 'c1', projectId: 'p1', front: 'Q', back: 'A' }],
    quizzes: [{ id: 'q1', projectId: 'p1', title: '测验 1' }],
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
  assert.deepEqual(deleted.nextState.decks, []);
  assert.deepEqual(deleted.nextState.cards, []);
  assert.deepEqual(deleted.nextState.quizzes, []);
  assert.deepEqual(deleted.changes.remove.projects, ['p1']);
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
