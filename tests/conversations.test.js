import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONVERSATION_TITLE,
  MAX_AUTO_TITLE_LENGTH,
  conversationTitleFromText,
  conversationsOf,
  lastUndoableMessage,
  messagesOf,
  newConversation,
  newMessage,
  nextMessageSeq,
  normalizeConversation,
  normalizeMessage,
  touchConversation,
} from '../src/conversations.js';

test('对话记录带默认标题，并按更新时间倒序排列', () => {
  const fresh = newConversation({ projectId: 'p1', now: 1000, id: 'c1' });
  assert.equal(fresh.title, DEFAULT_CONVERSATION_TITLE);
  assert.equal(fresh.createdAt, 1000);
  assert.equal(fresh.updatedAt, 1000);

  const state = {
    conversations: [
      newConversation({ projectId: 'p1', title: '旧的', now: 1000, id: 'c-old' }),
      newConversation({ projectId: 'p1', title: '新的', now: 2000, id: 'c-new' }),
      newConversation({ projectId: 'p2', title: '别的项目', now: 3000, id: 'c-other' }),
    ],
  };
  state.conversations[0].updatedAt = 5000;
  assert.deepEqual(conversationsOf(state, 'p1').map(item => item.id), ['c-old', 'c-new']);
  assert.deepEqual(conversationsOf(state, 'p2').map(item => item.id), ['c-other']);
});

test('首条用户消息生成对话标题，自定义标题不会被覆盖', () => {
  assert.equal(conversationTitleFromText('  帮我   按讲义\n整理目录  '), '帮我 按讲义 整理目录');
  const long = conversationTitleFromText('学'.repeat(MAX_AUTO_TITLE_LENGTH + 5));
  assert.equal(long, '学'.repeat(MAX_AUTO_TITLE_LENGTH) + '…');
  assert.equal(conversationTitleFromText(''), DEFAULT_CONVERSATION_TITLE);

  const conversation = newConversation({ projectId: 'p1', now: 1000, id: 'c1' });
  const touched = touchConversation(conversation, '把第一章拆成两节', 2000);
  assert.equal(touched.title, '把第一章拆成两节');
  assert.equal(touched.updatedAt, 2000);
  const custom = { ...conversation, title: '我的目录计划' };
  assert.equal(touchConversation(custom, '继续', 3000).title, '我的目录计划');
});

test('同一毫秒内创建的消息按 seq 保持顺序，并通过 seq 计算下一条', () => {
  const state = {
    messages: [
      newMessage({ projectId: 'p1', conversationId: 'c1', role: 'assistant', text: '第二条', seq: 2, createdAt: 1000, id: 'm2' }),
      newMessage({ projectId: 'p1', conversationId: 'c1', role: 'user', text: '第一条', seq: 1, createdAt: 1000, id: 'm1' }),
      newMessage({ projectId: 'p1', conversationId: 'c2', role: 'user', text: '别的对话', seq: 1, createdAt: 1000, id: 'm3' }),
    ],
  };
  assert.deepEqual(messagesOf(state, 'c1').map(item => item.text), ['第一条', '第二条']);
  assert.equal(nextMessageSeq(messagesOf(state, 'c1')), 3);
  assert.equal(nextMessageSeq([]), 1);
});

test('消息与对话的坏数据被规范化或丢弃', () => {
  assert.equal(normalizeConversation({ id: '' }), null);
  assert.equal(normalizeConversation(null), null);
  const conversation = normalizeConversation({ id: 'c1', projectId: 'p1', title: '  ', createdAt: 10, updatedAt: 5 });
  assert.equal(conversation.title, DEFAULT_CONVERSATION_TITLE);
  assert.equal(conversation.updatedAt, 10, '更新时间不早于创建时间');

  assert.equal(normalizeMessage({ id: 'm1', conversationId: 'c1', role: 'system' }), null);
  assert.equal(normalizeMessage({ id: 'm1' }), null);
  const message = normalizeMessage({
    id: 'm1', conversationId: 'c1', projectId: 'p1', role: 'assistant',
    text: '回复', operations: [{ type: 'chapter.create' }, null], results: '坏数据',
    status: '奇怪的', seq: -3, createdAt: 5,
  });
  assert.deepEqual(message.operations, [{ type: 'chapter.create' }]);
  assert.deepEqual(message.results, []);
  assert.equal(message.status, 'done');
  assert.equal(message.seq, 0);
  assert.equal(message.error, null);
});

