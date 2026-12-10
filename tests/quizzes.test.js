import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOLEAN_OPTIONS,
  MAX_QUIZ_EXPLANATION_LENGTH,
  MAX_QUIZ_OPTION_LENGTH,
  MAX_QUIZ_OPTIONS,
  MAX_QUIZ_SUBMISSIONS,
  MAX_QUESTION_PROMPT_LENGTH,
  QUESTION_TYPES,
  questionTypeLabel,
  questionOptions,
  normalizeSelection,
  isQuestionCorrect,
  gradeQuiz,
  appendQuizSubmission,
  quizBestSubmission,
  quizLatestSubmission,
  quizScoreSummary,
  quizSubmissions,
  validateQuizQuestion,
  wrongAnswerCards,
} from '../src/quizzes.js';
import {
  applyProjectOperation,
  inverseProjectChanges,
  isDangerousOperation,
} from '../src/project-ops.js';
import { chapterProgress, projectProgress } from '../src/project-progress.js';

function question(overrides = {}) {
  const base = {
    id: 'q1',
    type: 'single',
    prompt: '行列式的定义是什么？',
    options: ['数表', '方程', '矩阵'],
    answer: [0],
    explanation: '行列式是按一定顺序排列的数表。',
  };
  const merged = { ...base, ...overrides };
  if (overrides.options === undefined && merged.type === 'boolean') delete merged.options;
  return merged;
}

test('questionOptions 为判断题提供固定选项', () => {
  assert.deepEqual(questionOptions(question()), ['数表', '方程', '矩阵']);
  assert.deepEqual(questionOptions(question({ type: 'boolean', options: undefined })), BOOLEAN_OPTIONS);
  assert.deepEqual(questionOptions(null), []);
  assert.equal(questionTypeLabel('single'), '单选题');
  assert.equal(questionTypeLabel('multiple'), '多选题');
  assert.equal(questionTypeLabel('boolean'), '判断题');
  assert.deepEqual([...QUESTION_TYPES], ['single', 'multiple', 'boolean']);
  assert.equal(MAX_QUIZ_OPTIONS, 4);
});

test('gradeQuiz 单选题：选对得 1 分，选错和漏答都不得分', () => {
  const quiz = {
    id: 'quiz1',
    questions: [
      question({ id: 'q1', answer: [0] }),
      question({ id: 'q2', prompt: '第二个问题', options: ['A', 'B'], answer: [1] }),
      question({ id: 'q3', prompt: '第三个问题', options: ['A', 'B'], answer: [0] }),
    ],
  };
  const graded = gradeQuiz(quiz, { q1: [0], q2: [0] });
  assert.equal(graded.total, 3);
  assert.equal(graded.score, 1);
  assert.equal(graded.percent, 33);
  assert.deepEqual(graded.results.map(result => result.correct), [true, false, false]);
  assert.deepEqual(graded.results.find(result => result.questionId === 'q2').selected, [0]);
  assert.deepEqual(graded.results.find(result => result.questionId === 'q2').answer, [1]);
  assert.equal(graded.results.find(result => result.questionId === 'q3').selected.length, 0);

  const perfect = gradeQuiz(quiz, { q1: 0, q2: 1, q3: [0] });
  assert.equal(perfect.score, 3);
  assert.equal(perfect.percent, 100);
  assert.ok(perfect.results.every(result => result.correct));
  assert.equal(perfect.results[0].prompt, '行列式的定义是什么？');
  assert.equal(perfect.results[0].explanation, '行列式是按一定顺序排列的数表。');
});

test('gradeQuiz 多选题全部选对才得分，部分正确不得分', () => {
  const quiz = {
    id: 'quiz2',
    questions: [
      question({ id: 'm1', type: 'multiple', options: ['甲', '乙', '丙', '丁'], answer: [0, 2] }),
    ],
  };
  // 少选一项：部分正确，但不给分。
  const partial = gradeQuiz(quiz, { m1: [0] });
  assert.equal(partial.score, 0);
  assert.equal(partial.results[0].correct, false);
  assert.deepEqual(partial.results[0].selected, [0]);
  assert.deepEqual(partial.results[0].answer, [0, 2]);

  // 全部选对但顺序打乱、含重复：仍算完全正确。
  const reordered = gradeQuiz(quiz, { m1: [2, 0, 2] });
  assert.equal(reordered.score, 1);
  assert.deepEqual(reordered.results[0].selected, [0, 2]);

  // 多选一项错误的：不得分。
  assert.equal(gradeQuiz(quiz, { m1: [0, 2, 1] }).score, 0);
  assert.equal(gradeQuiz(quiz, { m1: [] }).score, 0);
});

test('gradeQuiz 判断题按选中项与答案比较，非法选项被忽略', () => {
  const quiz = {
    id: 'quiz3',
    questions: [
      question({ id: 'b1', type: 'boolean', options: undefined, answer: [0] }),
      question({ id: 'b2', type: 'boolean', options: undefined, prompt: '第二道判断', answer: [1] }),
    ],
  };
  const graded = gradeQuiz(quiz, { b1: true, b2: 0, b3: [0], b1extra: 3 });
  assert.equal(graded.score, 1);
  assert.deepEqual(graded.results.map(result => result.correct), [true, false]);
  // true 换算为选项 0（正确），非法值被忽略。
  assert.deepEqual(graded.results[0].selected, [0]);
  assert.deepEqual(graded.results[1].selected, [0]);
  assert.deepEqual(quiz.questions.map(item => questionOptions(item)), [
    ['正确', '错误'],
    ['正确', '错误'],
  ]);
});

