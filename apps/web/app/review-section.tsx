'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  deckCards,
  dueCards,
  FSRS_GRADES,
  intervalLabel,
  nextDueCard,
  reviewChoices,
  reviewDoneSummary,
  reviewEmptySummary,
  sortDecks,
  type Card,
  type Project,
  type ProjectRepository,
  type Workspace,
} from '@zhiyu/storage';
import { CardProvenance } from './card-provenance';
import {
  pendingUndoFromResult,
  REVIEW_UNDO_CONFLICT_MESSAGE,
  REVIEW_UNDO_TEMP_MESSAGE,
  REVIEW_UNDO_UNAVAILABLE_MESSAGE,
  reviewUndoAnnouncement,
  reviewUndoErrorCode,
  submitReviewWithUndo,
  undoReviewWithHandle,
  type PendingReviewUndo,
} from './lib/review-undo';
import { trackPendingReviewWrite } from './lib/pending-reviews';
import { ReviewUndoControl } from './review-undo-control';
import { Button } from './ui/button';

type Commit = <T>(
  action: (repo: ProjectRepository) => Promise<T>,
  refresh?: 'wait' | 'background',
) => Promise<T>;

type SwapState = {
  from: Card;
  nonce: number;
};

function durationMs(value: string) {
  const text = value.trim();
  if (text.endsWith('ms')) return Number.parseFloat(text) || 0;
  if (text.endsWith('s')) return (Number.parseFloat(text) || 0) * 1000;
  return Number.parseFloat(text) || 0;
}

function motionEnterDuration() {
  if (typeof window === 'undefined') return 0;
  if (document.documentElement.dataset.motion === 'reduced') return 0;
  const value = getComputedStyle(document.documentElement).getPropertyValue(
    '--motion-duration-enter',
  );
  return Math.max(0, durationMs(value));
}