test('消息保留自动审核结果与逆操作，坏数据被丢弃', () => {
  const message = newMessage({
    projectId: 'p1', conversationId: 'c1', role: 'assistant', id: 'm1',
    review: { approved: false, reason: '用户没有要求删除' },
    undo: { steps: [{ put: { chapters: [{ id: 'ch1' }] } }, null, '坏数据'] },
  });
  assert.deepEqual(message.review, { approved: false, reason: '用户没有要求删除' });
  assert.deepEqual(message.undo.steps, [{ put: { chapters: [{ id: 'ch1' }] } }]);
  assert.equal(message.undone, false);

  assert.equal(normalizeMessage({
    id: 'm2', conversationId: 'c1', role: 'assistant', review: { approved: 'yes' },
  }).review, null, 'approved 必须是布尔值');
  assert.equal(normalizeMessage({
    id: 'm3', conversationId: 'c1', role: 'assistant', undo: { steps: [] },
  }).undo, null, '没有步骤的逆操作不保存');

  const undone = newMessage({
    projectId: 'p1', conversationId: 'c1', role: 'assistant', id: 'm4',
    undo: { steps: [{ remove: { chapters: ['ch1'] } }] }, undone: true, undoneAt: 9000, undoRestored: 3,
  });
  assert.equal(undone.undone, true);
  assert.equal(undone.undoneAt, 9000, '撤销时间随消息保存');
  assert.equal(undone.undoRestored, 3, '撤销恢复的改动数量随消息保存');
  assert.equal(normalizeMessage({
    id: 'm5', conversationId: 'c1', role: 'assistant', undoneAt: '坏数据', undoRestored: -2,
  }).undoneAt, null);
  assert.equal(normalizeMessage({
    id: 'm6', conversationId: 'c1', role: 'assistant', undoRestored: -2,
  }).undoRestored, 0);
});

test('最近一次可撤销的消息只取最新的成功批次，待确认或已撤销时不再提供', () => {
  const state = {
    messages: [
      newMessage({
        projectId: 'p1', conversationId: 'c1', role: 'assistant', seq: 2, createdAt: 1000, id: 'm-old',
        undo: { steps: [{ remove: { chapters: ['a'] } }] },
      }),
      newMessage({
        projectId: 'p1', conversationId: 'c1', role: 'assistant', seq: 4, createdAt: 3000, id: 'm-new',
        undo: { steps: [{ remove: { chapters: ['b'] } }] },
      }),
      newMessage({
        projectId: 'p2', conversationId: 'c2', role: 'assistant', seq: 7, createdAt: 6000, id: 'm-other',
        undo: { steps: [{ remove: { chapters: ['e'] } }] },
      }),
    ],
  };
  assert.equal(lastUndoableMessage(state, 'p1')?.id, 'm-new');
  assert.equal(lastUndoableMessage(state, 'p2')?.id, 'm-other');

  // 有待确认的危险操作时，整轮还没结束，先不提供撤销。
  state.messages.push(newMessage({
    projectId: 'p1', conversationId: 'c1', role: 'assistant', seq: 6, createdAt: 5000, id: 'm-pending',
    status: 'pending', undo: { steps: [{ remove: { chapters: ['d'] } }] },
  }));
  assert.equal(lastUndoableMessage(state, 'p1'), null);

  // 处理完确认卡后，最近一批撤销之前不提供更早批次的撤销入口。
  state.messages = state.messages.filter(message => message.id !== 'm-pending');
  state.messages.push(newMessage({
    projectId: 'p1', conversationId: 'c1', role: 'assistant', seq: 8, createdAt: 7000, id: 'm-undone',
    undo: { steps: [{ remove: { chapters: ['f'] } }] }, undone: true,
  }));
  assert.equal(lastUndoableMessage(state, 'p1'), null);
  assert.equal(lastUndoableMessage({ messages: [] }, 'p1'), null);
});
