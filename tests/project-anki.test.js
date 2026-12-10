import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { exportApkg, importApkg, readAnkiText, writeAnkiText } from '../src/anki.js';
import { deckComplete, deckProgress } from '../src/decks.js';
import {
  applyProjectOperation,
  inverseProjectChanges,
} from '../src/project-ops.js';
import {
  exportableProjectCards,
  importedProjectCards,
  projectCardSignature,
} from '../src/project-anki.js';

function projectState() {
  return {
    projects: [{ id: 'p1', title: '项目一', permissionMode: 'confirm', createdAt: 1000, updatedAt: 1000 }],
    chapters: [
      { id: 'ch1', projectId: 'p1', parentId: null, title: '第一章', order: 0, createdAt: 1000, updatedAt: 1000 },
      { id: 'ch2', projectId: 'p1', parentId: null, title: '第二章', order: 1, createdAt: 1000, updatedAt: 1000 },
    ],
    taskPoints: [],
    sources: [],
    decks: [],
    cards: [],
    quizzes: [],
    conversations: [],
    messages: [],
  };
}

function createDeck(state, { chapterId = 'ch1', title = '第一章词汇', now = 2000 } = {}) {
  const outcome = applyProjectOperation(state, {
    type: 'taskPoint.create', projectId: 'p1', chapterId, taskType: 'deck', title,
  }, { now });
  assert.equal(outcome.ok, true, outcome.error);
  return outcome;
}

function addCard(state, deckId, { front = '正面', back = '背面', now = 3000 } = {}) {
  const outcome = applyProjectOperation(state, {
    type: 'card.create', deckId, front, back,
  }, { now });
  assert.equal(outcome.ok, true, outcome.error);
  return outcome;
}

function importCards(state, deckId, cards, now = 4000) {
  return applyProjectOperation(state, { type: 'card.import', deckId, cards }, { now });
}

function sampleImport(overrides = {}) {
  return {
    front: '导入正面',
    back: '导入背面',
    suspended: false,
    schedule: {
      state: 2,
      due: '2026-01-02T00:00:00.000Z',
      stability: 4.2,
      difficulty: 5.1,
      elapsed_days: 3,
      scheduled_days: 3,
      reps: 1,
      lapses: 0,
      learning_steps: 0,
      last_review: '2025-12-30T00:00:00.000Z',
    },
    reviews: [{ rating: 3, review: '2025-12-30T00:00:00.000Z', scheduled_days: 3, state: 2 }],
    ankiKey: 'anki:guid-1:0',
    tags: ['导入'],
    ...overrides,
  };
}

test('card.import 批量写入卡片，保留调度、复习历史、暂停状态与 Anki 标识', () => {
  const deck = createDeck(projectState());
  const added = addCard(deck.nextState, deck.deck.id);
  const imported = importCards(added.nextState, deck.deck.id, [
    sampleImport(),
    sampleImport({
      front: '第二张', back: '第二面', suspended: true, reviews: [], schedule: null, ankiKey: 'anki:guid-2:0',
    }),
  ]);
  assert.equal(imported.ok, true, imported.error);
  assert.equal(imported.cards.length, 2);
  assert.equal(imported.changes.put.cards, imported.cards);
  assert.equal(imported.cards[0].projectId, 'p1');
  assert.equal(imported.cards[0].deckId, deck.deck.id);
  assert.equal(imported.cards[0].front, '导入正面');
  assert.equal(imported.cards[0].ankiKey, 'anki:guid-1:0');
  assert.deepEqual(imported.cards[0].tags, ['导入']);
  assert.equal(imported.cards[0].schedule.state, 2);
  assert.equal(imported.cards[0].schedule.reps, 1);
  assert.equal(new Date(imported.cards[0].schedule.due).getTime(),
    new Date('2026-01-02T00:00:00.000Z').getTime());
  assert.equal(imported.cards[0].reviews.length, 1);
  assert.equal(imported.cards[0].reviews[0].rating, 3);
  assert.equal(new Date(imported.cards[0].reviews[0].review).getTime(),
    new Date('2025-12-30T00:00:00.000Z').getTime());
  assert.equal(imported.cards[1].suspended, true);
  assert.equal(imported.cards[1].schedule.state, 0, '没有有效调度时回落到新卡片');
  assert.equal(imported.nextState.cards.length, 3);
  assert.equal(imported.nextState.decks[0].updatedAt, 4000, '导入应更新牌组时间');

  for (const [cards, code] of [
    [[], 'INVALID_IMPORT'],
    [[sampleImport({ front: '   ' })], 'INVALID_CARD_TEXT'],
    [[sampleImport({ back: '' })], 'INVALID_CARD_TEXT'],
    [[{ front: '正面', back: '背面', suspended: 'yes' }], 'INVALID_IMPORT'],
    [[{ front: '正面', back: '背面', tags: '不是数组' }], 'INVALID_IMPORT'],
  ]) {
    const outcome = importCards(added.nextState, deck.deck.id, cards, 5000);
    assert.equal(outcome.ok, false, code);
    assert.equal(outcome.code, code);
  }
  assert.equal(importCards(added.nextState, 'missing', [sampleImport()]).code, 'DECK_NOT_FOUND');
  assert.equal(importCards(added.nextState, deck.deck.id, '不是数组').code, 'INVALID_IMPORT');
});

