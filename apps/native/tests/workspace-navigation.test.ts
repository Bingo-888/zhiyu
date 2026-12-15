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
