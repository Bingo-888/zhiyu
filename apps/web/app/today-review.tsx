'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  FSRS_GRADES,
  buildTodayReviewRound,
  formatUpcomingDue,
  intervalLabel,
  reviewChoices,
  summarizeTodayReviewItems,
  type TodayReviewItem,
  type TodayReviewQueue,
} from '@zhiyu/storage';
import { CardProvenance } from './card-provenance';
import { getWebRepository } from './lib/storage';
import { trackPendingReviewWrite } from './lib/pending-reviews';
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
import { ReviewUndoControl } from './review-undo-control';
import { Button } from './ui/button';
import { Badge } from './ui/primitives';
import { ErrorState, LoadingState } from './ui/states';

type LoadStatus = 'loading' | 'ready' | 'error';
type SwapState = { from: TodayReviewItem; nonce: number };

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

export function TodayReviewPage() {
  const router = useRouter();
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [loadError, setLoadError] = useState('');
  const [queue, setQueue] = useState<TodayReviewQueue | null>(null);
  const { snapshot, deferredCount } = useMemo(
    () => buildTodayReviewRound(queue?.items ?? []),
    [queue],
  );
  const [cursor, setCursor] = useState(0);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [error, setError] = useState('');
  const [failedRating, setFailedRating] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [completedDecks, setCompletedDecks] = useState<{ id: string; title: string }[]>([]);
  const [pendingUndo, setPendingUndo] = useState<PendingReviewUndo | null>(null);
  const [undoError, setUndoError] = useState('');
  const [undoNotice, setUndoNotice] = useState('');
  const [swap, setSwap] = useState<SwapState | null>(null);
  const [swapNonce, setSwapNonce] = useState(0);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const pendingUndoRef = useRef<PendingReviewUndo | null>(null);
  const focusFrameRef = useRef<number | null>(null);
  const requestRef = useRef(0);
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const questionRef = useRef<HTMLParagraphElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  const completeHeadingRef = useRef<HTMLHeadingElement>(null);
  const emptyHeadingRef = useRef<HTMLHeadingElement>(null);

  const clearSwapTimer = useCallback(() => {
    if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
    swapTimerRef.current = null;
  }, []);

  const loadQueue = useCallback(async () => {
    const request = ++requestRef.current;
    clearSwapTimer();
    setStatus('loading');
    setLoadError('');
    setError('');
    setFailedRating(null);
    pendingUndoRef.current = null;
    setPendingUndo(null);
    setUndoError('');
    setUndoNotice('');
    setShown(false);
    setCursor(0);
    setSwap(null);
    setCompletedDecks([]);
    setQueue(null);
    try {
      const repo = await getWebRepository();
      const next = await repo.getTodayReviewQueue();
      if (!mountedRef.current || request !== requestRef.current) return;
      busyRef.current = false;
      setBusy(false);
      setQueue(next);
      setStatus('ready');
      setAnnouncement(
        next.totalDue > 0
          ? `今日复习已就绪，共 ${next.totalDue} 张到期卡片`
          : '今天没有到期卡片',
      );
    } catch (cause) {
      if (!mountedRef.current || request !== requestRef.current) return;
      setLoadError(cause instanceof Error && cause.message.trim() ? cause.message.trim() : '无法汇总今日复习');
      setStatus('error');
    }
  }, [clearSwapTimer]);

  useEffect(() => {
    mountedRef.current = true;
    try {

      window.sessionStorage.setItem('zhiyu:today-return-focus', '1');
    } catch {

    }
    void loadQueue();
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
      clearSwapTimer();
      if (focusFrameRef.current !== null) cancelAnimationFrame(focusFrameRef.current);
      focusFrameRef.current = null;
      pendingUndoRef.current = null;
    };
  }, [clearSwapTimer, loadQueue]);

  useEffect(() => {
    const observer = new MutationObserver(() => {
      if (document.documentElement.dataset.motion !== 'reduced') return;
      clearSwapTimer();
      if (mountedRef.current) setSwap(null);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-motion'],
    });
    return () => observer.disconnect();
  }, [clearSwapTimer]);

  useEffect(() => {
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!busyRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, []);


  useEffect(() => {
    if (status !== 'ready' || !queue) return undefined;
    let frame = 0;
    if (snapshot.length === 0) {
      frame = requestAnimationFrame(() => emptyHeadingRef.current?.focus({ preventScroll: true }));
    } else if (cursor >= snapshot.length) {
      frame = requestAnimationFrame(() => completeHeadingRef.current?.focus({ preventScroll: true }));
    } else if (shown) {
      frame = requestAnimationFrame(() => answerRef.current?.focus({ preventScroll: true }));
    } else {
      frame = requestAnimationFrame(() => questionRef.current?.focus({ preventScroll: true }));
    }
    return () => cancelAnimationFrame(frame);
  }, [status, queue, snapshot.length, cursor, shown]);

  function clearSwap() {
    clearSwapTimer();
    if (mountedRef.current) setSwap(null);
  }

  function focusWhenButtonRemoved() {
    if (focusFrameRef.current !== null) cancelAnimationFrame(focusFrameRef.current);
    focusFrameRef.current = requestAnimationFrame(() => {
      focusFrameRef.current = null;
      if (!mountedRef.current) return;
      if (cursor >= snapshot.length) completeHeadingRef.current?.focus({ preventScroll: true });
      else if (shown) answerRef.current?.focus({ preventScroll: true });
      else questionRef.current?.focus({ preventScroll: true });
    });
  }

  function clearPendingUndo() {
    pendingUndoRef.current = null;
    setPendingUndo(null);
  }

  function moveTo(from: TodayReviewItem, nextCursor: number, message: string) {
    clearSwapTimer();
    const duration = motionEnterDuration();
    const nextNonce = swapNonce + 1;
    setSwapNonce(nextNonce);
    setCursor(nextCursor);
    setShown(false);
    setError('');
    setFailedRating(null);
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
    setAnnouncement('正在保存评分…');
    try {
      const repo = await getWebRepository();
      const result = await trackPendingReviewWrite(
        submitReviewWithUndo(repo, current.projectId, current.id, rating),
      );

      window.dispatchEvent(new Event('zhiyu:reviews-updated'));
      if (!mountedRef.current) return;
      const nextPending = pendingUndoFromResult(
        result,
        current.projectId,
        current.id,
        cursor,
        result.deck?.title || current.deckTitle || '牌组',
      );
      pendingUndoRef.current = nextPending;
      setPendingUndo(nextPending);
      setUndoError('');
      setUndoNotice('');
      if (result.taskPointCompleted) {
        const title = result.deck?.title || current.deckTitle || '牌组';
        const completedId = result.taskPointCompleted.id;
        setCompletedDecks((list) =>
          list.some((item) => item.id === completedId)
            ? list
            : [...list, { id: completedId, title }],
        );
      }
      const nextCursor = cursor + 1;
      const next = snapshot[nextCursor];
      const nextMessage =
        !next
          ? `本轮今日复习完成，共复习 ${snapshot.length} 张卡片`
          : `第 ${nextCursor + 1} / ${snapshot.length} 张卡片已就绪：${next.projectTitle}，${next.deckTitle}`;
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
      const repo = await getWebRepository();
      const result = await trackPendingReviewWrite(
        undoReviewWithHandle(repo, pending.projectId, pending.cardId, pending.handle),
      );
      window.dispatchEvent(new Event('zhiyu:reviews-updated'));
      if (!mountedRef.current) return;
      clearPendingUndo();
      clearSwapTimer();
      setSwap(null);
      setError('');
      setFailedRating(null);
      if (result?.taskPointRestored) {
        const restoredId = result.taskPointRestored.id;
        setCompletedDecks((list) => list.filter((item) => item.id !== restoredId));
      }
      setCursor(pending.submittedCursor);
      setShown(false);
      setUndoError('');
      setUndoNotice('');
      setAnnouncement(reviewUndoAnnouncement(pending.submittedCursor, snapshot.length));
    } catch (cause) {
      if (!mountedRef.current) return;
      const code = reviewUndoErrorCode(cause);
      if (code === 'REVIEW_UNDO_CONFLICT') {
        clearPendingUndo();
        setUndoNotice('');
        setUndoError(REVIEW_UNDO_CONFLICT_MESSAGE);
        focusWhenButtonRemoved();
      } else if (code === 'REVIEW_UNDO_UNAVAILABLE') {
        clearPendingUndo();
        setUndoError('');
        setUndoNotice(REVIEW_UNDO_UNAVAILABLE_MESSAGE);
        focusWhenButtonRemoved();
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

  function exitToProjects() {
    if (busyRef.current) return;
    router.replace('/');
  }

  if (status === 'loading') {
    return (
      <div className="today-review-page">
        <section className="workspace workspace-review-focus today-review-focus">
          <LoadingState label="正在汇总今日复习…" cards={1} />
        </section>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="today-review-page">
        <section className="workspace workspace-review-focus today-review-focus">
          <div className="today-review-standalone-back">
            <Button variant="text" onClick={exitToProjects}>
              返回项目
            </Button>
          </div>
          <ErrorState
            title="无法汇总今日复习"
            message={loadError || '读取到期卡片时出现问题。'}
            onRetry={() => void loadQueue()}
          />
        </section>
      </div>
    );
  }

  if (!queue) return null;

  const total = snapshot.length;
  const progressDone = Math.min(cursor, total);
  const progressPercent = total ? Math.round((progressDone / total) * 100) : 0;
  const submittedSummary = summarizeTodayReviewItems(snapshot.slice(0, progressDone));
  const undoAvailable = Boolean(pendingUndo && pendingUndo.submittedCursor === cursor - 1);
  const deferredNotice = deferredCount > 0
    ? `进入本轮时，另有 ${deferredCount} 张到期卡片未纳入。`
    : '';

  const focusHeader = (done = progressDone, count = total) => (
    <header className="review-focus-header">
      <Button variant="text" disabled={busy} onClick={exitToProjects}>
        退出今日复习
      </Button>
      <div className="review-focus-identity">
        <p>跨项目专注复习</p>
        <h2 id="today-review-title" tabIndex={-1}>
          今日复习
        </h2>
      </div>
      <span className="review-count tabular">
        已完成 {done} / {count}
      </span>
    </header>
  );

  if (total === 0) {
    let title = '今天没有到期卡片';
    let description = '所有卡片都已安排下次复习，到期的卡片会出现在这里。';
    if (queue.cardCount === 0) {
      title = '还没有可复习的卡片';
      description = '在项目中创建牌组任务点并添加抽认卡后，到期的卡片会汇总到这里。';
    } else if (queue.nextDue) {
      title = '下一次复习已排好';
      description = `《${queue.nextDue.projectTitle}》将在${formatUpcomingDue(queue.nextDue.at, queue.now)}到期。${
        queue.pausedCount > 0 ? `另有 ${queue.pausedCount} 张卡片处于暂停状态。` : ''
      }`;
    } else if (queue.pausedCount > 0) {
      title = '卡片都已暂停';
      description = `共有 ${queue.pausedCount} 张卡片处于暂停状态，恢复后会重新进入复习队列。`;
    }
    return (
      <div className="today-review-page">
        <section
          className="workspace workspace-review-focus today-review-focus"
          aria-label="今日复习"
          data-today-state="empty"
        >
          {focusHeader(0, 0)}
          <div className="review-empty-body">
            <p className="review-eyebrow">现在没有需要评分的卡片</p>
            <h3 id="today-review-empty-title" ref={emptyHeadingRef} tabIndex={-1}>
              {title}
            </h3>
            <p>{description}</p>
            <Button variant="primary" onClick={exitToProjects}>
              返回项目
            </Button>
          </div>
          <div className="sr-only" role="status" aria-live="polite">
            {announcement}
          </div>
        </section>
      </div>
    );
  }

  if (cursor >= total) {
    const summary = submittedSummary;
    const origins = summary.origins;
    const reviewedCount = summary.reviewCount;
    const newCount = summary.newCount;
    const countParts: string[] = [];
    if (reviewedCount > 0) countParts.push(`待复习 ${reviewedCount} 张`);
    if (newCount > 0) countParts.push(`新卡片 ${newCount} 张`);
    return (
      <div className="today-review-page">
        <section
          className="workspace workspace-review-focus today-review-focus"
          aria-label="今日复习"
          data-today-state="complete"
        >
          {focusHeader(total, total)}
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
            <p className="review-eyebrow">今日复习 · 本轮结束</p>
            <h3 id="today-review-complete-title" ref={completeHeadingRef} tabIndex={-1}>
              本轮今日复习完成
            </h3>
            <p className="review-summary">
              本轮完成 {total} 张卡片：{countParts.join('，')}，来自 {origins.length} 个项目。评分已保存，下次复习已排好。
            </p>
            <p className="today-review-hint">
              {deferredNotice && `${deferredNotice} `}
              新到期或需要再次巩固的卡片，会在下次进入时重新汇总。
            </p>
            <ul className="today-review-origins" aria-label="本轮复习分布">
              {origins.map((origin) => (
                <li key={origin.projectId}>
                  <span>{origin.projectTitle}</span>
                  <strong className="tabular">{origin.count} 张</strong>
                </li>
              ))}
            </ul>
            {completedDecks.length > 0 && (
              <p className="review-task-complete">
                已完成牌组任务点：
                {completedDecks.map((item) => `「${item.title}」`).join('、')}
              </p>
            )}
            <ReviewUndoControl
              visible={undoAvailable}
              busy={busy}
              undoing={undoing}
              error={undoError}
              notice={undoNotice}
              onUndo={() => void handleUndo()}
            />
            <Button variant="primary" disabled={busy} onClick={exitToProjects}>
              返回项目
            </Button>
            <div className="sr-only" role="status" aria-live="polite">
              {announcement}
            </div>
          </div>
        </section>
      </div>
    );
  }

  const current = snapshot[cursor];
  const now = new Date();
  const choices = shown ? reviewChoices(current, now) : null;

  return (
    <div className="today-review-page">
      <section
        className="workspace workspace-review-focus today-review-focus"
        aria-label="今日复习"
        data-today-state="active"
      >
        {focusHeader()}
        {deferredNotice && <p className="today-review-hint">{deferredNotice}</p>}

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
              <header className="review-card-meta">
                <span>
                  来自项目「{swap.from.projectTitle}」· 牌组「{swap.from.deckTitle}」
                </span>
                <span className="tabular">已评分</span>
              </header>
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
            data-today-card-id={current.id}
            data-today-bucket={current.bucket}
            data-today-project={current.projectId}
          >
            <header className="review-card-meta">
              <span className="today-card-origin">
                <Badge tone={current.bucket === 'review' ? 'accent' : 'neutral'}>
                  {current.bucketLabel}
                </Badge>
                <span>
                  来自项目「{current.projectTitle}」· 牌组「{current.deckTitle}」
                </span>
              </span>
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
                  projectId={current.projectId}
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
                <div
                  className="review-rating-grid"
                  role="group"
                  aria-label="选择评分"
                  aria-busy={busy || undefined}
                >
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
                <div className="today-save-actions">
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
                  <Button
                    variant="text"
                    disabled={busy}
                    onClick={() => void loadQueue()}
                  >
                    重新汇总队列
                  </Button>
                </div>
              </div>
            )}
          </article>
        </div>

        <div className="sr-only" role="status" aria-live="polite">
          {announcement}
        </div>
      </section>
    </div>
  );
}