test('normalizeSelection 与 isQuestionCorrect 归一化选项', () => {
  const multiple = question({ type: 'multiple', options: ['甲', '乙', '丙'], answer: [0, 2] });
  assert.deepEqual(normalizeSelection(multiple, [2, 0, 2, 9, -1]), [0, 2]);
  assert.deepEqual(normalizeSelection(multiple, '0,2'), [0, 2]);
  assert.deepEqual(normalizeSelection(multiple, true), [], '多选不接受布尔值');
  assert.deepEqual(normalizeSelection(multiple, null), []);
  assert.deepEqual(normalizeSelection(question(), 2), [2]);
  assert.deepEqual(normalizeSelection(question({ type: 'boolean' }), false), [1]);
  assert.equal(isQuestionCorrect(multiple, [0, 2]), true);
  assert.equal(isQuestionCorrect(multiple, [0]), false);
  assert.equal(isQuestionCorrect(multiple, null), false);
});

test('gradeQuiz 空测验：0 题、0 分，不崩溃', () => {
  const graded = gradeQuiz({ id: 'empty', questions: [] }, {});
  assert.equal(graded.total, 0);
  assert.equal(graded.score, 0);
  assert.equal(graded.percent, 0);
  assert.deepEqual(graded.results, []);
  assert.deepEqual(gradeQuiz(null, null).results, []);
});

test('quizLatestSubmission 取最近一次成绩，容忍缺失或损坏的历史', () => {
  const quiz = {
    id: 'quiz4',
    submissions: [
      { id: 's1', submittedAt: 1000, score: 1, total: 2, percent: 50 },
      null,
      { id: 's2', submittedAt: 2000, score: 2, total: 2, percent: 100 },
    ],
  };
  assert.equal(quizLatestSubmission(quiz).id, 's2');
  assert.equal(quizLatestSubmission({ submissions: [] }), null);
  assert.equal(quizLatestSubmission({}), null);
  assert.equal(quizLatestSubmission({ submissions: [null, {}] }), null);
});

test('quizScoreSummary 保留最高分与最近一次成绩，并忽略损坏记录', () => {
  const quiz = {
    id: 'quiz-history',
    submissions: [
      { id: 's1', submittedAt: 1000, score: 1, total: 3, percent: 33 },
      null,
      { id: 's2', submittedAt: 3000, score: 3, total: 3, percent: 100 },
      { id: 'broken', submittedAt: 'x', score: 2, total: 3 },
      { id: 's3', submittedAt: 2000, score: 2, total: 3, percent: 67 },
    ],
  };
  assert.deepEqual(quizSubmissions(quiz).map(item => item.id), ['s1', 's3', 's2'],
    '作答记录应按时间升序并忽略损坏项');
  assert.equal(quizLatestSubmission(quiz).id, 's2');
  assert.equal(quizBestSubmission(quiz).id, 's2');

  const summary = quizScoreSummary(quiz);
  assert.equal(summary.count, 3);
  assert.equal(summary.attemptCount, 3, '旧数据没有 attemptCount 时按有效记录数计算');
  assert.deepEqual(summary.attempts.map(item => item.id), ['s1', 's3', 's2']);
  assert.equal(summary.best.id, 's2');
  assert.equal(summary.latest.id, 's2');
  assert.equal(quizScoreSummary({ ...quiz, attemptCount: 25 }).attemptCount, 25,
    '历史被裁剪后仍保留真实作答次数');

  // 最高分并列时保留最早达成的记录；最近成绩按时间取最后一条。
  const tie = {
    submissions: [
      { id: 'a', submittedAt: 1000, score: 2, total: 3 },
      { id: 'b', submittedAt: 2000, score: 2, total: 3 },
    ],
  };
  assert.equal(quizBestSubmission(tie).id, 'a');
  assert.equal(quizScoreSummary(tie).latest.id, 'b');

  // 题目总数改变时按正确率比较最高分，正确率相同再看得分。
  const mixedTotals = {
    submissions: [
      { id: 'low-rate', submittedAt: 1000, score: 3, total: 5, percent: 60 },
      { id: 'high-rate', submittedAt: 2000, score: 2, total: 3, percent: 67 },
    ],
  };
  assert.equal(quizBestSubmission(mixedTotals).id, 'high-rate');

  assert.equal(quizBestSubmission({}), null);
  assert.equal(quizLatestSubmission({ submissions: [] }), null);
  assert.deepEqual(quizScoreSummary({ submissions: [null, {}] }), {
    attempts: [], count: 0, attemptCount: 0, latest: null, best: null,
  });
});

test('appendQuizSubmission 限制数量时仍保留最高分和最近一次成绩', () => {
  const attempts = [{ id: 'best', submittedAt: 1000, score: 3, total: 3 }];
  for (let index = 0; index < MAX_QUIZ_SUBMISSIONS; index += 1) {
    attempts.push({
      id: 's' + index, submittedAt: 2000 + index, score: 1, total: 3,
    });
  }
  const trimmed = appendQuizSubmission(attempts, {
    id: 'new', submittedAt: 9000, score: 2, total: 3,
  });
  assert.equal(trimmed.length, MAX_QUIZ_SUBMISSIONS);
  assert.equal(trimmed.some(item => item.id === 'best'), true, '最高分不能被挤出窗口');
  assert.equal(trimmed[trimmed.length - 1].id, 'new', '最近一次成绩必须保留');
  assert.equal(trimmed[0].id, 'best');

  // 最高分已经落在最近窗口内时按普通窗口裁剪，不额外插入旧记录。
  const recentBest = Array.from({ length: MAX_QUIZ_SUBMISSIONS }, (_, index) => ({
    id: 'r' + index, submittedAt: 1000 + index, score: index === 1 ? 3 : 1, total: 3,
  }));
  const kept = appendQuizSubmission(recentBest, {
    id: 'latest', submittedAt: 9000, score: 2, total: 3,
  });
  assert.equal(kept.length, MAX_QUIZ_SUBMISSIONS);
  assert.equal(kept.some(item => item.id === 'r0'), false, '窗口外的普通记录应被裁掉');
  assert.equal(kept.some(item => item.id === 'r1'), true, '窗口内的最高分保留');
  assert.equal(kept[kept.length - 1].id, 'latest');
});

