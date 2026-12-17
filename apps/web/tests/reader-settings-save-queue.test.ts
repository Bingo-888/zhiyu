import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  ReaderPreferenceEditPatch,
  ReaderPreferencesStore,
} from '@zhiyu/storage';
import { createReaderSettingsSaveQueue } from '../app/settings/reader-settings-save-queue.ts';

const store = { global: {}, pdf: {} } as unknown as ReaderPreferencesStore;
const fontSize: ReaderPreferenceEditPatch = {
  scope: 'global',
  preferences: { fontSize: 18 },
};

test('卸载后的保存失败会保留待写补丁，重新进入时可看到并可重试', async () => {
  let fail = true;
  let calls = 0;
  const queue = createReaderSettingsSaveQueue(async () => {
    calls += 1;
    if (fail) throw new Error('模拟磁盘写入失败');
    return store;
  });

  const failed = await queue.enqueue([fontSize]);
  assert.equal(failed.ok, false);
  assert.equal(failed.error, '模拟磁盘写入失败');
  assert.deepEqual(queue.snapshot(), {
    status: 'error',
    pendingCount: 1,
    error: '模拟磁盘写入失败',
  });

  fail = false;
  const retried = await queue.retry();
  assert.equal(retried.ok, true);
  assert.equal(calls, 2);
  assert.equal(retried.store, store);
  assert.deepEqual(queue.snapshot(), {
    status: 'saved',
    pendingCount: 0,
    error: '',
  });
});

test('并发重试只启动一次写入，写入期间的后续修改会串行落盘', async () => {
  const gates: Array<() => void> = [];
  const saved: ReaderPreferenceEditPatch[][] = [];
  const queue = createReaderSettingsSaveQueue(async (edits) => {
    saved.push(edits.map((edit) => ({ ...edit })));
    await new Promise<void>((resolve) => gates.push(resolve));
    return store;
  });

  const first = queue.enqueue([fontSize]);
  assert.deepEqual(saved.map((batch) => batch.length), [1]);
  const lineHeight: ReaderPreferenceEditPatch = {
    scope: 'global',
    preferences: { lineHeight: 1.8 },
  };
  const second = queue.enqueue([lineHeight]);
  const retryA = queue.retry();
  const retryB = queue.retry();
  assert.equal(saved.length, 1, '重复点击重试不得重复提交同一批补丁');

  gates.shift()?.();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(saved.length, 2, '写入期间的修改会在上一批完成后落盘');

  gates.shift()?.();
  const results = await Promise.all([first, second, retryA, retryB]);
  assert.ok(results.every((result) => result.ok));
  assert.deepEqual(saved.map((batch) => batch.length), [1, 1]);
  assert.equal(queue.snapshot().pendingCount, 0);
  assert.equal(queue.snapshot().error, '');
});

test('失败后新编辑与旧失败补丁合并重试，不丢失任何修改', async () => {
  let calls = 0;
  const batches: Array<readonly ReaderPreferenceEditPatch[]> = [];
  const queue = createReaderSettingsSaveQueue(async (edits) => {
    calls += 1;
    batches.push(edits);
    if (calls === 1) throw new Error('第一次失败');
    return store;
  });

  assert.equal((await queue.enqueue([fontSize])).ok, false);
  const lineHeight: ReaderPreferenceEditPatch = {
    scope: 'global',
    preferences: { lineHeight: 1.8 },
  };
  const recovered = await queue.enqueue([lineHeight]);
  assert.equal(recovered.ok, true);
  assert.equal(calls, 2);
  assert.deepEqual(batches[1], [
    { scope: 'global', preferences: { fontSize: 18, lineHeight: 1.8 } },
  ]);
  assert.equal(queue.snapshot().pendingCount, 0);
});
