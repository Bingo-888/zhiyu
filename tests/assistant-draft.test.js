import test from 'node:test';
import assert from 'node:assert/strict';
import { publishAssistantDraft, watchAssistantDraft } from '../src/assistant-draft.js';

test('AI 助手草稿只广播合法的项目与摘录', async () => {
  const received = [];
  const stop = watchAssistantDraft(draft => received.push(draft));
  assert.equal(publishAssistantDraft({ projectId: 'p1', text: '  摘录  ' }), true);
  assert.equal(publishAssistantDraft({ projectId: '', text: '没有项目' }), false);
  assert.equal(publishAssistantDraft({ projectId: 'p1', text: '   ' }), false);
  assert.equal(publishAssistantDraft(null), false);
  await new Promise(resolve => setTimeout(resolve, 80));
  stop();
  assert.deepEqual(received, [{ projectId: 'p1', text: '摘录' }]);
});

test('AI 助手草稿长文本截断到 6000 字', async () => {
  const received = [];
  const stop = watchAssistantDraft(draft => received.push(draft));
  publishAssistantDraft({ projectId: 'p2', text: '字'.repeat(7000) });
  await new Promise(resolve => setTimeout(resolve, 80));
  stop();
  assert.equal(received.length, 1);
  assert.equal(received[0].projectId, 'p2');
  assert.equal(received[0].text.length, 6000);
});
