import { dueCards } from './cards.js';
import type { CardSchedule } from './cards.js';
import { cardDueState, type Card, type Deck } from './decks.js';
import type { Project } from './types.js';

/**
 * 跨项目「今日复习」的只读投影。项目仍然是卡片、牌组与任务点的所有者；
 * 这里只把已经到期的卡片按稳定顺序汇总成一个本轮快照。
 */
export type TodayReviewBucket = 'review' | 'new';

export type TodayReviewItem = {
  id: string;
  projectId: string;
  projectTitle: string;
  deckId: string;
  deckTitle: string;
  front: string;
  back: string;
  basis?: string;
  /** 仅由同一快照中仍存活、同项目的摘录关系证明的最小指针；不携带标注正文或来源。 */
  sourceAnnotationId?: string;
  /** FSRS 调度快照，供评分前计算四档预计间隔。 */
  schedule: CardSchedule;
  bucket: TodayReviewBucket;
  bucketLabel: '待复习' | '新卡片';
  /** 进入队列时卡片的到期时间（毫秒）。 */
  dueAt: number;
  createdAt: number;
};

export type TodayReviewProject = {
  projectId: string;
  projectTitle: string;
  dueCount: number;
  reviewCount: number;
  newCount: number;
};

export type TodayReviewNextDue = {
  at: number;
  projectId: string;
  projectTitle: string;
};

export type TodayReviewQueue = {
  /** 本次快照使用的统一时钟。 */
  now: number;
  items: TodayReviewItem[];
  totalDue: number;
  reviewCount: number;
  newCount: number;
  /** 有到期卡片的项目数。 */
  projectCount: number;
  /** 只包含有到期卡片的项目，按到期数降序、标题、项目 id 稳定排序。 */
  projects: TodayReviewProject[];
  /** 未暂停且尚未到期的最近一张卡片，用于零到期时的说明。 */
  nextDue: TodayReviewNextDue | null;
  upcomingCount: number;
  pausedCount: number;
  cardCount: number;
};

export type TodayReviewOrigin = {
  projectId: string;
  projectTitle: string;
  count: number;
};

export type TodayReviewSummary = {
  total: number;
  reviewCount: number;
  newCount: number;
  origins: TodayReviewOrigin[];
};

export type TodayReviewFacts = {
  projects: readonly Pick<Project, 'id' | 'title'>[];
  decks: readonly Pick<Deck, 'id' | 'projectId' | 'title'>[];
  cards: readonly Card[];
  /** 仓储只读联结给出的真实关系证明；缺失时不得仅凭卡上的原始指针输出。 */
  provenance?: readonly Pick<TodayReviewItem, 'id' | 'projectId' | 'sourceAnnotationId'>[];
};

function textOrder(left: string, right: string) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function dueTimeOf(card: Pick<Card, 'schedule'>): number {
  return new Date(card.schedule.due).getTime();
}

/**
 * 从仓储事实纯派生今日队列：
 * - 只纳入仍然存在的项目，已删除项目的残留卡片不会出现；
 * - 到期与暂停判定复用 dueCards，不另造一套调度规则；
 * - 先列已有学习记录的到期卡，再列新卡；每组按到期时间、创建时间、id 稳定排序。
 */
