import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeReaderStore } from '@zhiyu/storage';
import { buildReaderHashPayload, createReaderMessageHandler } from '../src/reader-bridge.ts';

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

test('buildReaderHashPayload 仅在「回到原文」有值时附带一次 openAnnotationId，不改写恢复位置', () => {
  const store = normalizeReaderStore(null);
  const appearance = { style: 'md3' as const, theme: 'light' as const, reducedMotion: false };
  const position = JSON.stringify({ cfi: 'epubcfi(/6/4[chap01]!/4/2/2)' });
  const source = {
    id: 'source-a',
    title: '资料甲',
    filename: 'a.epub',
    kind: 'book',
    position,
    size_bytes: 2048,
  } as unknown as Parameters<typeof buildReaderHashPayload>[0];

  const plain = JSON.parse(buildReaderHashPayload(source, store, appearance)) as Record<string, unknown>;
  assert.equal('openAnnotationId' in plain, false);
  assert.equal(plain.position, position);
  assert.equal(source.position, position);
  assert.deepEqual(plain.playlist, []);

  const empty = JSON.parse(
    buildReaderHashPayload(source, store, appearance, undefined, '   '),
  ) as Record<string, unknown>;
  assert.equal('openAnnotationId' in empty, false);
  assert.equal(empty.position, position);

  const focused = JSON.parse(
    buildReaderHashPayload(source, store, appearance, [{ id: 'video-a', title: '视频甲' }], ' ann-9 '),
  ) as Record<string, unknown>;
  assert.equal(focused.openAnnotationId, 'ann-9');
  assert.equal(focused.position, position, '一次性定位不写回或清除 source.position');
  assert.equal(source.position, position, '不修改传入资料对象');
  assert.deepEqual(focused.playlist, [{ id: 'video-a', title: '视频甲' }]);
});
