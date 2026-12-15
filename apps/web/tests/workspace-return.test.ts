import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PENDING_RETURN_TTL_MS,
  parseStoredPendingReturn,
  parseStoredReturnEdge,
  pendingReturnStorageKey,
  pendingReturnTargetForPath,
  projectReturnEdgePrefix,
  resolveBackNavigation,
  resolvePopReturnSnapshot,
  returnEdgeStorageKey,
  serializePendingReturn,
  serializeStoredReturnEdge,
  type PersistedPendingReturn,
  type ReturnSnapshot,
  type StoredReturnEdge,
} from '../app/lib/workspace-return.ts';

const snapshot: ReturnSnapshot = {
  scrollY: 240,
  focusSelector: '[data-focus-key="quiz:start:quiz-1"]',
};

const edge: StoredReturnEdge = {
  projectId: 'project-1',
  path: '/project/project-1/quizzes/quiz-1',
  fromPath: '/project/project-1/quizzes',
  parentPath: '/project/project-1/quizzes',
  snapshot,
};

test('返回导航在 history.state 完整时直接回退到父级', () => {
  const result = resolveBackNavigation({
    projectId: 'project-1',
    currentPath: edge.path,
    parentPath: '/project/project-1/quizzes',
    historyState: {
      __zhiyuWorkspace: true,
      __zhiyuFrom: '/project/project-1/quizzes',
      __zhiyuReturn: snapshot,
    },
    edge: null,
  });
  assert.deepEqual(result, { mode: 'pop', snapshot });
});

test('Next 刷新覆盖 history.state 后仍依据持久返回边回退并带出快照', () => {
  const result = resolveBackNavigation({
    projectId: 'project-1',
    currentPath: edge.path,
    parentPath: '/project/project-1/quizzes',
    historyState: {
      __NA: 'next-internal',
      __PRIVATE_NEXTJS_INTERNALS_TREE: ['quizzes', 'quiz-1'],
    },
    edge,
  });
  assert.deepEqual(result, { mode: 'pop', snapshot });
});

test('缺失或不属于当前项目/父级的持久边不会错误触发 history.back', () => {
  for (const candidate of [
    null,
    { ...edge, projectId: 'project-2' },
    { ...edge, parentPath: '/project/project-1/more' },
    { ...edge, fromPath: '/project/project-1/more' },
    { ...edge, path: '/project/project-1/quizzes/quiz-2' },
  ]) {
    const result = resolveBackNavigation({
      projectId: 'project-1',
      currentPath: edge.path,
      parentPath: '/project/project-1/quizzes',
      historyState: { __NA: 'next-internal' },
      edge: candidate,
    });
    assert.deepEqual(result, { mode: 'replace', snapshot: null });
  }
});

test('popstate 优先使用事件状态；事件状态被覆盖时回退到待恢复快照或离开路由的持久边', () => {
  const pending = {
    projectId: 'project-1',
    fromPath: edge.path,
    toPath: edge.fromPath,
    snapshot,
  };
  assert.deepEqual(
    resolvePopReturnSnapshot({
      projectId: 'project-1',
      leavingPath: edge.path,
      destinationPath: edge.fromPath,
      eventState: { __zhiyuReturn: { scrollY: 12 } },
      edge,
      pending,
    }),
    { scrollY: 12 },
  );
  assert.deepEqual(
    resolvePopReturnSnapshot({
      projectId: 'project-1',
      leavingPath: edge.path,
      destinationPath: edge.fromPath,
      eventState: { __NA: 'next-internal' },
      edge,
      pending,
    }),
    snapshot,
  );
  assert.deepEqual(
    resolvePopReturnSnapshot({
      projectId: 'project-1',
      leavingPath: edge.path,
      destinationPath: edge.fromPath,
      eventState: null,
      edge,
      pending: null,
    }),
    snapshot,
  );
  assert.equal(
    resolvePopReturnSnapshot({
      projectId: 'project-1',
      leavingPath: '/project/project-1/more',
      destinationPath: edge.fromPath,
      eventState: null,
      edge,
      pending: null,
    }),
    null,
  );
});

test('返回边序列化可往返并拒绝损坏记录，存储键按项目隔离', () => {
  const raw = serializeStoredReturnEdge(edge);
  assert.deepEqual(parseStoredReturnEdge(raw), edge);
  assert.equal(parseStoredReturnEdge('{bad json'), null);
  assert.equal(parseStoredReturnEdge(JSON.stringify({ ...edge, snapshot: {} })), null);
  assert.equal(parseStoredReturnEdge(JSON.stringify({ ...edge, path: '' })), null);
  assert.notEqual(returnEdgeStorageKey('project-1', edge.path), returnEdgeStorageKey('project-2', edge.path));
  assert.ok(returnEdgeStorageKey('project-1', edge.path).startsWith(projectReturnEdgePrefix('project-1')));
  assert.equal(
    returnEdgeStorageKey('project-1', edge.path).startsWith(projectReturnEdgePrefix('project-2')),
    false,
  );
});

test('持久待恢复目标可往返并校验一次性匹配、项目隔离与有效期', () => {
  const now = 1_000_000;
  const pending: PersistedPendingReturn = {
    projectId: 'project-1',
    fromPath: edge.path,
    toPath: edge.fromPath,
    snapshot,
    createdAt: now,
  };
  const raw = serializePendingReturn(pending);
  assert.deepEqual(parseStoredPendingReturn(raw, now + 100), pending);
  assert.deepEqual(
    pendingReturnTargetForPath(raw, {
      projectId: 'project-1',
      currentPath: edge.fromPath,
      now: now + 500,
    }),
    {
      projectId: 'project-1',
      fromPath: edge.path,
      toPath: edge.fromPath,
      snapshot,
    },
  );
  assert.equal(
    pendingReturnTargetForPath(raw, {
      projectId: 'project-2',
      currentPath: edge.fromPath,
      now: now + 500,
    }),
    null,
  );
  assert.equal(
    pendingReturnTargetForPath(raw, {
      projectId: 'project-1',
      currentPath: '/project/project-1/more',
      now: now + 500,
    }),
    null,
  );
  assert.equal(parseStoredPendingReturn(raw, now + PENDING_RETURN_TTL_MS + 1), null);
  assert.equal(parseStoredPendingReturn('{bad json', now), null);
  assert.equal(
    parseStoredPendingReturn(JSON.stringify({ ...pending, snapshot: {} }), now),
    null,
  );
  assert.equal(
    parseStoredPendingReturn(JSON.stringify({ ...pending, toPath: '' }), now),
    null,
  );
  assert.notEqual(
    pendingReturnStorageKey('project-1'),
    pendingReturnStorageKey('project-2'),
  );
});
