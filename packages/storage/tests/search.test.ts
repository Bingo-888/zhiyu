import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  buildUnifiedSearch,
  buildUnifiedSearchScopeOptions,
  clipUnifiedSearchQuery,
  createProjectRepository,
  MAX_UNIFIED_SEARCH_QUERY_LENGTH,
  normalizeUnifiedSearchText,
  UNIFIED_SEARCH_GROUP_LIMIT,
  UNIFIED_SEARCH_PREVIEW_LENGTH,
  UNIFIED_SEARCH_QUERY_RULE,
  type UnifiedSearchFacts,
} from '../dist/index.js';

function emptyFacts(): UnifiedSearchFacts {
  return {
    projects: [], chapters: [], tasks: [], decks: [], quizzes: [], sources: [], cards: [], questions: [], excerpts: [],
  };
}

function baseFacts(): UnifiedSearchFacts {
  return {
    projects: [
      { id: 'p1', title: '线性代数', updatedAt: 100 },
      { id: 'p2', title: '线性代数', updatedAt: 90 },
    ],
    chapters: [
      { id: 'c1', projectId: 'p1', parentId: null, title: '第一章 矩阵', updatedAt: 110 },
      { id: 'c2', projectId: 'p1', parentId: 'c1', title: '1.1 行列式', updatedAt: 120 },
      { id: 'loop', projectId: 'p1', parentId: 'loop', title: '矩阵循环幽灵', updatedAt: 999 },
      { id: 'detached', projectId: 'p1', parentId: 'missing', title: '矩阵失联幽灵', updatedAt: 999 },
      { id: 'c4', projectId: 'p2', parentId: null, title: '第二章 特征值', updatedAt: 130 },
      { id: 'cross', projectId: 'p1', parentId: 'c4', title: '矩阵跨项目幽灵', updatedAt: 999 },
    ],
    tasks: [
      { id: 't1', projectId: 'p1', chapterId: 'c1', title: '矩阵的核心任务', taskType: 'material', updatedAt: 300 },
      { id: 't4', projectId: 'p1', chapterId: 'c1', title: '矩阵资料任务', taskType: 'material', updatedAt: 350 },
      { id: 't2', projectId: 'p1', chapterId: 'c2', title: '矩阵牌组', taskType: 'deck', updatedAt: 300 },
      { id: 't3', projectId: 'p1', chapterId: 'c2', title: '矩阵测验', taskType: 'quiz', updatedAt: 300 },
      { id: 'tGhost', projectId: 'p1', chapterId: 'detached', title: '矩阵幽灵任务', taskType: 'material', updatedAt: 999 },
      { id: 'tLoop', projectId: 'p1', chapterId: 'loop', title: '矩阵循环任务', taskType: 'material', updatedAt: 999 },
    ],
    decks: [
      { id: 'd1', projectId: 'p1', taskPointId: 't2', title: '矩阵牌组', updatedAt: 310 },
      { id: 'dGhost', projectId: 'p1', taskPointId: 'missing', title: '矩阵幽灵牌组', updatedAt: 999 },
    ],
    quizzes: [
      { id: 'q1', projectId: 'p1', taskPointId: 't3', title: '矩阵测验' },
      { id: 'qGhost', projectId: 'p1', taskPointId: 'tGhost', title: '矩阵幽灵测验' },
    ],
    sources: [
      { id: 's1', projectId: 'p1', title: '矩阵理论讲义', filename: 'linear_notes.pdf', kind: 'pdf', updatedAt: 400 },
      { id: 's2', projectId: 'p1', title: '视频入门', filename: '矩阵导论.mp4', kind: 'video', updatedAt: 410 },
      { id: 's3', projectId: 'p2', title: '矩阵补充', filename: 'other.pdf', kind: 'pdf', updatedAt: 420 },
    ],
    cards: [
      { id: 'card1', projectId: 'p1', deckId: 'd1', front: '矩阵的秩是什么？', back: '行阶梯形非零行数', basis: '《矩阵理论讲义》', tags: ['线性', '数学'], updatedAt: 500 },
      { id: 'card2', projectId: 'p1', deckId: 'd1', front: '可逆矩阵', back: '满秩方阵', tags: ['矩阵', '高频'], updatedAt: 510 },
      { id: 'card3', projectId: 'p1', deckId: 'd1', front: '只靠标签命中', back: '无', tags: ['特殊标签词'], updatedAt: 520 },
      { id: 'cardGhost', projectId: 'p1', deckId: 'missing', front: '矩阵幽灵卡片', back: '不应出现', tags: [], updatedAt: 999 },
    ],
    questions: [
      { id: 'qq1', projectId: 'p1', quizId: 'q1', questionType: 'single', prompt: '矩阵乘法满足交换律吗？', options: ['总是满足', '一般不满足'], explanation: '矩阵乘法通常不满足交换律。', updatedAt: 600 },
      { id: 'qq2', projectId: 'p1', quizId: 'q1', questionType: 'boolean', prompt: '单位元乘任何方阵都不改变它。', options: ['正确', '错误'], explanation: '这是单位元的定义。', updatedAt: 610 },
      { id: 'qqGhost', projectId: 'p1', quizId: 'missing', questionType: 'single', prompt: '矩阵幽灵题目', options: ['甲'], explanation: '', updatedAt: 999 },
    ],
    excerpts: [
      { id: 'ex1', projectId: 'p1', sourceId: 's1', sourceTitle: '矩阵理论讲义', sourceKindLabel: 'PDF', kind: 'highlight', quote: '矩阵是线性映射的语言', note: '', chapter: '第一章', locationLabel: '第 12 页', updatedAt: 700 },
      { id: 'ex2', projectId: 'p1', sourceId: 's1', sourceTitle: '矩阵理论讲义', sourceKindLabel: 'PDF', kind: 'note', quote: '', note: '把行列式理解为体积缩放', chapter: '第一章', locationLabel: '第 12 页', updatedAt: 650 },
      { id: 'exGhost', projectId: 'p1', sourceId: 'missing-source', sourceTitle: '矩阵失联来源', sourceKindLabel: 'PDF', kind: 'highlight', quote: '矩阵幽灵摘录', note: '', chapter: '', locationLabel: '第 1 页', updatedAt: 999 },
    ],
  };
}