test('wrongAnswerCards 只把错题映射为正反面卡片', () => {
  const quiz = {
    id: 'quiz-wrong',
    questions: [
      question({ id: 'q1' }),
      question({
        id: 'q2',
        type: 'multiple',
        prompt: '哪些是矩阵运算？',
        options: ['加法', '乘法', '取对数', '开方'],
        answer: [0, 1],
        explanation: '矩阵支持加法和乘法。',
      }),
      question({ id: 'q3', type: 'boolean', prompt: '行列式可以按行展开。', answer: [0], explanation: '拉普拉斯展开定理。' }),
    ],
  };
  const submission = {
    answers: { q1: [1], q2: [0], q3: [0] },
  };
  const cards = wrongAnswerCards(quiz, submission);
  assert.equal(cards.length, 2);
  assert.deepEqual(cards[0], {
    questionId: 'q1',
    front: '行列式的定义是什么？',
    back: '正确答案：A. 数表\n解析：行列式是按一定顺序排列的数表。',
  });
  assert.deepEqual(cards[1], {
    questionId: 'q2',
    front: '哪些是矩阵运算？',
    back: '正确答案：A. 加法、B. 乘法\n解析：矩阵支持加法和乘法。',
  });

  // 判断题的正确答案用选项文字，不加字母。
  const booleanWrong = wrongAnswerCards(
    { questions: [question({ id: 'b1', type: 'boolean', prompt: '判断', answer: [1], explanation: '解析' })] },
    { answers: { b1: [0] } },
  );
  assert.deepEqual(booleanWrong, [{
    questionId: 'b1',
    front: '判断',
    back: '正确答案：错误\n解析：解析',
  }]);

  assert.deepEqual(wrongAnswerCards(quiz, { answers: { q1: [0], q2: [0, 1], q3: [0] } }), []);
  assert.deepEqual(wrongAnswerCards(quiz, null), []);
  assert.deepEqual(wrongAnswerCards(quiz, { answers: {} }).length, 0);
});

test('校验常量覆盖题干、选项、解析长度上限', () => {
  assert.equal(MAX_QUESTION_PROMPT_LENGTH, 500);
  assert.equal(MAX_QUIZ_OPTION_LENGTH, 200);
  assert.equal(MAX_QUIZ_EXPLANATION_LENGTH, 1000);
});

test('validateQuizQuestion 归一化单选、多选和判断题', () => {
  const single = validateQuizQuestion({
    type: ' single ',
    prompt: '  矩阵的秩是什么？ ',
    options: [' 行阶梯形的非零行数 ', '列数', '元素个数'],
    answer: ['2', 2],
    explanation: ' 秩等于行阶梯形非零行的数量。 ',
  });
  assert.equal(single.ok, true, single.error);
  assert.deepEqual(single.question, {
    type: 'single',
    prompt: '矩阵的秩是什么？',
    options: ['行阶梯形的非零行数', '列数', '元素个数'],
    answer: [2],
    explanation: '秩等于行阶梯形非零行的数量。',
  });

  const multiple = validateQuizQuestion({
    type: 'multiple',
    prompt: '哪些是矩阵运算？',
    options: ['加法', '乘法', '取对数'],
    answer: [0, 1],
    explanation: '矩阵支持加法和乘法。',
  });
  assert.equal(multiple.ok, true, multiple.error);
  assert.deepEqual(multiple.question.answer, [0, 1]);
  assert.deepEqual(multiple.question.options, ['加法', '乘法', '取对数']);

  const booleanTrue = validateQuizQuestion({
    type: 'boolean',
    prompt: '行列式可以按行展开。',
    answer: true,
    explanation: '拉普拉斯展开定理。',
  });
  assert.equal(booleanTrue.ok, true, booleanTrue.error);
  assert.deepEqual(booleanTrue.question, {
    type: 'boolean',
    prompt: '行列式可以按行展开。',
    answer: [0],
    explanation: '拉普拉斯展开定理。',
  });
  assert.equal(booleanTrue.question.options, undefined);

  const booleanFalse = validateQuizQuestion({
    type: 'boolean', prompt: '判断题二', answer: [1], explanation: '解析二',
  });
  assert.equal(booleanFalse.ok, true, booleanFalse.error);
  assert.deepEqual(booleanFalse.question.answer, [1]);
});

test('validateQuizQuestion 拒绝缺题干、缺解析、选项和答案问题', () => {
  const base = {
    type: 'single',
    prompt: '题干',
    options: ['甲', '乙'],
    answer: [0],
    explanation: '解析',
  };
  const cases = [
    [null, 'INVALID_QUESTION'],
    [{ ...base, type: 'essay' }, 'INVALID_QUESTION_TYPE'],
    [{ ...base, prompt: '   ' }, 'INVALID_PROMPT'],
    [{ ...base, prompt: 'x'.repeat(MAX_QUESTION_PROMPT_LENGTH + 1) }, 'INVALID_QUESTION'],
    [{ ...base, explanation: '' }, 'INVALID_EXPLANATION'],
    [{ ...base, explanation: 'x'.repeat(MAX_QUIZ_EXPLANATION_LENGTH + 1) }, 'INVALID_QUESTION'],
    [{ ...base, options: '甲,乙' }, 'INVALID_OPTIONS'],
    [{ ...base, options: ['只有一项'] }, 'INVALID_OPTIONS'],
    [{ ...base, options: ['甲', '乙', '丙', '丁', '戊'] }, 'INVALID_OPTIONS'],
    [{ ...base, options: ['甲', '  '] }, 'INVALID_OPTION'],
    [{ ...base, options: ['甲', '甲'] }, 'INVALID_OPTION'],
    [{ ...base, options: ['甲', '乙'], answer: [] }, 'INVALID_ANSWER'],
    [{ ...base, options: ['甲', '乙'], answer: [2] }, 'INVALID_ANSWER'],
    [{ ...base, options: ['甲', '乙'], answer: [0, 1] }, 'INVALID_ANSWER'],
    [{ ...base, options: ['甲', '乙'], answer: [0.5] }, 'INVALID_ANSWER'],
    [{ ...base, type: 'multiple', answer: [0] }, 'INVALID_ANSWER'],
    [{ ...base, type: 'multiple', answer: [0, 1] }, null],
    [{ ...base, type: 'boolean', answer: [0, 1] }, 'INVALID_ANSWER'],
    [{ ...base, type: 'boolean', answer: '正确' }, 'INVALID_ANSWER'],
    [{ ...base, type: 'boolean', answer: true }, null],
  ];
  for (const [raw, code] of cases) {
    const result = validateQuizQuestion(raw);
    assert.equal(result.ok, code === null, JSON.stringify({ raw, expected: code, got: result }));
    if (code) assert.equal(result.code, code);
    else assert.equal(result.error, undefined);
  }
});

