import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CARD_BASIS_LENGTH,
  MAX_CARD_TEXT_LENGTH,
  MAX_DECK_TITLE_LENGTH,
  cardDueLabel,
  cardDueState,
  deckCards,
  deckComplete,
  deckProgress,
  nextDueCard,
  sortDecks,
  validateCardBasis,
  validateCardText,
  validateDeckTitle,
} from '../src/decks.js';
import {
  MAX_GENERATED_CARDS,
  applyProjectOperation,
  createProjectExecutor,
  inverseProjectChanges,
  isDangerousOperation,
} from '../src/project-ops.js';
import { chapterProgress, projectProgress } from '../src/project-progress.js';

function deckState(overrides = {}) {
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
    ...overrides,
  };
}

function createDeckTaskPoint(state, { chapterId = 'ch1', title = '第一章单词', now = 2000 } = {}) {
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

test('taskPoint.create 创建牌组任务点时自动生成同名牌组', () => {
  const created = createDeckTaskPoint(deckState());
  assert.equal(created.danger, false);
  assert.equal(created.taskPoint.type, 'deck');
  assert.equal(created.taskPoint.title, '第一章单词');
  assert.equal(created.taskPoint.chapterId, 'ch1');
  assert.equal(created.taskPoint.completedAt, null);
  assert.equal(created.taskPoint.material, undefined);
  assert.equal(created.taskPoint.createdAt, 2000);
  assert.equal(created.deck.projectId, 'p1');
  assert.equal(created.deck.title, '第一章单词');
  assert.equal(created.deck.taskPointId, created.taskPoint.id);
  assert.equal(created.taskPoint.deckId, created.deck.id);
  assert.deepEqual(created.changes.put.decks, [created.deck]);
  assert.deepEqual(created.changes.put.taskPoints, [created.taskPoint]);
  assert.deepEqual(created.nextState.decks, [created.deck]);
  assert.deepEqual(created.nextState.taskPoints, [created.taskPoint]);

  // 资料任务点仍然按原来的规则创建，不生成牌组。
  const materialState = deckState({
    sources: [{
      id: 'pdf1', projectId: 'p1', kind: 'pdf', title: '讲义', filename: 'a.pdf',
      size: 10, pageCount: 20, created: 1000, updatedAt: 1000,
    }],
  });
  const material = applyProjectOperation(materialState, {
    type: 'taskPoint.create',
    projectId: 'p1',
    chapterId: 'ch1',
    title: '阅读讲义',
    material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 }, target: { percent: 100 } },
  }, { now: 2000 });
  assert.equal(material.ok, true);
  assert.equal(material.taskPoint.type, 'material');
  assert.equal(material.taskPoint.deckId, undefined);
  assert.equal(material.deck, undefined);
  assert.equal(material.nextState.decks.length, 0, '资料任务点不应生成牌组');

  const unsupported = applyProjectOperation(deckState(), {
    type: 'taskPoint.create', projectId: 'p1', chapterId: 'ch1', taskType: 'essay', title: '测验',
  }, { now: 2000 });
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.code, 'UNSUPPORTED_TASK_TYPE');
});

test('deck.rename 同步牌组与牌组任务点的名称，并拒绝空名称', () => {
  const created = createDeckTaskPoint(deckState());
  const renamed = applyProjectOperation(created.nextState, {
    type: 'deck.rename', deckId: created.deck.id, title: '  核心词汇  ',
  }, { now: 4000 });
  assert.equal(renamed.ok, true);
  assert.equal(renamed.deck.title, '核心词汇');
  assert.equal(renamed.deck.updatedAt, 4000);
  assert.equal(renamed.taskPoint.title, '核心词汇');
  assert.equal(renamed.taskPoint.updatedAt, 4000);
  assert.deepEqual(renamed.changes.put.decks, [renamed.deck]);
  assert.deepEqual(renamed.changes.put.taskPoints, [renamed.taskPoint]);

  for (const [op, code] of [
    [{ type: 'deck.rename', deckId: created.deck.id, title: '   ' }, 'INVALID_TITLE'],
    [{ type: 'deck.rename', deckId: created.deck.id, title: 'x'.repeat(MAX_DECK_TITLE_LENGTH + 1) }, 'INVALID_TITLE'],
    [{ type: 'deck.rename', deckId: 'missing', title: '新名称' }, 'DECK_NOT_FOUND'],
  ]) {
    const outcome = applyProjectOperation(created.nextState, op, { now: 5000 });
    assert.equal(outcome.ok, false, code);
    assert.equal(outcome.code, code);
  }
});