test('检索归一化、码点裁剪与空查询：不改写原输入、不生成查询或零条计数', () => {
  assert.equal(normalizeUnifiedSearchText('  ＡＢＣ\t  ﬁnance\n'), 'abc finance');
  assert.equal(normalizeUnifiedSearchText('Linear\u3000ALGEBRA'), 'linear algebra');
  const emoji = '😀';
  const clipped = clipUnifiedSearchQuery('a'.repeat(MAX_UNIFIED_SEARCH_QUERY_LENGTH - 1) + emoji + '尾');
  assert.equal(Array.from(clipped).length, MAX_UNIFIED_SEARCH_QUERY_LENGTH);
  assert.equal(clipped.endsWith(emoji), true, '第 120 个码点保留完整代理对');
  assert.equal(clipped.endsWith('尾'), false);
  const facts = baseFacts();
  const snapshot = structuredClone(facts);
  const empty = buildUnifiedSearch(facts, { query: '  \t\n　', projectId: 'p1' });
  assert.deepEqual(empty, {
    query: '', tokens: [], scopeProjectId: 'p1', scopeFallback: false,
    groups: [], items: [], total: 0, shown: 0, truncated: false,
    countsByKind: { project: 0, chapter: 0, task: 0, deck: 0, card: 0, quiz: 0, question: 0, source: 0, excerpt: 0 },
  });
  assert.deepEqual(facts, snapshot, '纯模型不改输入语料');
  const noProjects = buildUnifiedSearch(emptyFacts(), { query: '矩阵', projectId: 'gone' });
  assert.equal(noProjects.scopeFallback, true);
  assert.equal(noProjects.scopeProjectId, null);
  assert.equal(noProjects.total, 0);
});