test('card.import 在牌组内所有卡片都有复习记录后完成任务点，并支持一步撤销', () => {
  const deck = createDeck(projectState());
  const reviewedImport = sampleImport();
  const imported = importCards(deck.nextState, deck.deck.id, [reviewedImport]);
  assert.equal(imported.ok, true, imported.error);
  assert.equal(imported.taskPoint.id, deck.taskPoint.id);
  assert.equal(imported.taskPoint.completedAt, 4000);
  assert.equal(deckComplete(deck.nextState.decks[0], imported.nextState.cards), true);
  assert.deepEqual(deckProgress(deck.nextState.decks[0], imported.nextState.cards),
    { total: 1, reviewed: 1, percent: 100 });

  const undo = inverseProjectChanges(deck.nextState, imported.changes);
  const restored = applyProjectOperation(imported.nextState, {
    type: 'project.undo', projectId: 'p1', steps: [undo],
  }, { now: 5000 });
  assert.equal(restored.ok, true, restored.error);
  assert.deepEqual(restored.nextState.cards, []);
  assert.equal(restored.nextState.taskPoints[0].completedAt, null, '撤销导入应同时回退任务点完成状态');
});

test('已完成牌组新增或导入未复习卡片时重新打开任务点，删除后再次完成', () => {
  const deck = createDeck(projectState());
  const imported = importCards(deck.nextState, deck.deck.id, [sampleImport()]);
  assert.equal(imported.taskPoint.completedAt, 4000);

  // 新增一张未复习卡片：牌组不再“全部复习过”，任务点重新打开。
  const added = addCard(imported.nextState, deck.deck.id, { front: '新卡片', back: '新答案', now: 5000 });
  assert.equal(added.taskPoint.completedAt, null);
  assert.equal(added.nextState.taskPoints[0].completedAt, null);

  // 再次导入未复习卡片同样保持打开状态。
  const importedMore = importCards(added.nextState, deck.deck.id, [
    sampleImport({ front: '另一张', back: '另一面', schedule: null, reviews: [], ankiKey: undefined }),
  ], 5500);
  assert.equal(importedMore.taskPoint, null, '牌组本来就未完成时不需要写任务点');
  assert.equal(importedMore.nextState.taskPoints[0].completedAt, null);

  // 删除所有未复习卡片后，牌组重新满足完成条件。
  const afterFirstDelete = applyProjectOperation(importedMore.nextState, {
    type: 'card.delete', cardId: added.card.id,
  }, { now: 6000 });
  assert.equal(afterFirstDelete.taskPoint, null);
  const afterSecondDelete = applyProjectOperation(afterFirstDelete.nextState, {
    type: 'card.delete', cardId: importedMore.cards[0].id,
  }, { now: 7000 });
  assert.equal(afterSecondDelete.taskPoint.completedAt, 7000);
  assert.equal(afterSecondDelete.nextState.taskPoints[0].completedAt, 7000);
  assert.deepEqual(deckProgress(deck.nextState.decks[0], afterSecondDelete.nextState.cards),
    { total: 1, reviewed: 1, percent: 100 });
});