function quizState(overrides = {}) {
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

function createQuizTaskPoint(state, { chapterId = 'ch1', title = '第一章测验', now = 2000 } = {}) {
  const outcome = applyProjectOperation(state, {
    type: 'taskPoint.create', projectId: 'p1', chapterId, taskType: 'quiz', title,
  }, { now });
  assert.equal(outcome.ok, true, outcome.error);
  return outcome;
}

function addQuestion(state, quizId, overrides = {}, now = 3000) {
  const outcome = applyProjectOperation(state, {
    type: 'quiz.question.create',
    quizId,
    question: { ...question(), ...overrides },
  }, { now });
  assert.equal(outcome.ok, true, outcome.error);
  return outcome;
}

test('taskPoint.create 创建测验任务点时自动生成空测验', () => {
  const created = createQuizTaskPoint(quizState());
  assert.equal(created.danger, false);
  assert.equal(created.taskPoint.type, 'quiz');
  assert.equal(created.taskPoint.title, '第一章测验');
  assert.equal(created.taskPoint.chapterId, 'ch1');
  assert.equal(created.taskPoint.completedAt, null);
  assert.equal(created.taskPoint.material, undefined);
  assert.equal(created.taskPoint.quizId, created.quiz.id);
  assert.equal(created.quiz.projectId, 'p1');
  assert.equal(created.quiz.taskPointId, created.taskPoint.id);
  assert.equal(created.quiz.title, '第一章测验');
  assert.deepEqual(created.quiz.questions, []);
  assert.deepEqual(created.quiz.submissions, []);
  assert.deepEqual(created.changes.put.quizzes, [created.quiz]);
  assert.deepEqual(created.changes.put.taskPoints, [created.taskPoint]);
  assert.deepEqual(created.nextState.quizzes, [created.quiz]);

  // 测验任务点不接受资料范围。
  const withMaterial = applyProjectOperation(quizState(), {
    type: 'taskPoint.create', projectId: 'p1', chapterId: 'ch1', taskType: 'quiz', title: '测验',
    material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 }, target: { percent: 100 } },
  }, { now: 2000 });
  assert.equal(withMaterial.ok, false);
  assert.equal(withMaterial.code, 'INVALID_MATERIAL');
});

test('quiz.question.create 新增、编辑和删除题目', () => {
  const created = createQuizTaskPoint(quizState());
  const quizId = created.quiz.id;
  const added = addQuestion(created.nextState, quizId, {}, 3000);
  const first = added.quiz.questions[0];
  assert.equal(added.quiz.questions.length, 1);
  assert.equal(typeof first.id, 'string');
  assert.ok(first.id);
  assert.deepEqual(first, {
    id: first.id,
    type: 'single',
    prompt: '行列式的定义是什么？',
    options: ['数表', '方程', '矩阵'],
    answer: [0],
    explanation: '行列式是按一定顺序排列的数表。',
    createdAt: 3000,
    updatedAt: 3000,
  });
  assert.equal(added.quiz.updatedAt, 3000);

  const second = addQuestion(added.nextState, quizId, {
    type: 'multiple',
    prompt: '哪些是矩阵运算？',
    options: ['加法', '乘法', '取对数'],
    answer: [0, 1],
    explanation: '矩阵支持加法和乘法。',
  }, 3200);
  assert.equal(second.quiz.questions.length, 2);

  const updated = applyProjectOperation(second.nextState, {
    type: 'quiz.question.update',
    quizId,
    questionId: first.id,
    question: {
      type: 'single',
      prompt: '  行列式的定义（改） ',
      options: ['数表', '矩阵', '方程'],
      answer: [2],
      explanation: '解析（改）',
    },
  }, { now: 4000 });
  assert.equal(updated.ok, true, updated.error);
  assert.deepEqual(updated.quiz.questions[0], {
    id: first.id,
    type: 'single',
    prompt: '行列式的定义（改）',
    options: ['数表', '矩阵', '方程'],
    answer: [2],
    explanation: '解析（改）',
    createdAt: 3000,
    updatedAt: 4000,
  });
  assert.equal(updated.quiz.questions[1].id, second.quiz.questions[1].id, '其他题目不受影响');
  assert.equal(updated.quiz.updatedAt, 4000);

  const removed = applyProjectOperation(updated.nextState, {
    type: 'quiz.question.delete', quizId, questionId: first.id,
  }, { now: 5000 });
  assert.equal(removed.ok, true, removed.error);
  assert.equal(removed.danger, true);
  assert.equal(removed.question.id, first.id);
  assert.deepEqual(removed.quiz.questions.map(item => item.id), [second.quiz.questions[1].id]);
  assert.equal(removed.quiz.updatedAt, 5000);

  const missingQuiz = applyProjectOperation(created.nextState, {
    type: 'quiz.question.create', quizId: 'missing', question: question(),
  });
  assert.equal(missingQuiz.code, 'QUIZ_NOT_FOUND');
  const invalid = applyProjectOperation(created.nextState, {
    type: 'quiz.question.create', quizId, question: { ...question(), prompt: '  ' },
  });
  assert.equal(invalid.code, 'INVALID_PROMPT');
  const missingQuestion = applyProjectOperation(added.nextState, {
    type: 'quiz.question.update', quizId, questionId: 'missing', question: question(),
  });
  assert.equal(missingQuestion.code, 'QUESTION_NOT_FOUND');
  const missingDelete = applyProjectOperation(added.nextState, {
    type: 'quiz.question.delete', quizId, questionId: 'missing',
  });
  assert.equal(missingDelete.code, 'QUESTION_NOT_FOUND');
});