test('deck.rename 与 deck.delete 的标题校验与危险标记', () => {
  const created = createDeckTaskPoint(deckState());
  assert.equal(isDangerousOperation({ type: 'deck.rename', deckId: created.deck.id, title: 'x' }), false);
  assert.equal(isDangerousOperation({ type: 'deck.delete', deckId: created.deck.id }), true);
  assert.equal(validateDeckTitle('  ').code, 'INVALID_TITLE');
  assert.equal(validateDeckTitle(' 正常名称 ').title, '正常名称');
});

test('deck.delete 级联删除牌组、卡片和任务点，并保留同章节其他任务点顺序', () => {
  const created = createDeckTaskPoint(deckState());
  const firstCard = addCard(created.nextState, created.deck.id, { front: '一', back: '1' });
  const secondCard = addCard(firstCard.nextState, created.deck.id, { front: '二', back: '2' });
  const base = secondCard.nextState;
  const withSibling = {
    ...base,
    sources: [{
      id: 'pdf1', projectId: 'p1', kind: 'pdf', title: '讲义', filename: 'a.pdf',
      size: 10, pageCount: 20, created: 1000, updatedAt: 1000,
    }],
  };
  const siblingState = applyProjectOperation(withSibling, {
    type: 'taskPoint.create',
    projectId: 'p1',
    chapterId: 'ch1',
    title: '阅读讲义',
    material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } },
  }, { now: 3500 });
  assert.equal(siblingState.ok, true, siblingState.error);

  const deleted = applyProjectOperation(siblingState.nextState, {
    type: 'deck.delete', deckId: created.deck.id,
  }, { now: 5000 });
  assert.equal(deleted.ok, true);
  assert.equal(deleted.danger, true);
  assert.deepEqual(deleted.changes.remove.decks, [created.deck.id]);
  assert.deepEqual(deleted.changes.remove.cards.slice().sort(), [firstCard.card.id, secondCard.card.id].sort());
  assert.deepEqual(deleted.changes.remove.taskPoints, [created.taskPoint.id]);
  assert.match(deleted.warnings[0], /2 张卡片/);
  assert.equal(deleted.removedCards, 2);
  assert.equal(deleted.nextState.decks.length, 0);
  assert.equal(deleted.nextState.cards.length, 0);
  assert.deepEqual(deleted.nextState.taskPoints.map(item => item.type), ['material']);
  assert.equal(deleted.nextState.taskPoints[0].order, 0, '删除后同级任务点应重新排序');
});

test('card.create 校验正反面、生成 FSRS 初始调度并归属牌组', () => {
  const created = createDeckTaskPoint(deckState());
  const added = addCard(created.nextState, created.deck.id, { front: '  什么是行列式？  ', back: '  一个数表  ' });
  assert.equal(added.danger, false);
  assert.equal(added.card.front, '什么是行列式？');
  assert.equal(added.card.back, '一个数表');
  assert.equal(added.card.projectId, 'p1');
  assert.equal(added.card.deckId, created.deck.id);
  assert.equal(added.card.suspended, false);
  assert.equal(added.card.schedule.state, 0);
  assert.equal(new Date(added.card.schedule.due).getTime(), 3000);
  assert.deepEqual(added.card.reviews, []);
  assert.equal(added.card.createdAt, 3000);
  assert.deepEqual(added.changes.put.cards, [added.card]);

  const state = added.nextState;
  for (const [op, code] of [
    [{ type: 'card.create', deckId: created.deck.id, front: '   ', back: '背面' }, 'INVALID_CARD_TEXT'],
    [{ type: 'card.create', deckId: created.deck.id, front: '正面', back: '' }, 'INVALID_CARD_TEXT'],
    [{ type: 'card.create', deckId: created.deck.id, front: 'x'.repeat(MAX_CARD_TEXT_LENGTH + 1), back: '背面' }, 'INVALID_CARD_TEXT'],
    [{ type: 'card.create', deckId: 'missing', front: '正面', back: '背面' }, 'DECK_NOT_FOUND'],
    [{ type: 'card.create', deckId: created.deck.id, id: added.card.id, front: '正面', back: '背面' }, 'DUPLICATE_CARD_ID'],
  ]) {
    const outcome = applyProjectOperation(state, op, { now: 4000 });
    assert.equal(outcome.ok, false, code);
    assert.equal(outcome.code, code);
  }
  assert.equal(validateCardText('  ', '正面').error, '请填写卡片正面');
});