test('九种结果统一映射、五组固定、真实计数与任务点不重复', () => {
  const facts = baseFacts();
  const outcome = buildUnifiedSearch(facts, { query: '矩阵', projectId: 'p1' });
  assert.equal(outcome.query, '矩阵');
  assert.deepEqual(outcome.tokens, ['矩阵']);
  assert.equal(outcome.scopeProjectId, 'p1');
  assert.equal(outcome.scopeFallback, false);
  assert.equal(outcome.total, 12);
  assert.equal(outcome.shown, 12);
  assert.equal(outcome.truncated, false);
  assert.deepEqual(outcome.countsByKind, { project: 0, chapter: 1, task: 2, deck: 1, card: 2, quiz: 1, question: 1, source: 2, excerpt: 2 });
  assert.deepEqual(outcome.groups.map((group) => [group.id, group.label, group.count, group.items.length, group.hiddenCount]), [
    ['catalog', '项目与目录', 3, 3, 0],
    ['cards', '卡片与牌组', 3, 3, 0],
    ['quizzes', '测验与题目', 2, 2, 0],
    ['sources', '资料', 2, 2, 0],
    ['excerpts', '摘录', 2, 2, 0],
  ]);
  assert.deepEqual(outcome.items.map((item) => item.key), [
    'task:t4', 'task:t1', 'chapter:c1',
    'deck:d1', 'card:card1', 'card:card2',
    'quiz:q1', 'question:qq1',
    'source:s1', 'source:s2',
    'excerpt:ex1', 'excerpt:ex2',
  ]);
  assert.equal(outcome.items.some((item) => item.id.includes('Ghost') || item.id.includes('loop') || item.id === 'cross' || item.id === 't5'), false);
  assert.equal(outcome.groups.find((group) => group.id === 'catalog')?.items.some((item) => item.kind === 'task' && item.title.includes('牌组')), false, '牌组任务点只由 deck 代表，不重复泛 task');
  assert.equal(outcome.items.every((item) => item.key === `${item.kind}:${item.id}`), true);
  assert.equal(outcome.items.some((item) => 'score' in item), false, '不暴露浮点相关分');

  const deck = outcome.items.find((item) => item.key === 'deck:d1')!;
  assert.deepEqual(deck.target, { projectId: 'p1', destination: 'cards' });
  assert.equal(deck.kindLabel, '牌组');
  assert.deepEqual(deck.context, ['章节「第一章 矩阵 / 1.1 行列式」']);
  assert.equal(deck.updatedAt, 310);
  const quiz = outcome.items.find((item) => item.key === 'quiz:q1')!;
  assert.deepEqual(quiz.target, { projectId: 'p1', destination: 'quizzes' });
  assert.equal(quiz.updatedAt, null, 'quiz.updated_at 被作答污染，不在搜索冒称更新时间');
  const task = outcome.items.find((item) => item.key === 'task:t1')!;
  assert.equal(task.kindLabel, '任务点 · 资料');
  assert.deepEqual(task.target, { projectId: 'p1', destination: 'outline' });
  assert.deepEqual(task.context, ['章节「第一章 矩阵」']);
  const question = outcome.items.find((item) => item.key === 'question:qq1')!;
  assert.equal(question.kindLabel, '题目 · 单选');
  assert.deepEqual(question.context, ['测验「矩阵测验」']);
  assert.deepEqual(question.target, { projectId: 'p1', destination: 'quizzes' });
  assert.deepEqual(question.matchedFields, ['题干', '解析']);
  assert.equal(question.snippet?.label, '解析');
  assert.equal(question.snippet?.matched, true);
  assert.equal(question.snippet?.text.includes('矩阵'), true);
  const source = outcome.items.find((item) => item.key === 'source:s2')!;
  assert.equal(source.kindLabel, '资料 · 视频');
  assert.deepEqual(source.matchedFields, ['文件名']);
  assert.deepEqual(source.context, []);
  assert.equal(source.snippet?.label, '文件名');
  assert.equal(source.snippet?.text, '矩阵导论.mp4');
  assert.equal(source.updatedAt, 410);
  const card = outcome.items.find((item) => item.key === 'card:card2')!;
  assert.deepEqual(card.matchedFields, ['正面', '标签']);
  assert.equal(card.snippet?.label, '标签');
  assert.equal(card.snippet?.matched, true);
  assert.deepEqual(card.context, ['牌组「矩阵牌组」']);
  assert.equal(outcome.groups.find((group) => group.id === 'excerpts')!.items[1].snippet?.label, '资料名');
  assert.equal(outcome.groups.find((group) => group.id === 'excerpts')!.items[1].title, '把行列式理解为体积缩放');
  assert.equal(outcome.groups.find((group) => group.id === 'excerpts')!.items[1].kindLabel, '摘录 · 笔记');

  const scopedOther = buildUnifiedSearch(facts, { query: '矩阵', projectId: 'p2' });
  assert.equal(scopedOther.total, 1);
  assert.equal(scopedOther.items[0].key, 'source:s3');
  const fallback = buildUnifiedSearch(facts, { query: '特征值', projectId: 'deleted-project' });
  assert.equal(fallback.scopeFallback, true);
  assert.equal(fallback.scopeProjectId, null);
  assert.equal(fallback.items.some((item) => item.id === 'c4'), true, '失效范围回退全部项目，由 UI 明示');
  assert.equal(buildUnifiedSearch(facts, { query: '幽灵失联' }).total, 0);
  assert.equal(buildUnifiedSearch(facts, { query: '循环幽灵' }).total, 0);
});

test('上下文只补词不单独带出子记录；多词 AND 可跨字段但不跨字段拼词', () => {
  const facts: UnifiedSearchFacts = {
    ...emptyFacts(),
    projects: [{ id: 'p', title: '概率论', updatedAt: 10 }],
    chapters: [
      { id: 'ch1', projectId: 'p', parentId: null, title: '随机事件', updatedAt: 11 },
      { id: 'ch2', projectId: 'p', parentId: 'ch1', title: '条件概率', updatedAt: 12 },
    ],
    tasks: [{ id: 't1', projectId: 'p', chapterId: 'ch2', title: '基础牌组', taskType: 'deck', updatedAt: 13 }],
    decks: [{ id: 'd', projectId: 'p', taskPointId: 't1', title: '条件概率牌组', updatedAt: 14 }],
    quizzes: [],
    sources: [],
    questions: [],
    excerpts: [],
    cards: [
      { id: 'cA', projectId: 'p', deckId: 'd', front: '独立事件的定义', back: '若 P(AB)=P(A)P(B)', tags: ['互不影响'], updatedAt: 21 },
      { id: 'cB', projectId: 'p', deckId: 'd', front: '贝叶斯公式', back: '后验 先验 似然', tags: ['alpha', 'beta'], updatedAt: 22 },
      { id: 'cC', projectId: 'p', deckId: 'd', front: '条件概率的样本空间', back: '分母不为零', tags: [], updatedAt: 23 },
      { id: 'cSplit', projectId: 'p', deckId: 'd', front: 'foo', back: 'bar', tags: [], updatedAt: 24 },
    ],
  };
  const keys = (query: string, projectId?: string) => buildUnifiedSearch(facts, { query, projectId }).items.map((item) => item.key);
  assert.deepEqual(keys('概率论'), ['project:p'], '项目名只命中项目自身，不带出每张卡或章节');
  assert.deepEqual(keys('条件概率牌组'), ['deck:d'], '牌组名不把卡片或任务点带出');
  assert.deepEqual(keys('概率论 独立'), ['card:cA'], '一个自身词 + 项目上下文可补全');
  assert.deepEqual(keys('条件概率牌组 独立'), ['card:cA'], '一个自身词 + 牌组上下文可补全');
  assert.deepEqual(keys('概率论 贝叶斯'), ['card:cB']);
  assert.deepEqual(keys('随机事件 基础'), [], '牌组任务的章节上下文不会把牌组对象带出');
  assert.deepEqual(keys('alpha beta'), ['card:cB'], '多词可跨两个真实标签');
  const ab = buildUnifiedSearch(facts, { query: 'alpha beta' });
  assert.deepEqual(ab.items[0].matchedFields, ['标签']);
  assert.deepEqual(keys('foo bar'), ['card:cSplit'], '多词可跨正面与背面');
  assert.deepEqual(keys('foobar'), [], 'token 不可由两个字段各拼一半');
  assert.deepEqual(keys('概率论 不存在'), []);
  assert.deepEqual(keys('概率论 随机事件'), ['chapter:ch1'], '章节自身词 + 项目上下文');
  const chapter = buildUnifiedSearch(facts, { query: '概率论 随机事件' }).items[0];
  assert.equal(chapter.title, '随机事件');
  assert.deepEqual(chapter.matchedFields, ['章节标题']);
});

