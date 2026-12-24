import { dueCards, type CardReviewLog, type CardSchedule } from './cards.js';
import { cardDueState, isCardReviewedInApp, type Card, type Deck } from './decks.js';
import type { Project } from './types.js';
import type { QuizQuestion, QuizQuestionType } from './quizzes.js';

export type InsightRangePreset = 'thisWeek';

export type InsightRange = {
  preset: InsightRangePreset;

  startMs: number;

  endExclusiveMs: number;
  nowMs: number;
  label: '本周至今';
  timeBasis: 'device-local';
};

export type InsightQuestionSnapshot = Pick<
  QuizQuestion,
  'id' | 'type' | 'prompt' | 'options' | 'answer'
>;

export type InsightAttemptResult = {
  question: InsightQuestionSnapshot;
  selected: number[];
  correct: boolean;
};

export type LearningInsightFacts = {
  projects: readonly Pick<Project, 'id' | 'title'>[];
  decks: readonly Pick<Deck, 'id' | 'projectId' | 'title'>[];
  cards: readonly Pick<
    Card,
    'id' | 'projectId' | 'deckId' | 'front' | 'suspended' | 'schedule' | 'reviews'
  >[];
  submissions: readonly {
    id: string;
    projectId: string;
    quizId: string;
    quizTitle: string;
    attemptCount: number;
    number: number;
    submittedAt: number;
    score: number;
    total: number;
    results: readonly InsightAttemptResult[];
  }[];
};

export type InsightRatingKey = 'again' | 'hard' | 'good' | 'easy';
export type InsightRatings = Record<InsightRatingKey, number>;

export const INSIGHT_RATING_DEFS: readonly {
  key: InsightRatingKey;
  rating: 1 | 2 | 3 | 4;
  label: '重来' | '困难' | '良好' | '简单';
}[] = [
  { key: 'again', rating: 1, label: '重来' },
  { key: 'hard', rating: 2, label: '困难' },
  { key: 'good', rating: 3, label: '良好' },
  { key: 'easy', rating: 4, label: '简单' },
];

export const INSIGHT_ATTENTION_MIN_REVIEWS = 3;
export const INSIGHT_ATTENTION_MIN_STRUGGLES = 2;
export const INSIGHT_ATTENTION_LIMIT = 5;
export const INSIGHT_ERROR_FOCUS_LIMIT = 5;

export type InsightShare = {
  numerator: number;
  denominator: number;

  percent: number | null;
};

export function insightShare(numerator: number, denominator: number): InsightShare {
  const n = Number.isFinite(numerator) ? Math.max(0, numerator) : 0;
  const d = Number.isFinite(denominator) ? Math.max(0, denominator) : 0;
  return { numerator: n, denominator: d, percent: d > 0 ? Math.round((n * 100) / d) : null };
}

function validNowMs(value: number): number {
  return Number.isFinite(value) ? value : Date.now();
}





export function resolveInsightRange(
  nowMs: number = Date.now(),
  preset: InsightRangePreset = 'thisWeek',
): InsightRange {
  const normalizedNow = validNowMs(nowMs);
  const now = new Date(normalizedNow);
  const weekdayFromMonday = (now.getDay() + 6) % 7;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - weekdayFromMonday);
  void preset;
  return {
    preset: 'thisWeek',
    startMs: monday.getTime(),
    endExclusiveMs: normalizedNow + 1,
    nowMs: normalizedNow,
    label: '本周至今',
    timeBasis: 'device-local',
  };
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

function twoDigits(value: number) {
  return String(value).padStart(2, '0');
}

export function formatInsightDateLabel(timestampMs: number, referenceMs?: number): string {
  const date = new Date(timestampMs);
  if (!Number.isFinite(date.getTime())) return '';
  const base = `${date.getMonth() + 1}月${date.getDate()}日`;
  if (referenceMs !== undefined && Number.isFinite(referenceMs)) {
    const reference = new Date(referenceMs);
    if (Number.isFinite(reference.getTime()) && reference.getFullYear() !== date.getFullYear()) {
      return `${date.getFullYear()}年${base}`;
    }
  }
  return base;
}


export function formatInsightRange(range: InsightRange): string {
  const start = new Date(range.startMs);
  const end = new Date(range.nowMs);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return '';
  const left = `${formatInsightDateLabel(range.startMs, range.nowMs)}（${WEEKDAYS[start.getDay()]}）${twoDigits(start.getHours())}:${twoDigits(start.getMinutes())}`;
  const right = `${formatInsightDateLabel(range.nowMs, range.startMs)}（${WEEKDAYS[end.getDay()]}）${twoDigits(end.getHours())}:${twoDigits(end.getMinutes())}`;
  return `${left} 至 ${right}`;
}

