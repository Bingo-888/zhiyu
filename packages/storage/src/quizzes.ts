import { StorageError } from './project.js';

export const MAX_QUIZ_OPTIONS = 4;
/** 每份测验保留的最近作答上限；另以最高正确率记录替换其中一条。 */
export const MAX_QUIZ_ATTEMPTS = 20;
export const QUIZ_BOOLEAN_OPTIONS = ['正确', '错误'] as const;

export type QuizQuestionType = 'single' | 'multiple' | 'boolean';

export interface QuizQuestion {
  id: string;
  type: QuizQuestionType;
  prompt: string;
  options: string[];
  answer: number[];
  explanation: string;
}

export type QuizQuestionInput = Omit<QuizQuestion, 'id'> & { id?: string };

export function quizQuestionOptions(draft: QuizQuestionInput): readonly string[] {
  return draft.type === 'boolean' ? QUIZ_BOOLEAN_OPTIONS : draft.options;
}

export function changeQuizQuestionType(draft: QuizQuestionInput, type: QuizQuestionType): QuizQuestionInput {
  if (draft.type === type) return draft;
  return { ...draft, type, answer: draft.type === 'boolean' || type === 'boolean' ? []
    : type === 'single' ? draft.answer.slice(0, 1) : draft.answer };
}

export function removeQuizQuestionOption(draft: QuizQuestionInput, index: number): QuizQuestionInput {
  return {
    ...draft,
    options: draft.options.filter((_, i) => i !== index),
    answer: draft.answer.filter(i => i !== index).map(i => i > index ? i - 1 : i),
  };
}

export function selectQuizAnswer(type: QuizQuestionType, current: number[], index: number): number[] {
  if (type !== 'multiple') return [index];
  return current.includes(index) ? current.filter(value => value !== index) : [...current, index];
}

export function createQuizQuestionDraft(question?: QuizQuestion): QuizQuestionInput {
  if (question && question.type !== 'boolean') return question;
  return { type: 'single', prompt: '', answer: [], explanation: '', ...question, options: ['', ''] };
}

export function quizTaskSummary(quiz: Quiz) {
  const latest = quiz.attempts[0];
  return `测验 · ${quiz.questions.length} 道题${latest ? ` · 最近成绩：${latest.score} / ${latest.total}` : ''}`;
}

export interface QuizAttempt {
  id: string;
  number: number;
  submittedAt: number;
  score: number;
  total: number;
  results: Array<{ question: QuizQuestion; selected: number[]; correct: boolean }>;
}

export interface Quiz {
  id: string;
  taskPointId: string;
  title: string;
  attemptCount: number;
  questions: QuizQuestion[];
  attempts: QuizAttempt[];
}

function checkedText(input: unknown, limit: number, label: string) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text || text.length > limit) {
    throw new StorageError('INVALID_QUESTION', `${label}不能为空，且不能超过 ${limit} 个字`);
  }
  return text;
}

function validChoices(choices: unknown, optionCount: number): choices is number[] {
  return Array.isArray(choices) && choices.length > 0 && new Set(choices).size === choices.length
    && [...choices].every(choice => Number.isInteger(choice) && choice >= 0 && choice < optionCount);
}

export function normalizeQuizQuestion(input: QuizQuestionInput, id: string): QuizQuestion {
  const type = input?.type;
  if (type !== 'single' && type !== 'multiple' && type !== 'boolean') {
    throw new StorageError('INVALID_QUESTION', '请选择题型');
  }
  const prompt = checkedText(input.prompt, 500, '题干');
  const explanation = checkedText(input.explanation, 1000, '解析');
  if (!Array.isArray(input.options) || input.options.length < 2 || input.options.length > MAX_QUIZ_OPTIONS) {
    throw new StorageError('INVALID_QUESTION', `请填写 2 至 ${MAX_QUIZ_OPTIONS} 个选项`);
  }
  const options = Array.from(input.options, option => checkedText(option, 200, '选项'));
  if (new Set(options).size !== options.length) throw new StorageError('INVALID_QUESTION', '选项不能重复');
  if (type === 'boolean' && (options.length !== 2 || QUIZ_BOOLEAN_OPTIONS.some((option, i) => options[i] !== option))) {
    throw new StorageError('INVALID_QUESTION', '判断题的选项只能是「正确」和「错误」');
  }
  if (!validChoices(input.answer, options.length) || (type === 'multiple' ? input.answer.length < 2 : input.answer.length !== 1)) {
    throw new StorageError('INVALID_QUESTION', type === 'multiple' ? '多选题至少需要两个正确答案' : '请选择唯一的正确答案');
  }
  return { id, type, prompt, options, answer: [...input.answer].sort((a, b) => a - b), explanation };
}

export function gradeQuiz(questions: readonly QuizQuestion[], answers: Record<string, number[]>) {
  if (!questions.length) throw new StorageError('QUIZ_EMPTY', '测验尚无题目');
  if (!answers || Object.keys(answers).length !== questions.length) {
    throw new StorageError('INVALID_ANSWERS', '请全部作答后再提交');
  }
  const results = questions.map(question => {
    const choices = Object.hasOwn(answers, question.id) ? answers[question.id] : null;
    if (!validChoices(choices, question.options.length) || (question.type !== 'multiple' && choices.length !== 1)) {
      throw new StorageError('INVALID_ANSWERS', '请全部作答，并为每题选择有效选项');
    }
    const selected = [...choices].sort((a, b) => a - b);
    const correct = selected.length === question.answer.length && selected.every((choice, i) => choice === question.answer[i]);
    return { question, selected, correct };
  });
  return { results, total: results.length, score: results.filter(result => result.correct).length };
}

export function bestQuizAttempt(attempts: readonly QuizAttempt[]): QuizAttempt | undefined {
  return attempts.reduce<QuizAttempt | undefined>((best, current) => {
    if (!best) return current;
    const rateDifference = current.score * best.total - best.score * current.total;
    return rateDifference > 0 || (rateDifference === 0 && current.score > best.score) ? current : best;
  }, undefined);
}
