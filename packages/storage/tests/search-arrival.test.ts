import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUnifiedSearch,
  parseSearchArrival,
  searchArrivalActionLabel,
  searchArrivalDestination,
  searchArrivalLabel,
  searchArrivalMissingAnnouncement,
  searchArrivalMissingMessage,
  searchArrivalSuccessMessage,
  SEARCH_ARRIVAL_KINDS,
  serializeSearchArrival,
  type SearchArrival,
  type UnifiedSearchFacts,
} from '../dist/index.js';

const SAMPLE_ARRIVALS: SearchArrival[] = [
  { kind: 'chapter', id: 'chapter-1' },
  { kind: 'task', id: 'task-1' },
  { kind: 'deck', id: 'deck-1' },
  { kind: 'card', id: 'card-1' },
  { kind: 'quiz', id: 'quiz-1' },
  { kind: 'question', id: 'question-1', parentId: 'quiz-1' },
  { kind: 'source', id: 'source-1' },
  { kind: 'excerpt', id: 'excerpt-1' },
];

test('抵达协议为八类条目往返编解码，题目严格携带所属测验', () => {
  assert.deepEqual(
    SAMPLE_ARRIVALS.map((item) => item.kind),
    [...SEARCH_ARRIVAL_KINDS],
  );
  for (const arrival of SAMPLE_ARRIVALS) {
    const serialized = serializeSearchArrival(arrival);
    assert.ok(serialized);
    assert.deepEqual(parseSearchArrival(serialized), arrival);
  }
  assert.equal(serializeSearchArrival({ kind: 'question', id: 'q', parentId: 'quiz' }), 'question:quiz:q');
  assert.deepEqual(parseSearchArrival('question:quiz:q'), { kind: 'question', id: 'q', parentId: 'quiz' });
  assert.equal(searchArrivalDestination({ kind: 'chapter', id: 'c' }), 'outline');
  assert.equal(searchArrivalDestination({ kind: 'task', id: 't' }), 'outline');
  assert.equal(searchArrivalDestination({ kind: 'deck', id: 'd' }), 'cards');
  assert.equal(searchArrivalDestination({ kind: 'card', id: 'c' }), 'cards');
  assert.equal(searchArrivalDestination({ kind: 'quiz', id: 'q' }), 'quizzes');
  assert.equal(searchArrivalDestination({ kind: 'question', id: 'q', parentId: 'p' }), 'quizzes');
  assert.equal(searchArrivalDestination({ kind: 'source', id: 's' }), 'sources');
  assert.equal(searchArrivalDestination({ kind: 'excerpt', id: 'e' }), 'excerpts');
  assert.equal(searchArrivalActionLabel({ kind: 'question' }), '定位到题目');
  assert.equal(searchArrivalLabel({ kind: 'excerpt' }), '摘录');
  assert.equal(searchArrivalSuccessMessage({ kind: 'card' }), '已定位到卡片');
  assert.equal(searchArrivalMissingMessage({ kind: 'card' }), '未找到这条卡片，可能已被删除或修改。');
  assert.equal(
    searchArrivalMissingAnnouncement({ kind: 'question' }),
    '未找到这条题目，可能已被删除或修改，已回到页面标题。',
  );
});

test('抵达协议包含冒号、百分号、空白与代理对的 id 不串段', () => {
  const tricky: SearchArrival[] = [
    { kind: 'card', id: 'a:b:c' },
    { kind: 'deck', id: '100% ready' },
    { kind: 'source', id: '资料😀-pdf' },
    { kind: 'question', id: '题干:一', parentId: 'quiz:二' },
  ];
  for (const arrival of tricky) {
    const serialized = serializeSearchArrival(arrival);
    assert.ok(serialized);
    assert.equal(serialized.split(':').length, arrival.kind === 'question' ? 3 : 2);
    assert.deepEqual(parseSearchArrival(serialized), arrival);
  }
});

test('抵达协议在声明上限内往返对称：256 个码点的中文/emoji 与题目父级均可读回', () => {
  const full = '😀'.repeat(256);
  const cjk = '字'.repeat(256);
  for (const arrival of [
    { kind: 'card', id: full },
    { kind: 'excerpt', id: cjk },
    { kind: 'question', id: full, parentId: cjk },
  ] as SearchArrival[]) {
    const serialized = serializeSearchArrival(arrival);
    assert.ok(serialized, `${arrival.kind} 应在声明上限内可编码`);
    assert.deepEqual(parseSearchArrival(serialized), arrival);
  }
  assert.equal(serializeSearchArrival({ kind: 'card', id: '😀'.repeat(257) }), null);
  assert.equal(
    serializeSearchArrival({ kind: 'question', id: 'q', parentId: '字'.repeat(257) }),
    null,
  );
  assert.equal(parseSearchArrival('x'.repeat(8193)), null);
});

