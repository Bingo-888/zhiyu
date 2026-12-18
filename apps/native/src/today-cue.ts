import {
  formatUpcomingDue,
  summarizeTodayReviewItems,
  type TodayReviewSummary,
  type TodayReviewQueue,
} from '@zhiyu/storage';

export type TodayCueCopy = {
  due: boolean;
  eyebrow: string;
  title: string;
  detail: string;
};

export type TodayEmptyCopy = {
  title: string;
  description: string;
};

export type { TodayReviewSummary };

/**
 * 项目列表页上方的今日提示文案：有到期时说明总量与构成，
 * 零到期时按“没有卡片 / 下一次到期 / 全部暂停 / 已排好”给出克制解释。
 */
export function todayCueCopy(queue: TodayReviewQueue): TodayCueCopy {
  if (queue.totalDue > 0) {
    const counts: string[] = [];
    if (queue.reviewCount > 0) counts.push(`待复习 ${queue.reviewCount} 张`);
    if (queue.newCount > 0) counts.push(`新卡片 ${queue.newCount} 张`);
    counts.push(`来自 ${queue.projectCount} 个项目`);
    return {
      due: true,
      eyebrow: '今日复习',
      title: `有 ${queue.totalDue} 张卡片等你复习`,
      detail: counts.join(' · '),
    };
  }
  let detail = '所有卡片都已安排下次复习，到期的卡片会出现在这里。';
  if (queue.cardCount === 0) {
    detail = '项目里还没有抽认卡。创建牌组任务点并添加卡片后，到期的卡片会汇总到这里。';
  } else if (queue.nextDue) {
    const paused = queue.pausedCount > 0 ? `；另有 ${queue.pausedCount} 张卡片已暂停` : '';
    detail = `下一次到期：${queue.nextDue.projectTitle} · ${formatUpcomingDue(queue.nextDue.at, queue.now)}${paused}。`;
  } else if (queue.pausedCount > 0) {
    detail = `当前 ${queue.pausedCount} 张卡片都处于暂停状态；恢复后会重新进入今日复习。`;
  }
  return {
    due: false,
    eyebrow: '今日复习',
    title: '今天没有到期卡片',
    detail,
  };
}

/** 专注今日复习在零到期时的空态说明（与 Web 今日页一致）。 */
export function todayEmptyCopy(
  queue: Pick<TodayReviewQueue, 'cardCount' | 'nextDue' | 'now' | 'pausedCount'>,
): TodayEmptyCopy {
  if (queue.cardCount === 0) {
    return {
      title: '还没有可复习的卡片',
      description: '在项目中创建牌组任务点并添加抽认卡后，到期的卡片会汇总到这里。',
    };
  }
  if (queue.nextDue) {
    const paused = queue.pausedCount > 0 ? `另有 ${queue.pausedCount} 张卡片处于暂停状态。` : '';
    return {
      title: '下一次复习已排好',
      description: `《${queue.nextDue.projectTitle}》将在${formatUpcomingDue(queue.nextDue.at, queue.now)}到期。${paused}`,
    };
  }
  if (queue.pausedCount > 0) {
    return {
      title: '卡片都已暂停',
      description: `共有 ${queue.pausedCount} 张卡片处于暂停状态，恢复后会重新进入复习队列。`,
    };
  }
  return {
    title: '今天没有到期卡片',
    description: '所有卡片都已安排下次复习，到期的卡片会出现在这里。',
  };
}

/** 完成摘要只统计本轮快照里实际完成过的卡片，不读取父页之后刷新出的新队列。 */
export function todayReviewSummary(
  items: Parameters<typeof summarizeTodayReviewItems>[0],
): TodayReviewSummary {
  return summarizeTodayReviewItems(items);
}