test('quiz.question.create 拒绝超过题目数量上限', () => {
  const created = createQuizTaskPoint(quizState());
  const questions = Array.from({ length: 50 }, (_, index) => ({
    id: 'q' + index,
    type: 'single',
    prompt: '题目 ' + index,
    options: ['甲', '乙'],
    answer: [0],
    explanation: '解析',
  }));
  const full = {
    ...created.nextState,
    quizzes: [{ ...created.quiz, questions }],
  };
  const outcome = applyProjectOperation(full, {
    type: 'quiz.question.create', quizId: created.quiz.id, question: question(),
  }, { now: 3000 });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.code, 'QUIZ_FULL');
});

test('quiz.createMany 为测验任务点批量写入三种题型，题干重复的题目被跳过', () => {
  const created = createQuizTaskPoint(quizState());
  const outcome = applyProjectOperation(created.nextState, {
    type: 'quiz.createMany',
    taskPointId: created.taskPoint.id,
    questions: [
      {
        type: 'single',
        prompt: '  二次型的标准形是什么？ ',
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
      {
        type: 'boolean',
        prompt: '二次型矩阵一定对称。',
        answer: true,
        explanation: '二次型总可以写成对称矩阵的形式。',
      },
      // 与第一题题干相同：应跳过，不会重复入库。
      {
        type: 'single',
        prompt: '二次型的标准形是什么？',
        options: ['只含平方项', '含交叉项'],
        answer: [0],
        explanation: '重复题目。',
      },
    ],
  }, { now: 4000 });

  assert.equal(outcome.ok, true, outcome.error);
  assert.equal(outcome.danger, false);
  assert.equal(outcome.skipped, 1);
  assert.equal(outcome.quiz.questions.length, 3);
  assert.deepEqual(outcome.quiz.questions.map(item => item.type), ['single', 'multiple', 'boolean']);
  assert.equal(outcome.quiz.questions[0].prompt, '二次型的标准形是什么？');
  assert.deepEqual(outcome.quiz.questions[2].answer, [0]);
  assert.equal(outcome.quiz.questions[0].createdAt, 4000);
  assert.equal(outcome.quiz.updatedAt, 4000);
  assert.equal(outcome.taskPoint.id, created.taskPoint.id);
  assert.deepEqual(outcome.changes.put.quizzes, [outcome.quiz]);
  assert.equal(outcome.nextState.quizzes[0].questions.length, 3);

  // 整条测验记录进入逆操作，最近一批可以一步撤销。
  const undo = inverseProjectChanges(created.nextState, outcome.changes);
  assert.deepEqual(undo.put.quizzes, [created.quiz]);
});

test('quiz.createMany 拒绝非法题目、非测验任务点和超出题目上限的批次', () => {
  const created = createQuizTaskPoint(quizState());
  const taskPointId = created.taskPoint.id;
  const valid = {
    type: 'single',
    prompt: '题目',
    options: ['甲', '乙'],
    answer: [0],
    explanation: '解析',
  };

  const rejects = [
    [{ type: 'quiz.createMany', taskPointId, questions: [] }, 'INVALID_QUESTIONS'],
    [{ type: 'quiz.createMany', taskPointId: 'missing', questions: [valid] }, 'TASK_POINT_NOT_FOUND'],
    [{ type: 'quiz.createMany', taskPointId, questions: [{ ...valid, answer: [] }] }, 'INVALID_ANSWER'],
    [{ type: 'quiz.createMany', taskPointId, questions: [{ ...valid, explanation: ' ' }] }, 'INVALID_EXPLANATION'],
    [{ type: 'quiz.createMany', taskPointId, questions: [{ ...valid, type: 'essay' }] }, 'INVALID_QUESTION_TYPE'],
    [{
      type: 'quiz.createMany',
      taskPointId,
      questions: Array.from({ length: 21 }, (_, index) => ({ ...valid, prompt: '题目 ' + index })),
    }, 'TOO_MANY_QUESTIONS'],
  ];
  for (const [op, code] of rejects) {
    const outcome = applyProjectOperation(created.nextState, op, { now: 4000 });
    assert.equal(outcome.ok, false, JSON.stringify(op).slice(0, 120));
    assert.equal(outcome.code, code, JSON.stringify(op).slice(0, 120) + ' → ' + outcome.code);
  }

  // 同一个测验放不下更多题目时明确拒绝，并说明还能添加多少道。
  const full = {
    ...created.nextState,
    quizzes: [{
      ...created.quiz,
      questions: Array.from({ length: 50 }, (_, index) => ({
        id: 'q' + index, type: 'single', prompt: '已有 ' + index, options: ['甲', '乙'],
        answer: [0], explanation: '解析',
      })),
    }],
  };
  const overflow = applyProjectOperation(full, {
    type: 'quiz.createMany', taskPointId, questions: [valid],
  }, { now: 4000 });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.code, 'QUIZ_FULL');
  assert.match(overflow.error, /最多/);
});

