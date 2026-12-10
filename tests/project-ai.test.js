import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSISTANT_OPERATIONS,
  MAX_ASSISTANT_ROUNDS,
  MAX_BATCH_ATTEMPTS,
  MAX_OPERATIONS_PER_ROUND,
  MAX_READ_CHARS_PER_TURN,
  MAX_REPAIR_ATTEMPTS,
  assistantSystemPrompt,
  buildChatMessages,
  cancelPendingTurn,
  outlineGenerationPrompt,
  parseAssistantReply,
  parseReviewReply,
  projectContext,
  resumeAssistantTurn,
  runAssistantTurn,
  validateAssistantOperations,
} from '../src/project-ai.js';
import { MAX_GENERATED_CARDS, MAX_GENERATED_QUESTIONS, createProjectExecutor } from '../src/project-ops.js';
import { lastUndoableMessage } from '../src/conversations.js';

function baseState() {
  return {
    projects: [
      { id: 'p1', title: '线性代数', createdAt: 1, updatedAt: 1 },
      { id: 'p2', title: '另一个项目', createdAt: 1, updatedAt: 1 },
    ],
    chapters: [
      { id: 'ch1', projectId: 'p1', parentId: null, title: '第一章 行列式', order: 0, createdAt: 1, updatedAt: 1 },
      { id: 'ch2', projectId: 'p1', parentId: 'ch1', title: '第一节 定义', order: 0, createdAt: 1, updatedAt: 1 },
      { id: 'other', projectId: 'p2', parentId: null, title: '别的章节', order: 0, createdAt: 1, updatedAt: 1 },
    ],
    taskPoints: [
      {
        id: 'tp1', projectId: 'p1', chapterId: 'ch1', title: '阅读讲义', order: 0, type: 'material',
        material: {
          sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 }, target: { percent: 100 },
        },
        completedAt: null, createdAt: 1, updatedAt: 1,
      },
      {
        id: 'tp-other', projectId: 'p2', chapterId: 'other', title: '别的任务点', order: 0, type: 'material',
        material: {
          sourceId: 'pdf2', locator: { kind: 'pages', start: 1, end: 2 }, target: { percent: 100 },
        },
        completedAt: null, createdAt: 1, updatedAt: 1,
      },
    ],
    sources: [
      {
        id: 'pdf1', projectId: 'p1', kind: 'pdf', title: '讲义', filename: 'a.pdf',
        size: 10, pageCount: 20, created: 1, updatedAt: 1,
      },
      {
        id: 'pdf2', projectId: 'p2', kind: 'pdf', title: '别的讲义', filename: 'b.pdf',
        size: 10, pageCount: 20, created: 1, updatedAt: 1,
      },
    ],
    decks: [],
    cards: [],
    quizzes: [],
    conversations: [],
    messages: [],
  };
}

function validate(operations, state = baseState(), projectId = 'p1') {
  return validateAssistantOperations(operations, { state, projectId });
}

/** 在 baseState 上补一个牌组任务点、同名牌组和一张已有卡片，供生成卡片使用。 */
function deckState() {
  const state = baseState();
  state.taskPoints.push({
    id: 'tp-deck', projectId: 'p1', chapterId: 'ch1', title: '第一章词汇', order: 1, type: 'deck',
    deckId: 'deck1', completedAt: null, createdAt: 1, updatedAt: 1,
  });
  state.decks = [{
    id: 'deck1', projectId: 'p1', taskPointId: 'tp-deck', title: '第一章词汇',
    createdAt: 1, updatedAt: 1,
  }];
  state.cards = [{
    id: 'card1', projectId: 'p1', deckId: 'deck1', front: '已有卡片', back: '已有内容',
    suspended: false, reviews: [], schedule: { state: 0, due: '2026-01-01T00:00:00.000Z' },
    createdAt: 1, updatedAt: 1,
  }];
  return state;
}

/** 在 baseState 上补一个测验任务点和空测验，供生成题目使用。 */
function quizState() {
  const state = baseState();
  state.taskPoints.push({
    id: 'tp-quiz', projectId: 'p1', chapterId: 'ch1', title: '第一章测验', order: 1, type: 'quiz',
    quizId: 'quiz1', completedAt: null, createdAt: 1, updatedAt: 1,
  });
  state.quizzes = [{
    id: 'quiz1', projectId: 'p1', taskPointId: 'tp-quiz', title: '第一章测验',
    questions: [], submissions: [], createdAt: 1, updatedAt: 1,
  }];
  return state;
}

test('解析模型回复：纯 JSON、代码块和夹在说明文字中的 JSON 都能读出回复与操作', () => {
  assert.deepEqual(parseAssistantReply('{"reply":"你好","operations":[]}'), { reply: '你好', operations: [] });
  assert.deepEqual(
    parseAssistantReply('```json\n{"reply":"建好了","operations":[{"type":"chapter.create","title":"第一章"}]}\n```'),
    { reply: '建好了', operations: [{ type: 'chapter.create', title: '第一章' }] },
  );
  assert.deepEqual(
    parseAssistantReply('好的，结果如下：\n{"reply":"完成","operations":[]}\n希望有帮助。'),
    { reply: '完成', operations: [] },
  );
  // 没有回复文字时允许只有操作。
  assert.deepEqual(parseAssistantReply('{"operations":[]}'), { reply: '', operations: [] });
});

test('解析模型回复：非法 JSON 和错误结构给出可读中文错误', () => {
  assert.throws(() => parseAssistantReply('我建议先建两章，然后……'), error => {
    assert.equal(error.code, 'INVALID_JSON');
    assert.match(error.message, /JSON/);
    return true;
  });
  assert.throws(() => parseAssistantReply(''), /没有返回内容/);
  assert.throws(() => parseAssistantReply('["不是对象"]'), error => {
    assert.equal(error.code, 'INVALID_JSON');
    return true;
  });
  assert.throws(() => parseAssistantReply('{"reply":42,"operations":[]}'), error => {
    assert.equal(error.code, 'INVALID_REPLY');
    assert.match(error.message, /reply/);
    return true;
  });
  assert.throws(() => parseAssistantReply('{"reply":"x","operations":{}}'), error => {
    assert.equal(error.code, 'INVALID_REPLY');
    assert.match(error.message, /operations/);
    return true;
  });
});

test('校验操作：未知操作、缺少参数、多余字段和跨项目目标都被拒绝', () => {
  const rejects = [
    [[{ type: 'project.delete', projectId: 'p1' }], /不支持的项目操作/],
    [[{ type: 'chapter.create', title: '   ' }], /第 1 个操作/],
    [[{ type: 'chapter.create', title: '第一章', projectId: 'p2' }], /不支持的字段/],
    [[{ type: 'chapter.update', chapterId: 'ch1' }], /至少需要/],
    [[{ type: 'chapter.move', chapterId: 'ch1', direction: 'left' }], /up|down/],
    [[{ type: 'chapter.delete', chapterId: 'other' }], /当前项目/],
    [[{ type: 'taskPoint.delete', taskPointId: 'tp-other' }], /当前项目/],
    [[{ type: 'chapter.create', title: '第一章', parentId: 'missing' }], /父章节/],
    [[{ type: 'taskPoint.create', chapterId: 'ch1', title: '任务', material: { sourceId: 'pdf2', locator: { kind: 'pages', start: 1, end: 1 } } }], /资料/],
    [[{ type: 'chapter.update', chapterId: 'ch1', title: '改名', parentId: 'ch1' }], /自身/],
  ];
  for (const [operations, pattern] of rejects) {
    assert.throws(() => validate(operations), error => {
      assert.equal(error.name, 'AssistantReplyError');
      assert.match(error.message, pattern);
      return true;
    }, JSON.stringify(operations));
  }
});

test('校验操作：合法参数被规范化并绑定到当前项目', () => {
  const [create] = validate([{ type: 'chapter.create', id: 'ch-new', title: '  第二章 矩阵  ', parentId: null }]);
  assert.deepEqual(create, {
    type: 'chapter.create', id: 'ch-new', title: '第二章 矩阵', parentId: null, projectId: 'p1',
  });

  const [rename] = validate([{ type: 'project.rename', title: '新名字' }]);
  assert.deepEqual(rename, { type: 'project.rename', projectId: 'p1', title: '新名字' });

  const [taskPoint] = validate([{
    type: 'taskPoint.create', chapterId: 'ch2', title: '读讲义', material: {
      sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 20 }, target: { percent: 100 },
    },
  }]);
  assert.equal(taskPoint.material.sourceId, 'pdf1');
  assert.equal(taskPoint.projectId, 'p1');
  assert.equal(taskPoint.chapterId, 'ch2');

  // 同一批操作里可以先建章节，再在它下面建任务点。
  const batch = validate([
    { type: 'chapter.create', id: 'ch-fresh', title: '第三章' },
    { type: 'chapter.create', title: '第三节', parentId: 'ch-fresh' },
  ]);
  assert.equal(batch[1].parentId, 'ch-fresh');
});

test('校验操作：材料范围沿用操作层的规则，超出页数会在写入前被拒绝', () => {
  assert.throws(() => validate([{
    type: 'taskPoint.create', chapterId: 'ch1', title: '读太多', material: {
      sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 30 },
    },
  }]), /页数/);
  assert.throws(() => validate([{
    type: 'taskPoint.update', taskPointId: 'tp1', material: { locator: { kind: 'pages', start: 2, end: 1 } },
  }]), /页码范围/);
  // 修改材料时可以省略 sourceId，沿用任务点原来的资料。
  const [updated] = validate([{
    type: 'taskPoint.update', taskPointId: 'tp1', material: { locator: { kind: 'pages', start: 1, end: 5 } },
  }]);
  assert.equal(updated.material.sourceId, 'pdf1');
  assert.equal(updated.material.locator.end, 5);
});

