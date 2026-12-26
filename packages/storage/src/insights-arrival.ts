import {
  searchArrivalActionLabel,
  serializeSearchArrival,
  type SearchArrival,
} from './search-arrival.js';
import type {
  InsightAttentionCard,
  InsightErrorFocus,
  InsightQuizRecord,
} from './insights.js';

export type InsightEntryKind = 'card' | 'quiz' | 'error';

export type InsightEntryTarget = {
  key: string;
  kind: InsightEntryKind;
  projectId: string;
  destination: 'cards' | 'quizzes';
  arrival: SearchArrival;
  actionLabel: string;
};

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(value);
}

export function insightEntryReturnKey(kind: InsightEntryKind, id: string): string {
  return `${kind}:${encodeURIComponent(id)}`;
}

export function insightAttentionTarget(
  card: Pick<InsightAttentionCard, 'projectId' | 'cardId'>,
): InsightEntryTarget | null {
  if (!validId(card?.projectId) || !validId(card?.cardId)) return null;
  const arrival: SearchArrival = { kind: 'card', id: card.cardId };
  if (!serializeSearchArrival(arrival)) return null;
  return {
    key: insightEntryReturnKey('card', card.cardId),
    kind: 'card',
    projectId: card.projectId,
    destination: 'cards',
    arrival,
    actionLabel: searchArrivalActionLabel(arrival),
  };
}

export function insightQuizTarget(
  quiz: Pick<InsightQuizRecord, 'projectId' | 'quizId'>,
): InsightEntryTarget | null {
  if (!validId(quiz?.projectId) || !validId(quiz?.quizId)) return null;
  const arrival: SearchArrival = { kind: 'quiz', id: quiz.quizId };
  if (!serializeSearchArrival(arrival)) return null;
  return {
    key: insightEntryReturnKey('quiz', quiz.quizId),
    kind: 'quiz',
    projectId: quiz.projectId,
    destination: 'quizzes',
    arrival,
    actionLabel: searchArrivalActionLabel(arrival),
  };
}

export function insightErrorFocusTarget(
  entry: Pick<InsightErrorFocus, 'key' | 'projectId' | 'quizId' | 'questionId'>,
): InsightEntryTarget | null {
  if (
    !validId(entry?.projectId) ||
    !validId(entry?.quizId) ||
    typeof entry?.key !== 'string' ||
    entry.key.length === 0
  ) {
    return null;
  }
  const arrival: SearchArrival = validId(entry.questionId)
    ? { kind: 'question', id: entry.questionId, parentId: entry.quizId }
    : { kind: 'quiz', id: entry.quizId };
  if (!serializeSearchArrival(arrival)) return null;
  return {
    key: insightEntryReturnKey('error', entry.key),
    kind: 'error',
    projectId: entry.projectId,
    destination: 'quizzes',
    arrival,
    actionLabel: searchArrivalActionLabel(arrival),
  };
}