test('card.update 可以修正或清空 AI 生成卡片的依据', () => {
  const created = createDeckTaskPoint(deckState());
  const added = applyProjectOperation(created.nextState, {
    type: 'card.createMany', taskPointId: created.taskPoint.id,
    cards: [{ front: '问', back: '答', basis: '第 2 页' }],
  }, { now: 3000 });
  assert.equal(added.ok, true, added.error);
  const card = added.cards[0];

  const rebased = applyProjectOperation(added.nextState, {
    type: 'card.update', cardId: card.id, basis: ' 第 3 页 ',
  }, { now: 4000 });
  assert.equal(rebased.ok, true, rebased.error);
  assert.equal(rebased.card.basis, '第 3 页');
  assert.equal(rebased.card.front, '问');
  assert.equal(rebased.card.updatedAt, 4000);

  const cleared = applyProjectOperation(rebased.nextState, {
    type: 'card.update', cardId: card.id, basis: '   ',
  }, { now: 5000 });
  assert.equal(cleared.ok, true, cleared.error);
  assert.equal(Object.hasOwn(cleared.card, 'basis'), false, '清空依据后不再保存该字段');
  assert.equal(cleared.card.front, '问');

  const unchanged = applyProjectOperation(added.nextState, {
    type: 'card.update', cardId: card.id, basis: '第 2 页',
  }, { now: 6000 });
  assert.equal(unchanged.code, 'NO_CHANGE');

  const tooLong = applyProjectOperation(added.nextState, {
    type: 'card.update', cardId: card.id, basis: 'x'.repeat(MAX_CARD_BASIS_LENGTH + 1),
  }, { now: 7000 });
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.code, 'INVALID_CARD_BASIS');
});

test('card.update 修改正反面，card.suspend 暂停与恢复，card.delete 需要确认', () => {
  const created = createDeckTaskPoint(deckState());
  const added = addCard(created.nextState, created.deck.id);
  const card = added.card;

  const updated = applyProjectOperation(added.nextState, {
    type: 'card.update', cardId: card.id, front: '新正面', back: '新背面',
  }, { now: 4000 });
  assert.equal(updated.ok, true);
  assert.equal(updated.card.front, '新正面');
  assert.equal(updated.card.back, '新背面');
  assert.equal(updated.card.updatedAt, 4000);
  assert.deepEqual(updated.changes.put.cards, [updated.card]);

  const noChange = applyProjectOperation(added.nextState, { type: 'card.update', cardId: card.id }, { now: 4000 });
  assert.equal(noChange.code, 'NO_CHANGE');

  const suspended = applyProjectOperation(added.nextState, {
    type: 'card.suspend', cardId: card.id, suspended: true,
  }, { now: 5000 });
  assert.equal(suspended.ok, true);
  assert.equal(suspended.card.suspended, true);
  assert.equal(suspended.card.updatedAt, 5000);
  const resumed = applyProjectOperation(suspended.nextState, {
    type: 'card.suspend', cardId: card.id, suspended: false,
  }, { now: 6000 });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.card.suspended, false);

  const invalid = applyProjectOperation(added.nextState, {
    type: 'card.suspend', cardId: card.id, suspended: 'yes',
  }, { now: 5000 });
  assert.equal(invalid.code, 'INVALID_SUSPENDED');

  assert.equal(isDangerousOperation({ type: 'card.delete', cardId: card.id }), true);
  const deleted = applyProjectOperation(added.nextState, { type: 'card.delete', cardId: card.id }, { now: 6000 });
  assert.equal(deleted.ok, true);
  assert.equal(deleted.danger, true);
  assert.deepEqual(deleted.changes.remove.cards, [card.id]);
  assert.deepEqual(deleted.nextState.cards, []);
  assert.equal(applyProjectOperation(added.nextState, { type: 'card.delete', cardId: 'missing' }).code, 'CARD_NOT_FOUND');
});

