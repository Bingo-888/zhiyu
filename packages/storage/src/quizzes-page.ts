import { formatRelativeTime } from './format.js';
import {
  bestQuizAttempt,
  type Quiz,
  type QuizAttempt,
  type QuizQuestionType,
} from './quizzes.js';
import type { Workspace } from './workspace.js';

const QUESTION_TYPE_LABELS: Record<QuizQuestionType, string> = {
  single: '单选',
  multiple: '多选',
  boolean: '判断',
};

const QUESTION_TYPE_ORDER: readonly QuizQuestionType[] = ['single', 'multiple', 'boolean'];

export type ProjectQuizPrimaryAction = 'addQuestion' | 'start' | 'retry';

export type ProjectQuizAttemptView = {
  id: string;
  number: number;
  score: number;
  total: number;
  percent: number;
  correctCount: number;
  wrongCount: number;
  submittedAt: number;
  timeLabel: string;
  isBest: boolean;
  isLatest: boolean;
  isAlsoBestAndLatest: boolean;
};

export type ProjectQuizView = {
  id: string;
  quiz: Quiz;
  title: string;
  taskPointId: string;
  chapterLabel: string;
  questionCount: number;
  typeCounts: Record<QuizQuestionType, number>;
  typeSummary: string;
  status: 'empty' | 'ready' | 'completed';
  statusLabel: '待添加题目' | '尚未作答' | '已完成';
  attemptCount: number;
  best?: ProjectQuizAttemptView;
  latest?: ProjectQuizAttemptView;
  history: ProjectQuizAttemptView[];
  primaryAction: ProjectQuizPrimaryAction;
  primaryLabel: '添加题目' | '开始作答' | '重新作答';
};

export type ProjectQuizzesModel = {
  quizzes: ProjectQuizView[];
  quizCount: number;
  questionCount: number;
  completedCount: number;
  attemptCount: number;
};

export type QuizResultSummary = {
  attemptNumber: number;
  score: number;
  total: number;
  percent: number;
  correctCount: number;
  wrongCount: number;
  status: '全部答对' | '全部答错' | '部分答对';
  statusLabel: string;
  bestLabel: string;
  recentLabel: string;
};

export function quizScorePercent(score: number, total: number): number {
  const safeTotal = Math.max(0, Number(total) || 0);
  const safeScore = Math.min(Math.max(0, Number(score) || 0), safeTotal);
  return safeTotal ? Math.round((safeScore / safeTotal) * 100) : 0;
}

function attemptView(
  attempt: QuizAttempt,
  bestId: string | undefined,
  latestId: string | undefined,
  nowMs: number,
): ProjectQuizAttemptView {
  const correctCount = attempt.results.filter((result) => result.correct).length;
  const isBest = attempt.id === bestId;
  const isLatest = attempt.id === latestId;
  return {
    id: attempt.id,
    number: attempt.number,
    score: attempt.score,
    total: attempt.total,
    percent: quizScorePercent(attempt.score, attempt.total),
    correctCount,
    wrongCount: attempt.results.length - correctCount,
    submittedAt: attempt.submittedAt,
    timeLabel: formatRelativeTime(attempt.submittedAt, nowMs) || '时间未知',
    isBest,
    isLatest,
    isAlsoBestAndLatest: isBest && isLatest,
  };
}

function chapterLabel(
  workspace: Pick<Workspace, 'tasks' | 'chapters'>,
  taskPointId: string,
): string {
  const task = workspace.tasks.find((item) => item.id === taskPointId);
  if (!task) return '章节已不存在';
  const titles: string[] = [];
  const seen = new Set<string>();
  let chapter = workspace.chapters.find((item) => item.id === task.chapter_id);
  while (chapter && !seen.has(chapter.id)) {
    titles.unshift(chapter.title);
    seen.add(chapter.id);
    chapter = workspace.chapters.find((item) => item.id === chapter?.parent_id);
  }
  return titles.join(' / ') || '章节已不存在';
}

