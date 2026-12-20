import type { ReviewCardResult, ReviewUndoHandle } from '@zhiyu/storage';

export type { ReviewUndoResult } from '@zhiyu/storage';

/** 仅存在于当前复习组件内存中的单槽撤回能力，不持久化、不跨仓储实例传递。 */
export type PendingReviewUndo = {
  handle: ReviewUndoHandle;
  projectId: string;
  cardId: string;
  submittedCursor: number;
  taskPointCompleted: { id: string; title: string } | null;
};

export type PendingUndo = PendingReviewUndo;

export type ReviewUndoFailureKind = 'conflict' | 'unavailable' | 'temporary';

export type ReviewUndoFailure = {
  kind: ReviewUndoFailureKind;
  clearPending: boolean;
  level: 'error' | 'notice';
  message: string;
};

export type ReviewUndoFocusTarget = 'question' | 'answer' | 'complete' | 'undo';

export const REVIEW_UNDO_CONFLICT_MESSAGE =
  '撤回未完成：这张卡片或所在牌组的复习状态在评分后已经变化，本次评分没有回退。当前界面保持不变。';
export const REVIEW_UNDO_UNAVAILABLE_MESSAGE =
  '这次撤回已不可用，撤回按钮已移除；当前界面与已保存的评分保持不变。';
export const REVIEW_UNDO_TEMP_MESSAGE =
  '撤回没有完成，请重试。当前卡片、答案与已保存的评分保持不变。';

export function reviewUndoAnnouncement(done: number, total: number): string {
  return `已撤回上一张评分，请重新作答。本轮已完成 ${done} / ${total} 张；更早的评分不能再撤回。`;
}

/** 只读错误对象的字符串 code；不依赖跨 bundle 的 Error/StorageError instanceof。 */
export function reviewUndoErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object' || !('code' in error)) return '';
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : '';
}

export function classifyReviewUndoFailure(error: unknown): ReviewUndoFailure {
  const code = reviewUndoErrorCode(error);
  if (code === 'REVIEW_UNDO_CONFLICT') {
    return {
      kind: 'conflict',
      clearPending: true,
      level: 'error',
      message: REVIEW_UNDO_CONFLICT_MESSAGE,
    };
  }
  if (code === 'REVIEW_UNDO_UNAVAILABLE') {
    return {
      kind: 'unavailable',
      clearPending: true,
      level: 'notice',
      message: REVIEW_UNDO_UNAVAILABLE_MESSAGE,
    };
  }
  return {
    kind: 'temporary',
    clearPending: false,
    level: 'error',
    message: REVIEW_UNDO_TEMP_MESSAGE,
  };
}

export function pendingUndoFromResult(
  result: ReviewCardResult,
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

/** 撤回失败且按钮被移除时，焦点落回当前仍然存在的稳定区域。 */
export function reviewUndoStableFocusTarget(
  cursor: number,
  total: number,
  shown: boolean,
): 'question' | 'answer' | 'complete' {
  if (cursor >= total) return 'complete';
  return shown ? 'answer' : 'question';
}