test('校验操作：一批操作的数量有上限，并要求分批', () => {
  const many = Array.from({ length: MAX_OPERATIONS_PER_ROUND + 1 }, (_, index) => ({
    type: 'chapter.create', title: '章节 ' + (index + 1),
  }));
  assert.throws(() => validate(many), error => {
    assert.equal(error.code, 'OPERATION_LIMIT');
    assert.match(error.message, new RegExp(String(MAX_OPERATIONS_PER_ROUND)));
    assert.match(error.message, /分批/);
    return true;
  });
  assert.equal(validate(many.slice(0, MAX_OPERATIONS_PER_ROUND)).length, MAX_OPERATIONS_PER_ROUND);
});

test('校验操作：同一批创建的章节也不能超过三级', () => {
  const chain = [
    { type: 'chapter.create', id: 'n1', title: '第一章' },
    { type: 'chapter.create', id: 'n2', title: '第一节', parentId: 'n1' },
    { type: 'chapter.create', id: 'n3', title: '一、定义', parentId: 'n2' },
  ];
  assert.equal(validate(chain).length, 3, '三级章节应通过校验');
  assert.throws(() => validate([
    ...chain,
    { type: 'chapter.create', id: 'n4', title: '第四级', parentId: 'n3' },
  ]), error => {
    assert.equal(error.name, 'AssistantReplyError');
    assert.match(error.message, /三级/);
    return true;
  });

  // 把已有章节移动到同一批新建的深层章节下，也要先在写入前拒绝。
  assert.throws(() => validate([
    ...chain,
    { type: 'chapter.update', chapterId: 'ch1', parentId: 'n3' },
  ]), /三级/);

  // 同一批新建的父章节如果把已有章节绕成环，同样拒绝。
  assert.throws(() => validate([
    { type: 'chapter.create', id: 'n1', title: '新章节', parentId: 'ch1' },
    { type: 'chapter.update', chapterId: 'ch1', parentId: 'n1' },
  ]), /子章节/);

  // 两次移动合起来成环，也要在写入前拒绝，不能只写入一半。
  const withSibling = baseState();
  withSibling.chapters.push({
    id: 'ch3', projectId: 'p1', parentId: null, title: '第三章', order: 1, createdAt: 1, updatedAt: 1,
  });
  assert.throws(() => validate([
    { type: 'chapter.update', chapterId: 'ch1', parentId: 'ch3' },
    { type: 'chapter.update', chapterId: 'ch3', parentId: 'ch1' },
  ], withSibling), /子章节/);

  // 先移动父章节再新建子章节：深度要以同批移动后的结构计算。
  const moved = baseState();
  moved.chapters.push(
    { id: 'ch3', projectId: 'p1', parentId: null, title: '第三章', order: 1, createdAt: 1, updatedAt: 1 },
    { id: 'ch4', projectId: 'p1', parentId: 'ch3', title: '第一节', order: 0, createdAt: 1, updatedAt: 1 },
  );
  assert.throws(() => validate([
    { type: 'chapter.update', chapterId: 'ch2', parentId: 'ch4' },
    { type: 'chapter.create', id: 'n1', title: '第四级', parentId: 'ch2' },
  ], moved), /三级/);
});

test('校验操作：按资料生成目录时，读取和任务点只能使用选中的资料', () => {
  const state = baseState();
  state.sources.push({
    id: 'pdf3', projectId: 'p1', kind: 'pdf', title: '另一份讲义', filename: 'c.pdf',
    size: 10, pageCount: 20, created: 1, updatedAt: 1,
  });
  const scoped = operations => validateAssistantOperations(operations, {
    state, projectId: 'p1', sourceIds: ['pdf1'],
  });
  assert.equal(scoped([{
    type: 'taskPoint.create', chapterId: 'ch1', title: '读选中的资料', material: {
      sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 },
    },
  }]).length, 1);

  const rejected = [
    [{ type: 'source.read', sourceId: 'pdf3', locator: { kind: 'pages', start: 1, end: 1 } }],
    [{
      type: 'taskPoint.create', chapterId: 'ch1', title: '读未选中的资料', material: {
        sourceId: 'pdf3', locator: { kind: 'pages', start: 1, end: 2 },
      },
    }],
    [{
      type: 'taskPoint.update', taskPointId: 'tp1', material: {
        sourceId: 'pdf3', locator: { kind: 'pages', start: 1, end: 2 },
      },
    }],
  ];
  for (const operations of rejected) {
    assert.throws(() => scoped(operations), /选中的资料/, JSON.stringify(operations));
  }
  // 不传范围时，普通对话仍可使用项目内的任意资料。
  assert.doesNotThrow(() => validateAssistantOperations([
    { type: 'source.read', sourceId: 'pdf3', locator: { kind: 'pages', start: 1, end: 1 } },
  ], { state, projectId: 'p1' }));
});

test('校验操作：没有可读文本的资料不能再用于任务点', () => {
  assert.throws(() => validateAssistantOperations([{
    type: 'taskPoint.create', chapterId: 'ch1', title: '扫描版任务', material: {
      sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 },
    },
  }], { state: baseState(), projectId: 'p1', blockedSourceIds: ['pdf1'] }), /已跳过/);
});

test('校验操作：可以为章节创建牌组任务点，牌组任务点不能带资料范围', () => {
  const [deck] = validate([{
    type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-deck-new', taskType: 'deck', title: '第一章词汇',
  }]);
  assert.deepEqual(deck, {
    type: 'taskPoint.create',
    projectId: 'p1',
    chapterId: 'ch1',
    id: 'tp-deck-new',
    taskType: 'deck',
    title: '第一章词汇',
  });

  // 同一批里先建章节，再在它下面建牌组任务点。
  const batch = validate([
    { type: 'chapter.create', id: 'ch-fresh', title: '第三章' },
    { type: 'taskPoint.create', chapterId: 'ch-fresh', taskType: 'deck', title: '第三章词汇' },
  ]);
  assert.equal(batch[1].taskType, 'deck');

  const rejects = [
    [[{ type: 'taskPoint.create', chapterId: 'ch1', title: '任务' }], /资料|material/],
    [[{
      type: 'taskPoint.create', chapterId: 'ch1', title: '牌组', taskType: 'deck',
      material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } },
    }], /不需要资料|资料范围/],
    [[{ type: 'taskPoint.create', chapterId: 'ch1', title: '任务', taskType: 'lecture' }], /taskType/],
    [[{ type: 'taskPoint.create', chapterId: 'missing', title: '任务', taskType: 'deck' }], /章节/],
  ];
  for (const [operations, pattern] of rejects) {
    assert.throws(() => validate(operations), pattern, JSON.stringify(operations));
  }
});

test('校验操作：生成卡片只接受牌组任务点，并且每张卡片都要写明依据', () => {
  const state = deckState();
  const [operation] = validate([{
    type: 'card.createMany',
    taskPointId: 'tp-deck',
    cards: [
      { front: '  什么是行列式？ ', back: ' 一个数表 ', basis: ' 第 2 页 ' },
      { front: '行列式的性质？', back: '互换两行变号', basis: '章节标题：第一章 行列式' },
    ],
  }], state);
  assert.deepEqual(operation, {
    type: 'card.createMany',
    taskPointId: 'tp-deck',
    cards: [
      { front: '什么是行列式？', back: '一个数表', basis: '第 2 页' },
      { front: '行列式的性质？', back: '互换两行变号', basis: '章节标题：第一章 行列式' },
    ],
  });

  const rejects = [
    [[{ type: 'card.createMany', taskPointId: 'tp-deck' }], /缺少字段|cards/],
    [[{ type: 'card.createMany', taskPointId: 'tp-deck', cards: [] }], /card|卡片/],
    [[{ type: 'card.createMany', taskPointId: 'tp1', cards: [{ front: '一', back: '二', basis: '第 1 页' }] }], /牌组/],
    [[{ type: 'card.createMany', taskPointId: 'missing', cards: [{ front: '一', back: '二', basis: '第 1 页' }] }], /找不到/],
    [[{ type: 'card.createMany', taskPointId: 'tp-deck', cards: [{ front: '一', back: '二' }] }], /依据/],
    [[{ type: 'card.createMany', taskPointId: 'tp-deck', cards: [{ front: ' ', back: '二', basis: '第 1 页' }] }], /正面/],
    [[{
      type: 'card.createMany', taskPointId: 'tp-deck',
      cards: [{ front: '一', back: '二', basis: '第 1 页', tags: ['x'] }],
    }], /不支持的字段/],
    [[{
      type: 'card.createMany', taskPointId: 'tp-deck',
      cards: Array.from({ length: MAX_GENERATED_CARDS + 1 }, (_, index) => ({
        front: '正面 ' + index, back: '背面', basis: '第 1 页',
      })),
    }], /最多/],
  ];
  for (const [operations, pattern] of rejects) {
    assert.throws(() => validate(operations, state), pattern, JSON.stringify(operations).slice(0, 120));
  }

  // 同一批里先建牌组任务点，再为它生成卡片。
  const batch = validate([
    { type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-deck-same', taskType: 'deck', title: '同批牌组' },
    {
      type: 'card.createMany',
      taskPointId: 'tp-deck-same',
      cards: [{ front: '一', back: '二', basis: '章节标题：第一章 行列式' }],
    },
  ], state);
  assert.equal(batch.length, 2);
  // 为同一批新建的普通任务点生成卡片仍然被拒绝。
  assert.throws(() => validate([
    {
      type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-material-same', title: '资料任务',
      material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } },
    },
    {
      type: 'card.createMany',
      taskPointId: 'tp-material-same',
      cards: [{ front: '一', back: '二', basis: '第 1 页' }],
    },
  ], state), /找不到/);
});