test('匹配层级稳定排序、更新时间真实可空、每类四条与真实全量计数', () => {
  const facts: UnifiedSearchFacts = {
    ...emptyFacts(),
    projects: [
      { id: 'pa', title: 'alpha beta', updatedAt: 100 },
      { id: 'pb', title: 'alpha beta', updatedAt: 300 },
      { id: 'pc', title: 'alpha beta', updatedAt: 300 },
    ],
    chapters: [{ id: 'ctx', projectId: 'px', parentId: null, title: 'ctx', updatedAt: 1 }],
    tasks: [],
    sources: [],
    quizzes: [],
    questions: [],
    excerpts: [],
  } as unknown as UnifiedSearchFacts;

  facts.projects = [...facts.projects, { id: 'px', title: 'ctx', updatedAt: 1 }];
  facts.tasks = [{ id: 'td', projectId: 'px', chapterId: 'ctx', title: 'beta 牌组', taskType: 'deck', updatedAt: 2 }];
  facts.decks = [{ id: 'd', projectId: 'px', taskPointId: 'td', title: 'beta 牌组', updatedAt: 3 }];
  facts.cards = [
    { id: 'c0', projectId: 'px', deckId: 'd', front: 'alpha beta', back: '', tags: [], updatedAt: 10 },
    { id: 'c1', projectId: 'px', deckId: 'd', front: 'alpha beta gamma', back: '', tags: [], updatedAt: 11 },
    { id: 'c2', projectId: 'px', deckId: 'd', front: 'beta alpha', back: '', tags: [], updatedAt: 12 },
    { id: 'c3', projectId: 'px', deckId: 'd', front: 'alpha gamma', back: 'beta', tags: [], updatedAt: 13 },
    { id: 'c4', projectId: 'px', deckId: 'd', front: 'gamma', back: 'alpha beta', tags: [], updatedAt: 14 },
    { id: 'c5', projectId: 'px', deckId: 'd', front: 'alpha', back: 'gamma', tags: [], updatedAt: 15 },
  ];
  const outcome = buildUnifiedSearch(facts, { query: 'alpha beta' });
  assert.deepEqual(outcome.groups[0].items.map((item) => item.id), ['pb', 'pc', 'pa'], '同档同更新时间 id 码点升序，再按真实 updatedAt 降序');
  assert.deepEqual(outcome.groups[1].items.map((item) => item.id), ['c0', 'c1', 'c2', 'c3']);
  const cards = outcome.groups.find((group) => group.id === 'cards')!;
  assert.equal(cards.count, 6);
  assert.equal(cards.items.length, UNIFIED_SEARCH_GROUP_LIMIT);
  assert.equal(cards.hiddenCount, 2);
  assert.equal(outcome.countsByKind.card, 6);
  assert.equal(outcome.countsByKind.project, 3);
  assert.equal(outcome.total, 9);
  assert.equal(outcome.shown, 7);
  assert.equal(outcome.truncated, true);


  const sparse = { ...facts, cards: facts.cards.slice(4) };
  const order = buildUnifiedSearch(sparse, { query: 'alpha beta' }).groups.find((group) => group.id === 'cards')!.items;
  assert.deepEqual(order.map((item) => item.id), ['c4', 'c5']);
  assert.deepEqual(order[0].matchedFields, ['背面']);
  assert.equal(order[0].snippet?.matched, true);
  assert.equal(order[0].snippet?.label, '背面');
  assert.notEqual(order[0].snippet?.text, order[0].title, '命中次字段时给不同片段');
  assert.equal(order[1].snippet?.matched, false);
  assert.equal(order[1].title, 'alpha');
  assert.equal(order[1].snippet?.label, '背面');

  const onlyContext = buildUnifiedSearch({ ...facts, cards: [{ ...facts.cards[0], front: 'nothing', back: 'nothing' }] }, { query: 'alpha beta' });
  assert.equal(onlyContext.countsByKind.card, 0);
  assert.equal(buildUnifiedSearch(facts, { query: 'alpha beta' }).items.some((item) => item.id === 'td' || item.id === 'd'), false);
});

