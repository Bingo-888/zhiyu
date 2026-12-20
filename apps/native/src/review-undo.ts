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

/** App 根数据刷新的同步闸门：评分允许离开，但不能在事务落盘前读旧计数。 */
export type ProjectReviewRefreshGate = {
  pendingRates: number;
  deferred: boolean;
};

export function createProjectReviewRefreshGate(): ProjectReviewRefreshGate {
  return { pendingRates: 0, deferred: false };
}

/** 根数据刷新是否可立即读取；有项目评分在途时只挂起，等待 finally 结算。 */
export function requestProjectReviewRefresh(gate: ProjectReviewRefreshGate): boolean {
  if (gate.pendingRates > 0) {
    gate.deferred = true;
    return false;
  }
  gate.deferred = false;
  return true;
}

/**
 * 同步结算项目评分/撤回通知。撤回提交后可直接刷新；评分只有在最后一个在途写入
 * settle（含失败）且此前确有挂起刷新时，才允许触发一次真实根数据读取。
 */
export function settleProjectReviewWrite(
  gate: ProjectReviewRefreshGate,
  pending: boolean,
  kind: 'rate' | 'undo',
): boolean {
  if (kind !== 'rate') return false;
  if (pending) {
    gate.pendingRates += 1;
    return false;
  }
  gate.pendingRates = Math.max(0, gate.pendingRates - 1);
  if (gate.pendingRates > 0 || !gate.deferred) return false;
  gate.deferred = false;
  return true;
}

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