test('project-anki 导出映射使用牌组名称，导入映射去重并按内容生成签名', () => {
  const deck = createDeck(projectState());
  const first = addCard(deck.nextState, deck.deck.id, { front: '什么是行列式？', back: '一个数表' });
  const second = addCard(first.nextState, deck.deck.id, { front: '矩阵', back: '数表' });
  const cards = [first.card, second.card];
  const exportable = exportableProjectCards(cards, second.nextState.decks);
  assert.deepEqual(exportable.map(card => card.deck), ['第一章词汇', '第一章词汇']);
  assert.equal(exportable[0].front, '什么是行列式？');
  assert.deepEqual(exportable[0].tags, []);

  const existing = [first.card];
  const imported = importedProjectCards([
    { front: '什么是行列式？', back: '一个数表' },
    { front: '矩阵', back: '数表' },
    { front: '矩阵', back: '数表' },
    { front: '新卡片', back: '新答案', ankiKey: 'anki:new:0', suspended: true },
  ], existing);
  assert.equal(imported.cards.length, 2, '重复内容与牌组内已有卡片都应跳过');
  assert.equal(imported.duplicates, 2);
  assert.equal(imported.cards[0].front, '矩阵');
  assert.equal(imported.cards[1].ankiKey, 'anki:new:0');
  assert.equal(imported.cards[1].suspended, true);
  assert.equal(projectCardSignature(first.card), 'qa:什么是行列式？\u0000一个数表');
  assert.equal(projectCardSignature({ front: 'a', back: 'b', ankiKey: 'anki:g:0' }), 'anki:anki:g:0');
  assert.deepEqual(importedProjectCards([], existing), { cards: [], duplicates: 0 });
});

test('Anki 往返：项目牌组导出 apkg 后可导入另一个牌组并保留复习历史', async () => {
  const SQL = await initSqlJs();
  const now = new Date('2026-06-01T00:00:00.000Z');
  const deck = createDeck(projectState(), { title: '导出词汇' });
  const first = addCard(deck.nextState, deck.deck.id, {
    front: '2 < 4？', back: '是，2 < 4\n与 4 > 2 等价', now: 3000,
  });
  const second = addCard(first.nextState, deck.deck.id, { front: '汉字', back: '字义', now: 3500 });
  const reviewedFirst = applyProjectOperation(second.nextState, {
    type: 'card.review', cardId: first.card.id, rating: 4,
  }, { now: 4000 });
  const reviewedSecond = applyProjectOperation(reviewedFirst.nextState, {
    type: 'card.review', cardId: second.card.id, rating: 3,
  }, { now: 4100 });
  const state = reviewedSecond.nextState;

  const exportable = exportableProjectCards(state.cards, state.decks);
  const apkg = await exportApkg(SQL, exportable, now);
  const importedAnki = importApkg(SQL, apkg, now);
  assert.equal(importedAnki.length, 2);

  const target = createDeck(state, { chapterId: 'ch2', title: '导入词汇' });
  const mapped = importedProjectCards(importedAnki, []);
  assert.equal(mapped.duplicates, 0);
  const imported = importCards(target.nextState, target.deck.id, mapped.cards, 5000);
  assert.equal(imported.ok, true, imported.error);
  assert.equal(imported.cards.length, 2);
  assert.deepEqual(imported.cards.map(card => card.front).sort(), ['2 < 4？', '汉字'].sort());
  assert.deepEqual(
    imported.cards.find(card => card.front === '2 < 4？').reviews.map(log => log.rating),
    [4],
  );
  assert.equal(imported.cards.every(card => card.ankiKey), true, '往返后应保留 Anki 标识用于去重');
  assert.equal(imported.taskPoint.id, target.taskPoint.id);
  assert.equal(imported.taskPoint.completedAt, 5000, '带复习历史导入的牌组应直接完成');

  const repeat = importedProjectCards(importedAnki, imported.cards);
  assert.equal(repeat.cards.length, 0, '再次导入同一文件不应重复创建卡片');
  assert.equal(repeat.duplicates, 2);

  // Anki 文本格式同样按项目牌组名称导出，并可解析回来。
  const text = writeAnkiText(exportableProjectCards(state.cards, state.decks));
  const parsed = readAnkiText(text, '导出词汇');
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed.map(card => card.deck), ['导出词汇', '导出词汇']);
});