export function buildTodayReviewQueue(
  facts: TodayReviewFacts,
  nowMs: number = Date.now(),
): TodayReviewQueue {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const projects = new Map<string, Pick<Project, 'id' | 'title'>>();
  for (const project of facts.projects ?? []) {
    if (project && typeof project.id === 'string' && !projects.has(project.id)) {
      projects.set(project.id, project);
    }
  }
  const decks = new Map<string, Pick<Deck, 'id' | 'projectId' | 'title'>>();
  for (const deck of facts.decks ?? []) {
    if (deck && typeof deck.id === 'string' && !decks.has(deck.id)) {
      decks.set(deck.id, deck);
    }
  }

  const activeCards = (facts.cards ?? []).filter(
    (card) => card && typeof card.id === 'string' && projects.has(card.projectId),
  );
  const due = dueCards(activeCards, new Date(now));
  const liveLinks = new Map<string, { projectId: string; annotationId: string }>();
  for (const proof of facts.provenance ?? []) {
    if (
      !proof ||
      typeof proof.id !== 'string' ||
      typeof proof.projectId !== 'string' ||
      typeof proof.sourceAnnotationId !== 'string' ||
      !proof.sourceAnnotationId ||
      liveLinks.has(proof.id)
    ) {
      continue;
    }
    liveLinks.set(proof.id, {
      projectId: proof.projectId,
      annotationId: proof.sourceAnnotationId,
    });
  }

  const items: TodayReviewItem[] = due.map((card) => {
    const project = projects.get(card.projectId)!;
    const deck = decks.get(card.deckId);
    const bucket: TodayReviewBucket = cardDueState(card, now) === 'new' ? 'new' : 'review';
    const dueAt = dueTimeOf(card);
    const proof = liveLinks.get(card.id);
    const sourceAnnotationId =
      proof &&
      proof.projectId === card.projectId &&
      typeof card.sourceAnnotationId === 'string' &&
      card.sourceAnnotationId === proof.annotationId
        ? proof.annotationId
        : '';
    return {
      id: card.id,
      projectId: card.projectId,
      projectTitle: project.title,
      deckId: card.deckId,
      deckTitle: deck?.title?.trim() || '未命名牌组',
      front: card.front,
      back: card.back,
      ...(card.basis ? { basis: card.basis } : {}),
      ...(sourceAnnotationId ? { sourceAnnotationId } : {}),
      schedule: card.schedule,
      bucket,
      bucketLabel: bucket === 'new' ? '新卡片' : '待复习',
      dueAt: Number.isFinite(dueAt) ? dueAt : now,
      createdAt: Number(card.createdAt) || 0,
    };
  });

  items.sort((left, right) => {
    const bucketOrder = Number(left.bucket === 'new') - Number(right.bucket === 'new');
    if (bucketOrder !== 0) return bucketOrder;
    if (left.dueAt !== right.dueAt) return left.dueAt - right.dueAt;
    if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt;
    return textOrder(left.id, right.id);
  });

  const byProject = new Map<string, TodayReviewProject>();
  let reviewCount = 0;
  let newCount = 0;
  for (const item of items) {
    if (item.bucket === 'new') newCount += 1;
    else reviewCount += 1;
    const existing = byProject.get(item.projectId);
    if (existing) {
      existing.dueCount += 1;
      if (item.bucket === 'new') existing.newCount += 1;
      else existing.reviewCount += 1;
    } else {
      const project = projects.get(item.projectId)!;
      byProject.set(item.projectId, {
        projectId: item.projectId,
        projectTitle: project.title,
        dueCount: 1,
        reviewCount: item.bucket === 'review' ? 1 : 0,
        newCount: item.bucket === 'new' ? 1 : 0,
      });
    }
  }
  const projectSummaries = [...byProject.values()].sort(
    (left, right) =>
      right.dueCount - left.dueCount ||
      textOrder(left.projectTitle, right.projectTitle) ||
      textOrder(left.projectId, right.projectId),
  );

  const upcoming = activeCards
    .filter((card) => !card.suspended && dueTimeOf(card) > now)
    .sort(
      (left, right) =>
        dueTimeOf(left) - dueTimeOf(right) ||
        Number(left.createdAt) - Number(right.createdAt) ||
        textOrder(left.id, right.id),
    );
  const next = upcoming[0];
  const nextDue: TodayReviewNextDue | null = next
    ? {
        at: dueTimeOf(next),
        projectId: next.projectId,
        projectTitle: projects.get(next.projectId)!.title,
      }
    : null;

  return {
    now,
    items,
    totalDue: items.length,
    reviewCount,
    newCount,
    projectCount: projectSummaries.length,
    projects: projectSummaries,
    nextDue,
    upcomingCount: upcoming.length,
    pausedCount: activeCards.filter((card) => card.suspended).length,
    cardCount: activeCards.length,
  };
}

function twoDigits(value: number) {
  return String(value).padStart(2, '0');
}

/**
 * 零到期时展示下一次到期时间。以本地日历日为单位，跨年给出年份。
 */
export function formatUpcomingDue(timestamp: number, nowMs: number = Date.now()): string {
  const target = new Date(timestamp);
  const now = new Date(nowMs);
  if (!Number.isFinite(target.getTime()) || !Number.isFinite(now.getTime())) return '';
  const clock = `${twoDigits(target.getHours())}:${twoDigits(target.getMinutes())}`;
  const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(target) - startOfDay(now)) / 86_400_000);
  if (dayDiff === 0) return `今天 ${clock}`;
  if (dayDiff === 1) return `明天 ${clock}`;
  const date = `${target.getMonth() + 1}月${target.getDate()}日 ${clock}`;
  return target.getFullYear() === now.getFullYear()
    ? date
    : `${target.getFullYear()}年${date}`;
}

/**
 * 完成摘要只统计本轮快照实际完成的卡片；按项目 id 聚合，不依赖项目标题唯一。
 * 项目分布使用与队列相同的码点序稳定排序，Web 与原生共用这一份实现。
 */
export function summarizeTodayReviewItems(
  items: readonly TodayReviewItem[],
): TodayReviewSummary {
  let reviewCount = 0;
  let newCount = 0;
  const byProject = new Map<string, TodayReviewOrigin>();
  for (const item of items) {
    if (item.bucket === 'new') newCount += 1;
    else reviewCount += 1;
    const existing = byProject.get(item.projectId);
    if (existing) existing.count += 1;
    else {
      byProject.set(item.projectId, {
        projectId: item.projectId,
        projectTitle: item.projectTitle,
        count: 1,
      });
    }
  }
  const origins = [...byProject.values()].sort(
    (left, right) =>
      right.count - left.count ||
      textOrder(left.projectTitle, right.projectTitle) ||
      textOrder(left.projectId, right.projectId),
  );
  return { total: items.length, reviewCount, newCount, origins };
}