function typeCounts(quiz: Quiz): Record<QuizQuestionType, number> {
  const counts: Record<QuizQuestionType, number> = {
    single: 0,
    multiple: 0,
    boolean: 0,
  };
  for (const question of quiz.questions) counts[question.type]++;
  return counts;
}

function typeSummary(counts: Record<QuizQuestionType, number>): string {
  const parts = QUESTION_TYPE_ORDER
    .filter((type) => counts[type] > 0)
    .map((type) => `${QUESTION_TYPE_LABELS[type]} ${counts[type]}`);
  return parts.length ? parts.join(' · ') : '暂无题型';
}

export function buildProjectQuizzes(
  workspace: Pick<Workspace, 'quizzes' | 'tasks' | 'chapters'>,
  now: Date | number = Date.now(),
): ProjectQuizzesModel {
  const nowMs = now instanceof Date ? now.getTime() : now;
  const quizzes = [...workspace.quizzes].map((quiz): ProjectQuizView => {
    const best = bestQuizAttempt(quiz.attempts);
    const sorted = [...quiz.attempts].sort((a, b) => b.number - a.number);
    const latest = sorted[0];
    const history = sorted.map((attempt) =>
      attemptView(attempt, best?.id, latest?.id, nowMs),
    );
    const counts = typeCounts(quiz);
    const questionCount = quiz.questions.length;
    const status: ProjectQuizView['status'] =
      questionCount === 0 ? 'empty' : quiz.attemptCount > 0 ? 'completed' : 'ready';
    const primaryAction: ProjectQuizPrimaryAction =
      questionCount === 0 ? 'addQuestion' : quiz.attemptCount > 0 ? 'retry' : 'start';
    return {
      id: quiz.id,
      quiz,
      title: quiz.title,
      taskPointId: quiz.taskPointId,
      chapterLabel: chapterLabel(workspace, quiz.taskPointId),
      questionCount,
      typeCounts: counts,
      typeSummary: typeSummary(counts),
      status,
      statusLabel:
        status === 'empty' ? '待添加题目' : status === 'completed' ? '已完成' : '尚未作答',
      attemptCount: quiz.attemptCount,
      best: history.find((attempt) => attempt.isBest),
      latest: history.find((attempt) => attempt.isLatest),
      history,
      primaryAction,
      primaryLabel:
        primaryAction === 'addQuestion'
          ? '添加题目'
          : primaryAction === 'retry'
            ? '重新作答'
            : '开始作答',
    };
  });
  return {
    quizzes,
    quizCount: quizzes.length,
    questionCount: quizzes.reduce((sum, quiz) => sum + quiz.questionCount, 0),
    completedCount: quizzes.filter((quiz) => quiz.status === 'completed').length,
    attemptCount: quizzes.reduce((sum, quiz) => sum + quiz.attemptCount, 0),
  };
}

function scoreLabel(attempt: QuizAttempt | undefined): string {
  if (!attempt) return '暂无';
  return `${attempt.score} / ${attempt.total}（${quizScorePercent(attempt.score, attempt.total)}%）`;
}

export function quizResultSummary(
  quiz: Quiz,
  result: QuizAttempt,
): QuizResultSummary {
  const attempts = [
    result,
    ...quiz.attempts.filter((attempt) => attempt.id !== result.id),
  ].sort((a, b) => b.number - a.number);
  const latest = attempts[0];
  const best = bestQuizAttempt(attempts);
  const correctCount = result.results.filter((item) => item.correct).length;
  const wrongCount = result.results.length - correctCount;
  const status: QuizResultSummary['status'] =
    wrongCount === 0 ? '全部答对' : correctCount === 0 ? '全部答错' : '部分答对';
  return {
    attemptNumber: result.number,
    score: result.score,
    total: result.total,
    percent: quizScorePercent(result.score, result.total),
    correctCount,
    wrongCount,
    status,
    statusLabel:
      status === '全部答对'
        ? `全部答对，共 ${correctCount} 题`
        : status === '全部答错'
          ? `全部答错，共 ${wrongCount} 题`
          : `答对 ${correctCount} 题，答错 ${wrongCount} 题`,
    bestLabel: scoreLabel(best),
    recentLabel: scoreLabel(latest),
  };
}