test('校验操作：可以创建测验任务点并批量生成题目，题目必须完整', () => {
  const [quizTaskPoint] = validate([{
    type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-quiz-new', taskType: 'quiz', title: '第一章测验',
  }]);
  assert.deepEqual(quizTaskPoint, {
    type: 'taskPoint.create',
    projectId: 'p1',
    chapterId: 'ch1',
    id: 'tp-quiz-new',
    taskType: 'quiz',
    title: '第一章测验',
  });

  const state = quizState();
  const [operation] = validate([{
    type: 'quiz.createMany',
    taskPointId: 'tp-quiz',
    questions: [
      {
        type: 'single',
        prompt: '  二次型的标准形是什么？ ',
        options: ['只含平方项', '含交叉项'],
        answer: [0],
        explanation: ' 标准形只含平方项。 ',
      },
      {
        type: 'multiple',
        prompt: '二次型矩阵有哪些性质？',
        options: ['对称', '可逆', '对角'],
        answer: [0, 2],
        explanation: '二次型矩阵是对称矩阵。',
      },
      { type: 'boolean', prompt: '二次型矩阵一定对称。', answer: true, explanation: '总可写成对称形式。' },
    ],
  }], state);
  assert.deepEqual(operation, {
    type: 'quiz.createMany',
    taskPointId: 'tp-quiz',
    questions: [
      {
        type: 'single',
        prompt: '二次型的标准形是什么？',
        options: ['只含平方项', '含交叉项'],
        answer: [0],
        explanation: '标准形只含平方项。',
      },
      {
        type: 'multiple',
        prompt: '二次型矩阵有哪些性质？',
        options: ['对称', '可逆', '对角'],
        answer: [0, 2],
        explanation: '二次型矩阵是对称矩阵。',
      },
      { type: 'boolean', prompt: '二次型矩阵一定对称。', answer: [0], explanation: '总可写成对称形式。' },
    ],
  });

  const valid = { type: 'single', prompt: '题目', options: ['甲', '乙'], answer: [0], explanation: '解析' };
  const rejects = [
    [[{ type: 'taskPoint.create', chapterId: 'ch1', title: '测验', taskType: 'quiz', material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } } }], /不需要资料|资料范围/],
    [[{ type: 'quiz.createMany', taskPointId: 'tp-quiz' }], /缺少字段|questions/],
    [[{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [] }], /题目/],
    [[{ type: 'quiz.createMany', taskPointId: 'tp1', questions: [valid] }], /测验任务点/],
    [[{ type: 'quiz.createMany', taskPointId: 'missing', questions: [valid] }], /找不到/],
    [[{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...valid, answer: [] }] }], /答案/],
    [[{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...valid, explanation: ' ' }] }], /解析/],
    [[{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...valid, prompt: '' }] }], /题干/],
    [[{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...valid, type: 'essay' }] }], /题型/],
    [[{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...valid, answer: [0, 1] }] }], /单选题/],
    [[{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...valid, type: 'multiple', answer: [0] }] }], /多选题/],
    [[{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...valid, hint: '多余' }] }], /不支持的字段/],
    [[{
      type: 'quiz.createMany',
      taskPointId: 'tp-quiz',
      questions: Array.from({ length: MAX_GENERATED_QUESTIONS + 1 }, (_, index) => ({ ...valid, prompt: '题目 ' + index })),
    }], /最多/],
  ];
  for (const [operations, pattern] of rejects) {
    assert.throws(() => validate(operations, state), pattern, JSON.stringify(operations).slice(0, 160));
  }

  // 同一批里先建测验任务点，再为它生成题目。
  const batch = validate([
    { type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-quiz-same', taskType: 'quiz', title: '同批测验' },
    { type: 'quiz.createMany', taskPointId: 'tp-quiz-same', questions: [valid] },
  ], state);
  assert.equal(batch.length, 2);
});

test('项目上下文包含资料、章节和任务点的 id，且不泄露其他项目', () => {
  const context = projectContext(baseState(), 'p1');
  assert.match(context, /线性代数/);
  assert.match(context, /讲义/);
  assert.match(context, /第一章 行列式/);
  assert.match(context, /ch1/);
  assert.match(context, /tp1/);
  assert.doesNotMatch(context, /别的章节/);
  assert.doesNotMatch(context, /别的讲义/);
  assert.doesNotMatch(context, /tp-other/);
});

test('上下文过长时截断，模型历史保留操作结果并跳过无效回复', () => {
  const state = baseState();
  state.chapters = Array.from({ length: 300 }, (_, index) => ({
    id: 'c' + index, projectId: 'p1', parentId: null, title: '章节' + index, order: index,
    createdAt: 1, updatedAt: 1,
  }));
  const context = projectContext(state, 'p1', { maxLength: 500 });
  assert.ok(context.length <= 520, '上下文应被截断');
  assert.match(context, /截断/);

  const messages = buildChatMessages([
    { id: 'm1', role: 'user', text: '建两章', createdAt: 1 },
    {
      id: 'm2', role: 'assistant', text: '好的', createdAt: 2,
      operations: [{ type: 'chapter.create', title: '第一章' }],
      results: [{ ok: true, message: '创建章节成功：章节「第一章」' }],
    },
    { id: 'm3', role: 'assistant', text: '', error: '格式无效', createdAt: 3 },
  ]);
  assert.equal(messages[0].role, 'user');
  assert.match(messages[1].content, /好的/);
  assert.match(messages[1].content, /chapter\.create/);
  assert.equal(messages[2].role, 'user');
  assert.match(messages[2].content, /创建章节成功/);
  assert.equal(messages.length, 3, '无效回复不进入模型上下文');
});

test('模型历史只回放最近一次读取的文字，更早的读取保留摘要', () => {
  const messages = buildChatMessages([
    { id: 'm1', role: 'user', text: '读第一章', createdAt: 1 },
    {
      id: 'm2', role: 'assistant', text: '读好了', createdAt: 2,
      operations: [{ type: 'source.read' }],
      results: [{ ok: true, message: '已读取「书」第一章', text: '旧的读取文字' }],
    },
    { id: 'm3', role: 'user', text: '再读第二章', createdAt: 3 },
    {
      id: 'm4', role: 'assistant', text: '也读好了', createdAt: 4,
      operations: [{ type: 'source.read' }],
      results: [{ ok: true, message: '已读取「书」第二章', text: '新的读取文字' }],
    },
    { id: 'm5', role: 'user', text: '总结一下', createdAt: 5 },
    { id: 'm6', role: 'assistant', text: '结论', createdAt: 6, operations: [] },
  ]);
  const joined = messages.map(message => message.content).join('\n');
  assert.doesNotMatch(joined, /旧的读取文字/, '更早的读取文字不再进入模型上下文');
  assert.match(joined, /新的读取文字/);
  assert.match(joined, /已读取「书」第一章/);
});

test('模型历史从用户消息开始，避免 Anthropic 拒绝 assistant 开头的对话', () => {
  const history = [];
  for (let index = 0; index < 24; index++) {
    history.push({
      id: 'm' + index,
      role: index % 2 === 0 ? 'assistant' : 'user',
      text: '第 ' + index + ' 条',
      operations: [],
      results: [],
    });
  }
  const messages = buildChatMessages(history);
  assert.ok(messages.length > 0);
  assert.equal(messages[0].role, 'user');
});

test('操作目录覆盖章节与任务点的创建和修改', () => {
  for (const type of [
    'project.rename',
    'chapter.create', 'chapter.update', 'chapter.move', 'chapter.delete',
    'taskPoint.create', 'taskPoint.update', 'taskPoint.move', 'taskPoint.delete',
    'card.createMany', 'quiz.createMany',
  ]) {
    assert.ok(ASSISTANT_OPERATIONS[type], type);
    assert.ok(ASSISTANT_OPERATIONS[type].label);
  }
});

// --- 生成学习目录 -----------------------------------------------------------

test('生成目录提示：只列出选中资料，并写明生成规则和补充要求', () => {
  const state = baseState();
  const [pdf] = state.sources;
  const prompt = outlineGenerationPrompt([pdf], { instruction: '每章一个任务点' });
  assert.match(prompt, /生成学习目录/);
  assert.match(prompt, /讲义/);
  assert.match(prompt, /pdf1/);
  assert.match(prompt, /最多三级/);
  assert.match(prompt, /没有可读文本/);
  assert.match(prompt, /任务点/);
  assert.match(prompt, /每章一个任务点/);
  assert.doesNotMatch(prompt, /别的讲义/);
  assert.doesNotMatch(prompt, /pdf2/);

  const regenerate = outlineGenerationPrompt([pdf], { regenerate: true });
  assert.match(regenerate, /重新生成/);
  assert.match(regenerate, /删除/);
});

test('系统提示要求生成目录前读取资料，并跳过没有可读文本的资料', () => {
  const prompt = assistantSystemPrompt(projectContext(baseState(), 'p1'));
  assert.match(prompt, /生成/);
  assert.match(prompt, /没有可读文本/);
  assert.match(prompt, /最多 3 级|三级/);
  assert.match(prompt, /任务点/);
  assert.match(prompt, /逐次确认/, '默认提示说明当前权限模式');
  assert.match(assistantSystemPrompt('上下文', 'review'), /自动审核/);
  assert.match(assistantSystemPrompt('上下文', 'trust'), /完全信任/);
  assert.match(assistantSystemPrompt('上下文', 'trust'), /直接执行/);
});

test('系统提示要求生成卡片时先建牌组任务点，并写明每张卡片的依据', () => {
  const prompt = assistantSystemPrompt(projectContext(deckState(), 'p1'));
  assert.match(prompt, /card\.createMany/);
  assert.match(prompt, /taskType/);
  assert.match(prompt, /deck/);
  assert.match(prompt, /依据|basis/);
  assert.match(prompt, /章节标题/, '没有可读文本时可以按章节标题生成，但要标注依据');
  assert.match(prompt, /生成卡片之前，先用 source\.read 读取/, '有资料时先读取再生成卡片');
  assert.match(prompt, /跳过/, '提示模型重复卡片会被跳过');
  assert.match(prompt, /牌组名称/);
  assert.match(prompt, /数量/);
});

test('项目上下文列出牌组任务点的卡片数量，便于模型选择目标牌组', () => {
  const context = projectContext(deckState(), 'p1');
  assert.match(context, /第一章词汇/);
  assert.match(context, /tp-deck/);
  assert.match(context, /共 1 张卡片/);
});

