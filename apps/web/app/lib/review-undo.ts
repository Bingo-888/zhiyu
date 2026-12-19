import type { ProjectRepository } from '@zhiyu/storage';

export type PendingReviewUndo = {
  handle: unknown;
  projectId: string;
  cardId: string;
  submittedCursor: number;
  taskPointCompleted: { id: string; title: string } | null;
};

export type ReviewUndoResult = {
  taskPointRestored?: {
    id: string;
    completedAt: number | null;
    updatedAt: number;
  } | null;
  undoneAt?: number;
};

type ReviewCardBaseResult = Awaited<ReturnType<ProjectRepository['reviewCard']>>;
export type ReviewCardWithUndoResult = ReviewCardBaseResult & { undo?: unknown };

export const REVIEW_UNDO_CONFLICT_MESSAGE =
  '撤回未完成：这张卡片或所在牌组的复习状态在评分后已经变化，本次评分没有回退。当前界面保持不变。';
export const REVIEW_UNDO_UNAVAILABLE_MESSAGE =
  '这次撤回已不可用，撤回按钮已移除；当前界面与已保存的评分保持不变。';
export const REVIEW_UNDO_TEMP_MESSAGE =
  '撤回没有完成，请重试。当前卡片、答案与已保存的评分保持不变。';

export function reviewUndoAnnouncement(done: number, total: number): string {
  return `已撤回上一张评分，请重新作答。本轮已完成 ${done} / ${total} 张；更早的评分不能再撤回。`;
}

export function reviewUndoErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object' || !('code' in error)) return '';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : '';
}

export async function submitReviewWithUndo(
  repo: ProjectRepository,
  projectId: string,
  cardId: string,
  rating: number,
): Promise<ReviewCardWithUndoResult> {
  return await repo.reviewCard(projectId, cardId, rating) as ReviewCardWithUndoResult;
}

export async function undoReviewWithHandle(
  repo: ProjectRepository,
  projectId: string,
  cardId: string,
  handle: unknown,
): Promise<ReviewUndoResult> {
  const candidate = (repo as unknown as {
    undoLastReview?: (project: string, card: string, undo: unknown) => Promise<ReviewUndoResult>;
  }).undoLastReview;
  if (typeof candidate !== 'function') {
    throw Object.assign(new Error('review undo unavailable'), { code: 'REVIEW_UNDO_UNAVAILABLE' });
  }
  return await candidate.call(repo, projectId, cardId, handle);
}

export function pendingUndoFromResult(
  result: ReviewCardWithUndoResult,
  projectId: string,
  cardId: string,
  submittedCursor: number,
  fallbackDeckTitle: string,
): PendingReviewUndo | null {
  if (!result.undo) return null;
  const completed = result.taskPointCompleted;
  return {
    handle: result.undo,
    projectId,
    cardId,
    submittedCursor,
    taskPointCompleted: completed
      ? { id: completed.id, title: result.deck?.title || fallbackDeckTitle || '牌组' }
      : null,
  };
}