test('card.createMany 为牌组任务点批量写入带依据的卡片，并跳过重复卡片', () => {
  const created = createDeckTaskPoint(deckState());
  const state = created.nextState;
  const cards = [
    { front: '  什么是行列式？ ', back: ' 一个数表 ', basis: ' 第 2 页 ' },
    { front: '行列式的性质？', back: '互换两行变号', basis: '章节标题：第一章 行列式' },
    // 正反面与第一张相同：按内容去重，不再写入第二张。
    { front: '什么是行列式？', back: '一个数表', basis: '第 2 页' },
  ];
  const outcome = applyProjectOperation(state, {
    type: 'card.createMany', taskPointId: created.taskPoint.id, cards,
  }, { now: 3000 });
  assert.equal(outcome.ok, true, outcome.error);
  assert.equal(outcome.danger, false, '批量生成卡片不是危险操作');
  assert.equal(outcome.cards.length, 2);
  assert.equal(outcome.skipped, 1);
  assert.equal(outcome.deck.id, created.deck.id);
  assert.equal(outcome.taskPoint.id, created.taskPoint.id);
  assert.equal(outcome.cards[0].front, '什么是行列式？', '正反面与依据都应去掉首尾空白');
  assert.equal(outcome.cards[0].back, '一个数表');
  assert.equal(outcome.cards[0].basis, '第 2 页');
  assert.equal(outcome.cards[0].projectId, 'p1');
  assert.equal(outcome.cards[0].deckId, created.deck.id);
  assert.equal(outcome.cards[0].createdAt, 3000);
  assert.equal(outcome.cards[0].schedule.state, 0);
  assert.deepEqual(outcome.changes.put.cards.map(card => card.id), outcome.cards.map(card => card.id));
  assert.equal(outcome.changes.put.decks[0].updatedAt, 3000);
  assert.deepEqual(outcome.nextState.cards.map(card => card.front), ['什么是行列式？', '行列式的性质？']);

  // 同一批全部重复时仍然成功，但不写入任何卡片。
  const repeated = applyProjectOperation(outcome.nextState, {
    type: 'card.createMany', taskPointId: created.taskPoint.id, cards,
  }, { now: 4000 });
  assert.equal(repeated.ok, true, repeated.error);
  assert.equal(repeated.cards.length, 0);
  assert.equal(repeated.skipped, 3);
  assert.equal(repeated.changes.put.cards, undefined);
  assert.equal(repeated.nextState.cards.length, 2);

  // 其他牌组的同名卡片不算重复：去重只看目标牌组。
  const secondDeck = createDeckTaskPoint(deckState(), { chapterId: 'ch2', title: '第二章词汇', now: 4500 });
  const isolated = applyProjectOperation(secondDeck.nextState, {
    type: 'card.createMany', taskPointId: secondDeck.taskPoint.id,
    cards: [{ front: '什么是行列式？', back: '一个数表', basis: '第 2 页' }],
  }, { now: 5000 });
  assert.equal(isolated.cards.length, 1);

  const failures = [
    [{ taskPointId: created.taskPoint.id, cards: [] }, 'INVALID_CARDS'],
    [{ taskPointId: created.taskPoint.id }, 'INVALID_CARDS'],
    [{ taskPointId: 'missing', cards: [{ front: '一', back: '二', basis: '第 1 页' }] }, 'TASK_POINT_NOT_FOUND'],
    [{ taskPointId: created.taskPoint.id, cards: [{ front: ' ', back: '二', basis: '第 1 页' }] }, 'INVALID_CARD_TEXT'],
    [{ taskPointId: created.taskPoint.id, cards: [{ front: '一', back: '二' }] }, 'INVALID_CARD_BASIS'],
    [{
      taskPointId: created.taskPoint.id,
      cards: [{ front: '一', back: '二', basis: 'x'.repeat(MAX_CARD_BASIS_LENGTH + 1) }],
    }, 'INVALID_CARD_BASIS'],
    [{
      taskPointId: created.taskPoint.id,
      cards: Array.from({ length: MAX_GENERATED_CARDS + 1 }, (_, index) => ({
        front: '正面 ' + index, back: '背面', basis: '第 1 页',
      })),
    }, 'TOO_MANY_CARDS'],
  ];
  for (const [op, code] of failures) {
    const failed = applyProjectOperation(state, { type: 'card.createMany', ...op }, { now: 6000 });
    assert.equal(failed.ok, false, code);
    assert.equal(failed.code, code);
  }

  // 资料任务点不能直接写入卡片，必须先创建牌组任务点。
  const materialState = deckState({
    sources: [{
      id: 'pdf1', projectId: 'p1', kind: 'pdf', title: '讲义', filename: 'a.pdf',
      size: 10, pageCount: 20, created: 1000, updatedAt: 1000,
    }],
    taskPoints: [{
      id: 'tp-material', projectId: 'p1', chapterId: 'ch1', title: '读讲义', order: 0, type: 'material',
      material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 }, target: { percent: 100 } },
      completedAt: null, createdAt: 1000, updatedAt: 1000,
    }],
  });
  const wrongType = applyProjectOperation(materialState, {
    type: 'card.createMany', taskPointId: 'tp-material',
    cards: [{ front: '一', back: '二', basis: '第 1 页' }],
  }, { now: 7000 });
  assert.equal(wrongType.ok, false);
  assert.equal(wrongType.code, 'INVALID_TASK_POINT_TYPE');
  assert.match(wrongType.error, /牌组/);

  assert.equal(isDangerousOperation({ type: 'card.createMany' }), false);
  assert.equal(validateCardBasis('  ').error, '请填写卡片依据');
  assert.equal(validateCardBasis(' 第 3 页 ').text, '第 3 页');
});

