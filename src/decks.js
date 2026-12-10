/**
 * 项目内牌组与卡片模型（DOM-free，可在 Node 中单测）。
 *
 * 牌组属于 deck 任务点，卡片属于牌组。这里只放校验、排序、到期状态和复习进度
 * 这类纯函数；写入统一经过项目操作层（src/project-ops.js）。
 * 复习调度沿用 ts-fsrs，卡片创建时得到一张“新卡片”的初始调度。
 */

import { createEmptyCard } from 'ts-fsrs';

export const MAX_DECK_TITLE_LENGTH = 120;
export const MAX_CARD_TEXT_LENGTH = 2000;
export const MAX_CARD_BASIS_LENGTH = 300;

const NEW_STATE = 0;

const DUE_LABELS = {
  suspended: '已暂停',
  new: '新卡片',
  due: '待复习',
  later: '未到期',
};

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function createdOf(item) {
  const value = Number(item?.createdAt);
  return Number.isFinite(value) ? value : 0;
}

function timestampOf(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return Number.isFinite(value) ? value : Date.now();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function fail(code, error) {
  return { ok: false, code, error };
}

function clampedNumber(value, fallback, round = false) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  const clamped = Math.max(0, number);
  return round ? Math.round(clamped) : clamped;
}

export function validateDeckTitle(rawTitle) {
  if (typeof rawTitle !== 'string') return fail('INVALID_TITLE', '请输入牌组名称');
  const title = rawTitle.trim();
  if (!title) return fail('INVALID_TITLE', '请输入牌组名称');
  if (title.length > MAX_DECK_TITLE_LENGTH) {
    return fail('INVALID_TITLE', '牌组名称不能超过 ' + MAX_DECK_TITLE_LENGTH + ' 个字');
  }
  return { ok: true, title };
}

/** 校验卡片正面或背面；label 用于把错误说清楚（正面 / 背面）。 */
export function validateCardText(rawText, label = '内容') {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return fail('INVALID_CARD_TEXT', '请填写卡片' + label);
  }
  const text = rawText.trim();
  if (text.length > MAX_CARD_TEXT_LENGTH) {
    return fail('INVALID_CARD_TEXT', '卡片' + label + '不能超过 ' + MAX_CARD_TEXT_LENGTH + ' 个字');
  }
  return { ok: true, text };
}

/**
 * 校验卡片依据：AI 生成的卡片必须写明出自资料的哪一页 / 哪一章 / 哪个时间点，
 * 没有可读文本时写明依据的是章节标题或任务点名称。
 */
export function validateCardBasis(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return fail('INVALID_CARD_BASIS', '请填写卡片依据');
  }
  const text = rawText.trim();
  if (text.length > MAX_CARD_BASIS_LENGTH) {
    return fail('INVALID_CARD_BASIS', '卡片依据不能超过 ' + MAX_CARD_BASIS_LENGTH + ' 个字');
  }
  return { ok: true, text };
}

/** 新卡片的初始 FSRS 调度：状态为 New，到期时间为创建时刻。 */
export function emptyCardSchedule(now = Date.now()) {
  return createEmptyCard(new Date(timestampOf(now)));
}

const FSRS_STATES = new Set([0, 1, 2, 3]);
const FSRS_RATINGS = new Set([1, 2, 3, 4]);

/**
 * 导入卡片的调度归一化：有效时保留 FSRS 状态与到期时间，否则回落到新卡片。
 * 外部文件不可信，所有数值都夹取到合法范围，避免调度器遇到 NaN。
 */
export function normalizeCardSchedule(raw, now = Date.now()) {
  const base = emptyCardSchedule(now);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const state = Number(raw.state);
  const due = new Date(raw.due);
  if (!FSRS_STATES.has(state) || !Number.isFinite(due.getTime())) return base;
  const lastReview = raw.last_review ? new Date(raw.last_review) : null;
  return {
    ...base,
    due,
    state,
    stability: clampedNumber(raw.stability, base.stability),
    difficulty: clampedNumber(raw.difficulty, base.difficulty),
    elapsed_days: clampedNumber(raw.elapsed_days, base.elapsed_days, true),
    scheduled_days: clampedNumber(raw.scheduled_days, base.scheduled_days, true),
    reps: clampedNumber(raw.reps, base.reps, true),
    lapses: clampedNumber(raw.lapses, base.lapses, true),
    learning_steps: clampedNumber(raw.learning_steps, base.learning_steps, true),
    ...(lastReview && Number.isFinite(lastReview.getTime()) ? { last_review: lastReview } : {}),
  };
}

