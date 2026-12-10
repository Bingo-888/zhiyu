/**
 * 项目内测验模型（DOM-free，可在 Node 中单测）。
 *
 * 一次测验构成一个测验任务点，包含单选、多选和判断题。题目保存选项、
 * 正确答案与解析；作答过程中界面不读取答案，提交时由这里统一判分。
 * 判分规则：每题 1 分，必须与正确答案完全一致才得分；多选题少选、多选或选错
 * 都不给分（部分正确也记 0 分）。写入统一经过项目操作层（src/project-ops.js）。
 */

export const QUESTION_TYPES = Object.freeze(['single', 'multiple', 'boolean']);
export const QUESTION_TYPE_LABELS = Object.freeze({
  single: '单选题',
  multiple: '多选题',
  boolean: '判断题',
});
export const BOOLEAN_OPTIONS = Object.freeze(['正确', '错误']);
export const MIN_QUIZ_OPTIONS = 2;
export const MAX_QUIZ_OPTIONS = 4;
export const MAX_QUESTION_PROMPT_LENGTH = 500;
export const MAX_QUIZ_OPTION_LENGTH = 200;
export const MAX_QUIZ_EXPLANATION_LENGTH = 1000;
export const MAX_QUIZ_QUESTIONS = 50;
export const MAX_QUIZ_SUBMISSIONS = 20;

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

