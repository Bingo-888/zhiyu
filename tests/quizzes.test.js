import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOLEAN_OPTIONS,
  MAX_QUIZ_EXPLANATION_LENGTH,
  MAX_QUIZ_OPTION_LENGTH,
  MAX_QUIZ_OPTIONS,
  MAX_QUESTION_PROMPT_LENGTH,
  QUESTION_TYPES,
  questionTypeLabel,
  questionOptions,
  normalizeSelection,
  isQuestionCorrect,
  gradeQuiz,
  quizLatestSubmission,
  validateQuizQuestion,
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
});