export function ReviewSection({
  project,
  data,
  deckId,
  commit,
  onBackToCards,
}: {
  project: Project;
  data: Workspace;
  deckId?: string;
  commit: Commit;
  onBackToCards: () => void;
}) {
  const decks = sortDecks(data.decks);
  const deck = deckId ? decks.find((item) => item.id === deckId) ?? null : null;
  const deckTitleById = useMemo(() => new Map(decks.map((item) => [item.id, item.title])), [decks]);
  const scopeCards = useMemo(
    () => (deck ? deckCards(data.cards, deck.id) : data.cards),
    [data.cards, deck],
  );
  const [snapshot] = useState<Card[]>(() => dueCards(scopeCards));
  const [cursor, setCursor] = useState(0);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const pendingUndoRef = useRef<PendingReviewUndo | null>(null);
  const [pendingUndo, setPendingUndo] = useState<PendingReviewUndo | null>(null);
  const [undoError, setUndoError] = useState('');
  const [undoNotice, setUndoNotice] = useState('');
  const [taskCompletionOverrides, setTaskCompletionOverrides] = useState<Record<string, boolean>>({});
  const [completedNotices, setCompletedNotices] = useState<Record<string, string>>({});
  const [swap, setSwap] = useState<SwapState | null>(null);
  const [swapNonce, setSwapNonce] = useState(0);
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [error, setError] = useState('');
  const [failedRating, setFailedRating] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const answerRef = useRef<HTMLDivElement>(null);
  const questionRef = useRef<HTMLParagraphElement>(null);
  const completeHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusNonceRef = useRef(0);
  const [focusRequest, setFocusRequest] = useState<{
    target: 'question' | 'answer' | 'complete';
    nonce: number;
  } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    const observer = new MutationObserver(() => {
      if (document.documentElement.dataset.motion !== 'reduced') return;
      if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
      swapTimerRef.current = null;
      if (mountedRef.current) setSwap(null);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-motion'],
    });
    return () => {
      mountedRef.current = false;
      observer.disconnect();
      if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
      swapTimerRef.current = null;
      pendingUndoRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!focusRequest) return undefined;
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      const element = focusRequest.target === 'complete'
        ? completeHeadingRef.current
        : focusRequest.target === 'answer'
          ? answerRef.current
          : questionRef.current;
      element?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);

  function clearSwap() {
    if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
    swapTimerRef.current = null;
    if (mountedRef.current) setSwap(null);
  }

  function focusAfterStateChange(target: 'question' | 'answer' | 'complete') {
    focusNonceRef.current += 1;
    setFocusRequest({ target, nonce: focusNonceRef.current });
  }

  function focusCurrentScreen() {
    if (cursor >= snapshot.length) focusAfterStateChange('complete');
    else if (shown) focusAfterStateChange('answer');
    else focusAfterStateChange('question');
  }

  function clearPendingUndo() {
    pendingUndoRef.current = null;
    setPendingUndo(null);
  }

  function moveTo(from: Card, nextCursor: number, message: string) {
    if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
    swapTimerRef.current = null;
    const duration = motionEnterDuration();
    const nextNonce = swapNonce + 1;
    setSwapNonce(nextNonce);
    setCursor(nextCursor);
    setShown(false);
    setError('');
    setAnnouncement(message);
    if (duration <= 0 || nextCursor >= snapshot.length) {
      setSwap(null);
      return;
    }
    setSwap({ from, nonce: nextNonce });
    swapTimerRef.current = setTimeout(() => {
      swapTimerRef.current = null;
      if (mountedRef.current) setSwap(null);
    }, duration);
  }

  function showAnswer() {
    if (busyRef.current) return;
    clearSwap();
    setShown(true);
    setError('');
    setAnnouncement('答案和评分已显示');
  }

  async function handleRate(rating: number) {
    const current = snapshot[cursor];
    if (!current || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setUndoing(false);
    setError('');
    setFailedRating(null);
    try {
      const result = await trackPendingReviewWrite(
        commit(
          (repo) => submitReviewWithUndo(repo, project.id, current.id, rating),
          'background',
        ),
      );
      window.dispatchEvent(new Event('zhiyu:reviews-updated'));
      if (!mountedRef.current) return;
      const nextPending = pendingUndoFromResult(
        result,
        project.id,
        current.id,
        cursor,
        result.deck?.title || deck?.title || '牌组',
      );
      pendingUndoRef.current = nextPending;
      setPendingUndo(nextPending);
      setUndoError('');
      setUndoNotice('');
      if (result.taskPointCompleted) {
        const completedId = result.taskPointCompleted.id;
        const taskPointTitle = result.deck?.title || deck?.title || '牌组';
        setTaskCompletionOverrides((currentOverrides) => ({
          ...currentOverrides,
          [completedId]: true,
        }));
        setCompletedNotices((currentNotices) => ({
          ...currentNotices,
          [completedId]: `「${taskPointTitle}」牌组任务点已完成`,
        }));
      }
      const nextCursor = cursor + 1;
      const nextMessage =
        nextCursor >= snapshot.length
          ? `本轮复习完成，共 ${snapshot.length} 张卡片`
          : `第 ${nextCursor + 1} / ${snapshot.length} 张卡片已就绪`;
      moveTo(current, nextCursor, nextMessage);
    } catch (cause) {
      if (mountedRef.current) {
        const reason = cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : '无法保存评分';
        setError(`${reason}。当前卡片和答案已保留，请重试。`);
        setFailedRating(rating);
        setAnnouncement('评分保存失败，请重试');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  async function handleUndo() {
    const pending = pendingUndoRef.current;
    if (!pending || busyRef.current || pending.submittedCursor !== cursor - 1) return;
    busyRef.current = true;
    setBusy(true);
    setUndoing(true);
    setUndoError('');
    setUndoNotice('');
    try {
      const result = await trackPendingReviewWrite(
        commit(
          (repo) => undoReviewWithHandle(repo, pending.projectId, pending.cardId, pending.handle),
          'background',
        ),
      );
      window.dispatchEvent(new Event('zhiyu:reviews-updated'));
      if (!mountedRef.current) return;
      clearPendingUndo();
      if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
      swapTimerRef.current = null;
      setSwap(null);
      setError('');
      setFailedRating(null);
      if (result?.taskPointRestored) {
        const restoredId = result.taskPointRestored.id;
        setTaskCompletionOverrides((currentOverrides) => ({
          ...currentOverrides,
          [restoredId]: false,
        }));
        setCompletedNotices((currentNotices) => {
          const nextNotices = { ...currentNotices };
          delete nextNotices[restoredId];
          return nextNotices;
        });
      }
      setCursor(pending.submittedCursor);
      setShown(false);
      setUndoError('');
      setUndoNotice('');
      setAnnouncement(reviewUndoAnnouncement(pending.submittedCursor, snapshot.length));
      focusAfterStateChange('question');
    } catch (cause) {
      if (!mountedRef.current) return;
      const code = reviewUndoErrorCode(cause);
      if (code === 'REVIEW_UNDO_CONFLICT') {
        clearPendingUndo();
        setUndoNotice('');
        setUndoError(REVIEW_UNDO_CONFLICT_MESSAGE);
        focusCurrentScreen();
      } else if (code === 'REVIEW_UNDO_UNAVAILABLE') {
        clearPendingUndo();
        setUndoError('');
        setUndoNotice(REVIEW_UNDO_UNAVAILABLE_MESSAGE);
        focusCurrentScreen();
      } else {
        setUndoNotice('');
        setUndoError(REVIEW_UNDO_TEMP_MESSAGE);
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
        setUndoing(false);
      }
    }
  }

  if (deckId && !deck) {
    return (
      <section className="review-focus review-empty" aria-labelledby="review-focus-title">
        <header className="review-focus-header">
          <Button variant="text" onClick={onBackToCards}>
            返回卡片
          </Button>
        </header>
        <div className="review-empty-body">
          <p className="review-eyebrow">专注复习</p>
          <h2 id="review-focus-title" tabIndex={-1}>
            找不到这个牌组
          </h2>
          <p>该牌组可能已被删除，或这个复习链接已经失效。</p>
          <Button variant="primary" onClick={onBackToCards}>
            查看项目牌组
          </Button>
        </div>
      </section>
    );
  }

  const total = snapshot.length;
  const title = deck ? deck.title : project.title;
  const scopeLabel = deck ? '牌组专注复习' : '整个项目的到期卡片';
  const taskPoint = deck ? data.tasks.find((task) => task.id === deck.taskPointId) : null;
  const progressDone = Math.min(cursor, total);
  const progressPercent = total ? Math.round((progressDone / total) * 100) : 0;
  const undoAvailable = Boolean(pendingUndo && pendingUndo.submittedCursor === cursor - 1);

  if (total === 0) {
    const next = nextDueCard(data.cards, deck?.id);
    const { title: emptyTitle, description } = reviewEmptySummary(scopeCards, deck, next);
    const suspendedUnreviewed = scopeCards.filter(
      (card) => card.suspended && card.reviews.length === 0,
    ).length;
    const actionLabel = scopeCards.length === 0
      ? deck
        ? '返回牌组添加卡片'
        : '返回卡片页新增卡片'
      : suspendedUnreviewed > 0
        ? '返回卡片恢复暂停卡片'
        : '返回卡片查看下次到期';
    return (
      <section className="review-focus review-empty" aria-labelledby="review-focus-title">
        <header className="review-focus-header">
          <Button variant="text" onClick={onBackToCards}>
            返回卡片
          </Button>
          <div className="review-focus-identity">
            <p>{scopeLabel}</p>
            <h2 id="review-focus-title" tabIndex={-1}>
              {title}
            </h2>
          </div>
          <span className="review-count tabular">0 / 0</span>
        </header>
        <div className="review-empty-body">
          <p className="review-eyebrow">现在没有需要评分的卡片</p>
          <h3>{emptyTitle}</h3>
          <p>{description}</p>
          {suspendedUnreviewed > 0 && (
            <p>还有 {suspendedUnreviewed} 张卡片处于暂停状态，恢复后会重新进入到期队列。</p>
          )}
          <Button variant="primary" onClick={onBackToCards}>
            {actionLabel}
          </Button>
        </div>
      </section>
    );
  }

  if (cursor >= total) {
    const next = nextDueCard(data.cards, deck?.id);
    const taskCompleted = taskPoint
      ? (taskCompletionOverrides[taskPoint.id] ?? Boolean(taskPoint.completed))
      : false;
    const summary = reviewDoneSummary(total, deck, taskCompleted, next);
    const completionNotices = Object.entries(completedNotices);
    return (
      <section className="review-focus review-complete" aria-labelledby="review-focus-title">
        <header className="review-focus-header">
          <Button variant="text" disabled={undoing} onClick={onBackToCards}>
            返回卡片
          </Button>
          <div className="review-focus-identity">
            <p>{scopeLabel}</p>
            <h2 id="review-focus-title" tabIndex={-1}>
              {title}
            </h2>
          </div>
          <span className="review-count tabular">{total} / {total}</span>
        </header>
        <div
          className="review-progress"
          role="progressbar"
          aria-label="本轮复习进度"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={total}
          aria-valuetext={`已完成 ${total} / ${total} 张，100%`}
        >
          <span className="review-progress-fill" style={{ width: '100%' }} />
        </div>
        <div className="review-complete-body">
          <span className="review-complete-mark" aria-hidden="true">✓</span>
          <p className="review-eyebrow">本轮结束</p>
          <h3 ref={completeHeadingRef} tabIndex={-1}>本轮复习完成</h3>
          <p className="review-summary">{summary}</p>
          {completionNotices.map(([id, notice]) => (
            <p key={id} className="review-task-complete">{notice}</p>
          ))}
          <ReviewUndoControl
            visible={undoAvailable}
            busy={busy}
            undoing={undoing}
            error={undoError}
            notice={undoNotice}
            onUndo={() => void handleUndo()}
          />
          <Button variant="primary" disabled={undoing} onClick={onBackToCards}>
            返回卡片页
          </Button>
          <div className="sr-only" role="status" aria-live="polite">
            {announcement}
          </div>
        </div>
      </section>
    );
  }

  const current = snapshot[cursor];
  const now = new Date();
  const choices = shown ? reviewChoices(current, now) : null;

  return (
    <section className="review-focus" aria-labelledby="review-focus-title">
      <header className="review-focus-header">
        <Button variant="text" disabled={undoing} onClick={onBackToCards}>
          返回卡片
        </Button>
        <div className="review-focus-identity">
          <p>{scopeLabel}</p>
          <h2 id="review-focus-title" tabIndex={-1}>
            {title}
          </h2>
        </div>
        <span className="review-count tabular">
          已完成 {progressDone} / {total}
        </span>
      </header>

      <div
        className="review-progress"
        role="progressbar"
        aria-label="本轮复习进度"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={progressDone}
        aria-valuetext={`已完成 ${progressDone} / ${total} 张，${progressPercent}%`}
      >
        <span
          className="review-progress-fill"
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      <div className="review-card-stage" data-swapping={swap ? 'true' : 'false'}>
        {swap && (
          <article
            key={`out-${swap.nonce}`}
            className="review-card review-card-outgoing"
            aria-hidden="true"
          >
            <p className="review-card-deck">{deckTitleById.get(swap.from.deckId) || '牌组'}</p>
            <p className="review-card-question">{swap.from.front}</p>
            <div className="review-card-answer">
              <p>{swap.from.back}</p>
              {swap.from.basis && <p className="review-card-basis">依据：{swap.from.basis}</p>}
            </div>
          </article>
        )}

        <article
          key={current.id}
          className={`review-card${swap ? ' review-card-entering' : ''}`}
          aria-labelledby="review-current-question"
        >
          <header className="review-card-meta">
            <span>{deckTitleById.get(current.deckId) || '牌组'}</span>
            <span className="tabular">第 {cursor + 1} / {total} 张</span>
          </header>

          <p
            ref={questionRef}
            id="review-current-question"
            className="review-card-question"
            tabIndex={-1}
          >
            {current.front}
          </p>

          {shown && (
            <div
              ref={answerRef}
              className="review-card-answer review-answer-visible"
              role="region"
              aria-label="答案"
              tabIndex={-1}
              data-provenance-fallback="true"
            >
              <p>{current.back}</p>
              {current.basis && <p className="review-card-basis">依据：{current.basis}</p>}
              <CardProvenance
                projectId={project.id}
                cardId={current.id}
                annotationId={current.sourceAnnotationId}
                disabled={busy}
                fallbackElement={() => answerRef.current}
              />
            </div>
          )}

          <div className="review-actions">
            {!shown ? (
              <Button variant="primary" disabled={busy} onClick={showAnswer}>
                显示答案
              </Button>
            ) : (
              <div className="review-rating-grid" role="group" aria-label="选择评分">
                {FSRS_GRADES.map(([grade, label]) => (
                  <Button
                    key={grade}
                    variant={grade === 3 ? 'primary' : 'secondary'}
                    disabled={busy}
                    aria-label={`${label}，${choices ? intervalLabel(choices[grade].card.due, now) : ''}`}
                    onClick={() => void handleRate(grade)}
                  >
                    <span className="review-rating-copy">
                      <strong>{label}</strong>
                      <small>{choices ? intervalLabel(choices[grade].card.due, now) : ''}</small>
                    </span>
                  </Button>
                ))}
              </div>
            )}
          </div>

          <ReviewUndoControl
            visible={undoAvailable}
            busy={busy}
            undoing={undoing}
            error={undoError}
            notice={undoNotice}
            onUndo={() => void handleUndo()}
          />

          {error && (
            <div className="review-save-error" role="alert">
              <p>{error}</p>
              {shown && (
                <Button
                  variant="secondary"
                  busy={busy && !undoing && failedRating !== null}
                  busyLabel="正在重试…"
                  disabled={failedRating === null || busy}
                  onClick={() => {
                    if (failedRating !== null) void handleRate(failedRating);
                  }}
                >
                  重试保存
                </Button>
              )}
            </div>
          )}
        </article>
      </div>

      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
    </section>
  );
}