test('纯文本预览按码点居中且安全：长文本不切代理对、标签逐个命中、无 HTML 注入', () => {
  const longFront = `${'前缀'.repeat(80)}目标词${'后缀'.repeat(80)}😀`;
  const longBack = `${'背景'.repeat(60)}深藏线索${'尾声'.repeat(60)}🚀`;
  const facts: UnifiedSearchFacts = {
    ...emptyFacts(),
    projects: [{ id: 'p', title: '长文', updatedAt: 1 }],
    chapters: [{ id: 'c', projectId: 'p', parentId: null, title: '章节', updatedAt: 2 }],
    tasks: [{ id: 't', projectId: 'p', chapterId: 'c', title: '牌组任务', taskType: 'deck', updatedAt: 3 }],
    decks: [{ id: 'd', projectId: 'p', taskPointId: 't', title: '长文牌组', updatedAt: 4 }],
    quizzes: [], sources: [], questions: [], excerpts: [],
    cards: [
      { id: 'long', projectId: 'p', deckId: 'd', front: longFront, back: longBack, basis: '依据', tags: ['😀标签', '第二标签'], updatedAt: 5 },
      { id: 'xss', projectId: 'p', deckId: 'd', front: '<img src=x onerror=alert(1)> 矩阵', back: '<script>矩阵</script>', tags: ['<b>粗</b>'], updatedAt: 6 },
      { id: 'full', projectId: 'p', deckId: 'd', front: 'ＡＢＣ　ﬁnance', back: 'cafe\u0301', tags: ['special [a-z]+ %_\'"\\'], updatedAt: 7 },
    ],
  };
  const clone = structuredClone(facts);
  const span = '起点' + '😀'.repeat(110) + '终点';
  const phrase = '长'.repeat(99) + '尾';
  const extended = { ...facts, cards: [{ ...facts.cards[0], front: '😀'.repeat(180) + 'e\u0301' + span + '余'.repeat(90), back: '前'.repeat(90) + phrase + '后'.repeat(90) }] };
  const result = buildUnifiedSearch(extended, { query: '终点 起点' }).items[0];
  assert.ok(result.title.includes(span));
  assert.equal(Array.from(result.title).length, UNIFIED_SEARCH_PREVIEW_LENGTH);
  assert.ok(buildUnifiedSearch(extended, { query: phrase }).items[0].snippet?.text.includes(phrase));
  const titleHit = buildUnifiedSearch(facts, { query: '目标词' }).items.find((item) => item.id === 'long')!;
  assert.ok(Array.from(titleHit.title).length <= UNIFIED_SEARCH_PREVIEW_LENGTH);
  assert.equal(titleHit.title.startsWith('…'), true);
  assert.equal(titleHit.title.endsWith('…'), true);
  assert.equal(titleHit.title.includes('目标词'), true);
  assert.equal(titleHit.title.isWellFormed(), true);
  assert.deepEqual(titleHit.matchedFields, ['正面']);
  assert.equal(titleHit.snippet?.matched, false, '主字段命中时显示不标命中的背面识别摘要');
  assert.equal(titleHit.snippet?.label, '背面');
  assert.ok(Array.from(titleHit.snippet?.text ?? '').length <= UNIFIED_SEARCH_PREVIEW_LENGTH);
  const backHit = buildUnifiedSearch(facts, { query: '深藏线索' }).items.find((item) => item.id === 'long')!;
  assert.equal(backHit.title.startsWith('前缀'), true, '主字段未命中时从头预览');
  assert.equal(backHit.snippet?.matched, true);
  assert.equal(backHit.snippet?.label, '背面');
  assert.equal(backHit.snippet?.text.includes('深藏线索'), true);
  assert.equal(backHit.snippet?.text.startsWith('…'), true);
  assert.equal(backHit.snippet?.text.endsWith('…'), true);
  assert.equal(backHit.snippet?.text.isWellFormed(), true);
  assert.deepEqual(backHit.matchedFields, ['背面']);
  const tagHit = buildUnifiedSearch(facts, { query: '😀标签' }).items.find((item) => item.id === 'long')!;
  assert.equal(tagHit.snippet?.label, '标签');
  assert.equal(tagHit.snippet?.text, '😀标签');
  assert.deepEqual(tagHit.matchedFields, ['标签']);
  const xss = buildUnifiedSearch(facts, { query: 'img' }).items.find((item) => item.id === 'xss')!;
  assert.equal(xss.title, '<img src=x onerror=alert(1)> 矩阵', '只返回原始纯文本，不拼 HTML/mark');
  assert.equal(xss.snippet?.text, '<script>矩阵</script>');
  assert.equal(JSON.stringify(xss).includes('<mark>'), false);
  const normalizedFull = buildUnifiedSearch(facts, { query: 'abc　FINANCE' }).items.find((item) => item.id === 'full')!;
  assert.equal(normalizedFull.title, 'ＡＢＣ ﬁnance', '显示保留全角字母与连字，只折叠空白，匹配才 NFKC');
  assert.equal(buildUnifiedSearch(facts, { query: 'café' }).items.some((item) => item.id === 'full'), true, '组合字符按 NFKC 匹配');
  for (const special of ['[a-z]+', '%_', "'", '"', '\\']) {
    assert.equal(buildUnifiedSearch(facts, { query: special }).items.some((item) => item.id === 'full'), true, `${special} 是字面量而非正则/LIKE`);
  }
  assert.equal(buildUnifiedSearch(facts, { query: '.*' }).total, 0, '不支持正则通配');
  assert.deepEqual(facts, clone, '长文/特殊字符搜索同样不改入参');
  const tooLongField = { ...facts.cards[0], id: 'bounded', front: '长'.repeat(200), back: '', tags: [] };
  const bounded = buildUnifiedSearch({ ...facts, cards: [tooLongField] }, { query: '长'.repeat(120) });
  assert.equal(bounded.total, 1, '输入按 120 码点参与匹配');
  assert.equal(Array.from(bounded.items[0].title).length <= 120, true);
});

