import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanupChanges, storageOrphans, storageSummary } from '../src/storage.js';

function snapshot(overrides = {}) {
  return {
    projects: [{ id: 'p1', title: '项目一' }],
    chapters: [
      { id: 'c1', projectId: 'p1', parentId: null, title: '第一章' },
      { id: 'c-old', projectId: 'gone', parentId: null, title: '已删项目的章节' },
      { id: 'c-child', projectId: 'gone', parentId: 'c-old', title: '已删项目的子章节' },
    ],
    taskPoints: [
      { id: 't1', projectId: 'p1', chapterId: 'c1', type: 'material' },
      { id: 't-old', projectId: 'gone', chapterId: 'c-old', type: 'material' },
      { id: 't-dangling', projectId: 'p1', chapterId: 'missing', type: 'material' },
    ],
    sources: [
      { id: 's1', projectId: 'p1', title: '保留.pdf', size: 1000 },
      { id: 's-old', projectId: 'gone', title: '残留.pdf', size: 500 },
    ],
    decks: [
      { id: 'd1', projectId: 'p1', taskPointId: 't1', title: '保留牌组' },
      { id: 'd-old', projectId: 'gone', taskPointId: 't-old', title: '残留牌组' },
    ],
    cards: [
      { id: 'card1', projectId: 'p1', deckId: 'd1' },
      { id: 'card-old', projectId: 'gone', deckId: 'd-old' },
      { id: 'card-dangling', projectId: 'p1', deckId: 'missing' },
    ],
    quizzes: [
      {
        id: 'q1', projectId: 'p1', taskPointId: 't1', title: '保留测验',
        questions: [{ id: 'qq1' }, { id: 'qq2' }],
        submissions: [{ id: 'sub1' }],
        attemptCount: 25,
      },
      {
        id: 'q-old', projectId: 'gone', taskPointId: 't-old', title: '残留测验',
        questions: [{ id: 'qq-old' }],
        submissions: [{ id: 'sub-old' }],
        attemptCount: 30,
      },
    ],
    conversations: [
      { id: 'conv1', projectId: 'p1' },
      { id: 'conv-old', projectId: 'gone' },
    ],
    messages: [
      { id: 'm1', projectId: 'p1', conversationId: 'conv1' },
      { id: 'm-old', projectId: 'gone', conversationId: 'conv-old' },
      { id: 'm-dangling', projectId: 'p1', conversationId: 'missing' },
    ],
    resources: [{ id: 'r1', title: '独立资料库文件' }],
    annotations: [
      { id: 'a1', resourceId: 's1' },
      { id: 'a2', resourceId: 'r1' },
      { id: 'a-old', resourceId: 's-old' },
      { id: 'a-gone', resourceId: 'missing' },
    ],
    files: [
      { key: 's1', size: 1000 },
      { key: 'thumb:s1', size: 50 },
      { key: 's-old', size: 500 },
      { key: 'thumb:s-old', size: 20 },
      { key: 'r1', size: 2000 },
      { key: 'thumb:r1', size: 60 },
      { key: 'orphan-file', size: 77 },
      { key: 'thumb:missing', size: 11 },
    ],
    estimate: { usage: 5000, quota: 100000 },
    ...overrides,
  };
}

test('storageOrphans 只清理已删除项目的记录与失去归属的文件', () => {
  const orphans = storageOrphans(snapshot());
  assert.deepEqual(orphans.chapters, ['c-old', 'c-child']);
  assert.deepEqual(orphans.taskPoints, ['t-old']);
  assert.deepEqual(orphans.sources, ['s-old']);
  assert.deepEqual(orphans.decks, ['d-old']);
  assert.deepEqual(orphans.cards, ['card-old']);
  assert.deepEqual(orphans.quizzes, ['q-old']);
  assert.deepEqual(orphans.conversations, ['conv-old']);
  assert.deepEqual(orphans.messages, ['m-old']);
  assert.deepEqual(orphans.annotations, ['a-old', 'a-gone']);
  assert.deepEqual(orphans.files, ['s-old', 'thumb:s-old', 'orphan-file', 'thumb:missing']);
  assert.deepEqual(orphans.counts, {
    sources: 1,
    chapters: 2,
    taskPoints: 1,
    decks: 1,
    cards: 1,
    quizzes: 1,
    conversations: 1,
    messages: 1,
    annotations: 2,
    files: 4,
  });
  assert.equal(orphans.total, 15);
  // 残留文件 88 B 加上残留资料自己的文件与封面 520 B。
  assert.equal(orphans.bytes, 608);
});