test('quiz.submit 判分、记录成绩并完成任务点', () => {
  const created = createQuizTaskPoint(quizState());
  const quizId = created.quiz.id;
  const first = addQuestion(created.nextState, quizId, {}, 3000);
  const second = addQuestion(first.nextState, quizId, {
    type: 'multiple',
    prompt: '哪些是矩阵运算？',
    options: ['加法', '乘法', '取对数', '开方'],
    answer: [0, 1],
    explanation: '矩阵支持加法和乘法。',
  }, 3200);
  const third = addQuestion(second.nextState, quizId, {
    type: 'boolean',
    prompt: '行列式可以按行展开。',
    answer: [1],
    explanation: '题干说法与正确判断相反。',
  }, 3400);
  const quiz = third.quiz;
  const [q1, q2, q3] = quiz.questions;
  assert.deepEqual([q1.type, q2.type, q3.type], ['single', 'multiple', 'boolean']);

  const submitted = applyProjectOperation(third.nextState, {
    type: 'quiz.submit',
    quizId,
    answers: { [q1.id]: [1], [q2.id]: [1, 0], [q3.id]: [1] },
  }, { now: 7000 });
  assert.equal(submitted.ok, true, submitted.error);
  assert.equal(submitted.grade.score, 2);
  assert.equal(submitted.grade.total, 3);
  assert.equal(submitted.grade.percent, 67);
  assert.deepEqual(submitted.grade.results.map(result => result.correct), [false, true, true]);
  assert.deepEqual(submitted.grade.results[0].answer, [0]);
  assert.deepEqual(submitted.grade.results[0].selected, [1]);
  assert.equal(submitted.grade.results[0].explanation, q1.explanation);
  assert.deepEqual(submitted.grade.results[1].selected, [0, 1]);

  assert.equal(submitted.submission.score, 2);
  assert.equal(submitted.submission.total, 3);
  assert.equal(submitted.submission.percent, 67);
  assert.equal(submitted.submission.submittedAt, 7000);
  assert.deepEqual(submitted.submission.answers, {
    [q1.id]: [1],
    [q2.id]: [0, 1],
    [q3.id]: [1],
  });
  assert.equal(submitted.quiz.submissions.length, 1);
  assert.equal(submitted.quiz.submissions[0].id, submitted.submission.id);

  assert.equal(submitted.taskPoint.type, 'quiz');
  assert.equal(submitted.taskPoint.completedAt, 7000);
  assert.equal(submitted.taskPoint.updatedAt, 7000);
  assert.deepEqual(submitted.changes.put.quizzes, [submitted.quiz]);
  assert.deepEqual(submitted.changes.put.taskPoints, [submitted.taskPoint]);
  // 提交一次后任务点完成：项目与章节进度都计入这次测验。
  assert.deepEqual(projectProgress(submitted.nextState, 'p1'), { total: 1, completed: 1, percent: 100 });
  assert.deepEqual(chapterProgress(submitted.nextState, 'ch1'), { total: 1, completed: 1, percent: 100 });

  // 再次提交只追加成绩，不重复完成或回退任务点。
  const again = applyProjectOperation(submitted.nextState, {
    type: 'quiz.submit',
    quizId,
    answers: { [q1.id]: [0], [q2.id]: [0, 1], [q3.id]: [1] },
  }, { now: 8000 });
  assert.equal(again.ok, true, again.error);
  assert.equal(again.grade.score, 3);
  assert.equal(again.quiz.submissions.length, 2);
  assert.equal(again.quiz.submissions[1].submittedAt, 8000);
  assert.equal(again.taskPoint.completedAt, 7000, '任务点完成时间保持不变');
  assert.equal(again.changes.put.taskPoints, undefined, '已完成的任务点不需要再次写入');
});

test('quiz.submit 超过次数上限时保留最高分', () => {
  const created = createQuizTaskPoint(quizState());
  const quizId = created.quiz.id;
  const added = addQuestion(created.nextState, quizId, {}, 3000);
  const questionId = added.quiz.questions[0].id;
  let state = applyProjectOperation(added.nextState, {
    type: 'quiz.submit', quizId, answers: { [questionId]: [0] },
  }, { now: 4000 }).nextState;
  assert.equal(state.quizzes[0].submissions.length, 1);
  for (let index = 0; index < MAX_QUIZ_SUBMISSIONS; index += 1) {
    state = applyProjectOperation(state, {
      type: 'quiz.submit', quizId, answers: { [questionId]: [1] },
    }, { now: 5000 + index }).nextState;
  }
  const quiz = state.quizzes[0];
  assert.equal(quiz.submissions.length, MAX_QUIZ_SUBMISSIONS, '只保留固定数量的作答记录');
  assert.equal(quiz.attemptCount, MAX_QUIZ_SUBMISSIONS + 1, '作答次数不受历史裁剪影响');
  assert.equal(quizScoreSummary(quiz).attemptCount, MAX_QUIZ_SUBMISSIONS + 1);
  assert.equal(quizBestSubmission(quiz).score, 1, '最高分不会被后续错答挤出');
  assert.equal(quizLatestSubmission(quiz).score, 0, '最近一次成绩照常保留');
});

test('quiz.submit 拒绝未作答、空测验和非法载荷', () => {
  const created = createQuizTaskPoint(quizState());
  const quizId = created.quiz.id;

  const empty = applyProjectOperation(created.nextState, {
    type: 'quiz.submit', quizId, answers: {},
  }, { now: 5000 });
  assert.equal(empty.ok, false);
  assert.equal(empty.code, 'EMPTY_QUIZ');
  assert.equal(empty.nextState, null);

  const added = addQuestion(created.nextState, quizId, {}, 3000);
  const second = addQuestion(added.nextState, quizId, {
    type: 'boolean', prompt: '判断题', answer: [0], explanation: '解析',
  }, 3200);
  const [q1] = second.quiz.questions;
  const partial = applyProjectOperation(second.nextState, {
    type: 'quiz.submit', quizId, answers: { [q1.id]: [0] },
  }, { now: 6000 });
  assert.equal(partial.ok, false);
  assert.equal(partial.code, 'INCOMPLETE_ANSWERS');
  assert.match(partial.error, /1 道题/);
  assert.deepEqual(partial.changes.put, {}, '未提交成功时不写入成绩');

  const wrongType = applyProjectOperation(second.nextState, {
    type: 'quiz.submit', quizId, answers: [],
  }, { now: 6000 });
  assert.equal(wrongType.code, 'INVALID_ANSWERS');

  const missing = applyProjectOperation(second.nextState, {
    type: 'quiz.submit', quizId: 'missing', answers: {},
  }, { now: 6000 });
  assert.equal(missing.code, 'QUIZ_NOT_FOUND');
});

