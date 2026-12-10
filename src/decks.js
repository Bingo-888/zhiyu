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

/** 新卡片的初始 FSRS 调度：状态为 New，到期时间为创建时刻。 */
export function emptyCardSchedule(now = Date.now()) {
  return createEmptyCard(new Date(timestampOf(now)));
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
 * 复习能力接入前，新卡片都显示为“新卡片”，不会提前进入复习队列。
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