function textOrder(left: string, right: string) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function emptyRatings(): InsightRatings {
  return { again: 0, hard: 0, good: 0, easy: 0 };
}

function ratingKey(rating: number): InsightRatingKey | null {
  if (rating === 1) return 'again';
  if (rating === 2) return 'hard';
  if (rating === 3) return 'good';
  if (rating === 4) return 'easy';
  return null;
}

function reviewTime(log: CardReviewLog): number {
  const time = new Date(log?.review as unknown as string | number | Date).getTime();
  return Number.isFinite(time) ? time : NaN;
}

export type InsightProjectActivity = {
  projectId: string;
  projectTitle: string;
  totalReviews: number;
  distinctCards: number;
  ratings: InsightRatings;
};

export type InsightReviewActivity = {
  totalReviews: number;
  distinctCards: number;
  ratings: InsightRatings;
  byProject: InsightProjectActivity[];
  attentionCards: InsightAttentionCard[];
  attentionTotal: number;
};

export type InsightAttentionCard = {
  cardId: string;
  front: string;
  projectId: string;
  projectTitle: string;
  deckId: string;
  deckTitle: string;
  totalReviews: number;
  againCount: number;
  hardCount: number;
  lastStruggleAt: number | null;
};

export type InsightDueDay = {
  key: string;

  label: string;
  isTomorrow: boolean;
  startMs: number;
  endExclusiveMs: number;
  count: number;
};

export type InsightDueSnapshot = {
  cardCount: number;
  suspendedCount: number;

  neverReviewedInAppCount: number;
  currentDue: number;

  reviewDue: number;

  newDue: number;

  laterToday: number;

  upcomingDays: InsightDueDay[];
  upcomingTotal: number;
};

export type InsightAttemptSummary = {
  attemptId: string;
  number: number;
  submittedAt: number;
  score: number;
  total: number;
  percent: number | null;
};

export type InsightQuizRecord = {
  quizId: string;
  projectId: string;
  projectTitle: string;
  quizTitle: string;

  attemptCount: number;

  retainedCount: number;
  historyIncomplete: boolean;

  latest: InsightAttemptSummary;

  best: InsightAttemptSummary;

  retainedAttemptsInRange: number;
};

export type InsightWrongSelection = {
  label: string;
  count: number;
};

export type InsightErrorFocus = {
  key: string;
  projectId: string;
  projectTitle: string;
  quizId: string;
  quizTitle: string;
  questionId: string;
  prompt: string;
  type: QuizQuestionType;
  typeLabel: '单选' | '多选' | '判断';
  wrongCount: number;
  seenCount: number;
  lastWrongAt: number;
  wrongSelections: InsightWrongSelection[];
  correctAnswerLabel: string;
};

export type InsightQuizSummary = {

  retainedAttemptsInRange: number;

  quizCount: number;
  correctAnswers: number;
  answeredQuestions: number;
  accuracy: InsightShare;

  historyTruncated: boolean;
  quizzes: InsightQuizRecord[];
  errorFocus: InsightErrorFocus[];
  errorFocusTotal: number;
};

export type LearningInsights = {
  range: InsightRange;

  projectCount: number;
  hasAnyActivity: boolean;
  review: InsightReviewActivity;
  due: InsightDueSnapshot;
  quiz: InsightQuizSummary;
};

function normalizeSnapshotResult(result: InsightAttemptResult): InsightAttemptResult | null {
  const question = result?.question;
  if (!question || typeof question !== 'object') return null;
  if (question.type !== 'single' && question.type !== 'multiple' && question.type !== 'boolean') return null;
  if (typeof question.prompt !== 'string') return null;
  if (!Array.isArray(question.options) || question.options.some((option) => typeof option !== 'string')) return null;
  if (!Array.isArray(question.answer) || question.answer.some((index) => !Number.isInteger(index))) return null;
  if (typeof result.correct !== 'boolean') return null;
  const selected = Array.isArray(result.selected)
    ? result.selected.filter((index): index is number => Number.isInteger(index))
    : [];
  return {
    question: {
      id: typeof question.id === 'string' ? question.id : '',
      type: question.type,
      prompt: question.prompt,
      options: [...question.options],
      answer: [...question.answer],
    },
    selected,
    correct: result.correct,
  };
}