test('抵达协议拒绝非法类型、缺段、多余段、坏编码、控制字符与超限值', () => {
  for (const raw of [
    '',
    ' ',
    'project:p1',
    'unknown:id',
    'chapter:',
    'chapter',
    'chapter:a:b',
    'question:quiz',
    'question:quiz:q:extra',
    'question::q',
    'question:quiz:',
    'card:%E0%A4%A',
    'card:a%00b',
    ' card:a',
    'card:a ',
    `card:${'a'.repeat(257)}`,
    'card:a'.padEnd(1025, 'x'),
    null,
    undefined,
    42,
  ]) {
    assert.equal(parseSearchArrival(raw), null, String(raw));
  }
  assert.equal(serializeSearchArrival(null), null);
  assert.equal(serializeSearchArrival(undefined), null);
  assert.equal(
    serializeSearchArrival({ kind: 'card', id: 'a', parentId: 'quiz' } as SearchArrival),
    null,
    '非题目不得夹带父级',
  );
  assert.equal(
    serializeSearchArrival({ kind: 'question', id: 'q' } as SearchArrival),
    null,
    '题目不能缺少所属测验',
  );
  assert.equal(serializeSearchArrival({ kind: 'card', id: '' }), null);
  assert.equal(serializeSearchArrival({ kind: 'card', id: 'x'.repeat(257) }), null);
});

test('统一检索仅为八类可定位结果附带 arrival，项目结果保持无意图', () => {
  const facts: UnifiedSearchFacts = {
    projects: [{ id: 'p1', title: '矩阵项目', updatedAt: 100 }],
    chapters: [{ id: 'ch1', projectId: 'p1', parentId: null, title: '矩阵章节', updatedAt: 101 }],
    tasks: [
      { id: 't1', projectId: 'p1', chapterId: 'ch1', title: '矩阵资料任务', taskType: 'material', updatedAt: 102 },
      { id: 'td', projectId: 'p1', chapterId: 'ch1', title: '矩阵牌组任务', taskType: 'deck', updatedAt: 103 },
      { id: 'tq', projectId: 'p1', chapterId: 'ch1', title: '矩阵测验任务', taskType: 'quiz', updatedAt: 104 },
    ],
    decks: [{ id: 'd1', projectId: 'p1', taskPointId: 'td', title: '矩阵牌组', updatedAt: 105 }],
    quizzes: [{ id: 'quiz1', projectId: 'p1', taskPointId: 'tq', title: '矩阵测验' }],
    sources: [{ id: 's1', projectId: 'p1', title: '矩阵资料', filename: 'a.pdf', kind: 'pdf', updatedAt: 106 }],
    cards: [{ id: 'c1', projectId: 'p1', deckId: 'd1', front: '矩阵卡片', back: '背面', tags: [], updatedAt: 107 }],
    questions: [
      { id: 'q1', projectId: 'p1', quizId: 'quiz1', questionType: 'single', prompt: '矩阵题目', options: ['甲', '乙'], explanation: '矩阵解析', updatedAt: 108 },
    ],
    excerpts: [
      { id: 'e1', projectId: 'p1', sourceId: 's1', sourceTitle: '矩阵资料', sourceKindLabel: 'PDF', kind: 'highlight', quote: '矩阵摘录', note: '', chapter: '', locationLabel: '第 1 页', updatedAt: 109 },
    ],
  };
  const outcome = buildUnifiedSearch(facts, { query: '矩阵' });
  const byKey = new Map(outcome.items.map((item) => [item.key, item]));
  assert.equal(byKey.get('project:p1')?.arrival, undefined);
  assert.deepEqual(byKey.get('chapter:ch1')?.arrival, { kind: 'chapter', id: 'ch1' });
  assert.deepEqual(byKey.get('task:t1')?.arrival, { kind: 'task', id: 't1' });
  assert.deepEqual(byKey.get('deck:d1')?.arrival, { kind: 'deck', id: 'd1' });
  assert.deepEqual(byKey.get('card:c1')?.arrival, { kind: 'card', id: 'c1' });
  assert.deepEqual(byKey.get('quiz:quiz1')?.arrival, { kind: 'quiz', id: 'quiz1' });
  assert.deepEqual(byKey.get('question:q1')?.arrival, { kind: 'question', id: 'q1', parentId: 'quiz1' });
  assert.deepEqual(byKey.get('source:s1')?.arrival, { kind: 'source', id: 's1' });
  assert.deepEqual(byKey.get('excerpt:e1')?.arrival, { kind: 'excerpt', id: 'e1' });
  for (const item of outcome.items) {
    if (!item.arrival) continue;
    assert.equal(searchArrivalDestination(item.arrival), item.target.destination);
    assert.equal(item.arrival.id, item.id);
  }
});
