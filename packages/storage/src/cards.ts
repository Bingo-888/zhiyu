import {
  createEmptyCard,
  fsrs,
  Rating,
  State,
  type Card as FsrsCard,
  type Grade,
  type RecordLog,
  type ReviewLog as FsrsReviewLog,
} from 'ts-fsrs';
import { generateId } from './project.js';

const scheduler = fsrs();

export const FSRS_GRADES = [
  [Rating.Again, '重来'],
  [Rating.Hard, '困难'],
  [Rating.Good, '良好'],
  [Rating.Easy, '简单'],
] as const satisfies readonly (readonly [Grade, string])[];

export type ReviewGrade = Grade;
export type CardSchedule = FsrsCard;
export type CardReviewLog = FsrsReviewLog & { imported?: boolean };

export interface GenericFlashcard {
  id: string;
  front: string;
  back: string;
  deck: string;
  schedule: CardSchedule;
  reviews: CardReviewLog[];
  suspended?: boolean;
  ankiKey?: string;
  tags?: string[];
}

export function isValidGrade(value: number): value is Grade {
  return value === Rating.Again || value === Rating.Hard || value === Rating.Good || value === Rating.Easy;
}

export function createGenericCard(
  front: string,
  back: string,
  deck = '默认牌组',
  details: Partial<Omit<GenericFlashcard, 'id' | 'front' | 'back' | 'deck' | 'schedule' | 'reviews'>> & {
    id?: string;
    schedule?: CardSchedule;
    reviews?: CardReviewLog[];
  } = {},
): GenericFlashcard {
  return {
    id: details.id ?? generateId(),
    front: front.trim(),
    back: back.trim(),
    deck: deck.trim() || '默认牌组',
    schedule: details.schedule ?? createEmptyCard(),
    reviews: details.reviews ?? [],
    ...(details.suspended !== undefined ? { suspended: details.suspended } : {}),
    ...(details.ankiKey !== undefined ? { ankiKey: details.ankiKey } : {}),
    ...(details.tags !== undefined ? { tags: details.tags } : {}),
  };
}

export function dueCards<T extends { suspended?: boolean; schedule: { due: Date | string | number } }>(
  cards: readonly T[],
  now: Date = new Date(),
): T[] {
  const nowMs = now.getTime();
  return cards
    .filter((card) => !card.suspended && new Date(card.schedule.due).getTime() <= nowMs)
    .sort((a, b) => new Date(a.schedule.due).getTime() - new Date(b.schedule.due).getTime());
}

export function reviewChoices<T extends { schedule: CardSchedule }>(card: T, now: Date = new Date()): RecordLog {
  return scheduler.repeat(card.schedule, now);
}

export function applyFsrsReview<T extends { schedule: CardSchedule; reviews: CardReviewLog[] }>(
  card: T,
  rating: number,
  now: Date = new Date(),
): T {
  if (!isValidGrade(rating)) {
    throw new Error('无效的 FSRS 评分');
  }
  const { card: schedule, log } = scheduler.next(card.schedule, now, rating);
  return { ...card, schedule, reviews: [...card.reviews, log] };
}

export function restoreReviews<T extends { schedule: CardSchedule; reviews: CardReviewLog[] }>(
  card: T,
  reviews: readonly { rating: number; at: Date }[],
): T {
  let restored = card;
  for (const { rating, at } of reviews) {
    if (!isValidGrade(rating)) continue;
    if (restored.schedule.state === State.New) {
      restored = { ...restored, schedule: { ...restored.schedule, due: at } };
    }
    restored = applyFsrsReview(restored, rating, at);
  }
  return restored;
}

export function intervalLabel(due: Date | string | number, now: Date = new Date()): string {
  const minutes = Math.max(1, Math.round((new Date(due).getTime() - now.getTime()) / 60000));
  if (minutes < 60) return `${minutes} 分钟`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} 小时`;
  return `${Math.round(minutes / 1440)} 天`;
}