function optionLabel(type: QuizQuestionType, options: readonly string[], index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= options.length) return '';
  return type === 'boolean' ? options[index] : `${String.fromCharCode(65 + index)}. ${options[index]}`;
}

function attemptSummary(attempt: LearningInsightFacts['submissions'][number]): InsightAttemptSummary {
  return {
    attemptId: attempt.id,
    number: attempt.number,
    submittedAt: attempt.submittedAt,
    score: attempt.score,
    total: attempt.total,
    percent: insightShare(attempt.score, attempt.total).percent,
  };
}





export function buildLearningInsights(facts: LearningInsightFacts, range: InsightRange): LearningInsights {
  const projects = new Map<string, Pick<Project, 'id' | 'title'>>();
  for (const project of facts.projects ?? []) {
    if (project && typeof project.id === 'string' && !projects.has(project.id)) {
      projects.set(project.id, { id: project.id, title: project.title?.trim() || '未命名项目' });
    }
  }
  const decks = new Map<string, Pick<Deck, 'id' | 'projectId' | 'title'>>();
  for (const deck of facts.decks ?? []) {
    if (deck && typeof deck.id === 'string' && !decks.has(deck.id)) decks.set(deck.id, deck);
  }
  const activeCards = (facts.cards ?? []).filter(
    (card) => card && typeof card.id === 'string' && projects.has(card.projectId),
  );


  const ratings = emptyRatings();
  const byProject = new Map<string, InsightProjectActivity>();
  const attention: InsightAttentionCard[] = [];
  let totalReviews = 0;
  let distinctCards = 0;
  for (const card of activeCards) {
    const reviewLogs = (card.reviews ?? []).filter((log) => {
      if (!log || log.imported === true) return false;
      const key = ratingKey(Number(log.rating));
      if (!key) return false;
      const time = reviewTime(log);
      return time >= range.startMs && time < range.endExclusiveMs;
    });
    if (reviewLogs.length === 0) continue;
    distinctCards += 1;
    const project = projects.get(card.projectId)!;
    let projectActivity = byProject.get(card.projectId);
    if (!projectActivity) {
      projectActivity = {
        projectId: card.projectId,
        projectTitle: project.title,
        totalReviews: 0,
        distinctCards: 0,
        ratings: emptyRatings(),
      };
      byProject.set(card.projectId, projectActivity);
    }
    projectActivity.totalReviews += reviewLogs.length;
    projectActivity.distinctCards += 1;
    totalReviews += reviewLogs.length;

    let againCount = 0;
    let hardCount = 0;
    let lastStruggleAt: number | null = null;
    for (const log of reviewLogs) {
      const key = ratingKey(Number(log.rating))!;
      ratings[key] += 1;
      projectActivity.ratings[key] += 1;
      const time = reviewTime(log);
      if (key === 'again') againCount += 1;
      if (key === 'hard') hardCount += 1;
      if ((key === 'again' || key === 'hard') && (lastStruggleAt === null || time > lastStruggleAt)) {
        lastStruggleAt = time;
      }
    }
    if (
      reviewLogs.length >= INSIGHT_ATTENTION_MIN_REVIEWS &&
      againCount + hardCount >= INSIGHT_ATTENTION_MIN_STRUGGLES
    ) {
      const deck = decks.get(card.deckId);
      attention.push({
        cardId: card.id,
        front: card.front?.trim() || '未命名卡片',
        projectId: card.projectId,
        projectTitle: project.title,
        deckId: card.deckId,
        deckTitle: deck?.title?.trim() || '未命名牌组',
        totalReviews: reviewLogs.length,
        againCount,
        hardCount,
        lastStruggleAt,
      });
    }
  }
  const projectActivity = [...byProject.values()].sort(
    (left, right) =>
      right.totalReviews - left.totalReviews ||
      textOrder(left.projectTitle, right.projectTitle) ||
      textOrder(left.projectId, right.projectId),
  );
  attention.sort(
    (left, right) =>
      right.againCount - left.againCount ||
      right.hardCount - left.hardCount ||
      (right.lastStruggleAt ?? -Infinity) - (left.lastStruggleAt ?? -Infinity) ||
      textOrder(left.cardId, right.cardId),
  );


  const now = new Date(range.nowMs);
  const due = dueCards(activeCards, now);
  let reviewDue = 0;
  for (const card of due) {
    if (cardDueState(card, range.nowMs) !== 'new') reviewDue += 1;
  }
  const newDue = due.length - reviewDue;
  const nowDate = new Date(range.nowMs);
  const tomorrowStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() + 1).getTime();
  const dueTime = (card: Pick<Card, 'schedule'>) => new Date(card.schedule?.due as unknown as string | number | Date).getTime();
  const activeScheduled = activeCards.filter((card) => !card.suspended && Number.isFinite(dueTime(card)));
  const laterToday = activeScheduled.filter((card) => {
    const at = dueTime(card);
    return at > range.nowMs && at < tomorrowStart;
  }).length;
  const upcomingDays: InsightDueDay[] = [];
  for (let offset = 1; offset <= 7; offset += 1) {
    const day = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() + offset);
    const next = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() + offset + 1);
    const startMs = day.getTime();
    const endExclusiveMs = next.getTime();
    upcomingDays.push({
      key: `${day.getFullYear()}-${twoDigits(day.getMonth() + 1)}-${twoDigits(day.getDate())}`,
      label: `${day.getMonth() + 1}月${day.getDate()}日（${WEEKDAYS[day.getDay()]}）`,
      isTomorrow: offset === 1,
      startMs,
      endExclusiveMs,
      count: activeScheduled.filter((card) => {
        const at = dueTime(card);
        return at >= startMs && at < endExclusiveMs;
      }).length,
    });
  }
  const upcomingTotal = upcomingDays.reduce((sum, day) => sum + day.count, 0);


  type GroupedQuiz = {
    quizId: string;
    projectId: string;
    quizTitle: string;
    attemptCount: number;
    attempts: LearningInsightFacts['submissions'][number][];
  };
  const grouped = new Map<string, GroupedQuiz>();
  for (const submission of facts.submissions ?? []) {
    if (!submission || !projects.has(submission.projectId) || typeof submission.id !== 'string') continue;
    const existing = grouped.get(submission.quizId);
    if (existing) existing.attempts.push(submission);
    else {
      grouped.set(submission.quizId, {
        quizId: submission.quizId,
        projectId: submission.projectId,
        quizTitle: submission.quizTitle?.trim() || '未命名测验',
        attemptCount: Math.max(0, Number(submission.attemptCount) || 0),
        attempts: [submission],
      });
    }
  }
  type MutableFocus = Omit<InsightErrorFocus, 'wrongSelections'> & {
    wrongSelectionCounts: Map<string, number>;
  };
  const focus = new Map<string, MutableFocus>();
  const quizzes: InsightQuizRecord[] = [];
  let retainedAttemptsInRange = 0;
  let correctAnswers = 0;
  let answeredQuestions = 0;
  let historyTruncated = false;
  for (const group of grouped.values()) {
    const project = projects.get(group.projectId)!;
    const retainedCount = group.attempts.length;
    const attemptCount = group.attemptCount;
    const inRange = group.attempts.filter((attempt) => {
      const time = Number(attempt.submittedAt);
      return Number.isFinite(time) && time >= range.startMs && time < range.endExclusiveMs;
    });
    if (inRange.length === 0) continue;
    const newestFirst = [...group.attempts].sort(
      (left, right) =>
        (right.number || 0) - (left.number || 0) ||
        (right.submittedAt || 0) - (left.submittedAt || 0) ||
        textOrder(right.id, left.id),
    );
    const latest = newestFirst[0];
    let best = latest;
    for (const current of newestFirst.slice(1)) {
      const rateDifference = current.score * best.total - best.score * current.total;
      if (rateDifference > 0 || (rateDifference === 0 && current.score > best.score)) best = current;
    }
    const historyIncomplete = attemptCount > retainedCount;
    historyTruncated = historyTruncated || historyIncomplete;
    quizzes.push({
      quizId: group.quizId,
      projectId: group.projectId,
      projectTitle: project.title,
      quizTitle: group.quizTitle,
      attemptCount,
      retainedCount,
      historyIncomplete,
      latest: attemptSummary(latest),
      best: attemptSummary(best),
      retainedAttemptsInRange: inRange.length,
    });
    retainedAttemptsInRange += inRange.length;
    for (const attempt of inRange) {
      correctAnswers += Number(attempt.score) || 0;
      answeredQuestions += Math.max(0, Number(attempt.total) || 0);
      for (const rawResult of attempt.results ?? []) {
        const result = normalizeSnapshotResult(rawResult);
        if (!result) continue;
        const { question } = result;
        const typeLabel: InsightErrorFocus['typeLabel'] =
          question.type === 'multiple' ? '多选' : question.type === 'boolean' ? '判断' : '单选';
        const fingerprint = JSON.stringify([
          question.id,
          question.type,
          question.prompt,
          question.options,
          question.answer,
        ]);
        const key = `${group.projectId}\u0000${group.quizId}\u0000${fingerprint}`;
        let entry = focus.get(key);
        if (!entry) {
          const answerLabels = [...new Set(question.answer)]
            .sort((left, right) => left - right)
            .map((index) => optionLabel(question.type, question.options, index))
            .filter(Boolean);
          entry = {
            key,
            projectId: group.projectId,
            projectTitle: project.title,
            quizId: group.quizId,
            quizTitle: group.quizTitle,
            questionId: question.id,
            prompt: question.prompt.trim() || '（提交快照中没有题干）',
            type: question.type,
            typeLabel,
            wrongCount: 0,
            seenCount: 0,
            lastWrongAt: attempt.submittedAt,
            wrongSelectionCounts: new Map<string, number>(),
            correctAnswerLabel: answerLabels.join('、'),
          };
          focus.set(key, entry);
        }
        entry.seenCount += 1;
        if (result.correct === false) {
          entry.wrongCount += 1;
          entry.lastWrongAt = Math.max(entry.lastWrongAt, Number(attempt.submittedAt) || 0);
          const selectedLabels = [...new Set(result.selected)]
            .sort((left, right) => left - right)
            .map((index) => optionLabel(question.type, question.options, index))
            .filter(Boolean);
          for (const label of selectedLabels) {
            entry.wrongSelectionCounts.set(label, (entry.wrongSelectionCounts.get(label) ?? 0) + 1);
          }
        }
      }
    }
  }
  quizzes.sort(
    (left, right) =>
      right.latest.submittedAt - left.latest.submittedAt ||
      textOrder(left.projectTitle, right.projectTitle) ||
      textOrder(left.quizTitle, right.quizTitle) ||
      textOrder(left.quizId, right.quizId),
  );
  const wrongEntries = [...focus.values()].filter((entry) => entry.wrongCount > 0);
  wrongEntries.sort(
    (left, right) =>
      right.wrongCount - left.wrongCount ||
      right.lastWrongAt - left.lastWrongAt ||
      textOrder(left.key, right.key),
  );
  const errorFocus: InsightErrorFocus[] = wrongEntries.slice(0, INSIGHT_ERROR_FOCUS_LIMIT).map((entry) => ({
    key: entry.key,
    projectId: entry.projectId,
    projectTitle: entry.projectTitle,
    quizId: entry.quizId,
    quizTitle: entry.quizTitle,
    questionId: entry.questionId,
    prompt: entry.prompt,
    type: entry.type,
    typeLabel: entry.typeLabel,
    wrongCount: entry.wrongCount,
    seenCount: entry.seenCount,
    lastWrongAt: entry.lastWrongAt,
    wrongSelections: [...entry.wrongSelectionCounts.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((left, right) => right.count - left.count || textOrder(left.label, right.label)),
    correctAnswerLabel: entry.correctAnswerLabel,
  }));

  const review: InsightReviewActivity = {
    totalReviews,
    distinctCards,
    ratings,
    byProject: projectActivity,
    attentionCards: attention.slice(0, INSIGHT_ATTENTION_LIMIT),
    attentionTotal: attention.length,
  };
  const dueSnapshot: InsightDueSnapshot = {
    cardCount: activeCards.length,
    suspendedCount: activeCards.filter((card) => card.suspended).length,
    neverReviewedInAppCount: activeCards.filter(
      (card) => !card.suspended && !isCardReviewedInApp(card),
    ).length,
    currentDue: due.length,
    reviewDue,
    newDue,
    laterToday,
    upcomingDays,
    upcomingTotal,
  };
  const quiz: InsightQuizSummary = {
    retainedAttemptsInRange,
    quizCount: quizzes.length,
    correctAnswers,
    answeredQuestions,
    accuracy: insightShare(correctAnswers, answeredQuestions),
    historyTruncated,
    quizzes,
    errorFocus,
    errorFocusTotal: wrongEntries.length,
  };
  return {
    range,
    projectCount: projects.size,
    hasAnyActivity: totalReviews > 0 || retainedAttemptsInRange > 0,
    review,
    due: dueSnapshot,
    quiz,
  };
}
