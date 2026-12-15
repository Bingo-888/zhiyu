import { dueCards } from './cards.js';
import {
  cardDueState,
  deckCards,
  deckComplete,
  deckProgress,
  sortDecks,
  type Card,
  type Deck,
} from './decks.js';
import type { Workspace } from './workspace.js';

export type ProjectCardStatus = 'new' | 'due' | 'later' | 'suspended' | 'completed';

const CARD_STATUS_LABELS: Record<ProjectCardStatus, string> = {
  new: '新卡片',
  due: '待复习',
  later: '未到期',
  suspended: '已暂停',
  completed: '已完成',
};

export type ProjectCardView = Card & {
  status: ProjectCardStatus;
  statusLabel: string;
};

export type ProjectDeckView = {
  id: string;
  deck: Deck;
  title: string;
  cards: ProjectCardView[];
  cardCount: number;
  newCount: number;
  dueCount: number;
  reviewedCount: number;
  suspendedCount: number;
  remainingCount: number;
  progressPercent: number;
  progressLabel: string;
  statusLabel: string;
  completed: boolean;
};

export type ProjectCardsModel = {
  decks: ProjectDeckView[];
  deckCount: number;
  cardCount: number;
  dueCount: number;
  reviewedCount: number;
  suspendedCount: number;
  primaryAction: 'createDeck' | 'createCard' | 'review';
  primaryLabel: '创建牌组任务点' | '新增卡片' | '开始复习';
};

export type DeckDeletionSummary = {
  deckTitle: string;
  cardCount: number;
  taskPointCount: number;
  lines: string[];
};

export type CardDeletionSummary = {
  front: string;
  deckTitle: string;
  lines: string[];
};

function compact(value: unknown, limit = 40): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

export function buildProjectCards(
  workspace: Pick<Workspace, 'decks' | 'cards'>,
  now: Date | number = new Date(),
): ProjectCardsModel {
  const current = now instanceof Date ? now : new Date(now);
  const decks = sortDecks(workspace.decks).map((deck): ProjectDeckView => {
    const list = deckCards(workspace.cards, deck.id);
    const progress = deckProgress(deck, list);
    const due = dueCards(list, current);
    const suspendedCount = list.filter((card) => card.suspended).length;
    const completed = deckComplete(deck, list);
    const cards = list.map((card): ProjectCardView => {
      const dueState = cardDueState(card, current);
      const status: ProjectCardStatus =
        dueState === 'suspended'
          ? 'suspended'
          : dueState === 'new'
            ? 'new'
            : dueState === 'due'
              ? 'due'
              : completed
                ? 'completed'
                : 'later';
      return {
        ...card,
        status,
        statusLabel: CARD_STATUS_LABELS[status],
      };
    });
    const statusLabel =
      due.length > 0
        ? `待复习 ${due.length} 张`
        : completed
          ? '已完成'
          : suspendedCount > 0 && suspendedCount === list.length
            ? '已暂停'
            : progress.reviewed > 0
              ? `已复习 ${progress.reviewed} / ${progress.total} 张`
              : list.length > 0
                ? '尚未复习'
                : '空牌组';
    return {
      id: deck.id,
      deck,
      title: deck.title,
      cards,
      cardCount: list.length,
      newCount: cards.filter((card) => card.status === 'new').length,
      dueCount: due.length,
      reviewedCount: progress.reviewed,
      suspendedCount,
      remainingCount: Math.max(0, list.length - progress.reviewed),
      progressPercent: progress.percent,
      progressLabel: `已复习 ${progress.reviewed} / ${list.length} 张`,
      statusLabel,
      completed,
    };
  });
  const dueCount = decks.reduce((sum, deck) => sum + deck.dueCount, 0);
  const primaryAction: ProjectCardsModel['primaryAction'] =
    decks.length === 0 ? 'createDeck' : dueCount > 0 ? 'review' : 'createCard';
  return {
    decks,
    deckCount: decks.length,
    cardCount: decks.reduce((sum, deck) => sum + deck.cardCount, 0),
    dueCount,
    reviewedCount: decks.reduce((sum, deck) => sum + deck.reviewedCount, 0),
    suspendedCount: decks.reduce((sum, deck) => sum + deck.suspendedCount, 0),
    primaryAction,
    primaryLabel:
      primaryAction === 'review'
        ? '开始复习'
        : primaryAction === 'createCard'
          ? '新增卡片'
          : '创建牌组任务点',
  };
}

export function deckDeletionSummary(
  workspace: Pick<Workspace, 'decks' | 'cards' | 'tasks'>,
  deckId: string,
): DeckDeletionSummary {
  const deck = workspace.decks.find((item) => item.id === deckId);
  const deckTitle = compact(deck?.title || '未知牌组');
  const cardCount = deck ? deckCards(workspace.cards, deck.id).length : 0;
  const taskPointCount = deck
    ? workspace.tasks.filter((task) => task.id === deck.taskPointId).length
    : 0;
  return {
    deckTitle,
    cardCount,
    taskPointCount,
    lines: [
      `目录任务点「${deckTitle}」${taskPointCount} 个`,
      `牌组内抽认卡 ${cardCount} 张`,
      '删除后无法恢复',
    ],
  };
}

export function cardDeletionSummary(
  workspace: Pick<Workspace, 'decks' | 'cards'>,
  cardId: string,
): CardDeletionSummary {
  const card = workspace.cards.find((item) => item.id === cardId);
  const deckTitle = compact(
    workspace.decks.find((deck) => deck.id === card?.deckId)?.title || '未知牌组',
  );
  const front = compact(card?.front || '未知卡片');
  return {
    front,
    deckTitle,
    lines: [
      `抽认卡「${front}」1 张`,
      '牌组和其他卡片保留',
      '删除后无法恢复',
    ],
  };
}