test('card.createMany 写入的卡片可以一步撤销', async () => {
  const runOperation = createProjectExecutor();
  const created = createDeckTaskPoint(deckState());
  const state = created.nextState;
  const outcome = await runOperation(state, {
    type: 'card.createMany', taskPointId: created.taskPoint.id,
    cards: [{ front: '一', back: '1', basis: '第 1 页' }, { front: '二', back: '2', basis: '第 2 页' }],
  }, { now: 3000 });
  assert.equal(outcome.ok, true, outcome.error);
  assert.equal(state.cards.length, 2);
  assert.deepEqual(outcome.undo.remove.cards.sort(), outcome.cards.map(card => card.id).sort());
  assert.deepEqual(outcome.undo.put.decks.map(deck => deck.id), [created.deck.id]);

  await runOperation(state, { type: 'project.undo', projectId: 'p1', steps: [outcome.undo] }, { now: 4000 });
  assert.deepEqual(state.cards, []);
  assert.equal(state.decks[0].updatedAt, created.deck.updatedAt, '撤销后牌组更新时间回到写入前');
});

test('taskPoint.update 同步牌组名称，牌组任务点不能设置资料范围', () => {
  const created = createDeckTaskPoint(deckState());
  const renamed = applyProjectOperation(created.nextState, {
    type: 'taskPoint.update', taskPointId: created.taskPoint.id, title: '统计词汇',
  }, { now: 4000 });
  assert.equal(renamed.ok, true);
  assert.equal(renamed.taskPoint.title, '统计词汇');
  assert.equal(renamed.deck.title, '统计词汇');
  assert.deepEqual(renamed.changes.put.decks, [renamed.deck]);

  const invalid = applyProjectOperation(created.nextState, {
    type: 'taskPoint.update',
    taskPointId: created.taskPoint.id,
    material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } },
  }, { now: 4000 });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'INVALID_MATERIAL');
});