/** Anki 导入的复习日志归一化：只保留合法评分与合法时间，字段名保持 ts-fsrs 约定。 */
export function normalizeReviewLogs(raw) {
  const logs = [];
  for (const log of asArray(raw)) {
    if (!log || typeof log !== 'object' || Array.isArray(log)) continue;
    const rating = Number(log.rating);
    const review = new Date(log.review);
    if (!FSRS_RATINGS.has(rating) || !Number.isFinite(review.getTime())) continue;
    const state = Number(log.state);
    const due = log.due ? new Date(log.due) : null;
    logs.push({
      rating,
      state: FSRS_STATES.has(state) ? state : 0,
      review,
      ...(due && Number.isFinite(due.getTime()) ? { due } : {}),
      stability: clampedNumber(log.stability, 0),
      difficulty: clampedNumber(log.difficulty, 0),
      elapsed_days: clampedNumber(log.elapsed_days, 0, true),
      last_elapsed_days: clampedNumber(log.last_elapsed_days, 0, true),
      scheduled_days: clampedNumber(log.scheduled_days, 0, true),
    });
  }
  return logs;
}

export function sortDecks(decks) {
  return [...asArray(decks)].filter(deck => deck && typeof deck.id === 'string')
    .sort((a, b) => createdOf(a) - createdOf(b)
      || String(a.id).localeCompare(String(b.id)));
}

export function deckCards(cards, deckId) {
  return [...asArray(cards)].filter(card => card?.deckId === deckId)
    .sort((a, b) => createdOf(a) - createdOf(b)
      || String(a.id).localeCompare(String(b.id)));
}

/** 任务点对应的牌组：优先按 taskPointId，旧记录回落到 taskPoint.deckId。 */
export function deckOfTaskPoint(decks, taskPoint) {
  if (!taskPoint) return null;
  const list = asArray(decks);
  return list.find(deck => deck?.taskPointId === taskPoint.id)
    || list.find(deck => deck?.id === taskPoint.deckId)
    || null;
}

/** 牌组对应的 deck 任务点（反向查找，供完成判定使用）。 */
export function deckTaskPoint(state, deck) {
  return asArray(state?.taskPoints).find(taskPoint =>
    taskPoint?.type === 'deck'
    && (taskPoint.id === deck?.taskPointId || taskPoint.deckId === deck?.id)) || null;
}

/** 项目内的全部卡片（跨牌组）。 */
export function cardsOfProject(state, projectId) {
  return asArray(state?.cards).filter(card => card?.projectId === projectId);
}

/** 一组任务点对应的牌组与卡片，供删除任务点/章节时级联清理。 */
export function linkedDeckRecords(state, taskPoints) {
  const taskPointIds = new Set(asArray(taskPoints).map(taskPoint => taskPoint?.id).filter(Boolean));
  if (!taskPointIds.size) return { decks: [], cards: [] };
  const linkedDeckIds = new Set(asArray(taskPoints).map(taskPoint => taskPoint?.deckId).filter(Boolean));
  const decks = asArray(state?.decks).filter(deck =>
    taskPointIds.has(deck?.taskPointId) || linkedDeckIds.has(deck?.id));
  const deckIds = new Set(decks.map(deck => deck?.id).filter(Boolean));
  const cards = asArray(state?.cards).filter(card => deckIds.has(card?.deckId));
  return { decks, cards };
}

/** 至少复习过一次的卡片（复习记录来自 FSRS 日志）。 */
export function isCardReviewed(card) {
  return asArray(card?.reviews).length > 0;
}

/**
 * 卡片到期状态：已暂停、新卡片、待复习（已到期）、未到期。
 * 新卡片创建后即视为到期，会立即进入复习队列；这里只负责展示标签。
 */
export function cardDueState(card, now = new Date()) {
  if (card?.suspended) return 'suspended';
  if (!isCardReviewed(card) || Number(card?.schedule?.state) === NEW_STATE) return 'new';
  const due = new Date(card?.schedule?.due).getTime();
  if (!Number.isFinite(due)) return 'new';
  return due <= timestampOf(now) ? 'due' : 'later';
}

export function cardDueLabel(card, now = new Date()) {
  return DUE_LABELS[cardDueState(card, now)] || DUE_LABELS.new;
}

/** 牌组复习进度：卡片总数、至少复习过一次的数量与百分比。 */
export function deckProgress(deck, cards) {
  const list = deckCards(cards, deck?.id);
  const total = list.length;
  const reviewed = list.filter(isCardReviewed).length;
  return {
    total,
    reviewed,
    percent: total ? Math.round((reviewed / total) * 100) : 0,
  };
}

/**
 * 牌组完成判定：牌组至少有一张卡片，且每张卡片都至少复习过一次。
 * 暂停只影响卡片是否进入复习队列，不改变“所有卡片都要复习过”的完成标准。
 */
export function deckComplete(deck, cards) {
  const list = deckCards(cards, deck?.id);
  return list.length > 0 && list.every(isCardReviewed);
}

/**
 * 最早到期的未暂停卡片（用于复习完成后的提示）；没有卡片时返回 null。
 * 不传 deckId 时在传入的卡片范围内查找，供项目级复习使用。
 */
export function nextDueCard(cards, deckId = '') {
  const scoped = deckId ? deckCards(cards, deckId) : asArray(cards);
  const upcoming = scoped
    .filter(card => !card?.suspended && Number.isFinite(new Date(card?.schedule?.due).getTime()))
    .sort((a, b) => new Date(a.schedule.due) - new Date(b.schedule.due));
  return upcoming[0] || null;
}
