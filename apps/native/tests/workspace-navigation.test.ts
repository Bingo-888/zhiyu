import assert from 'node:assert/strict';
import test from 'node:test';
import {
  backWorkspaceStack,
  parentWorkspaceRoute,
  pushWorkspaceStack,
  type NativeWorkspaceRoute,
} from '../src/workspace-navigation.ts';

test('原生项目工作区按进入顺序逐级返回，重复停留不增加空记录', () => {
  const home: NativeWorkspaceRoute = { destination: 'home' };
  const more: NativeWorkspaceRoute = { destination: 'more' };
  const quizzes: NativeWorkspaceRoute = { destination: 'quizzes' };
  const quiz: NativeWorkspaceRoute = { destination: 'quiz', targetId: 'quiz-a' };
  let stack = [home];
  stack = pushWorkspaceStack(stack, more);
  stack = pushWorkspaceStack(stack, more);
  stack = pushWorkspaceStack(stack, quizzes);
  stack = pushWorkspaceStack(stack, quiz);
  assert.deepEqual(backWorkspaceStack(stack), {
    route: quizzes,
    stack: [home, more, quizzes],
  });
  assert.deepEqual(
    backWorkspaceStack([home]),
    null,
    '根节点把返回交还给项目列表',
  );
});

test('原生页头返回按工作区层级回到父页，顶层交还项目列表', () => {
  assert.deepEqual(
    parentWorkspaceRoute({ destination: 'quiz', targetId: 'quiz-a' }),
    { destination: 'quizzes' },
  );
  assert.deepEqual(
    parentWorkspaceRoute({ destination: 'review', targetId: 'deck-a' }),
    { destination: 'cards' },
  );
  assert.deepEqual(
    parentWorkspaceRoute({ destination: 'sources' }),
    { destination: 'more' },
  );
  assert.equal(parentWorkspaceRoute({ destination: 'home' }), null);
});

test('原生学习目录计入工作区历史，返回仍停在目录页面且不携带子节点状态', () => {
  const home: NativeWorkspaceRoute = { destination: 'home' };
  const outline: NativeWorkspaceRoute = { destination: 'outline' };
  const stack = pushWorkspaceStack([home], outline);
  assert.deepEqual(stack, [home, outline]);
  assert.deepEqual(backWorkspaceStack(stack), {
    route: home,
    stack: [home],
  });
  assert.equal(parentWorkspaceRoute(outline), null);
  assert.equal('chapterId' in outline, false);
});

test('原生摘录本是「更多」的二级页面：父级兜底 more，入栈/返回不携带目标 id', () => {
  const home: NativeWorkspaceRoute = { destination: 'home' };
  const more: NativeWorkspaceRoute = { destination: 'more' };
  const excerpts: NativeWorkspaceRoute = { destination: 'excerpts' };
  assert.equal('targetId' in excerpts, false);
  assert.deepEqual(parentWorkspaceRoute(excerpts), { destination: 'more' });
  let stack = pushWorkspaceStack([home], more);
  stack = pushWorkspaceStack(stack, excerpts);
  assert.deepEqual(stack, [home, more, excerpts]);
  assert.equal(pushWorkspaceStack(stack, excerpts), stack, '重复进入摘录本不追加空记录');
  assert.deepEqual(backWorkspaceStack(stack), {
    route: more,
    stack: [home, more],
  });
});