test('跨码点整串归一的预览定位：NFD 组合字、韩文分解与希腊词尾 sigma 不漏词也不假居中', () => {
  const nfd = 'cafe\u0301';
  const facts: UnifiedSearchFacts = {
    ...emptyFacts(),
    projects: [{ id: 'p', title: 'Unicode', updatedAt: 1 }],
    chapters: [{ id: 'c', projectId: 'p', parentId: null, title: '章', updatedAt: 2 }],
    tasks: [{ id: 't', projectId: 'p', chapterId: 'c', title: '牌组', taskType: 'deck', updatedAt: 3 }],
    decks: [{ id: 'd', projectId: 'p', taskPointId: 't', title: '牌组', updatedAt: 4 }],
    quizzes: [], sources: [], questions: [], excerpts: [],
    cards: [
      { id: 'nfd', projectId: 'p', deckId: 'd', front: `${'甲'.repeat(130)}${nfd}`, back: `${'乙'.repeat(130)}${nfd}`, tags: [], updatedAt: 10 },
      { id: 'hangul', projectId: 'p', deckId: 'd', front: `${'甲'.repeat(130)}가`, back: '分解字母', tags: [], updatedAt: 11 },
      { id: 'sigma-center', projectId: 'p', deckId: 'd', front: `${'α'.repeat(130)}ΟΣ`, back: 'σ', tags: [], updatedAt: 12 },
    ],
  };
  const clone = structuredClone(facts);
  const nfdResult = buildUnifiedSearch(facts, { query: 'café' }).items.find((item) => item.id === 'nfd')!;
  assert.deepEqual(nfdResult.matchedFields, ['正面', '背面'], '整串 NFKC 真实命中主字段与次字段');
  assert.equal(nfdResult.title.startsWith('…'), true, '命中在长 NFD 字段尾部时标题向命中处移动');
  assert.equal(nfdResult.title.includes(nfd), true, '显示保留原始分解文本，窗口实际包含命中词形');
  assert.equal(nfdResult.title.endsWith(nfd), true);
  assert.equal(nfdResult.snippet?.matched, true);
  assert.equal(nfdResult.snippet?.label, '背面');
  assert.equal(nfdResult.snippet?.text.startsWith('…'), true);
  assert.equal(nfdResult.snippet?.text.includes(nfd), true, '标记命中次字段的片段必须能看到其原始命中词形');
  assert.equal(Array.from(nfdResult.title).length <= UNIFIED_SEARCH_PREVIEW_LENGTH, true);
  assert.equal(Array.from(nfdResult.snippet?.text ?? '').length <= UNIFIED_SEARCH_PREVIEW_LENGTH, true);

  const hangulResult = buildUnifiedSearch(facts, { query: '가' }).items.find((item) => item.id === 'hangul')!;
  assert.equal(hangulResult.title.startsWith('…'), true, '分解 Jamo 经整串 NFKC 合成后可定位');
  assert.equal(hangulResult.title.endsWith('가'), true);
  assert.deepEqual(hangulResult.matchedFields, ['正面']);

  const finalSigma = buildUnifiedSearch(facts, { query: 'ς' }).items.find((item) => item.id === 'sigma-center')!;
  assert.deepEqual(finalSigma.matchedFields, ['正面'], '上下文相关的词尾小写 sigma 只命中真实主字段');
  assert.equal(finalSigma.title.startsWith('…'), true);
  assert.equal(finalSigma.title.endsWith('ΟΣ'), true);
  assert.equal(finalSigma.snippet?.matched, false, '未命中的背面只作识别摘要');

  const nonFinalSigma = buildUnifiedSearch(facts, { query: 'σ' }).items.find((item) => item.id === 'sigma-center')!;
  assert.deepEqual(nonFinalSigma.matchedFields, ['背面'], 'ΟΣ 整串小写为 ος，不包含非词尾 σ');
  assert.equal(nonFinalSigma.title.startsWith('ααα'), true, '主字段未真实命中时不可被近似小写误导到行尾');
  assert.equal(nonFinalSigma.title.includes('ΟΣ'), false);
  assert.equal(nonFinalSigma.snippet?.matched, true);
  assert.equal(nonFinalSigma.snippet?.label, '背面');
  assert.equal(nonFinalSigma.snippet?.text, 'σ');
  assert.deepEqual(facts, clone, '定位映射不改入参');
});

