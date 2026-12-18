import { createEmptyCard, Rating, State } from 'ts-fsrs';
import type { CardReviewLog, CardSchedule } from './cards.js';

export const MAX_DECK_TITLE_LENGTH = 120;
export const MAX_CARD_TEXT_LENGTH = 2000;
export const MAX_CARD_BASIS_LENGTH = 300;
export const MAX_CARD_TAGS = 20;
export const MAX_ANKI_KEY_LENGTH = 300;
export const MAX_IMPORTED_CARDS = 2000;
export const MAX_GENERATED_CARDS = 50;

export interface Deck {
  id: string;
  projectId: string;
  taskPointId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface Card {
  id: string;
  projectId: string;
  deckId: string;
  front: string;
  back: string;
  basis?: string;
  /** 由项目摘录转为卡片时的真实来源标注 id；导入、AI 与普通建卡没有此关系。 */
  sourceAnnotationId?: string;
  suspended: boolean;
  schedule: CardSchedule;
  reviews: CardReviewLog[];
  ankiKey?: string;
  tags?: string[];
  createdAt: number;
  updatedAt: number;
}

export type CardDueState = 'suspended' | 'new' | 'due' | 'later';

const DUE_LABELS: Record<CardDueState, string> = {
  suspended: '已暂停',
  new: '新卡片',
  due: '待复习',
  later: '未到期',
};

const FSRS_STATES = new Set<number>([State.New, State.Learning, State.Review, State.Relearning]);
const FSRS_RATINGS = new Set<number>([Rating.Again, Rating.Hard, Rating.Good, Rating.Easy]);

type ValidationResult<K extends string, V> =
  | ({ ok: true } & Record<K, V>)
  | { ok: false; code: string; error: string };

function timestampOf(value: unknown): number {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : Date.now();
  if (typeof value === 'number') return Number.isFinite(value) ? value : Date.now();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : Date.now();
  }
  return Date.now();
}

function clampedNumber(value: unknown, fallback: number, round = false): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  const clamped = Math.max(0, number);
  return round ? Math.round(clamped) : clamped;
}

export function validateDeckTitle(rawTitle: unknown): ValidationResult<'title', string> {
  if (typeof rawTitle !== 'string') {
    return { ok: false, code: 'INVALID_TITLE', error: '请输入牌组名称' };
  }
  const title = rawTitle.trim();
  if (!title) {
    return { ok: false, code: 'INVALID_TITLE', error: '请输入牌组名称' };
  }
  if (title.length > MAX_DECK_TITLE_LENGTH) {
    return { ok: false, code: 'INVALID_TITLE', error: `牌组名称不能超过 ${MAX_DECK_TITLE_LENGTH} 个字` };
  }
  return { ok: true, title };
}

export function validateCardText(rawText: unknown, label = '内容'): ValidationResult<'text', string> {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, code: 'INVALID_CARD_TEXT', error: `请填写卡片${label}` };
  }
  const text = rawText.trim();
  if (text.length > MAX_CARD_TEXT_LENGTH) {
    return { ok: false, code: 'INVALID_CARD_TEXT', error: `卡片${label}不能超过 ${MAX_CARD_TEXT_LENGTH} 个字` };
  }
  return { ok: true, text };
}

export function validateCardBasis(rawText: unknown): ValidationResult<'text', string> {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, code: 'INVALID_CARD_BASIS', error: '请填写卡片依据' };
  }
  const text = rawText.trim();
  if (text.length > MAX_CARD_BASIS_LENGTH) {
    return { ok: false, code: 'INVALID_CARD_BASIS', error: `卡片依据不能超过 ${MAX_CARD_BASIS_LENGTH} 个字` };
  }
  return { ok: true, text };
}

export function emptyCardSchedule(now: number | Date = Date.now()): CardSchedule {
  return createEmptyCard(new Date(timestampOf(now)));
}

export function normalizeCardSchedule(raw: unknown, now: number | Date = Date.now()): CardSchedule {
  const base = emptyCardSchedule(now);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const obj = raw as Record<string, unknown>;
  const state = Number(obj.state);
  const due = new Date(obj.due as string | number | Date);
  if (!FSRS_STATES.has(state) || !Number.isFinite(due.getTime())) return base;
  const lastReview = obj.last_review ? new Date(obj.last_review as string | number | Date) : null;
  return {
    ...base,
    due,
    state: state as State,
    stability: clampedNumber(obj.stability, base.stability),
    difficulty: clampedNumber(obj.difficulty, base.difficulty),
    elapsed_days: clampedNumber(obj.elapsed_days, base.elapsed_days, true),
    scheduled_days: clampedNumber(obj.scheduled_days, base.scheduled_days, true),
    reps: clampedNumber(obj.reps, base.reps, true),
    lapses: clampedNumber(obj.lapses, base.lapses, true),
    learning_steps: clampedNumber(obj.learning_steps, base.learning_steps, true),
    ...(lastReview && Number.isFinite(lastReview.getTime()) ? { last_review: lastReview } : {}),
  };
}

export function normalizeReviewLogs(raw: unknown): CardReviewLog[] {
  if (!Array.isArray(raw)) return [];
  const logs: CardReviewLog[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const rating = Number(obj.rating);
    const review = new Date(obj.review as string | number | Date);
    if (!FSRS_RATINGS.has(rating) || !Number.isFinite(review.getTime())) continue;
    const state = Number(obj.state);
    const due = obj.due ? new Date(obj.due as string | number | Date) : new Date(review.getTime());
    logs.push({
      rating: rating as Rating,
      state: FSRS_STATES.has(state) ? (state as State) : State.New,
      review,
      due: Number.isFinite(due.getTime()) ? due : review,
      stability: clampedNumber(obj.stability, 0),
      difficulty: clampedNumber(obj.difficulty, 0),
      elapsed_days: clampedNumber(obj.elapsed_days, 0, true),
      last_elapsed_days: clampedNumber(obj.last_elapsed_days, 0, true),
      scheduled_days: clampedNumber(obj.scheduled_days, 0, true),
      learning_steps: clampedNumber(obj.learning_steps, 0, true),
      ...(obj.imported === true ? { imported: true } : {}),
    });
  }
  return logs;
}