test('storageOrphans 不清理仍在项目内的悬空记录与成环章节', () => {
  const orphans = storageOrphans({
    projects: [{ id: 'p1' }],
    chapters: [
      { id: 'a', projectId: 'p1', parentId: 'b' },
      { id: 'b', projectId: 'p1', parentId: 'a' },
    ],
    taskPoints: [{ id: 't', projectId: 'p1', chapterId: 'missing' }],
    decks: [{ id: 'd', projectId: 'p1', taskPointId: 'missing' }],
    cards: [{ id: 'c', projectId: 'p1', deckId: 'missing' }],
    quizzes: [{ id: 'q', projectId: 'p1', taskPointId: 'missing' }],
    conversations: [{ id: 'conv', projectId: 'p1' }],
    messages: [{ id: 'm', projectId: 'p1', conversationId: 'missing' }],
  });
  assert.equal(orphans.total, 0);
  assert.equal(orphans.bytes, 0);
});

test('storageOrphans 对健康数据返回空结果且不误删独立资料库', () => {
  const orphans = storageOrphans(snapshot({
    chapters: [{ id: 'c1', projectId: 'p1', parentId: null }],
    taskPoints: [{ id: 't1', projectId: 'p1', chapterId: 'c1' }],
    sources: [{ id: 's1', projectId: 'p1', size: 1000 }],
    decks: [{ id: 'd1', projectId: 'p1', taskPointId: 't1' }],
    cards: [{ id: 'card1', projectId: 'p1', deckId: 'd1' }],
    quizzes: [{ id: 'q1', projectId: 'p1', taskPointId: 't1' }],
    conversations: [{ id: 'conv1', projectId: 'p1' }],
    messages: [{ id: 'm1', projectId: 'p1', conversationId: 'conv1' }],
    annotations: [{ id: 'a1', resourceId: 'r1' }],
    files: [{ key: 's1', size: 1000 }, { key: 'r1', size: 2000 }],
  }));
  assert.equal(orphans.total, 0);
  assert.equal(orphans.bytes, 0);
  assert.deepEqual(orphans.files, []);
});

test('storageSummary 只统计现存项目的用量、文件与记录', () => {
  const summary = storageSummary(snapshot());
  assert.equal(summary.usageBytes, 5000);
  assert.equal(summary.quotaBytes, 100000);
  assert.equal(summary.measuredBytes, 3718);
  assert.deepEqual(summary.files.sources, { count: 1, bytes: 1000 });
  assert.deepEqual(summary.files.covers, { count: 2, bytes: 110 });
  assert.deepEqual(summary.files.library, { count: 1, bytes: 2000 });
  assert.deepEqual(summary.files.orphans, { count: 4, bytes: 608 });
  assert.equal(summary.files.orphans.bytes, summary.orphans.bytes,
    '“可清理”字节应与未归属文件桶一致');
  assert.deepEqual(summary.counts, {
    projects: 1,
    chapters: 1,
    taskPoints: 2,
    sources: 1,
    decks: 1,
    cards: 2,
    quizzes: 1,
    questions: 2,
    attempts: 25,
    conversations: 1,
    messages: 2,
    annotations: 2,
    resources: 1,
  });
  assert.equal(summary.orphans.total, 15);
});

test('storageSummary 在没有存储估算接口时回退到已测量字节', () => {
  const summary = storageSummary(snapshot({ estimate: null }));
  assert.equal(summary.usageBytes, 3718);
  assert.equal(summary.quotaBytes, 0);
});

test('cleanupChanges 生成删除残留记录、文件与标注的变更', () => {
  const changes = cleanupChanges(storageOrphans(snapshot()));
  assert.deepEqual(changes, {
    remove: {
      sources: ['s-old'],
      chapters: ['c-old', 'c-child'],
      taskPoints: ['t-old'],
      decks: ['d-old'],
      cards: ['card-old'],
      quizzes: ['q-old'],
      conversations: ['conv-old'],
      messages: ['m-old'],
      annotations: ['a-old', 'a-gone'],
      files: ['s-old', 'thumb:s-old', 'orphan-file', 'thumb:missing'],
    },
    removeAnnotationsFor: ['s-old'],
  });
});

test('cleanupChanges 没有残留时不产生任何写入', () => {
  assert.deepEqual(cleanupChanges({ total: 0 }), { remove: {}, removeAnnotationsFor: [] });
});
