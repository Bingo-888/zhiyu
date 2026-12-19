'use client';

import { Button } from './ui/button';

export function ReviewUndoControl({
  visible,
  busy,
  undoing,
  error,
  notice,
  onUndo,
}: {
  visible: boolean;
  busy: boolean;
  undoing: boolean;
  error: string;
  notice: string;
  onUndo: () => void;
}) {
  if (!visible && !error && !notice) return null;
  return (
    <div className="review-undo-control" data-review-undo-root="true">
      {visible && (
        <Button
          variant="text"
          className="review-undo-button"
          data-review-undo-action="true"
          busy={undoing}
          busyLabel="正在撤回…"
          disabled={busy}
          onClick={onUndo}
        >
          撤回上一张评分
        </Button>
      )}
      {error && (
        <p className="review-undo-message review-undo-error" role="alert" data-review-undo-error="true">
          {error}
        </p>
      )}
      {notice && (
        <p
          className="review-undo-message review-undo-notice"
          role="status"
          aria-live="polite"
          data-review-undo-notice="true"
        >
          {notice}
        </p>
      )}
    </div>
  );
}