export function sortDecks<T extends { id: string; createdAt?: number }>(decks: readonly T[]): T[] {
  return [...decks]
    .filter((deck) => deck && typeof deck.id === 'string')
    .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0) || a.id.localeCompare(b.id));
}

export function deckCards<T extends { id: string; deckId: string; createdAt?: number }>(
  cards: readonly T[],
  deckId: string,
): T[] {
  return cards
    .filter((card) => card?.deckId === deckId)
    .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0) || a.id.localeCompare(b.id));
}

export function isCardReviewed(card: Pick<Card, 'reviews'> | null | undefined): boolean {
  return Array.isArray(card?.reviews) && card.reviews.length > 0;
}

/** 卡片是否在应用内经过实际复习（导入的 Anki 历史不视作应用内复习）。 */
export function isCardReviewedInApp(card: Pick<Card, 'reviews'> | null | undefined): boolean {
  return Array.isArray(card?.reviews) && card.reviews.some((log) => !log?.imported);
}

export function cardDueState(
  card: Pick<Card, 'suspended' | 'reviews' | 'schedule'>,
  now: Date | number = new Date(),
): CardDueState {
  if (card?.suspended) return 'suspended';
  if (!isCardReviewed(card) || Number(card?.schedule?.state) === State.New) return 'new';
  const due = new Date(card.schedule.due).getTime();
  if (!Number.isFinite(due)) return 'new';
  return due <= timestampOf(now) ? 'due' : 'later';
}

export function cardDueLabel(
  card: Pick<Card, 'suspended' | 'reviews' | 'schedule'>,
  now: Date | number = new Date(),
): string {
  return DUE_LABELS[cardDueState(card, now)] ?? DUE_LABELS.new;
}

export function deckProgress(
  deck: { id: string } | null | undefined,
  cards: readonly Pick<Card, 'id' | 'deckId' | 'reviews' | 'createdAt'>[],
): { total: number; reviewed: number; percent: number } {
  if (!deck) return { total: 0, reviewed: 0, percent: 0 };
  const list = deckCards(cards, deck.id);
  const total = list.length;
  // Progress is the learning the user completed here. Imported Anki history
  // still drives scheduling, but it must not claim a task is complete before
  // the user actually reviews in this app.
  const reviewed = list.filter(isCardReviewedInApp).length;
  return {
    total,
    reviewed,
    percent: total ? Math.round((reviewed / total) * 100) : 0,
  };
}

export function deckComplete(
  deck: { id: string } | null | undefined,
  cards: readonly Pick<Card, 'id' | 'deckId' | 'reviews' | 'createdAt'>[],
): boolean {
  if (!deck) return false;
  const list = deckCards(cards, deck.id);
  return list.length > 0 && list.every(isCardReviewedInApp);
}

export function nextDueCard<T extends { id: string; deckId: string; suspended?: boolean; schedule: CardSchedule; createdAt?: number }>(
  cards: readonly T[],
  deckId = '',
): T | null {
  const scoped = deckId ? deckCards(cards, deckId) : [...cards];
  const upcoming = scoped
    .filter((card) => !card?.suspended && Number.isFinite(new Date(card?.schedule?.due).getTime()))
    .sort((a, b) => new Date(a.schedule.due).getTime() - new Date(b.schedule.due).getTime());
  return upcoming[0] ?? null;
}

export function rowToDeck(row: Record<string, unknown>): Deck {
  const createdAt = Number(row.created_at) || 0;
  const updatedAt = Number(row.updated_at) || createdAt;
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    taskPointId: String(row.task_point_id),
    title: String(row.title),
    createdAt,
    updatedAt,
  };
}

function parseJsonSafe(raw: unknown): unknown {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function rowToCard(row: Record<string, unknown>): Card {
  const createdAt = Number(row.created_at) || 0;
  const updatedAt = Number(row.updated_at) || createdAt;
  const rawState = parseJsonSafe(row.state_json);
  const schedule = normalizeCardSchedule(rawState, createdAt || Date.now());
  if (!rawState && Number(row.due_at) > 0) {
    schedule.due = new Date(Number(row.due_at));
  }
  const reviews = normalizeReviewLogs(parseJsonSafe(row.logs_json));
  const rawTags = parseJsonSafe(row.tags_json);
  const tags = Array.isArray(rawTags)
    ? rawTags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim())
    : undefined;
  const basis = typeof row.basis === 'string' && row.basis.trim() ? row.basis.trim() : undefined;
  const ankiKey = typeof row.anki_key === 'string' && row.anki_key.trim() ? row.anki_key.trim() : undefined;
  const sourceAnnotationId =
    typeof row.source_annotation_id === 'string' && row.source_annotation_id.trim()
      ? row.source_annotation_id.trim()
      : undefined;

  return {
    id: String(row.id),
    projectId: String(row.project_id),
    deckId: String(row.deck_id),
    front: String(row.front),
    back: String(row.back),
    ...(basis ? { basis } : {}),
    ...(sourceAnnotationId ? { sourceAnnotationId } : {}),
    suspended: Number(row.suspended) === 1,
    schedule,
    reviews,
    ...(ankiKey ? { ankiKey } : {}),
    ...(tags && tags.length > 0 ? { tags } : {}),
    createdAt,
    updatedAt,
  };
}
