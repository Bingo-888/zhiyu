import { createEmptyCard, fsrs, Rating, State } from 'ts-fsrs';

const scheduler = fsrs();
export const grades = [
  [Rating.Again, '重来'], [Rating.Hard, '困难'],
  [Rating.Good, '良好'], [Rating.Easy, '简单'],
];

export function createCard(front, back, deck = '默认牌组', details = {}) {
  return {
    id: crypto.randomUUID(),
    front: front.trim(),
    back: back.trim(),
    deck: deck.trim() || '默认牌组',
    schedule: createEmptyCard(),
    reviews: [],
    ...details,
  };
}

export function dueCards(cards, now = new Date()) {
  return cards.filter(card => !card.suspended && new Date(card.schedule.due) <= now)
    .sort((a, b) => new Date(a.schedule.due) - new Date(b.schedule.due));
}

export function reviewChoices(card, now = new Date()) {
  return scheduler.repeat(card.schedule, now);
}

export function reviewCard(card, rating, now = new Date()) {
  if (!grades.some(([grade]) => grade === rating)) throw new Error('无效的 FSRS 评分');
  const { card: schedule, log } = scheduler.next(card.schedule, now, rating);
  return { ...card, schedule, reviews: [...card.reviews, log] };
}

export function restoreReviews(card, reviews) {
  let restored = card;
  for (const { rating, at } of reviews) {
    if (!grades.some(([grade]) => grade === rating)) continue;
    if (restored.schedule.state === State.New) restored.schedule.due = at;
    restored = reviewCard(restored, rating, at);
  }
  return restored;
}

export function intervalLabel(due, now = new Date()) {
  const minutes = Math.max(1, Math.round((new Date(due) - now) / 60000));
  if (minutes < 60) return minutes + ' 分钟';
  if (minutes < 1440) return Math.round(minutes / 60) + ' 小时';
  return Math.round(minutes / 1440) + ' 天';
}