test('系统提示要求生成测验前读取资料，并写清题型、答案和解析', () => {
  const prompt = assistantSystemPrompt(projectContext(baseState(), 'p1'));
  assert.match(prompt, /quiz\.createMany/);
  assert.match(prompt, /taskType 为 quiz|quiz（测验任务点）/);
  assert.match(prompt, /单选/);
  assert.match(prompt, /多选/);
  assert.match(prompt, /判断/);
  assert.match(prompt, /答案/);
  assert.match(prompt, /解析/);
  assert.match(prompt, /生成测验题目之前，先用 source\.read 读取/, '有资料时先读取再出题');
  assert.match(prompt, /题目数量/);
});

test('项目上下文列出测验任务点的题目数量，便于模型决定补题还是新建测验', () => {
  const state = quizState();
  state.quizzes[0].questions = [
    { id: 'q1', type: 'single', prompt: '题目一', options: ['甲', '乙'], answer: [0], explanation: '解析' },
  ];
  const context = projectContext(state, 'p1');
  assert.match(context, /第一章测验/);
  assert.match(context, /tp-quiz/);
  assert.match(context, /共 1 道题/);
});

// --- 对话循环 -------------------------------------------------------------

const PROFILE = { kind: 'compatible', model: 'mock-model', endpoint: 'https://example.com/v1', name: '测试模型' };
const CONVERSATION_ID = 'conv-1';

function assistantReply(reply, operations) {
  return JSON.stringify({ reply, operations });
}

function scriptedTransport(replies) {
  const requests = [];
  const transport = async request => {
    requests.push(request);
    const index = Math.min(requests.length - 1, replies.length - 1);
    const reply = replies[index];
    const content = typeof reply === 'function' ? reply(requests.length, request) : reply;
    return { choices: [{ message: { content } }] };
  };
  return { requests, transport };
}

function loopFixture({ replies, state = baseState(), history } = {}) {
  const { requests, transport } = scriptedTransport(replies);
  const recorded = [];
  const executed = [];
  const executor = createProjectExecutor();
  const execute = async (target, op, options) => {
    executed.push(op);
    return executor(target, op, options);
  };
  const record = async message => {
    const existing = recorded.findIndex(item => item.id === message.id);
    if (existing === -1) recorded.push(message);
    else recorded[existing] = message;
    const index = state.messages.findIndex(item => item.id === message.id);
    if (index === -1) state.messages.push(message);
    else state.messages[index] = message;
  };
  const userMessage = {
    id: 'm-user', projectId: 'p1', conversationId: CONVERSATION_ID, role: 'user',
    text: '帮我按讲义整理目录', seq: 1, createdAt: 10, status: 'done', operations: [], results: [],
  };
  const thread = history || [userMessage];
  const options = {
    profile: PROFILE,
    transport,
    state,
    projectId: 'p1',
    conversationId: CONVERSATION_ID,
    history: thread,
    execute,
    record,
    now: () => 5000,
  };
  return { state, requests, recorded, executed, options, thread };
}

