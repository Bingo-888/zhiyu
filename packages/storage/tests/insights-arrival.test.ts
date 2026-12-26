import assert from 'node:assert/strict';
import test from 'node:test';
import {
  insightAttentionTarget,
  insightEntryReturnKey,
  insightErrorFocusTarget,
  insightQuizTarget,
} from '../dist/index.js';

test('困难卡片、测验记录与错题生成合法抵达目标与稳定返回键', () => {
  assert.equal(insightEntryReturnKey('card', 'c-1'), 'card:c-1');
  assert.equal(insightEntryReturnKey('quiz', 'q-1'), 'quiz:q-1');
  assert.equal(insightEntryReturnKey('error', 'err-1'), 'error:err-1');

  assert.deepEqual(
    insightAttentionTarget({ projectId: 'p-1', cardId: 'c-1' }),
    {
      key: 'card:c-1',
      kind: 'card',
      projectId: 'p-1',
      destination: 'cards',
      arrival: { kind: 'card', id: 'c-1' },
      actionLabel: '定位到卡片',
    },
  );

  assert.deepEqual(
    insightQuizTarget({ projectId: 'p-1', quizId: 'qz-1' }),
    {
      key: 'quiz:qz-1',
      kind: 'quiz',
      projectId: 'p-1',
      destination: 'quizzes',
      arrival: { kind: 'quiz', id: 'qz-1' },
      actionLabel: '定位到测验',
    },
  );

  assert.deepEqual(
    insightErrorFocusTarget({
      key: 'qz-1|q-9|hash',
      projectId: 'p-1',
      quizId: 'qz-1',
      questionId: 'q-9',
    }),
    {
      key: `error:${encodeURIComponent('qz-1|q-9|hash')}`,
      kind: 'error',
      projectId: 'p-1',
      destination: 'quizzes',
      arrival: { kind: 'question', id: 'q-9', parentId: 'qz-1' },
      actionLabel: '定位到题目',
    },
  );

  const nulKeyTarget = insightErrorFocusTarget({
    key: 'p-1\u0000qz-1\u0000fp-1',
    projectId: 'p-1',
    quizId: 'qz-1',
    questionId: 'q-9',
  });
  assert.ok(nulKeyTarget);
  assert.equal(nulKeyTarget.key.includes('\u0000'), false);
  assert.deepEqual(nulKeyTarget.arrival, { kind: 'question', id: 'q-9', parentId: 'qz-1' });
});

test('缺失 questionId 时错题回退到所属测验；非法、空白、控制字符或超限 id 返回 null', () => {
  assert.deepEqual(
    insightErrorFocusTarget({
      key: 'qz-1|empty|hash',
      projectId: 'p-1',
      quizId: 'qz-1',
      questionId: '',
    }),
    {
      key: `error:${encodeURIComponent('qz-1|empty|hash')}`,
      kind: 'error',
      projectId: 'p-1',
      destination: 'quizzes',
      arrival: { kind: 'quiz', id: 'qz-1' },
      actionLabel: '定位到测验',
    },
  );

  assert.deepEqual(
    insightErrorFocusTarget({
      key: 'qz-1|ctrl|hash',
      projectId: 'p-1',
      quizId: 'qz-1',
      questionId: 'q\n1',
    }),
    {
      key: `error:${encodeURIComponent('qz-1|ctrl|hash')}`,
      kind: 'error',
      projectId: 'p-1',
      destination: 'quizzes',
      arrival: { kind: 'quiz', id: 'qz-1' },
      actionLabel: '定位到测验',
    },
  );

  assert.equal(insightAttentionTarget({ projectId: '', cardId: 'c-1' }), null);
  assert.equal(insightAttentionTarget({ projectId: 'p-1', cardId: '   ' }), null);
  assert.equal(insightAttentionTarget({ projectId: 'p-1', cardId: 'c\u00001' }), null);
  assert.equal(insightAttentionTarget({ projectId: 'p-1', cardId: 'a'.repeat(300) }), null);

  assert.equal(insightQuizTarget({ projectId: 'p\n1', quizId: 'qz-1' }), null);
  assert.equal(insightQuizTarget({ projectId: 'p-1', quizId: '' }), null);
  assert.equal(insightQuizTarget({ projectId: 'p-1', quizId: 'z'.repeat(257) }), null);

  assert.equal(
    insightErrorFocusTarget({ key: '', projectId: 'p-1', quizId: 'qz-1', questionId: 'q-1' }),
    null,
  );
  assert.equal(
    insightErrorFocusTarget({ key: 'k', projectId: 'p-1', quizId: '', questionId: 'q-1' }),
    null,
  );
  assert.equal(
    insightErrorFocusTarget({
      key: 'k',
      projectId: 'p-1',
      quizId: 'a'.repeat(257),
      questionId: 'q-1',
    }),
    null,
  );
});
