import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeReaderStore } from '@zhiyu/storage';
import { createReaderMessageHandler } from '../src/reader-bridge.ts';

test('only delivers a nonempty excerpt from the active reader session', () => {
  const drafts: string[] = [];
  const handler = createReaderMessageHandler({
    source: { id: 'source-a', title: '资料甲', filename: 'a.pdf' },
    project: 'project-a',
    repo: {},
    appearance: { style: 'winui', theme: 'light', reducedMotion: true },
    excerptSession: '7',
    sendToReader: () => {},
    onAssistantExcerpt: (draft) => drafts.push(draft),
    onExit: () => assert.fail('the host, not the message handler, should close the window'),
    onError: () => assert.fail('valid but irrelevant messages should not fail'),
  } as Parameters<typeof createReaderMessageHandler>[0]);
  const send = (session: string, text: string) => {
    handler.handleMessage(JSON.stringify({ type: 'assistantExcerpt', session, text, locator: '第 4 页' }));
  };
  send('6', '来自旧阅读器');
  send('7', '   ');
  assert.deepEqual(drafts, []);
  send('7', '  资料原文 ');
  send('7', '重复发送');
  assert.deepEqual(drafts, ['请根据以下摘录帮我学习。\n\n资料：资料甲 · 第 4 页\n\n资料原文']);
});

test('ready 消息发送最新的实时外观，而不是创建处理器时的旧副本', async () => {
  const sent: Record<string, unknown>[] = [];
  let appearance = { style: 'md3' as const, theme: 'light' as const, reducedMotion: false };
  const handler = createReaderMessageHandler({
    source: { id: 'source-a', title: '资料甲', filename: 'a.pdf', kind: 'pdf' },
    project: 'project-a',
    repo: {
      listAnnotations: async () => [],
      getReaderPreferences: async () => normalizeReaderStore(null),
    },
    appearance: () => appearance,
    sendToReader: (payload) => sent.push(payload),
    onExit: () => {},
    onError: (message) => assert.fail(message),
  } as unknown as Parameters<typeof createReaderMessageHandler>[0]);

  appearance = { style: 'winui', theme: 'dark', reducedMotion: true };
  handler.handleMessage(JSON.stringify({ type: 'ready' }));
  await new Promise((resolve) => setTimeout(resolve, 0));

  const message = sent.find((item) => item.type === 'appearance');
  assert.deepEqual(message?.appearance, appearance);
});