/** 题干判重用的归一化文本：忽略空白差异和大小写，避免同一道题重复入库。 */
export function quizQuestionSignature(question) {
  return String(question?.prompt ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function fail(code, error) {
  return { ok: false, code, error };
}

export function questionTypeLabel(type) {
  return QUESTION_TYPE_LABELS[type] || '题目';
}

/** 题目选项：判断题固定为「正确 / 错误」，其余题型使用保存的选项。 */
export function questionOptions(question) {
  if (!question) return [];
  if (question.type === 'boolean') return [...BOOLEAN_OPTIONS];
  return asArray(question.options)
    .filter(option => typeof option === 'string')
    .map(option => option.trim())
    .filter(Boolean);
}

/**
 * 把界面或存储里的选择归一化成升序、去重、在选项范围内的下标数组。
 * 判断题可用 true/false 表示「正确 / 错误」，其余题型只接受下标或数字字符串。
 */
export function normalizeSelection(question, raw) {
  const type = question?.type;
  const optionCount = questionOptions(question).length;
  if (!optionCount) return [];
  if (type === 'boolean') {
    if (raw === true) return [0];
    if (raw === false) return [1];
  }
  const list = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' && raw.includes(',') ? raw.split(',') : [raw]);
  const selected = [];
  for (const item of list) {
    if (item === true || item === false) continue;
    // Number(null)、Number('') 都会得到 0，必须先排除空值，否则“未选择”会变成选项 A。
    if (item === null || item === undefined || item === '') continue;
    const number = Number(item);
    if (!Number.isFinite(number)) continue;
    const index = Math.round(number);
    if (index < 0 || index >= optionCount || selected.includes(index)) continue;
    selected.push(index);
  }
  selected.sort((a, b) => a - b);
  if (type === 'multiple') return selected;
  return selected.length ? [selected[0]] : [];
}

const ANSWER_LETTERS = 'ABCDEF';

/** 选项下标转显示字母（A、B、C…），判断题另有符号，见 questionOptionLabel。 */
export function optionLetter(index) {
  return ANSWER_LETTERS[index] ?? String(Number(index) + 1);
}

/** 选项在界面上的短标签：判断题用 √/×，其余用字母。 */
export function questionOptionLabel(question, index) {
  if (question?.type === 'boolean') return index === 0 ? '√' : '×';
  return optionLetter(index);
}

/** 选项下标转显示字母，供结果与错题回顾使用。 */
export function selectionLabel(selection) {
  return asArray(selection).map(optionLetter).join('、');
}

export function isQuestionCorrect(question, selection) {
  const expected = normalizeSelection(question, question?.answer);
  if (!expected.length) return false;
  const actual = normalizeSelection(question, selection);
  if (actual.length !== expected.length) return false;
  return expected.every((index, position) => actual[position] === index);
}

/**
 * 判分：返回总分、得分、百分比与逐题结果。逐题结果带题干、选项、正确答案
 * 和解析，作答阶段不要使用它们渲染题目。
 */
export function gradeQuiz(quiz, responses) {
  const answers = responses && typeof responses === 'object' && !Array.isArray(responses)
    ? responses
    : {};
  const results = asArray(quiz?.questions)
    .filter(question => question && typeof question === 'object')
    .map(question => {
      const selected = normalizeSelection(question, answers[question?.id]);
      return {
        questionId: question.id,
        type: question.type,
        prompt: String(question.prompt ?? ''),
        options: questionOptions(question),
        answer: normalizeSelection(question, question.answer),
        explanation: String(question.explanation ?? ''),
        selected,
        correct: isQuestionCorrect(question, selected),
      };
    });
  const total = results.length;
  const score = results.filter(result => result.correct).length;
  return {
    total,
    score,
    percent: total ? Math.round((score / total) * 100) : 0,
    results,
  };
}

function isValidSubmission(item) {
  return Boolean(item) && typeof item === 'object'
    && Number.isFinite(Number(item.submittedAt))
    && Number.isFinite(Number(item.score))
    && Number.isFinite(Number(item.total));
}

function bySubmittedAt(a, b) {
  return Number(a.submittedAt) - Number(b.submittedAt);
}

/** 有效作答记录：按提交时间升序；缺时间或分数的损坏记录会被忽略。 */
export function quizSubmissions(quiz) {
  return asArray(quiz?.submissions).filter(isValidSubmission).sort(bySubmittedAt);
}

/** 最近一次提交成绩；历史缺失或损坏时返回 null。 */
export function quizLatestSubmission(quiz) {
  const submissions = quizSubmissions(quiz);
  return submissions.length ? submissions[submissions.length - 1] : null;
}

function attemptRate(item) {
  const percent = Number(item?.percent);
  if (Number.isFinite(percent)) return percent;
  const total = Number(item?.total);
  return total > 0 ? (Number(item?.score) / total) * 100 : 0;
}

function bestSubmissionOf(submissions) {
  let best = null;
  for (const submission of submissions) {
    if (!best) {
      best = submission;
      continue;
    }
    const rate = attemptRate(submission);
    const bestRate = attemptRate(best);
    if (rate > bestRate || (rate === bestRate && Number(submission.score) > Number(best.score))) {
      best = submission;
    }
  }
  return best;
}

/** 最高分记录：按正确率比较，正确率相同再看得分；并列时保留最早达成的一次。 */
export function quizBestSubmission(quiz) {
  return bestSubmissionOf(quizSubmissions(quiz));
}

/** 一次作答中答错的题目数量；历史数据缺失时按 0 处理。 */
export function quizAttemptWrongCount(submission) {
  const total = Number(submission?.total);
  const score = Number(submission?.score);
  if (!Number.isFinite(total) || !Number.isFinite(score)) return 0;
  return Math.max(0, total - score);
}

/** 测验成绩摘要：有效作答记录（按时间升序）、最高分、最近成绩与总作答次数。 */
export function quizScoreSummary(quiz) {
  const attempts = quizSubmissions(quiz);
  const storedCount = Number(quiz?.attemptCount);
  return {
    attempts,
    count: attempts.length,
    attemptCount: Number.isInteger(storedCount) && storedCount >= attempts.length
      ? storedCount
      : attempts.length,
    latest: attempts.length ? attempts[attempts.length - 1] : null,
    best: bestSubmissionOf(attempts),
  };
}

/**
 * 追加一次作答并限制记录数量：按时间保留最近 limit 次。若最高分会被挤出窗口，
 * 用最高分替换窗口内最旧的一条，保证「最高分」和「最近一次成绩」始终可用。
 */
export function appendQuizSubmission(submissions, submission, limit = MAX_QUIZ_SUBMISSIONS) {
  const max = Number.isInteger(limit) && limit > 0 ? limit : MAX_QUIZ_SUBMISSIONS;
  const all = [...asArray(submissions), submission].filter(isValidSubmission).sort(bySubmittedAt);
  if (all.length <= max) return all;
  const recent = all.slice(-max);
  const best = bestSubmissionOf(all);
  if (!best) return recent;
  const bestRate = attemptRate(best);
  if (recent.some(item => attemptRate(item) === bestRate)) return recent;
  return [best, ...recent.slice(1)].sort(bySubmittedAt);
}

/** 成绩显示文案，例如「2 / 3 分」。 */
export function formatQuizScore(submission) {
  const score = Number(submission?.score);
  const total = Number(submission?.total);
  if (!Number.isFinite(score) || !Number.isFinite(total)) return '';
  return score + ' / ' + total + ' 分';
}

/** 各题型题目数量，供列表与作答页显示。 */
export function quizQuestionCounts(quiz) {
  const counts = { total: 0, single: 0, multiple: 0, boolean: 0 };
  for (const question of asArray(quiz?.questions)) {
    if (!question || typeof question !== 'object') continue;
    if (QUESTION_TYPES.includes(question.type)) counts[question.type] += 1;
    counts.total += 1;
  }
  return counts;
}

function correctAnswerLabel(result) {
  return asArray(result?.answer).map(index => {
    const text = asArray(result?.options)[index];
    if (typeof text !== 'string' || !text) return '';
    return result.type === 'boolean' ? text : optionLetter(index) + '. ' + text;
  }).filter(Boolean).join('、');
}

/**
 * 一次作答里的错题映射为抽认卡：正面是题干，背面是正确答案与解析。
 * 未作答的题目不算错题，已删除的题目也会被忽略；写入由项目操作层完成。
 */
export function wrongAnswerCards(quiz, submission) {
  const cards = [];
  for (const result of gradeQuiz(quiz, submission?.answers).results) {
    if (result.correct || !result.selected.length) continue;
    const front = String(result.prompt ?? '').trim();
    const answer = correctAnswerLabel(result);
    if (!front || !answer) continue;
    cards.push({
      questionId: result.questionId,
      front,
      back: '正确答案：' + answer + (result.explanation ? '\n解析：' + result.explanation : ''),
    });
  }
  return cards;
}

/** 任务点对应的测验：优先按 taskPointId，旧记录回落到 taskPoint.quizId。 */
export function quizOfTaskPoint(quizzes, taskPoint) {
  if (!taskPoint) return null;
  const list = asArray(quizzes);
  return list.find(quiz => quiz?.taskPointId === taskPoint.id)
    || list.find(quiz => quiz?.id === taskPoint.quizId)
    || null;
}

/** 测验对应的 quiz 任务点（反向查找，供完成判定与级联使用）。 */
export function quizTaskPoint(state, quiz) {
  return asArray(state?.taskPoints).find(taskPoint =>
    taskPoint?.type === 'quiz'
    && (taskPoint.id === quiz?.taskPointId || taskPoint.quizId === quiz?.id)) || null;
}

/** 一组任务点对应的测验，供删除任务点/章节时级联清理。 */
export function linkedQuizRecords(state, taskPoints) {
  const taskPointIds = new Set(asArray(taskPoints).map(taskPoint => taskPoint?.id).filter(Boolean));
  if (!taskPointIds.size) return [];
  const linkedIds = new Set(asArray(taskPoints).map(taskPoint => taskPoint?.quizId).filter(Boolean));
  return asArray(state?.quizzes).filter(quiz =>
    taskPointIds.has(quiz?.taskPointId) || linkedIds.has(quiz?.id));
}

function validateLength(text, max, label) {
  if (text.length > max) return fail('INVALID_QUESTION', label + '不能超过 ' + max + ' 个字');
  return null;
}

/**
 * 校验并归一化一道题目。题干、解析必填，单选/多选至少两个不重复的选项，
 * 单选与判断只能有一个正确答案，多选至少两个正确答案。
 */
export function validateQuizQuestion(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fail('INVALID_QUESTION', '题目格式无效');
  }
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';
  if (!QUESTION_TYPES.includes(type)) {
    return fail('INVALID_QUESTION_TYPE', '题型只能是单选题、多选题或判断题');
  }
  const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : '';
  if (!prompt) return fail('INVALID_PROMPT', '请输入题干');
  const promptError = validateLength(prompt, MAX_QUESTION_PROMPT_LENGTH, '题干');
  if (promptError) return promptError;
  const explanation = typeof raw.explanation === 'string' ? raw.explanation.trim() : '';
  if (!explanation) return fail('INVALID_EXPLANATION', '请输入解析');
  const explanationError = validateLength(explanation, MAX_QUIZ_EXPLANATION_LENGTH, '解析');
  if (explanationError) return explanationError;

  let options;
  if (type !== 'boolean') {
    if (!Array.isArray(raw.options)) return fail('INVALID_OPTIONS', '请填写选项');
    options = [];
    for (const item of raw.options) {
      if (typeof item !== 'string') return fail('INVALID_OPTION', '选项格式无效');
      const text = item.trim();
      if (!text) return fail('INVALID_OPTION', '请填写所有选项，或删除多余选项');
      const optionError = validateLength(text, MAX_QUIZ_OPTION_LENGTH, '选项');
      if (optionError) return optionError;
      options.push(text);
    }
    if (options.length < MIN_QUIZ_OPTIONS) {
      return fail('INVALID_OPTIONS', '至少需要 ' + MIN_QUIZ_OPTIONS + ' 个选项');
    }
    if (options.length > MAX_QUIZ_OPTIONS) {
      return fail('INVALID_OPTIONS', '最多只能有 ' + MAX_QUIZ_OPTIONS + ' 个选项');
    }
    if (new Set(options).size !== options.length) {
      return fail('INVALID_OPTION', '选项不能重复');
    }
  }

  const allowedOptions = type === 'boolean' ? BOOLEAN_OPTIONS.length : options.length;
  const rawAnswers = Array.isArray(raw.answer) ? raw.answer : [raw.answer];
  const answer = [];
  for (const item of rawAnswers) {
    if (item === true || item === false) {
      if (type !== 'boolean') return fail('INVALID_ANSWER', '请选择正确答案');
      answer.push(item ? 0 : 1);
      continue;
    }
    const number = Number(item);
    if (!Number.isFinite(number) || !Number.isInteger(number)
      || number < 0 || number >= allowedOptions) {
      return fail('INVALID_ANSWER', '请选择正确答案');
    }
    if (!answer.includes(number)) answer.push(number);
  }
  answer.sort((a, b) => a - b);
  if (!answer.length) return fail('INVALID_ANSWER', '请选择正确答案');
  if (type !== 'multiple' && answer.length !== 1) {
    return fail('INVALID_ANSWER', type === 'boolean' ? '判断题只能有一个正确答案' : '单选题只能有一个正确答案');
  }
  if (type === 'multiple' && answer.length < 2) {
    return fail('INVALID_ANSWER', '多选题至少需要两个正确答案');
  }

  return {
    ok: true,
    question: {
      type,
      prompt,
      ...(options ? { options } : {}),
      answer,
      explanation,
    },
  };
}