test('对话循环：按顺序执行操作、回填结果，直到模型不再返回操作', async () => {
  const fixture = loopFixture({
    replies: [
      assistantReply('先建两章', [
        { type: 'chapter.create', id: 'ch-a', title: '第一章 行列式' },
        { type: 'chapter.create', id: 'ch-b', title: '第二章 矩阵' },
      ]),
      assistantReply('再建任务点', [{
        type: 'taskPoint.create', chapterId: 'ch-a', title: '读讲义前两页',
        material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } },
      }]),
      assistantReply('目录建好了', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);

  assert.equal(result.status, 'done');
  assert.equal(fixture.requests.length, 3, '模型每一轮都要看到上一轮结果');
  assert.equal(fixture.recorded.length, 3);
  assert.ok(fixture.state.chapters.some(chapter => chapter.id === 'ch-a' && chapter.title === '第一章 行列式'));
  assert.ok(fixture.state.chapters.some(chapter => chapter.id === 'ch-b'));
  assert.deepEqual(
    fixture.state.taskPoints.filter(item => item.title === '读讲义前两页').map(item => item.chapterId),
    ['ch-a'],
  );
  assert.equal(fixture.recorded[0].status, 'done');
  assert.equal(fixture.recorded[0].operations.length, 2);
  assert.deepEqual(fixture.recorded[0].results.map(item => item.ok), [true, true]);
  assert.match(fixture.recorded[0].results[0].message, /创建章节成功/);
  assert.match(fixture.recorded[0].results[0].message, /ch-a/);
  assert.match(fixture.recorded.at(-1).text, /目录建好了/);

  // 第二轮请求：模型看到自己发起的操作和回填的执行结果。
  const second = fixture.requests[1].body.messages;
  assert.ok(second.some(message => message.role === 'assistant' && /chapter\.create/.test(message.content)));
  assert.ok(second.some(message => message.role === 'user' && /创建章节成功/.test(message.content)));
  // 第三轮请求的系统上下文已经包含新建的章节。
  assert.match(fixture.requests[2].body.messages[0].content, /目录建好了|第一章 行列式/);
  assert.equal(fixture.recorded[1].seq > fixture.recorded[0].seq, true, '同一毫秒内的消息按 seq 排序');
});

test('对话循环：先建牌组任务点再生成卡片，结果里显示牌组名称与卡片数量', async () => {
  const state = deckState();
  const fixture = loopFixture({
    state,
    replies: [
      assistantReply('先建一个词汇牌组。', [{
        type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-deck-new', taskType: 'deck', title: '第一章词汇',
      }]),
      assistantReply('生成三张卡片。', [{
        type: 'card.createMany',
        taskPointId: 'tp-deck-new',
        cards: [
          { front: '什么是行列式？', back: '一个数表', basis: '第 2 页' },
          { front: '行列式的性质？', back: '互换两行变号', basis: '章节标题：第一章 行列式' },
          { front: '什么是行列式？', back: '一个数表', basis: '第 2 页' },
        ],
      }]),
      assistantReply('卡片生成完成。', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);

  assert.equal(result.status, 'done');
  assert.equal(fixture.requests.length, 3);
  const deckTaskPoint = state.taskPoints.find(taskPoint => taskPoint.id === 'tp-deck-new');
  assert.equal(deckTaskPoint.type, 'deck');
  assert.ok(state.decks.some(deck => deck.taskPointId === 'tp-deck-new'));
  assert.deepEqual(
    state.cards.filter(card => card.deckId === deckTaskPoint.deckId).map(card => card.front),
    ['什么是行列式？', '行列式的性质？'],
    '重复的卡片只入库一次',
  );
  assert.equal(state.cards[1].basis, '第 2 页');

  assert.match(fixture.recorded[0].results[0].message, /牌组任务点「第一章词汇」/);
  assert.match(fixture.recorded[0].results[0].message, /任务点 id: tp-deck-new/);
  const cardResult = fixture.recorded[1].results[0];
  assert.equal(cardResult.ok, true);
  assert.match(cardResult.message, /第一章词汇/, '对话里显示牌组名称');
  assert.match(cardResult.message, /2 张卡片/, '对话里显示新增卡片数量');
  assert.match(cardResult.message, /跳过 1 张重复卡片/);
  // 模型在下一轮能看到生成结果；卡片的逆操作可以整批撤销。
  assert.match(fixture.requests[2].body.messages.at(-1).content, /第一章词汇/);
  assert.ok(fixture.recorded[1].undo.steps.some(step => step.put.decks));
  assert.ok(fixture.recorded[1].undo.steps.some(step => step.remove.cards));
});

test('对话循环：创建测验任务点并生成三种题型，结果里显示题目数量', async () => {
  const state = baseState();
  const single = {
    type: 'single',
    prompt: '行列式的定义是什么？',
    options: ['数表', '方程', '矩阵'],
    answer: [0],
    explanation: '行列式是按一定顺序排列的数表。',
  };
  const multiple = {
    type: 'multiple',
    prompt: '哪些是矩阵运算？',
    options: ['加法', '乘法', '取对数'],
    answer: [0, 1],
    explanation: '矩阵支持加法和乘法。',
  };
  const boolean = { type: 'boolean', prompt: '行列式可以按行展开。', answer: true, explanation: '拉普拉斯展开定理。' };
  const fixture = loopFixture({
    state,
    replies: [
      assistantReply('先建「第一章测验」。', [{
        type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-quiz-new', taskType: 'quiz', title: '第一章测验',
      }]),
      assistantReply('生成三道题。', [{
        type: 'quiz.createMany',
        taskPointId: 'tp-quiz-new',
        questions: [single, multiple, boolean, { ...single, explanation: '重复题干' }],
      }]),
      assistantReply('测验已经写入项目。', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);

  assert.equal(result.status, 'done');
  assert.equal(fixture.requests.length, 3);
  const taskPoint = state.taskPoints.find(item => item.id === 'tp-quiz-new');
  assert.equal(taskPoint.type, 'quiz');
  const quiz = state.quizzes.find(item => item.taskPointId === 'tp-quiz-new');
  assert.deepEqual(quiz.questions.map(item => item.type), ['single', 'multiple', 'boolean']);
  assert.equal(quiz.questions[0].prompt, '行列式的定义是什么？');

  assert.match(fixture.recorded[0].results[0].message, /测验任务点「第一章测验」/);
  assert.match(fixture.recorded[0].results[0].message, /任务点 id: tp-quiz-new/);
  const quizResult = fixture.recorded[1].results[0];
  assert.equal(quizResult.ok, true);
  assert.match(quizResult.message, /第一章测验/, '对话里显示测验名称');
  assert.match(quizResult.message, /新增 3 道题/, '对话里显示新增题目数量');
  assert.match(quizResult.message, /单选 1 道/);
  assert.match(quizResult.message, /多选 1 道/);
  assert.match(quizResult.message, /判断 1 道/);
  assert.match(quizResult.message, /跳过 1 道重复题目/);
  // 模型在下一轮能看到生成结果；整条测验记录的逆操作可以整批撤销。
  assert.match(fixture.requests[2].body.messages.at(-1).content, /新增 3 道题/);
  assert.ok(fixture.recorded[1].undo.steps.some(step => step.put.quizzes));
});

test('对话循环：同一批操作里可以先建牌组任务点再写入卡片', async () => {
  const state = baseState();
  const fixture = loopFixture({
    state,
    replies: [
      assistantReply('建牌组并写入卡片。', [
        { type: 'taskPoint.create', chapterId: 'ch2', id: 'tp-deck-same', taskType: 'deck', title: '同批牌组' },
        {
          type: 'card.createMany',
          taskPointId: 'tp-deck-same',
          cards: [{ front: '一', back: '二', basis: '章节标题：第一节 定义' }],
        },
      ]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  const taskPoint = state.taskPoints.find(item => item.id === 'tp-deck-same');
  assert.equal(taskPoint.type, 'deck');
  assert.deepEqual(state.cards.map(card => card.front), ['一']);
  assert.equal(state.cards[0].deckId, taskPoint.deckId);
  assert.deepEqual(fixture.recorded[0].results.map(item => item.ok), [true, true]);
});

test('对话循环：没有资料文本时按章节标题生成的卡片也必须写明依据', async () => {
  const state = baseState();
  const fixture = loopFixture({
    state,
    replies: [
      assistantReply('生成卡片', [
        { type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-deck-title', taskType: 'deck', title: '章节词汇' },
        {
          type: 'card.createMany',
          taskPointId: 'tp-deck-title',
          cards: [{ front: '行列式是什么？', back: '一个数表' }],
        },
      ]),
      assistantReply('补上依据', [
        { type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-deck-title', taskType: 'deck', title: '章节词汇' },
        {
          type: 'card.createMany',
          taskPointId: 'tp-deck-title',
          cards: [{ front: '行列式是什么？', back: '一个数表', basis: '章节标题：第一章 行列式' }],
        },
      ]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  assert.equal(fixture.executed.length, 2, '缺少依据的那一批不应写入任何操作');
  assert.equal(state.cards.length, 1);
  assert.equal(state.cards[0].basis, '章节标题：第一章 行列式');
  assert.match(fixture.requests[1].body.messages.at(-1).content, /依据/);
});

test('对话循环：非法 JSON 先要求修复一次，修复成功就不报错', async () => {
  const fixture = loopFixture({
    replies: [
      '抱歉，我直接说了结论，没有按格式返回。',
      assistantReply('好的，现在按格式返回', [{ type: 'chapter.create', title: '第一章' }]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);

  assert.equal(result.status, 'done');
  assert.equal(fixture.requests.length, 3, '应先要求模型修复一次，执行后再让模型收尾');
  assert.equal(fixture.recorded.length, 2);
  assert.equal(fixture.recorded[0].error, null);
  assert.equal(fixture.state.chapters.filter(chapter => chapter.title === '第一章').length, 1);
  const repair = fixture.requests[1].body.messages.at(-1);
  assert.equal(repair.role, 'user');
  assert.match(repair.content, /JSON/);
});

test('对话循环：修复后仍非法时显示可读错误且不写入项目', async () => {
  const fixture = loopFixture({ replies: ['这不是 JSON，只是普通文字。'] });
  const before = JSON.stringify(fixture.state.chapters);
  const result = await runAssistantTurn(fixture.options);

  assert.equal(result.status, 'failed');
  assert.equal(fixture.requests.length, 1 + MAX_REPAIR_ATTEMPTS);
  assert.equal(fixture.executed.length, 0, '解析失败不应执行任何操作');
  assert.equal(JSON.stringify(fixture.state.chapters), before);
  assert.equal(fixture.recorded.length, 1);
  assert.match(fixture.recorded[0].error, /JSON/);
  assert.equal(fixture.recorded[0].status, 'failed');
  assert.equal(result.message.id, fixture.recorded[0].id);
});

test('对话循环：未知操作在修复后改对才执行，始终未知则报可读错误', async () => {
  const recovered = loopFixture({
    replies: [
      assistantReply('删除项目', [{ type: 'project.delete', projectId: 'p1' }]),
      assistantReply('改为建章节', [{ type: 'chapter.create', title: '合法章节' }]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(recovered.options);
  assert.equal(result.status, 'done');
  assert.ok(recovered.state.chapters.some(chapter => chapter.title === '合法章节'));
  assert.ok(recovered.state.projects.some(project => project.id === 'p1'), '项目没有被删除');
  assert.equal(recovered.recorded.length, 2);

  const blocked = loopFixture({ replies: [assistantReply('未知操作', [{ type: 'project.delete', projectId: 'p1' }])] });
  const failed = await runAssistantTurn(blocked.options);
  assert.equal(failed.status, 'failed');
  assert.equal(blocked.executed.length, 0);
  assert.match(blocked.recorded[0].error, /不支持的项目操作/);
});

test('对话循环：参数错误在写入前被拒绝并回填', async () => {
  const fixture = loopFixture({
    replies: [
      assistantReply('建任务点', [{
        type: 'taskPoint.create', chapterId: 'ch1', title: '读太多', material: {
          sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 99 },
        },
      }]),
      assistantReply('修正为两页', [{
        type: 'taskPoint.create', chapterId: 'ch1', title: '读两页', material: {
          sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 },
        },
      }]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  assert.equal(fixture.requests.length, 3);
  assert.equal(fixture.executed.length, 1, '第一次参数错误不应执行');
  assert.ok(fixture.state.taskPoints.some(item => item.title === '读两页'));
  assert.ok(!fixture.state.taskPoints.some(item => item.title === '读太多'));
  const repair = fixture.requests[1].body.messages.at(-1);
  assert.match(repair.content, /页数/);
});

test('对话循环：按资料生成目录时，未选中的资料不能用于任务点', async () => {
  const state = baseState();
  state.sources.push({
    id: 'pdf3', projectId: 'p1', kind: 'pdf', title: '另一份讲义', filename: 'c.pdf',
    size: 10, pageCount: 20, created: 1, updatedAt: 1,
  });
  const fixture = loopFixture({
    state,
    replies: [
      assistantReply('先建一个未选中资料的任务点', [{
        type: 'taskPoint.create', chapterId: 'ch1', title: '未选中资料任务', material: {
          sourceId: 'pdf3', locator: { kind: 'pages', start: 1, end: 2 },
        },
      }]),
      assistantReply('改成选中的资料', [{
        type: 'taskPoint.create', chapterId: 'ch1', title: '选中资料任务', material: {
          sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 },
        },
      }]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn({ ...fixture.options, sourceIds: ['pdf1'] });
  assert.equal(result.status, 'done');
  assert.equal(fixture.requests.length, 3);
  assert.ok(!state.taskPoints.some(item => item.title === '未选中资料任务'));
  assert.ok(state.taskPoints.some(item => item.title === '选中资料任务'));
  assert.match(fixture.requests[1].body.messages.at(-1).content, /选中的资料/);
});

test('对话循环：待确认消息保留本次请求的资料范围', async () => {
  const fixture = loopFixture({
    replies: [assistantReply('先建章再删除', [
      { type: 'chapter.create', id: 'scoped-ch', title: '先建的章节' },
      { type: 'chapter.delete', chapterId: 'ch2' },
    ])],
  });
  const first = await runAssistantTurn({ ...fixture.options, sourceIds: ['pdf1'] });
  assert.equal(first.status, 'pending');
  assert.deepEqual(fixture.recorded[0].sourceIds, ['pdf1']);
});

test('对话循环：执行期失败作为结果回填，模型可以继续修正', async () => {
  const fixture = loopFixture({
    replies: [
      assistantReply('重复创建', [{ type: 'chapter.create', id: 'ch1', title: '重复的章节' }]),
      assistantReply('不再重复', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  assert.equal(result.messages.length, 2);
  assert.equal(fixture.recorded[0].results[0].ok, false);
  assert.match(fixture.recorded[0].results[0].message, /章节标识已存在/);
  assert.equal(fixture.state.chapters.filter(chapter => chapter.id === 'ch1').length, 1);
  assert.match(fixture.requests[1].body.messages.at(-1).content, /章节标识已存在/);
});

test('对话循环：超过每轮操作上限时要求模型分批，且不写入', async () => {
  const many = Array.from({ length: MAX_OPERATIONS_PER_ROUND + 1 }, (_, index) => ({
    type: 'chapter.create', title: '章节 ' + (index + 1),
  }));
  const fixture = loopFixture({ replies: [assistantReply('一次全建', many)] });
  const result = await runAssistantTurn(fixture.options);

  assert.equal(result.status, 'failed');
  assert.equal(fixture.executed.length, 0);
  assert.equal(fixture.requests.length, 1 + MAX_BATCH_ATTEMPTS);
  assert.match(fixture.recorded[0].error, /分批/);
  assert.match(fixture.recorded[0].error, new RegExp(String(MAX_OPERATIONS_PER_ROUND)));
  for (const request of fixture.requests.slice(1)) {
    assert.match(request.body.messages.at(-1).content, /分批/);
  }
});

test('对话循环：分批请求不占用格式修复次数', async () => {
  const many = Array.from({ length: MAX_OPERATIONS_PER_ROUND + 1 }, (_, index) => ({
    type: 'chapter.create', title: '章节 ' + (index + 1),
  }));
  const fixture = loopFixture({
    replies: [
      '先给一段不是 JSON 的回复',
      assistantReply('一次全建', many),
      assistantReply('第一批', [{ type: 'chapter.create', title: '第一批章节' }]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);

  assert.equal(result.status, 'done', '格式修复后再遇到超量操作仍应要求分批');
  assert.equal(fixture.requests.length, 4);
  assert.match(fixture.requests[1].body.messages.at(-1).content, /JSON/);
  assert.match(fixture.requests[2].body.messages.at(-1).content, /分批/);
  assert.ok(fixture.state.chapters.some(chapter => chapter.title === '第一批章节'));
  assert.equal(fixture.state.chapters.filter(chapter => /^章节 \d/.test(chapter.title)).length, 0);
});

test('对话循环：危险操作先出确认卡，确认后才执行并继续', async () => {
  const fixture = loopFixture({
    replies: [
      assistantReply('要删除「第一节 定义」', [{ type: 'chapter.delete', chapterId: 'ch2' }]),
      assistantReply('已删除', []),
    ],
  });
  const first = await runAssistantTurn(fixture.options);
  assert.equal(first.status, 'pending');
  assert.equal(fixture.executed.length, 0, '确认前不应执行');
  assert.ok(fixture.state.chapters.some(chapter => chapter.id === 'ch2'));
  const pending = fixture.recorded[0];
  assert.equal(pending.status, 'pending');
  assert.equal(pending.operations.length, 1);

  const resumed = await resumeAssistantTurn({ ...fixture.options, message: pending });
  assert.equal(resumed.status, 'done');
  assert.ok(!fixture.state.chapters.some(chapter => chapter.id === 'ch2'), '确认后应执行删除');
  assert.equal(fixture.recorded[0].status, 'done');
  assert.equal(fixture.recorded[0].results[0].ok, true);
  assert.equal(fixture.recorded.length, 2);
  assert.equal(fixture.requests.length, 2);
  assert.match(fixture.requests[1].body.messages.at(-1).content, /删除章节成功/);
});

test('对话循环：取消确认卡不执行任何操作', async () => {
  const fixture = loopFixture({
    replies: [assistantReply('要删除', [{ type: 'chapter.delete', chapterId: 'ch2' }])],
  });
  const first = await runAssistantTurn(fixture.options);
  assert.equal(first.status, 'pending');

  const cancelled = await cancelPendingTurn({ message: fixture.recorded[0], record: fixture.options.record });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.results[0].skipped, true);
  assert.equal(fixture.executed.length, 0);
  assert.ok(fixture.state.chapters.some(chapter => chapter.id === 'ch2'));
  assert.equal(fixture.requests.length, 1, '取消后不再调用模型');
});

test('对话循环：危险操作前的安全操作直接执行，确认卡只暂停其余操作', async () => {
  const fixture = loopFixture({
    replies: [
      assistantReply('先改名再删除', [
        { type: 'chapter.update', chapterId: 'ch2', title: '第一节 定义（改）' },
        { type: 'chapter.delete', chapterId: 'ch2' },
      ]),
      assistantReply('完成', []),
    ],
  });
  const first = await runAssistantTurn(fixture.options);
  assert.equal(first.status, 'pending');
  assert.equal(fixture.executed.length, 1, '危险操作之前的安全操作应直接执行');
  assert.ok(fixture.state.chapters.some(chapter => chapter.title === '第一节 定义（改）'));
  assert.ok(fixture.state.chapters.some(chapter => chapter.id === 'ch2'), '删除仍待确认');
  const pending = fixture.recorded[0];
  assert.equal(pending.status, 'pending');
  assert.equal(pending.pendingFrom, 1);
  assert.equal(pending.results.length, 1);
  assert.equal(pending.results[0].ok, true);

  const resumed = await resumeAssistantTurn({ ...fixture.options, message: pending });
  assert.equal(resumed.status, 'done');
  assert.ok(!fixture.state.chapters.some(chapter => chapter.id === 'ch2'));
  assert.deepEqual(fixture.recorded[0].results.map(result => result.ok), [true, true]);
  assert.deepEqual(fixture.recorded[0].results.map(result => result.index), [0, 1]);
});

test('对话循环：取消确认卡保留已执行的安全操作', async () => {
  const fixture = loopFixture({
    replies: [assistantReply('先改名再删除', [
      { type: 'chapter.update', chapterId: 'ch2', title: '第一节 定义（改）' },
      { type: 'chapter.delete', chapterId: 'ch2' },
    ])],
  });
  const first = await runAssistantTurn(fixture.options);
  assert.equal(first.status, 'pending');
  const cancelled = await cancelPendingTurn({ message: fixture.recorded[0], record: fixture.options.record });
  assert.equal(cancelled.status, 'cancelled');
  assert.deepEqual(cancelled.results.map(result => result.skipped === true), [false, true]);
  assert.equal(fixture.executed.length, 1, '取消只取消危险操作及其后的操作');
  assert.ok(fixture.state.chapters.some(chapter => chapter.title === '第一节 定义（改）'));
  assert.ok(fixture.state.chapters.some(chapter => chapter.id === 'ch2'));
});

test('对话循环：安全操作直接执行，不弹确认', async () => {
  const fixture = loopFixture({
    replies: [
      assistantReply('改个名', [{ type: 'chapter.update', chapterId: 'ch2', title: '第一节 定义（改）' }]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  assert.equal(fixture.recorded[0].results[0].ok, true);
  assert.ok(fixture.state.chapters.some(chapter => chapter.title === '第一节 定义（改）'));
});

test('对话循环：逐次确认模式下生成牌组和卡片是新增，直接执行不出确认卡', async () => {
  const state = baseState();
  const fixture = loopFixture({
    state,
    replies: [
      assistantReply('建牌组并生成卡片', [
        { type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-deck-confirm', taskType: 'deck', title: '确认模式牌组' },
        {
          type: 'card.createMany',
          taskPointId: 'tp-deck-confirm',
          cards: [{ front: '一', back: '二', basis: '章节标题：第一章 行列式' }],
        },
      ]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done', '新增操作不需要确认');
  assert.equal(fixture.recorded[0].status, 'done');
  assert.deepEqual(fixture.recorded[0].results.map(item => item.ok), [true, true]);
  assert.equal(state.cards.length, 1);
  assert.equal(state.decks.length, 1);
});

test('对话循环：自动审核拒绝时不写入 AI 生成的卡片', async () => {
  const fixture = loopFixture({
    state: withPermission('review'),
    replies: [
      assistantReply('生成卡片', [{
        type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-deck-review', taskType: 'deck', title: '审核牌组',
      }, {
        type: 'card.createMany',
        taskPointId: 'tp-deck-review',
        cards: [{ front: '一', back: '二', basis: '章节标题：第一章 行列式' }],
      }]),
      reviewReply(false, '用户没有要求生成卡片'),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'rejected');
  assert.equal(fixture.executed.length, 0, '审核拒绝时不能写入牌组或卡片');
  assert.equal(fixture.state.decks.length, 0);
  assert.equal(fixture.state.cards.length, 0);
  assert.deepEqual(fixture.recorded[0].results.map(item => item.code), ['REVIEW_REJECTED', 'REVIEW_REJECTED']);
});

test('对话循环：完全信任模式下 AI 直接生成牌组和卡片', async () => {
  const fixture = loopFixture({
    state: withPermission('trust'),
    replies: [
      assistantReply('生成卡片', [{
        type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-deck-trust', taskType: 'deck', title: '信任牌组',
      }, {
        type: 'card.createMany',
        taskPointId: 'tp-deck-trust',
        cards: [{ front: '一', back: '二', basis: '章节标题：第一章 行列式' }],
      }]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  assert.equal(fixture.state.cards.length, 1);
  assert.equal(fixture.recorded[0].review, null);
});

test('对话循环：逐次确认模式下生成测验题目直接执行，不出确认卡', async () => {
  const state = baseState();
  const fixture = loopFixture({
    state,
    replies: [
      assistantReply('建测验并生成题目', [
        { type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-quiz-confirm', taskType: 'quiz', title: '确认模式测验' },
        {
          type: 'quiz.createMany',
          taskPointId: 'tp-quiz-confirm',
          questions: [{ type: 'boolean', prompt: '行列式可以按行展开。', answer: true, explanation: '拉普拉斯展开定理。' }],
        },
      ]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done', '新增测验和题目不需要确认');
  assert.equal(fixture.recorded[0].status, 'done');
  assert.deepEqual(fixture.recorded[0].results.map(item => item.ok), [true, true]);
  const quiz = state.quizzes.find(item => item.taskPointId === 'tp-quiz-confirm');
  assert.equal(quiz.questions.length, 1);
});

test('对话循环：自动审核拒绝时不写入 AI 生成的测验题目', async () => {
  const fixture = loopFixture({
    state: withPermission('review'),
    replies: [
      assistantReply('生成测验', [{
        type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-quiz-review', taskType: 'quiz', title: '审核测验',
      }, {
        type: 'quiz.createMany',
        taskPointId: 'tp-quiz-review',
        questions: [{ type: 'boolean', prompt: '行列式可以按行展开。', answer: true, explanation: '拉普拉斯展开定理。' }],
      }]),
      reviewReply(false, '用户没有要求生成测验'),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'rejected');
  assert.equal(fixture.executed.length, 0, '审核拒绝时不能写入测验任务点或题目');
  assert.equal(fixture.state.quizzes.length, 0);
  assert.equal(fixture.state.taskPoints.some(item => item.id === 'tp-quiz-review'), false);
  assert.deepEqual(fixture.recorded[0].results.map(item => item.code), ['REVIEW_REJECTED', 'REVIEW_REJECTED']);
});

test('对话循环：完全信任模式下 AI 直接生成测验题目', async () => {
  const fixture = loopFixture({
    state: withPermission('trust'),
    replies: [
      assistantReply('生成测验', [{
        type: 'taskPoint.create', chapterId: 'ch1', id: 'tp-quiz-trust', taskType: 'quiz', title: '信任测验',
      }, {
        type: 'quiz.createMany',
        taskPointId: 'tp-quiz-trust',
        questions: [{ type: 'boolean', prompt: '行列式可以按行展开。', answer: true, explanation: '拉普拉斯展开定理。' }],
      }]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  const quiz = fixture.state.quizzes.find(item => item.taskPointId === 'tp-quiz-trust');
  assert.equal(quiz.questions.length, 1);
  assert.equal(fixture.recorded[0].review, null);
});

test('对话循环：不同项目之间不共享上下文，也不能跨项目写入', async () => {
  const fixture = loopFixture({
    replies: [
      assistantReply('跨项目删除', [{ type: 'chapter.delete', chapterId: 'other' }]),
      assistantReply('还是跨项目', [{ type: 'chapter.delete', chapterId: 'other' }]),
    ],
  });
  const result = await runAssistantTurn(fixture.options);

  assert.equal(result.status, 'failed');
  assert.match(fixture.recorded[0].error, /当前项目/);
  assert.equal(fixture.executed.length, 0);
  assert.ok(fixture.state.chapters.some(chapter => chapter.projectId === 'p2' && chapter.id === 'other'));
  const system = fixture.requests[0].body.messages[0].content;
  assert.doesNotMatch(system, /别的章节/);
  assert.doesNotMatch(system, /别的讲义/);
});

test('对话循环：轮次上限避免模型无限返回操作', async () => {
  const fixture = loopFixture({
    replies: [index => assistantReply('继续', [{
      type: 'chapter.create', id: 'round-' + index, title: '第 ' + index + ' 轮',
    }])],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'limit');
  assert.equal(fixture.requests.length, MAX_ASSISTANT_ROUNDS);
  assert.equal(fixture.recorded.length, MAX_ASSISTANT_ROUNDS);
});

// --- 资料读取 ---------------------------------------------------------------

test('校验操作：source.read 校验资料归属与范围，并接受 offset', () => {
  const [read] = validate([{
    type: 'source.read', sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 },
  }]);
  assert.deepEqual(read, {
    type: 'source.read',
    projectId: 'p1',
    sourceId: 'pdf1',
    locator: { kind: 'pages', start: 1, end: 2 },
    offset: 0,
  });

  const [continued] = validate([{
    type: 'source.read', sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 }, offset: 1200,
  }]);
  assert.equal(continued.offset, 1200);

  const rejects = [
    [[{ type: 'source.read', sourceId: 'pdf2', locator: { kind: 'pages', start: 1, end: 2 } }], /资料/],
    [[{ type: 'source.read', sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 99 } }], /页数/],
    [[{ type: 'source.read', sourceId: 'pdf1' }], /缺少字段/],
    [[{ type: 'source.read', sourceId: 'pdf1', locator: { kind: 'chapter', chapter: '第一章' } }], /页码/],
    [[{ type: 'source.read', sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 }, offset: -5 }], /offset|偏移/],
  ];
  for (const [operations, pattern] of rejects) {
    assert.throws(() => validate(operations), error => {
      assert.equal(error.name, 'AssistantReplyError');
      assert.match(error.message, pattern);
      return true;
    }, JSON.stringify(operations));
  }
});

test('对话循环：source.read 读取资料并把文字回填给模型，不经过写入执行器', async () => {
  const reads = [];
  const fixture = loopFixture({
    replies: [
      assistantReply('先读讲义前两页', [{
        type: 'source.read', sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 },
      }]),
      assistantReply('第 1 页讲了行列式的定义。', []),
    ],
  });
  const result = await runAssistantTurn({
    ...fixture.options,
    read: async op => {
      reads.push(op);
      return {
        ok: true, text: '[第 1 页]\n行列式定义', label: '第 1–2 页',
        chars: 12, totalChars: 12, truncated: false, nextOffset: null,
      };
    },
  });

  assert.equal(result.status, 'done');
  assert.equal(reads.length, 1);
  assert.equal(reads[0].sourceId, 'pdf1');
  assert.equal(fixture.executed.length, 0, '读取不是写入，不经过项目操作执行器');

  const [record] = fixture.recorded;
  assert.equal(record.results[0].ok, true);
  assert.match(record.results[0].message, /已读取「讲义」/);
  assert.match(record.results[0].message, /第 1–2 页/);
  assert.equal(record.results[0].text, '[第 1 页]\n行列式定义');

  const feedback = fixture.requests[1].body.messages.find(message =>
    message.role === 'user' && /读取资料成功/.test(message.content));
  assert.ok(feedback, '模型应在下一轮看到读取结果');
  assert.match(feedback.content, /行列式定义/);
});

test('对话循环：读取失败的资料不能在同一批或后续轮次创建任务点', async () => {
  const state = baseState();
  state.sources.push({
    id: 'pdf3', projectId: 'p1', kind: 'pdf', title: '扫描讲义', filename: 'scan.pdf',
    size: 10, pageCount: 20, created: 1, updatedAt: 1,
  });
  const fixture = loopFixture({
    state,
    replies: [
      assistantReply('先读扫描版再建任务点', [
        { type: 'source.read', sourceId: 'pdf3', locator: { kind: 'pages', start: 1, end: 1 } },
        {
          type: 'taskPoint.create', chapterId: 'ch1', title: '扫描版任务', material: {
            sourceId: 'pdf3', locator: { kind: 'pages', start: 1, end: 1 },
          },
        },
      ]),
      assistantReply('再试一次扫描版', [{
        type: 'taskPoint.create', chapterId: 'ch1', title: '再试扫描版', material: {
          sourceId: 'pdf3', locator: { kind: 'pages', start: 1, end: 1 },
        },
      }]),
      assistantReply('换成有文字的资料', [{
        type: 'taskPoint.create', chapterId: 'ch1', title: '可读资料任务', material: {
          sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 },
        },
      }]),
      assistantReply('完成', []),
    ],
  });
  const read = async op => (op.sourceId === 'pdf3'
    ? { ok: false, code: 'NO_TEXT_LAYER', error: '「扫描讲义」没有文字层，不做 OCR。' }
    : {
      ok: true, text: '讲义正文', label: '第 1–2 页', chars: 4, totalChars: 4,
      truncated: false, nextOffset: null,
    });
  const result = await runAssistantTurn({ ...fixture.options, read });

  assert.equal(result.status, 'done');
  assert.ok(!state.taskPoints.some(item => item.title === '扫描版任务'));
  assert.ok(!state.taskPoints.some(item => item.title === '再试扫描版'));
  assert.ok(state.taskPoints.some(item => item.title === '可读资料任务'));
  assert.equal(fixture.recorded[0].results[1].code, 'UNREADABLE_SOURCE');
  assert.match(fixture.recorded[0].results[1].message, /已跳过/);
  assert.match(fixture.requests[2].body.messages.at(-1).content, /没有可读文本/,
    '后续轮次应在写入前拒绝为无文字资料创建任务点');
});

test('对话循环：读取失败或没有读取能力时作为结果回填，不阻塞同批写入', async () => {
  const fixture = loopFixture({
    replies: [
      assistantReply('读扫描件再建章', [
        { type: 'source.read', sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 } },
        { type: 'chapter.create', id: 'ch-scan', title: '继续建章' },
      ]),
      assistantReply('这份 PDF 没有文字层，请先识别文字。', []),
    ],
  });
  const result = await runAssistantTurn({
    ...fixture.options,
    read: async () => ({
      ok: false, code: 'NO_TEXT_LAYER', error: '「讲义」没有文字层，不做 OCR。',
    }),
  });
  assert.equal(result.status, 'done');
  assert.equal(fixture.recorded[0].results[0].ok, false);
  assert.match(fixture.recorded[0].results[0].message, /没有文字层/);
  assert.equal(fixture.recorded[0].results[1].ok, true, '读取失败不应阻止同一批里的写入');
  assert.ok(fixture.state.chapters.some(chapter => chapter.id === 'ch-scan'));
  assert.match(fixture.requests[1].body.messages.at(-1).content, /没有文字层/);

  const noReader = loopFixture({
    replies: [
      assistantReply('读资料', [{
        type: 'source.read', sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 },
      }]),
      assistantReply('换个方式。', []),
    ],
  });
  const fallback = await runAssistantTurn(noReader.options);
  assert.equal(fallback.status, 'done');
  assert.equal(noReader.recorded[0].results[0].ok, false);
  assert.match(noReader.recorded[0].results[0].message, /无法读取/);
});

test('对话循环：同一轮读取的文字总量有上限，超出的读取被拒绝', async () => {
  const operations = Array.from({ length: 5 }, () => ({
    type: 'source.read', sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 1 },
  }));
  const fixture = loopFixture({
    replies: [assistantReply('连续读取', operations), assistantReply('先总结已读内容。', [])],
  });
  const chunk = 'x'.repeat(MAX_READ_CHARS_PER_TURN / 4);
  const result = await runAssistantTurn({
    ...fixture.options,
    read: async () => ({
      ok: true, text: chunk, label: '第 1 页', chars: chunk.length,
      totalChars: chunk.length, truncated: false, nextOffset: null,
    }),
  });
  assert.equal(result.status, 'done');
  const results = fixture.recorded[0].results;
  assert.deepEqual(results.slice(0, 4).map(item => item.ok), [true, true, true, true]);
  assert.equal(results[4].ok, false);
  assert.match(results[4].message, /本轮|上限/);
});

test('对话循环：读取和写入按模型给出的顺序执行，结果索引连续', async () => {
  const order = [];
  const fixture = loopFixture({
    replies: [
      assistantReply('先读第 2 页再建任务点', [
        { type: 'source.read', sourceId: 'pdf1', locator: { kind: 'pages', start: 2, end: 2 } },
        {
          type: 'chapter.create', id: 'ch-read', title: '按第 2 页建章',
        },
      ]),
      assistantReply('完成', []),
    ],
  });
  const read = async () => {
    order.push('read');
    return { ok: true, text: '[第 2 页]\n行列式展开', label: '第 2 页', chars: 8, totalChars: 8 };
  };
  const execute = async (state, op, options) => {
    order.push('write:' + op.type);
    return fixture.options.execute(state, op, options);
  };
  const result = await runAssistantTurn({ ...fixture.options, read, execute });
  assert.equal(result.status, 'done');
  assert.deepEqual(order, ['read', 'write:chapter.create']);
  assert.deepEqual(fixture.recorded[0].results.map(item => item.index), [0, 1]);
  assert.deepEqual(fixture.recorded[0].results.map(item => item.ok), [true, true]);
});

// --- 权限模式与撤销 -------------------------------------------------------

const withPermission = mode => {
  const state = baseState();
  state.projects = state.projects.map(project =>
    (project.id === 'p1' ? { ...project, permissionMode: mode } : project));
  return state;
};

const reviewReply = (approved, reason) => JSON.stringify({ approved, reason });

test('自动审核结果解析：只接受布尔 approved，无法解析时按拒绝处理', () => {
  assert.deepEqual(parseReviewReply('{"approved":true,"reason":"安全"}'),
    { approved: true, reason: '安全', invalid: false });
  assert.deepEqual(parseReviewReply('说明文字\n```json\n{"approved":false,"reason":"危险"}\n```'),
    { approved: false, reason: '危险', invalid: false });
  assert.deepEqual(parseReviewReply('{"approved":true}'),
    { approved: true, reason: '', invalid: false }, '通过但没有理由时不编造理由');

  const unreadable = parseReviewReply('我觉得可以直接执行');
  assert.equal(unreadable.approved, false, '审核结果不可读时按拒绝处理');
  assert.equal(unreadable.invalid, true);
  assert.match(unreadable.reason, /没有返回可读结果/);
  assert.equal(parseReviewReply('{"approved":"yes"}').approved, false, 'approved 必须是布尔值');
  assert.equal(parseReviewReply('').approved, false);
});

test('对话循环：完全信任模式直接执行危险操作，不出确认卡也不审核', async () => {
  const fixture = loopFixture({
    state: withPermission('trust'),
    replies: [
      assistantReply('删除第二节', [{ type: 'chapter.delete', chapterId: 'ch2' }]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  assert.equal(fixture.executed.length, 1);
  assert.equal(fixture.state.chapters.some(chapter => chapter.id === 'ch2'), false);
  assert.equal(fixture.recorded[0].status, 'done');
  assert.equal(fixture.recorded[0].review, null, '完全信任模式不做额外审核');
  assert.equal(fixture.requests.length, 2);
});

test('对话循环：自动审核用一次独立模型调用审核操作计划，通过后执行', async () => {
  const fixture = loopFixture({
    state: withPermission('review'),
    replies: [
      assistantReply('删除第二节', [{ type: 'chapter.delete', chapterId: 'ch2' }]),
      reviewReply(true, '用户明确要求删除这一节'),
      assistantReply('已删除', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  assert.equal(fixture.requests.length, 3);

  const reviewRequest = fixture.requests[1];
  assert.match(reviewRequest.body.messages[0].content, /审核/);
  assert.match(reviewRequest.body.messages[0].content, /JSON/);
  assert.match(reviewRequest.body.messages[1].content, /chapter\.delete/, '审核请求包含待审核的操作');
  assert.match(reviewRequest.body.messages[1].content, /帮我按讲义整理目录/, '审核请求包含用户请求');

  assert.equal(fixture.executed.length, 1, '审核通过后执行');
  assert.equal(fixture.state.chapters.some(chapter => chapter.id === 'ch2'), false);
  assert.deepEqual(fixture.recorded[0].review, { approved: true, reason: '用户明确要求删除这一节' });
  assert.equal(fixture.recorded[0].status, 'done');
});

test('对话循环：自动审核拒绝时不执行操作，并把原因显示给用户', async () => {
  const fixture = loopFixture({
    state: withPermission('review'),
    replies: [
      assistantReply('删除第二节', [{ type: 'chapter.delete', chapterId: 'ch2' }]),
      reviewReply(false, '用户没有要求删除章节'),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'rejected');
  assert.equal(fixture.executed.length, 0, '审核拒绝时不能写入');
  assert.ok(fixture.state.chapters.some(chapter => chapter.id === 'ch2'));
  assert.equal(fixture.requests.length, 2, '拒绝后不再调用模型继续');
  const message = fixture.recorded[0];
  assert.equal(message.status, 'rejected');
  assert.deepEqual(message.review, { approved: false, reason: '用户没有要求删除章节' });
  assert.deepEqual(message.results.map(item => ({
    ok: item.ok, skipped: item.skipped, code: item.code,
  })), [{ ok: false, skipped: true, code: 'REVIEW_REJECTED' }]);
  assert.match(message.results[0].message, /用户没有要求删除章节/);
});

test('对话循环：自动审核返回不可读结果时按拒绝处理，不写入也不继续', async () => {
  const fixture = loopFixture({
    state: withPermission('review'),
    replies: [
      assistantReply('删除第二节', [{ type: 'chapter.delete', chapterId: 'ch2' }]),
      '可以直接执行，没问题。',
      assistantReply('继续', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'rejected');
  assert.equal(fixture.executed.length, 0);
  assert.equal(fixture.requests.length, 2);
  assert.match(fixture.recorded[0].review.reason, /没有返回可读结果/);
});

test('对话循环：自动审核也覆盖纯读取批次', async () => {
  const fixture = loopFixture({
    state: withPermission('review'),
    replies: [
      assistantReply('读一页', [{
        type: 'source.read', sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 1 },
      }]),
      reviewReply(true, '读取范围与请求一致'),
      assistantReply('读完了', []),
    ],
  });
  const result = await runAssistantTurn({
    ...fixture.options,
    read: async () => ({ ok: true, text: 'A test', label: '第 1 页', chars: 6, totalChars: 6 }),
  });
  assert.equal(result.status, 'done');
  assert.equal(fixture.requests.length, 3, '读取批次也要经过一次独立审核');
  assert.match(fixture.requests[1].body.messages[1].content, /source\.read/);
  assert.deepEqual(fixture.recorded[0].review, { approved: true, reason: '读取范围与请求一致' });
});

test('对话循环：模型历史标明已撤销的批次，避免下一轮以为改动仍生效', () => {
  const messages = buildChatMessages([
    { role: 'user', text: '把第一章拆成两节', seq: 1, createdAt: 1 },
    {
      role: 'assistant', text: '已拆成两节', seq: 2, createdAt: 2,
      operations: [{ type: 'chapter.create', id: 'ch-split', title: '第一节' }],
      results: [{ ok: true, message: '创建章节成功：章节「第一节」' }],
      undo: { steps: [{ remove: { chapters: ['ch-split'] } }] },
      undone: true,
    },
  ]);
  const assistant = messages.find(message => message.role === 'assistant');
  assert.match(assistant.content, /chapter\.create/, '撤销前的操作仍作为历史回放');
  assert.match(assistant.content, /已被用户撤销/, '回放时标明这次操作已撤销');
});

test('对话循环：成功的批次记录逆变更，可通过项目操作层一步撤销', async () => {
  const fixture = loopFixture({
    replies: [
      assistantReply('建章并改名', [
        { type: 'chapter.create', id: 'ch-undo', title: '可撤销章节' },
        { type: 'chapter.update', chapterId: 'ch1', title: '第一章 行列式（改）' },
      ]),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  const message = fixture.recorded[0];
  assert.equal(message.undo.steps.length, 2, '每个成功写入都记录一个逆操作步骤');
  assert.deepEqual(message.undo.steps[0].remove.chapters, ['ch-undo']);
  assert.deepEqual(message.undo.steps[1].put.chapters.map(chapter => chapter.title), ['第一章 行列式']);

  const messageId = lastUndoableMessage(fixture.state, 'p1')?.id;
  assert.equal(messageId, message.id, '最近一次成功批次就是可撤销的消息');

  const undoExecutor = createProjectExecutor();
  await undoExecutor(fixture.state, {
    type: 'project.undo', projectId: 'p1', steps: message.undo.steps,
  }, { now: 9000 });
  assert.equal(fixture.state.chapters.some(chapter => chapter.id === 'ch-undo'), false);
  assert.equal(fixture.state.chapters.find(chapter => chapter.id === 'ch1').title, '第一章 行列式');
  assert.ok(!message.undone, '撤销本身不改写消息对象，由界面标记');
});

test('对话循环：确认卡暂停后，整批操作可以一次性撤销', async () => {
  const fixture = loopFixture({
    replies: [
      assistantReply('先改名再删除', [
        { type: 'chapter.update', chapterId: 'ch2', title: '第一节 定义（改）' },
        { type: 'chapter.delete', chapterId: 'ch2' },
      ]),
      assistantReply('完成', []),
    ],
  });
  const first = await runAssistantTurn(fixture.options);
  assert.equal(first.status, 'pending');
  const pending = fixture.recorded[0];
  assert.equal(pending.undo.steps.length, 1, '确认前已执行的安全操作也要记录逆变更');
  assert.deepEqual(pending.undo.steps[0].put.chapters.map(chapter => chapter.title), ['第一节 定义']);

  const resumed = await resumeAssistantTurn({ ...fixture.options, message: pending });
  assert.equal(resumed.status, 'done');
  const updated = fixture.recorded[0];
  assert.equal(updated.undo.steps.length, 2, '确认后整批操作的逆变更合并到同一条消息');
  assert.ok(!fixture.state.chapters.some(chapter => chapter.id === 'ch2'));

  const undoExecutor = createProjectExecutor();
  await undoExecutor(fixture.state, {
    type: 'project.undo', projectId: 'p1', steps: updated.undo.steps,
  }, { now: 9000 });
  assert.equal(fixture.state.chapters.find(chapter => chapter.id === 'ch2').title, '第一节 定义',
    '撤销整批操作后章节标题和存在状态都回到批次之前');
});

test('对话循环：只有读取或没有成功写入的批次不产生撤销记录', async () => {
  const fixture = loopFixture({
    replies: [
      assistantReply('重复创建', [{ type: 'chapter.create', id: 'ch1', title: '重复的章节' }]),
      assistantReply('不再重复', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  assert.equal(fixture.recorded[0].results[0].ok, false);
  assert.equal(fixture.recorded[0].undo, null, '失败的操作没有可撤销的写入');
});

test('对话循环：自动审核通过后的批次也可以撤销', async () => {
  const fixture = loopFixture({
    state: withPermission('review'),
    replies: [
      assistantReply('创建章节', [{ type: 'chapter.create', id: 'ch-reviewed', title: '审核通过的章节' }]),
      reviewReply(true, '只是新增章节'),
      assistantReply('完成', []),
    ],
  });
  const result = await runAssistantTurn(fixture.options);
  assert.equal(result.status, 'done');
  assert.equal(fixture.recorded[0].undo.steps.length, 1);
  assert.deepEqual(fixture.recorded[0].undo.steps[0].remove.chapters, ['ch-reviewed']);
});