test('并列 id 按 Unicode 码点序；重复资料 id 首条胜出不双键双计数', () => {
  const facts: UnifiedSearchFacts = {
    ...emptyFacts(),
    projects: [
      { id: 'a', title: '同序', updatedAt: 100 },
      { id: '\uFFFD', title: '同序', updatedAt: 100 },
      { id: '😀', title: '同序', updatedAt: 100 },
    ],
  };
  const ordered = buildUnifiedSearch(facts, { query: '同序' });
  assert.deepEqual(ordered.items.map((item) => item.id), ['a', '\uFFFD', '😀']);
  assert.deepEqual(ordered.items[2].id.codePointAt(0), 0x1f600);
  const duplicated = baseFacts();
  duplicated.sources.push({ ...duplicated.sources[0], title: '矩阵重复资料不应计数' });
  const outcome = buildUnifiedSearch(duplicated, { query: '矩阵', projectId: 'p1' });
  assert.equal(outcome.total, 12);
  assert.equal(outcome.countsByKind.source, 2);
  assert.equal(new Set(outcome.items.map((item) => item.key)).size, outcome.shown, '结果 key 对界面列表唯一');
  assert.equal(outcome.items.find((item) => item.kind === 'source' && item.id === 's1')?.title, '矩阵理论讲义');
});

test('同名范围用真实相对更新时间与短编号消歧，不歧名单个项目且说明口径稳定', () => {
  const now = Date.UTC(2026, 11, 18, 12, 0, 0);
  const options = buildUnifiedSearchScopeOptions([
    { id: 'course-one', title: '线性代数', updatedAt: now - 2 * 60 * 60 * 1000 },
    { id: 'dup-aaaaaaaa-11111111', title: '同名课程', updatedAt: now - 60 * 1000 },
    { id: 'dup-bbbbbbbb-22222222', title: '  同名课程  ', updatedAt: now - 2 * 24 * 60 * 60 * 1000 },
    { id: 'dup-aaaaaaaa-11111111', title: '重复 id 忽略', updatedAt: now },
    { id: 'blank', title: '\t  ', updatedAt: 0 },
  ], now);
  assert.deepEqual(options.map((item) => item.id), ['course-one', 'dup-aaaaaaaa-11111111', 'dup-bbbbbbbb-22222222', 'blank']);
  assert.equal(options[0].label, '线性代数');
  assert.equal(options[0].duplicateTitle, false);
  assert.equal(options[1].duplicateTitle, true);
  assert.equal(options[1].label, '同名课程（更新于1 分钟前 · 编号 11111111）');
  assert.equal(options[2].label, '同名课程（更新于2 天前 · 编号 22222222）');
  assert.equal(options[3].label, '未命名项目');
  assert.equal(new Set(options.map((item) => item.label)).size, options.length, '两个同名项目范围标签可区分');
  assert.match(UNIFIED_SEARCH_QUERY_RULE, /至少一个词已命中内容时补全/);
  assert.match(UNIFIED_SEARCH_QUERY_RULE, /单独搜索上下文不会列出其下全部内容/);
});