function deckRecord(overrides = {}) {
  return {
    id: 'd1',
    projectId: 'p1',
    taskPointId: null,
    title: '错题牌组',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function quizWithWrongSubmission() {
  const created = createQuizTaskPoint(quizState());
  const quizId = created.quiz.id;
  const first = addQuestion(created.nextState, quizId, {}, 3000);
  const second = addQuestion(first.nextState, quizId, {
    type: 'multiple',
    prompt: '哪些是矩阵运算？',
    options: ['加法', '乘法', '取对数', '开方'],
    answer: [0, 1],
    explanation: '矩阵支持加法和乘法。',
  }, 3200);
  const third = addQuestion(second.nextState, quizId, {
    type: 'boolean',
    prompt: '行列式可以按行展开。',
    answer: [0],
    explanation: '拉普拉斯展开定理。',
  }, 3400);
  const [q1, q2, q3] = third.quiz.questions;
  const submitted = applyProjectOperation(third.nextState, {
    type: 'quiz.submit',
    quizId,
    answers: { [q1.id]: [1], [q2.id]: [0], [q3.id]: [0] },
  }, { now: 7000 });
  assert.equal(submitted.ok, true, submitted.error);
  assert.equal(submitted.grade.score, 1);
  return { created, quizId, questions: [q1, q2, q3], submitted };
}

test('quiz.wrongToDeck 把错题加入指定牌组并生成卡片，重复加入时去重', () => {
  const { quizId, questions: [q1, q2], submitted } = quizWithWrongSubmission();
  const deck = deckRecord();
  const state = { ...submitted.nextState, decks: [deck] };

  const added = applyProjectOperation(state, {
    type: 'quiz.wrongToDeck', quizId, deckId: 'd1',
  }, { now: 9000 });
  assert.equal(added.ok, true, added.error);
  assert.equal(added.cards.length, 2);
  assert.equal(added.skipped, 0);
  assert.equal(added.deck.title, '错题牌组');
  assert.equal(added.deck.updatedAt, 9000);
  assert.deepEqual(added.changes.put.decks, [added.deck]);
  assert.deepEqual(added.nextState.cards.map(card => card.id), added.cards.map(card => card.id));
  for (const card of added.cards) {
    assert.equal(card.projectId, 'p1');
    assert.equal(card.deckId, 'd1');
    assert.equal(card.suspended, false);
    assert.deepEqual(card.reviews, []);
    assert.equal(card.schedule.state, 0);
    assert.equal(card.createdAt, 9000);
    assert.equal(card.updatedAt, 9000);
  }
  assert.deepEqual(added.cards.map(card => [card.front, card.back]), [
    [q1.prompt, '正确答案：A. 数表\n解析：行列式是按一定顺序排列的数表。'],
    [q2.prompt, '正确答案：A. 加法、B. 乘法\n解析：矩阵支持加法和乘法。'],
  ]);

  // 重复加入同一批错题不产生重复卡片，也不改牌组更新时间。
  const again = applyProjectOperation(added.nextState, {
    type: 'quiz.wrongToDeck', quizId, deckId: 'd1',
  }, { now: 9500 });
  assert.equal(again.ok, true, again.error);
  assert.deepEqual(again.cards, []);
  assert.equal(again.skipped, 2);
  assert.deepEqual(again.changes.put, {});
  assert.equal(again.nextState.cards.length, 2);
  assert.equal(again.nextState.decks[0].updatedAt, 9000, '没有新卡片时不更新牌组');
});

test('quiz.wrongToDeck 拒绝无效目标、无作答和没有错题的提交', () => {
  const { created, quizId, questions: [q1, q2, q3], submitted } = quizWithWrongSubmission();
  const deck = deckRecord();
  const state = { ...submitted.nextState, decks: [deck] };

  const missingQuiz = applyProjectOperation(state, {
    type: 'quiz.wrongToDeck', quizId: 'missing', deckId: 'd1',
  }, { now: 9000 });
  assert.equal(missingQuiz.code, 'QUIZ_NOT_FOUND');

  const missingDeck = applyProjectOperation(state, {
    type: 'quiz.wrongToDeck', quizId, deckId: 'missing',
  }, { now: 9000 });
  assert.equal(missingDeck.code, 'DECK_NOT_FOUND');

  const foreignDeck = applyProjectOperation({ ...state, decks: [deckRecord({ projectId: 'p2' })] }, {
    type: 'quiz.wrongToDeck', quizId, deckId: 'd1',
  }, { now: 9000 });
  assert.equal(foreignDeck.code, 'DECK_NOT_FOUND', '不能把错题加入其他项目的牌组');

  const missingSubmission = applyProjectOperation(state, {
    type: 'quiz.wrongToDeck', quizId, deckId: 'd1', submissionId: 'missing',
  }, { now: 9000 });
  assert.equal(missingSubmission.code, 'SUBMISSION_NOT_FOUND');

  const noSubmissions = applyProjectOperation({ ...created.nextState, decks: [deck] }, {
    type: 'quiz.wrongToDeck', quizId, deckId: 'd1',
  }, { now: 9000 });
  assert.equal(noSubmissions.code, 'NO_SUBMISSIONS');
  assert.equal(noSubmissions.nextState, null);

  // 全部答对：没有可转卡的错题。
  const perfect = applyProjectOperation(submitted.nextState, {
    type: 'quiz.submit',
    quizId,
    answers: { [q1.id]: [0], [q2.id]: [0, 1], [q3.id]: [0] },
  }, { now: 8000 });
  assert.equal(perfect.grade.score, 3);
  const explicit = applyProjectOperation({ ...perfect.nextState, decks: [deck] }, {
    type: 'quiz.wrongToDeck',
    quizId,
    deckId: 'd1',
    submissionId: perfect.quiz.submissions[0].id,
  }, { now: 9000 });
  assert.equal(explicit.ok, true, explicit.error);
  assert.equal(explicit.cards.length, 2, '可以指定某一次历史作答转卡');
  const noWrong = applyProjectOperation({ ...perfect.nextState, decks: [deck] }, {
    type: 'quiz.wrongToDeck', quizId, deckId: 'd1',
  }, { now: 9000 });
  assert.equal(noWrong.code, 'NO_WRONG_QUESTIONS');
  assert.equal(noWrong.nextState, null);
});

test('删除测验任务点或项目时一并删除作答记录', () => {
  const { created, quizId, submitted } = quizWithWrongSubmission();
  assert.equal(submitted.nextState.quizzes[0].submissions.length, 1);

  const deleted = applyProjectOperation(submitted.nextState, {
    type: 'taskPoint.delete', taskPointId: created.taskPoint.id,
  }, { now: 9000 });
  assert.equal(deleted.ok, true, deleted.error);
  assert.deepEqual(deleted.nextState.quizzes, [], '删除测验任务点后不保留任何作答记录');
  assert.deepEqual(deleted.changes.remove.quizzes, [quizId]);

  const projectDeleted = applyProjectOperation(submitted.nextState, {
    type: 'project.delete', projectId: 'p1',
  }, { now: 9000 });
  assert.equal(projectDeleted.ok, true, projectDeleted.error);
  assert.deepEqual(projectDeleted.nextState.quizzes, [], '删除项目后不保留任何作答记录');
  assert.deepEqual(projectDeleted.changes.remove.quizzes, [quizId]);
});

test('测验任务点改名同步测验，删除任务点或章节时级联删除测验', () => {
  const created = createQuizTaskPoint(quizState());
  const quizId = created.quiz.id;
  const renamed = applyProjectOperation(created.nextState, {
    type: 'taskPoint.update', taskPointId: created.taskPoint.id, title: '第二章小测',
  }, { now: 4000 });
  assert.equal(renamed.ok, true, renamed.error);
  assert.equal(renamed.quiz.title, '第二章小测');
  assert.equal(renamed.quiz.updatedAt, 4000);
  assert.deepEqual(renamed.changes.put.quizzes, [renamed.quiz]);

  const deleted = applyProjectOperation(renamed.nextState, {
    type: 'taskPoint.delete', taskPointId: created.taskPoint.id,
  }, { now: 5000 });
  assert.equal(deleted.ok, true, deleted.error);
  assert.deepEqual(deleted.nextState.quizzes, []);
  assert.deepEqual(deleted.changes.remove.quizzes, [quizId]);
  assert.equal(deleted.removedQuestions, 0);

  // 删除章节时一起删除章节内的测验。
  const chapterDelete = applyProjectOperation(renamed.nextState, {
    type: 'chapter.delete', chapterId: 'ch1',
  }, { now: 6000 });
  assert.equal(chapterDelete.ok, true, chapterDelete.error);
  assert.deepEqual(chapterDelete.nextState.quizzes, []);
  assert.deepEqual(chapterDelete.changes.remove.quizzes, [quizId]);
  assert.equal(chapterDelete.removedQuizzes, 1);
  assert.match(chapterDelete.warnings.join(''), /测验/);

  // 删除整个项目同样清理测验记录。
  const projectDelete = applyProjectOperation(renamed.nextState, {
    type: 'project.delete', projectId: 'p1',
  }, { now: 7000 });
  assert.equal(projectDelete.ok, true, projectDelete.error);
  assert.deepEqual(projectDelete.changes.remove.quizzes, [quizId]);
  assert.deepEqual(projectDelete.nextState.quizzes, []);
});

test('测验写入进入逆操作，创建与级联删除都能撤销', () => {
  const initial = quizState();
  const created = createQuizTaskPoint(initial);
  const createdSteps = inverseProjectChanges(initial, created.changes);
  assert.deepEqual(createdSteps.remove.quizzes, [created.quiz.id]);
  assert.deepEqual(createdSteps.remove.taskPoints, [created.taskPoint.id]);
  const undone = applyProjectOperation(created.nextState, {
    type: 'project.undo', projectId: 'p1', steps: [createdSteps],
  }, { now: 4000 });
  assert.equal(undone.ok, true, undone.error);
  assert.deepEqual(undone.nextState.quizzes, []);
  assert.deepEqual(undone.nextState.taskPoints, []);
  assert.equal(undone.restored, 2);

  // 删除章节带走测验后再撤销，测验应和任务点一起恢复。
  const deleted = applyProjectOperation(created.nextState, {
    type: 'chapter.delete', chapterId: 'ch1',
  }, { now: 5000 });
  const deleteSteps = inverseProjectChanges(created.nextState, deleted.changes);
  assert.deepEqual(deleteSteps.put.quizzes, [created.quiz]);
  const restored = applyProjectOperation(deleted.nextState, {
    type: 'project.undo', projectId: 'p1', steps: [deleteSteps],
  }, { now: 6000 });
  assert.equal(restored.ok, true, restored.error);
  assert.deepEqual(restored.nextState.quizzes, [created.quiz]);
  assert.deepEqual(restored.nextState.taskPoints.map(item => item.id), [created.taskPoint.id]);
  assert.equal(restored.nextState.chapters.some(item => item.id === 'ch1'), true);
  assert.equal(restored.restored >= 2, true);
});

test('题目与提交的操作表标记危险操作和名称', () => {
  assert.equal(isDangerousOperation({ type: 'quiz.question.create' }), false);
  assert.equal(isDangerousOperation({ type: 'quiz.question.update' }), false);
  assert.equal(isDangerousOperation({ type: 'quiz.question.delete' }), true);
  assert.equal(isDangerousOperation({ type: 'quiz.submit' }), false);
  assert.equal(isDangerousOperation({ type: 'quiz.wrongToDeck' }), false);
});