test('删除任务点或章节时级联删除对应牌组与卡片', () => {  const created = createDeckTaskPoint(deckState());
  const added = addCard(created.nextState, created.deck.id);
  const removedTaskPoint = applyProjectOperation(added.nextState, {
    type: 'taskPoint.delete', taskPointId: created.taskPoint.id,
  }, { now: 4000 });
  assert.equal(removedTaskPoint.ok, true);
  assert.deepEqual(removedTaskPoint.changes.remove.decks, [created.deck.id]);
  assert.deepEqual(removedTaskPoint.changes.remove.cards, [added.card.id]);
  assert.equal(removedTaskPoint.removedCards, 1);

  const removedChapter = applyProjectOperation(added.nextState, {
    type: 'chapter.delete', chapterId: 'ch1',
  }, { now: 5000 });
  assert.equal(removedChapter.ok, true);
  assert.deepEqual(removedChapter.changes.remove.decks, [created.deck.id]);
  assert.deepEqual(removedChapter.changes.remove.cards, [added.card.id]);
  assert.equal(removedChapter.removedCards, 1);
  assert.match(removedChapter.warnings[0], /牌组|卡片/);
});

test('project.undo 随级联删除一起恢复牌组与卡片', () => {
  const created = createDeckTaskPoint(deckState());
  const added = addCard(created.nextState, created.deck.id);
  const removed = applyProjectOperation(added.nextState, {
    type: 'taskPoint.delete', taskPointId: created.taskPoint.id,
  }, { now: 5000 });
  const undo = inverseProjectChanges(added.nextState, removed.changes);
  const restored = applyProjectOperation(removed.nextState, {
    type: 'project.undo', projectId: 'p1', steps: [undo],
  }, { now: 6000 });
  assert.equal(restored.ok, true, restored.error);
  assert.deepEqual(restored.nextState.decks, [added.deck]);
  assert.deepEqual(restored.nextState.cards, [added.card]);
  assert.deepEqual(restored.nextState.taskPoints, [created.taskPoint]);
});

function sampleCard(overrides = {}) {
  return {
    id: 'c1', projectId: 'p1', deckId: 'd1', front: '正面', back: '背面',
    suspended: false, reviews: [], schedule: { state: 0, due: '2026-01-01T00:00:00.000Z' },
    createdAt: 1000, updatedAt: 1000,
    ...overrides,
  };
}

test('牌组与卡片列表辅助：稳定排序、到期状态与复习进度', () => {
  const decks = sortDecks([
    { id: 'd2', title: '乙', createdAt: 2000 },
    { id: 'd1', title: '甲', createdAt: 1000 },
    { id: 'd3', title: '丙', createdAt: 2000 },
  ]);
  assert.deepEqual(decks.map(deck => deck.id), ['d1', 'd2', 'd3']);

  const cards = deckCards([
    sampleCard({ id: 'c3', createdAt: 3000 }),
    sampleCard({ id: 'c1', createdAt: 1000 }),
    sampleCard({ id: 'c2', createdAt: 2000, deckId: 'd2' }),
  ], 'd1');
  assert.deepEqual(cards.map(card => card.id), ['c1', 'c3']);

  const now = new Date('2026-06-01T00:00:00.000Z');
  assert.equal(cardDueState(sampleCard(), now), 'new');
  assert.equal(cardDueLabel(sampleCard(), now), '新卡片');
  assert.equal(cardDueState(sampleCard({ reviews: [{ rating: 3 }], schedule: { state: 2, due: '2026-05-01T00:00:00.000Z' } }), now), 'due');
  assert.equal(cardDueLabel(sampleCard({ reviews: [{ rating: 3 }], schedule: { state: 2, due: '2026-05-01T00:00:00.000Z' } }), now), '待复习');
  assert.equal(cardDueState(sampleCard({ reviews: [{ rating: 3 }], schedule: { state: 2, due: '2026-07-01T00:00:00.000Z' } }), now), 'later');
  assert.equal(cardDueLabel(sampleCard({ reviews: [{ rating: 3 }], schedule: { state: 2, due: '2026-07-01T00:00:00.000Z' } }), now), '未到期');
  assert.equal(cardDueState(sampleCard({ suspended: true }), now), 'suspended');
  assert.equal(cardDueLabel(sampleCard({ suspended: true }), now), '已暂停');

  const cardsOfDeck = [
    sampleCard({ id: 'a', reviews: [{ rating: 3 }] }),
    sampleCard({ id: 'b' }),
    sampleCard({ id: 'c', reviews: [{ rating: 2 }] }),
  ];
  assert.deepEqual(deckProgress({ id: 'd1' }, cardsOfDeck), { total: 3, reviewed: 2, percent: 67 });
  assert.deepEqual(deckProgress({ id: 'd1' }, []), { total: 0, reviewed: 0, percent: 0 });
});

