import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PROJECT_TITLE_LENGTH,
  applyProjectOperation,
  applyProjectOperations,
  createProjectExecutor,
  formatActivityTime,
  isDangerousOperation,
  normalizeProject,
  projectSummary,
  sortProjects,
} from '../src/project-ops.js';

function emptyState(overrides = {}) {
  return {
    projects: [],
    chapters: [],
    taskPoints: [],
    sources: [],
    decks: [],
    cards: [],
    quizzes: [],
    questions: [],
    attempts: [],
    conversations: [],
    messages: [],
    operationLogs: [],
    ...overrides,
  };
}

test('project.create 创建项目并校验标题、权限模式与重复标识', () => {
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
  assert.equal(created.project.permissionMode, 'confirm');
  assert.equal(created.project.createdAt, 1000);
  assert.equal(created.project.updatedAt, 1000);
  assert.deepEqual(created.project.chapterIds, []);
  assert.deepEqual(created.project.sourceIds, []);
  assert.deepEqual(created.project.conversationIds, []);
  assert.equal(created.changes.put.projects.length, 1);
  assert.deepEqual(created.inverse, { type: 'project.delete', projectId: 'p1' });
  assert.equal(initial.projects.length, 0);

  const customMode = applyProjectOperation(
    created.nextState,
    { type: 'project.create', id: 'p2', title: '概率论', permissionMode: 'review' },
    { now: 2000 },
  );
  assert.equal(customMode.ok, true);
  assert.equal(customMode.project.permissionMode, 'review');

  const failures = [
    [{ type: 'project.create', title: '' }, 'INVALID_TITLE'],
    [{ type: 'project.create', title: '   ' }, 'INVALID_TITLE'],
    [{ type: 'project.create', title: null }, 'INVALID_TITLE'],
    [{ type: 'project.create', title: 'a'.repeat(MAX_PROJECT_TITLE_LENGTH + 1) }, 'INVALID_TITLE'],
    [{ type: 'project.create', title: '有效项目', permissionMode: 'admin' }, 'INVALID_PERMISSION_MODE'],
    [{ type: 'project.create', id: 'p1', title: '重复 ID' }, 'DUPLICATE_PROJECT_ID'],
  ];
  for (const [op, code] of failures) {
    const outcome = applyProjectOperation(created.nextState, op, { now: 3000 });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, code);
    assert.equal(outcome.nextState, null);
  }
});

test('project.rename 修改项目名称并生成可逆操作', () => {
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
  assert.deepEqual(renamed.inverse, { type: 'project.rename', projectId: 'p1', title: '旧名称' });
  assert.equal(initial.projects[0].title, '旧名称');

  const reverted = applyProjectOperation(renamed.nextState, renamed.inverse, { now: 6000 });
  assert.equal(reverted.ok, true);
  assert.equal(reverted.project.title, '旧名称');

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
      { id: 'tp1', projectId: 'p1', chapterId: 'ch1', title: '任务 1' },
      { id: 'tp2', projectId: 'p2', chapterId: 'ch2', title: '保留任务' },
    ],
    sources: [
      { id: 's1', projectId: 'p1', title: '教材.pdf' },
      { id: 's2', projectId: 'p2', title: '保留教材.pdf' },
    ],
    cards: [{ id: 'c1', projectId: 'p1', front: 'Q', back: 'A' }],
    quizzes: [{ id: 'q1', projectId: 'p1', title: '测验 1' }],
    conversations: [{ id: 'conv1', projectId: 'p1', title: '对话 1' }],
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
  assert.deepEqual(deleted.nextState.cards, []);
  assert.deepEqual(deleted.nextState.quizzes, []);
  assert.deepEqual(deleted.nextState.conversations, []);
  assert.deepEqual(deleted.changes.remove.projects, ['p1']);
  assert.deepEqual(deleted.changes.remove.files, ['s1', 'thumb:s1']);
  assert.deepEqual(deleted.changes.removeAnnotationsFor, ['s1']);
  assert.equal(deleted.inverse, null);

  const missing = applyProjectOperation(state, { type: 'project.delete', projectId: 'unknown' });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'PROJECT_NOT_FOUND');
});

test('所有项目写入通过操作层执行器提交，失败时不触发存储写入', async () => {
  const commits = [];
  const executor = createProjectExecutor(async changes => {
    commits.push(changes);
  });
  const state = emptyState();

  const created = await executor.runOne(
    state,
    { type: 'project.create', id: 'p1', title: '深度学习' },
    { now: 1000 },
  );
  assert.equal(created.ok, true);
  assert.equal(state.projects.length, 1);
  assert.equal(commits.length, 1);

  await assert.rejects(
    executor.runOne(state, { type: 'project.rename', projectId: 'p1', title: '' }),
    /请输入项目名称/,
  );
  assert.equal(commits.length, 1);
  assert.equal(state.projects[0].title, '深度学习');

  await executor.runOne(
    state,
    { type: 'project.rename', projectId: 'p1', title: '深度学习进阶' },
    { now: 2000 },
  );
  assert.equal(state.projects[0].title, '深度学习进阶');
  assert.equal(commits.length, 2);

  const batch = applyProjectOperations(
    emptyState(),
    [
      { type: 'project.create', id: 'p2', title: '初始' },
      { type: 'project.rename', projectId: 'p2', title: '改名后' },
    ],
    { now: 3000 },
  );
  assert.equal(batch.ok, true);
  assert.equal(batch.changes.put.projects.length, 1);
  assert.equal(batch.changes.put.projects[0].title, '改名后');

  await executor.runOne(state, { type: 'project.delete', projectId: 'p1' });
  assert.equal(state.projects.length, 0);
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
    messages: [
      { id: 'm1', projectId: 'active', createdAt: now - 120_000 },
    ],
    attempts: [
      { id: 'a1', projectId: 'old', submittedAt: now - 300_000 },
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
  assert.equal(projectSummary(sorted[1], state, now).lastActivityLabel, '5 分钟前');
  assert.equal(formatActivityTime(now - 20_000, now), '刚刚');
});