test('真实 Turso 语料只读映射、导入/摘录/题目/卡片可搜，残留排除且错误不泄露底层文本', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  let clock = new Date(2026, 11, 18, 20, 0, 0).getTime();
  const tick = (step = 1000) => { clock += step; return clock; };
  try {
    const repo = createProjectRepository(db, { now: () => clock });
    await repo.migrate();
    const project = await repo.createProject({ title: '真实检索验收' });
    const chapter = await repo.chapter(project.id, '第一章 矩阵');
    const deckTask = await repo.saveDeckTask(project.id, { chapter, title: '核心牌组' });
    const quizTask = await repo.createQuizTask(project.id, chapter, '期中测验');
    tick();
    const card = await repo.createCard(project.id, { deckId: deckTask.deckId, front: '矩阵的秩是什么？', back: '非零行数', basis: '课堂笔记' });
    const question = await repo.saveQuizQuestion(project.id, quizTask.quizId, {
      type: 'single', prompt: '矩阵乘法满足交换律吗？', options: ['总是满足', '一般不满足'], answer: [1], explanation: '矩阵乘法通常不满足交换律。',
    });
    const sourceId = 'search-source-1';
    const now = tick();
    await db.run(
      `INSERT INTO sources (id, project_id, title, kind, filename, size_bytes, percent, meta_json, subtitles_json, created_at, updated_at)
       VALUES (?, ?, ?, 'pdf', 'linear_notes.pdf', 100, 0, ?, ?, ?, ?)`,
      [sourceId, project.id, '矩阵理论讲义', '{"author":"SECRET_META_SENTINEL"}', '[{"text":"SECRET_SUBTITLE_SENTINEL"}]', now, now],
    );
    const highlight = await repo.saveAnnotation(project.id, { sourceId, kind: 'highlight', page: 12, rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.05 }], color: 'yellow', quote: '矩阵是线性映射的语言', percent: 25 });
    tick();
    const note = await repo.saveAnnotation(project.id, { sourceId, kind: 'note', page: 12, rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.05 }], quote: '关键句', note: '把行列式理解为体积缩放', percent: 25 });
    tick();
    await repo.saveAnnotation(project.id, { sourceId, kind: 'bookmark', page: 13, chapter: '第二章', quote: '矩阵书签绝不应命中', percent: 40 });
    await db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('search-test-secret', ?, ?)", ['"SECRET_SETTINGS_SENTINEL"', tick()]);

    await db.run("INSERT INTO chapters (id, project_id, parent_id, title, sort_order, created_at, updated_at) VALUES ('detached-chapter', ?, 'missing-parent', '矩阵失联幽灵章节', 99, ?, ?)", [project.id, tick(), tick()]);
    await db.run("INSERT INTO task_points (id, project_id, chapter_id, title, task_type, sort_order, created_at, updated_at) VALUES ('detached-task', ?, 'detached-chapter', '矩阵失联幽灵任务', 'material', 99, ?, ?)", [project.id, tick(), tick()]);
    await db.run("INSERT INTO cards (id, project_id, deck_id, front, back, suspended, due_at, reps, lapses, created_at, updated_at) VALUES ('detached-card', ?, 'missing-deck', '矩阵失联幽灵卡片', '无', 0, 0, 0, 0, ?, ?)", [project.id, tick(), tick()]);

    const before = await db.get<{ n: number }>('SELECT total_changes() AS n');
    const corpus = await repo.getSearchCorpus();
    const after = await db.get<{ n: number }>('SELECT total_changes() AS n');
    assert.equal(after?.n, before?.n, '读取检索语料不写入数据库');
    assert.equal(corpus.projects.length, 1);
    assert.equal(corpus.cards.length, 1);
    assert.equal(corpus.questions.length, 1);
    assert.equal(corpus.sources.length, 1);
    assert.equal(corpus.excerpts.length, 2, '高亮与笔记进入，书签排除');
    assert.equal(corpus.excerpts.some((item) => item.kind === 'bookmark'), false);
    const serialized = JSON.stringify(corpus);
    for (const secret of ['SECRET_META_SENTINEL', 'SECRET_SUBTITLE_SENTINEL', 'SECRET_SETTINGS_SENTINEL', 'SECRET_API_KEY']) {
      assert.equal(serialized.includes(secret), false, `语料白名单不得带出 ${secret}`);
    }
    const outcome = buildUnifiedSearch(corpus, { query: '矩阵' });
    assert.deepEqual(outcome.countsByKind, { project: 0, chapter: 1, task: 0, deck: 0, card: 1, quiz: 0, question: 1, source: 1, excerpt: 2 });
    assert.equal(outcome.total, 6);
    assert.equal(outcome.items.find((item) => item.key === 'excerpt:' + highlight.id)?.title, '矩阵是线性映射的语言');
    assert.equal(outcome.items.find((item) => item.key === 'card:' + card.id)?.snippet?.text, '非零行数', '标题命中时显示背面摘要');
    assert.equal(outcome.items.find((item) => item.key === 'question:' + question.id)?.snippet?.matched, true);
    assert.equal(buildUnifiedSearch(corpus, { query: '体积缩放' }).items[0].id, note.id);
    assert.equal(buildUnifiedSearch(corpus, { query: '课堂笔记' }).items[0].id, card.id);
    assert.equal(buildUnifiedSearch(corpus, { query: '矩阵书签绝不应命中' }).total, 0);
    assert.equal(buildUnifiedSearch(corpus, { query: '矩阵失联幽灵' }).total, 0);
    assert.equal(buildUnifiedSearch(corpus, { query: 'SECRET_SETTINGS_SENTINEL' }).total, 0);
    assert.equal(buildUnifiedSearch(corpus, { query: '一般不满足' }).items[0].id, question.id, '选项文本可命中，答案下标不作为文本泄露');
    assert.equal(buildUnifiedSearch(corpus, { query: '期中测验' }).items[0].kind, 'quiz');


    await repo.deleteCard(project.id, card.id);
    await repo.deleteQuizQuestion(project.id, quizTask.quizId, question.id);
    const afterDelete = await repo.getSearchCorpus();
    assert.equal(afterDelete.cards.some((item) => item.id === card.id), false);
    assert.equal(afterDelete.questions.some((item) => item.id === question.id), false);


    const broken = Object.assign(Object.create(Object.getPrototypeOf(db)), db, {
      all: async (sql: string, params?: unknown[]) => {
        if (sql.includes('FROM cards')) throw new Error('SECRET_SQL_DETAIL_SENTINEL');
        return db.all(sql, params);
      },
    });
    const brokenRepo = createProjectRepository(broken, { now: () => clock });
    await assert.rejects(brokenRepo.getSearchCorpus(), (error: unknown) => {
      const candidate = error as { code?: string; message?: string };
      assert.equal(candidate.code, 'SEARCH_FAILED');
      assert.equal(candidate.message, '搜索暂时不可用，请重试');
      assert.equal(candidate.message?.includes('SECRET'), false);
      return true;
    });
  } finally {
    await db.close?.();
  }
});