test('deckComplete 只在牌组至少有一张卡片且全部复习过时为真', () => {
  const deck = { id: 'd1' };
  const reviewed = sampleCard({ id: 'a', reviews: [{ rating: 3 }] });
  const fresh = sampleCard({ id: 'b' });
  const suspendedReviewed = sampleCard({ id: 'c', suspended: true, reviews: [{ rating: 2 }] });
  const suspendedFresh = sampleCard({ id: 'd', suspended: true });

  assert.equal(deckComplete(deck, [reviewed]), true);
  assert.equal(deckComplete(deck, [reviewed, suspendedReviewed]), true, '暂停的卡片只要复习过也算完成');
  assert.equal(deckComplete(deck, [reviewed, suspendedFresh]), false, '暂停且未复习的卡片仍阻止完成');
  assert.equal(deckComplete(deck, [reviewed, fresh]), false);
  assert.equal(deckComplete(deck, [suspendedFresh]), false);
  assert.equal(deckComplete(deck, []), false, '空牌组不应判定为完成');
  assert.equal(deckComplete(deck, [sampleCard({ id: 'other', deckId: 'd2', reviews: [{ rating: 3 }] })]), false,
    '只统计所属牌组的卡片');
});

test('card.review 使用 FSRS 四档评分并记录复习历史', () => {
  const created = createDeckTaskPoint(deckState());
  const first = addCard(created.nextState, created.deck.id, { front: '一', back: '1', now: 3000 });
  const second = addCard(first.nextState, created.deck.id, { front: '二', back: '2', now: 3500 });
  const state = second.nextState;
  assert.equal(isDangerousOperation({ type: 'card.review', cardId: first.card.id, rating: 3 }), false);

  const reviewed = applyProjectOperation(state, {
    type: 'card.review', cardId: first.card.id, rating: 3,
  }, { now: 5000 });
  assert.equal(reviewed.ok, true, reviewed.error);
  assert.equal(reviewed.danger, false);
  assert.equal(reviewed.card.reviews.length, 1);
  assert.equal(reviewed.card.reviews[0].rating, 3);
  assert.equal(new Date(reviewed.card.reviews[0].review).getTime(), 5000);
  assert.equal(reviewed.card.schedule.reps, 1);
  assert.equal(reviewed.card.updatedAt, 5000);
  assert.deepEqual(reviewed.changes.put.cards, [reviewed.card]);
  assert.equal(reviewed.changes.put.taskPoints, undefined, '只复习了一张卡片时任务点尚未完成');

  // 四档评分都写入复习历史，下一次评分继续累加。
  const secondReview = applyProjectOperation(reviewed.nextState, {
    type: 'card.review', cardId: first.card.id, rating: 4,
  }, { now: 6000 });
  assert.equal(secondReview.ok, true, secondReview.error);
  assert.deepEqual(secondReview.card.reviews.map(log => log.rating), [3, 4]);
  assert.equal(secondReview.card.schedule.reps, 2);

  for (const [op, code] of [
    [{ type: 'card.review', cardId: first.card.id, rating: 0 }, 'INVALID_RATING'],
    [{ type: 'card.review', cardId: first.card.id, rating: 5 }, 'INVALID_RATING'],
    [{ type: 'card.review', cardId: first.card.id }, 'INVALID_RATING'],
    [{ type: 'card.review', cardId: 'missing', rating: 3 }, 'CARD_NOT_FOUND'],
  ]) {
    const outcome = applyProjectOperation(state, op, { now: 7000 });
    assert.equal(outcome.ok, false, code);
    assert.equal(outcome.code, code);
  }
});

