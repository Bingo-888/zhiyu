import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONVERSATION_TITLE,
  MAX_AUTO_TITLE_LENGTH,
  conversationTitleFromText,
  conversationsOf,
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