test('card.review 在牌组所有卡片复习后完成 deck 任务点并计入项目进度', () => {
  const created = createDeckTaskPoint(deckState());
  const first = addCard(created.nextState, created.deck.id, { front: '一', back: '1', now: 3000 });
  const second = addCard(first.nextState, created.deck.id, { front: '二', back: '2', now: 3500 });
  const state = second.nextState;
  assert.deepEqual(projectProgress(state, 'p1'), { total: 1, completed: 0, percent: 0 });
  assert.deepEqual(chapterProgress(state, 'ch1'), { total: 1, completed: 0, percent: 0 },
    'deck 任务点应计入章节进度');

  const firstReview = applyProjectOperation(state, {
    type: 'card.review', cardId: first.card.id, rating: 3,
  }, { now: 5000 });
  const partial = firstReview.nextState.taskPoints.find(item => item.id === created.taskPoint.id);
  assert.equal(partial.completedAt, null, '还有未复习的卡片时不能完成任务点');
  assert.deepEqual(projectProgress(firstReview.nextState, 'p1'), { total: 1, completed: 0, percent: 0 });

  const finalReview = applyProjectOperation(firstReview.nextState, {
    type: 'card.review', cardId: second.card.id, rating: 2,
  }, { now: 6000 });
  assert.equal(finalReview.ok, true, finalReview.error);
  assert.equal(finalReview.taskPoint.id, created.taskPoint.id);
  assert.equal(finalReview.taskPoint.completedAt, 6000);
  assert.equal(finalReview.taskPoint.updatedAt, 6000);
  assert.deepEqual(finalReview.changes.put.taskPoints, [finalReview.taskPoint]);
  assert.equal(
    finalReview.nextState.taskPoints.find(item => item.id === created.taskPoint.id).completedAt,
    6000,
  );
  assert.deepEqual(projectProgress(finalReview.nextState, 'p1'), { total: 1, completed: 1, percent: 100 });
  assert.deepEqual(chapterProgress(finalReview.nextState, 'ch1'), { total: 1, completed: 1, percent: 100 });

  // 已完成的任务点不会因为再次复习而回退完成时间。
  const again = applyProjectOperation(finalReview.nextState, {
    type: 'card.review', cardId: first.card.id, rating: 4,
  }, { now: 7000 });
  assert.equal(again.ok, true, again.error);
  assert.equal(again.taskPoint, null);
  assert.equal(
    again.nextState.taskPoints.find(item => item.id === created.taskPoint.id).completedAt,
    6000,
  );
});

test('card.review 拒绝已暂停的卡片', () => {
  const created = createDeckTaskPoint(deckState());
  const added = addCard(created.nextState, created.deck.id);
  const suspended = applyProjectOperation(added.nextState, {
    type: 'card.suspend', cardId: added.card.id, suspended: true,
  }, { now: 4000 });
  const outcome = applyProjectOperation(suspended.nextState, {
    type: 'card.review', cardId: added.card.id, rating: 3,
  }, { now: 5000 });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.code, 'CARD_SUSPENDED');
});

test('nextDueCard 返回未暂停卡片中最早到期的卡片', () => {
  const later = sampleCard({ id: 'later', schedule: { state: 2, due: '2026-07-01T00:00:00.000Z' } });
  const sooner = sampleCard({ id: 'sooner', schedule: { state: 2, due: '2026-06-03T00:00:00.000Z' } });
  const suspended = sampleCard({
    id: 'suspended', suspended: true, schedule: { state: 2, due: '2026-06-02T00:00:00.000Z' },
  });
  assert.equal(nextDueCard([later, sooner, suspended], 'd1')?.id, 'sooner');
  assert.equal(nextDueCard([suspended], 'd1'), null);
  assert.equal(nextDueCard([], 'd1'), null);
  assert.equal(nextDueCard([later], 'd2'), null, '只统计所属牌组的卡片');
});
