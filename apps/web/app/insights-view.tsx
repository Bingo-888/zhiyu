'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  formatInsightDateLabel,
  formatInsightRange,
  INSIGHT_ATTENTION_MIN_REVIEWS,
  INSIGHT_ATTENTION_MIN_STRUGGLES,
  INSIGHT_RATING_DEFS,
  insightAttentionTarget,
  insightErrorFocusTarget,
  insightQuizTarget,
  insightShare,
  MAX_QUIZ_ATTEMPTS,
  type InsightAttemptSummary,
  type InsightEntryTarget,
  type LearningInsights,
} from '@zhiyu/storage';
import {
  INSIGHTS_RETURN_ENTRY_KEY,
  INSIGHTS_RETURN_FOCUS_KEY,
  insightsMarkerActionForPath,
  parseInsightsReturnMarker,
  serializeInsightsReturnMarker,
} from './lib/insights-return';
import { projectArrivalPath } from './lib/search-arrival';
import { getWebRepository } from './lib/storage';
import { Button } from './ui/button';
import { Badge } from './ui/primitives';
import { ErrorState, LoadingState } from './ui/states';

type LoadStatus = 'loading' | 'ready' | 'error';

const INSIGHTS_RESTORE_MISSING_MESSAGE = '原来的复盘条目已不在当前列表中';

function shortLabel(value: string, limit = 28): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);
  return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : normalized;
}

function InsightArrivalLink({
  target,
  subject,
  onTargetClick,
}: {
  target: InsightEntryTarget | null;
  subject: string;
  onTargetClick: (event: ReactMouseEvent<HTMLAnchorElement>, target: InsightEntryTarget) => void;
}) {
  if (!target) return null;
  const href = projectArrivalPath(target.projectId, target.destination, target.arrival);
  const label = shortLabel(subject);
  return (
    <Link
      href={href}
      prefetch={false}
      className="insights-target-link"
      data-insights-target-key={target.key}
      data-insights-target-kind={target.kind}
      data-no-ripple
      aria-label={label ? `${target.actionLabel}「${label}」` : target.actionLabel}
      onClick={(event) => onTargetClick(event, target)}
    >
      {target.actionLabel}
    </Link>
  );
}

function dateTimeAttribute(timestamp: number): string | undefined {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function WeekRecord({ data }: { data: LearningInsights }) {
  const { projectCount, hasAnyActivity, review, quiz } = data;

  if (projectCount === 0) {
    return (
      <div className="insights-empty" data-insights-empty="no-projects">
        <p className="insights-empty-title">还没有项目可供复盘</p>
        <p>先回到项目页创建项目，再通过应用内复习或测验留下记录。</p>
      </div>
    );
  }

  if (!hasAnyActivity || (review.totalReviews === 0 && quiz.retainedAttemptsInRange === 0)) {
    return (
      <div className="insights-empty insights-empty-quiet" data-insights-empty="no-activity">
        <p className="insights-empty-title">本周至今还没有应用内复习或测验作答记录</p>
        <p>当前排程仍列在下方；完成应用内评分或测验提交后，这里才会记下本周的账。</p>
      </div>
    );
  }

  if (review.totalReviews > 0) {
    const reviewSentence = `本周至今，共完成 ${review.totalReviews} 次应用内复习，涉及 ${review.distinctCards} 张卡片、${review.byProject.length} 个项目`;
    return (
      <p className="insights-narrative" data-insights-narrative>
        {quiz.retainedAttemptsInRange > 0
          ? `${reviewSentence}；另有 ${quiz.retainedAttemptsInRange} 条仍保存的测验作答记录可回看。`
          : `${reviewSentence}。`}
      </p>
    );
  }

  return (
    <p className="insights-narrative" data-insights-narrative>
      本周至今暂无应用内复习评分；另有 {quiz.retainedAttemptsInRange} 条仍保存的测验作答记录可回看。
    </p>
  );
}

function RatingsSection({ data }: { data: LearningInsights }) {
  const total = data.review.totalReviews;
  if (total <= 0) return null;

  return (
    <section
      className="insights-section"
      aria-labelledby="insights-ratings-title"
      data-insights-section="ratings"
    >
      <header className="insights-section-head">
        <h2 id="insights-ratings-title">复习评分</h2>
      </header>
      <div className="insights-rating-bar" data-insights-rating-bar aria-hidden="true">
        {INSIGHT_RATING_DEFS.map((definition) => {
          const count = data.review.ratings[definition.key];
          return (
            <span
              key={definition.key}
              className="insights-rating-fill"
              data-rating={definition.key}
              style={{ width: `${(count / total) * 100}%` }}
            />
          );
        })}
      </div>
      <dl className="insights-rating-legend" aria-label="复习评分分布">
        {INSIGHT_RATING_DEFS.map((definition) => {
          const count = data.review.ratings[definition.key];
          const share = insightShare(count, total);
          return (
            <div className="insights-rating-legend-item" key={definition.key}>
              <dt>
                <span
                  className="insights-rating-swatch"
                  data-rating={definition.key}
                  aria-hidden="true"
                />
                {definition.label}
              </dt>
              <dd>
                <strong className="tabular">{count}</strong> 次 ·{' '}
                <span className="tabular">{share.percent ?? 0}%</span>
              </dd>
            </div>
          );
        })}
      </dl>
      <p className="insights-note">评分是回忆难度的自评，不是对错或掌握度。</p>
    </section>
  );
}

function AttentionSection({
  data,
  onTargetClick,
}: {
  data: LearningInsights;
  onTargetClick: (event: ReactMouseEvent<HTMLAnchorElement>, target: InsightEntryTarget) => void;
}) {
  const { review } = data;
  if (review.totalReviews <= 0) return null;
  const hiddenCount = Math.max(0, review.attentionTotal - review.attentionCards.length);

  return (
    <section
      className="insights-section"
      aria-labelledby="insights-attention-title"
      data-insights-section="attention"
    >
      <header className="insights-section-head">
        <h2 id="insights-attention-title">重来或困难次数较多的卡片</h2>
      </header>
      <p className="insights-section-intro">
        本周期内应用内评分至少 {INSIGHT_ATTENTION_MIN_REVIEWS} 次，其中重来或困难至少{' '}
        {INSIGHT_ATTENTION_MIN_STRUGGLES} 次；仅据应用内评分，不读取导入历史。
      </p>
      {review.attentionCards.length === 0 ? (
        <p className="insights-fact" data-insights-empty="no-attention">
          本周期暂未发现符合该阈值的评分记录。
        </p>
      ) : (
        <>
          <ol className="insights-list insights-numbered-list insights-attention-list">
            {review.attentionCards.map((card) => (
              <li key={card.cardId} data-attention-card-id={card.cardId}>
                <p className="insights-card-front">{card.front}</p>
                <p className="insights-card-origin">
                  来自项目「{card.projectTitle}」· 牌组「{card.deckTitle}」
                </p>
                <p className="insights-card-facts">
                  重来 {card.againCount} 次 · 困难 {card.hardCount} 次 · 本周期应用内评分{' '}
                  {card.totalReviews} 次
                </p>
                <InsightArrivalLink
                  target={insightAttentionTarget(card)}
                  subject={card.front}
                  onTargetClick={onTargetClick}
                />
              </li>
            ))}
          </ol>
          {hiddenCount > 0 && (
            <p className="insights-note">另有 {hiddenCount} 张未列出。</p>
          )}
        </>
      )}
    </section>
  );
}

function AttemptRow({
  label,
  attempt,
  nowMs,
}: {
  label: string;
  attempt: InsightAttemptSummary;
  nowMs: number;
}) {
  return (
    <div className="insights-quiz-result-row">
      <dt>{label}</dt>
      <dd>
        <strong className="insights-quiz-score tabular">
          {attempt.score} / {attempt.total}
        </strong>
        （第 {attempt.number} 次作答，
        <time dateTime={dateTimeAttribute(attempt.submittedAt)}>
          {formatInsightDateLabel(attempt.submittedAt, nowMs)}
        </time>
        ）{attempt.percent !== null && <span> · {attempt.percent}%</span>}
      </dd>
    </div>
  );
}

function QuizSection({
  data,
  onTargetClick,
}: {
  data: LearningInsights;
  onTargetClick: (event: ReactMouseEvent<HTMLAnchorElement>, target: InsightEntryTarget) => void;
}) {
  const { quiz, range } = data;

  if (quiz.retainedAttemptsInRange === 0) {
    return (
      <section
        className="insights-section"
        aria-labelledby="insights-quiz-title"
        data-insights-section="quiz"
      >
        <header className="insights-section-head">
          <h2 id="insights-quiz-title">测验记录</h2>
        </header>
        <p className="insights-fact" data-insights-empty="no-quiz">
          本周至今没有仍保存的测验作答记录。
        </p>
      </section>
    );
  }

  const hiddenErrors = Math.max(0, quiz.errorFocusTotal - quiz.errorFocus.length);

  return (
    <section
      className="insights-section"
      aria-labelledby="insights-quiz-title"
      data-insights-section="quiz"
    >
      <header className="insights-section-head">
        <h2 id="insights-quiz-title">测验记录</h2>
      </header>
      <p className="insights-section-intro">
        只展示本周有可回看作答的测验；成绩与错题按仍保留的记录和提交时快照统计。最近成绩与保留最高均来自全部保留记录，保留最高可能不在本周。
      </p>
      {quiz.answeredQuestions > 0 && (
        <p className="insights-fact insights-accuracy" data-insights-accuracy>
          本周仍保留的作答中，按题计正确率：答对 {quiz.correctAnswers} / {quiz.answeredQuestions}{' '}
          题
          {quiz.accuracy.percent !== null ? `，${quiz.accuracy.percent}%` : ''}。
        </p>
      )}

      <div className="insights-quiz-list">
        {quiz.quizzes.map((item) => (
          <article
            className="insights-quiz-record"
            key={item.quizId}
            data-insights-quiz-id={item.quizId}
          >
            <header className="insights-quiz-head">
              <h3 className="insights-quiz-title">{item.quizTitle}</h3>
              <p className="insights-quiz-origin">
                项目「{item.projectTitle}」· 本周可回看 {item.retainedAttemptsInRange}{' '}
                条保留作答
              </p>
            </header>
            <dl className="insights-quiz-results">
              <AttemptRow label="最近成绩" attempt={item.latest} nowMs={range.nowMs} />
              <AttemptRow label="保留最高" attempt={item.best} nowMs={range.nowMs} />
            </dl>
            {item.latest.attemptId === item.best.attemptId && (
              <p className="insights-note">最近成绩与保留最高来自同一次保留作答。</p>
            )}
            <p className="insights-quiz-retention">
              {item.historyIncomplete
                ? `累计共提交 ${item.attemptCount} 次，早期记录未保留；每份测验最多保留最近 ${MAX_QUIZ_ATTEMPTS} 次并另保最高分。当前仍保留 ${item.retainedCount} 条。`
                : `累计共提交 ${item.attemptCount} 次，当前仍保留 ${item.retainedCount} 条作答记录。`}
            </p>
            <InsightArrivalLink
              target={insightQuizTarget(item)}
              subject={item.quizTitle}
              onTargetClick={onTargetClick}
            />
          </article>
        ))}
      </div>

      <p className="insights-note">
        每份测验最多保留最近 {MAX_QUIZ_ATTEMPTS} 次作答并另保最高分；保留记录不能代表完整长期趋势。
      </p>

      <section
        className="insights-errors"
        aria-labelledby="insights-errors-title"
        data-insights-errors
      >
        <h3 id="insights-errors-title" className="insights-errors-title">
          本周可回看的错题
        </h3>
        <p className="insights-note">
          只统计本周仍保留作答的提交时题干与选项快照，按题干版本归并，不代表当前题库或知识漏洞。
        </p>
        {quiz.errorFocus.length === 0 ? (
          <p className="insights-fact" data-insights-empty="no-errors">
            本周仍保留的作答中没有答错题目。
          </p>
        ) : (
          <>
            <ol className="insights-list insights-numbered-list insights-error-list">
              {quiz.errorFocus.map((entry, index) => (
                <li
                  key={entry.key}
                  data-insights-error-type={entry.type}
                  data-insights-error-index={index}
                >
                  <p className="insights-error-prompt">{entry.prompt}</p>
                  <p className="insights-error-origin">
                    <Badge>{entry.typeLabel}</Badge>
                    <span>
                      项目「{entry.projectTitle}」· 测验「{entry.quizTitle}」
                    </span>
                  </p>
                  <p className="insights-error-counts">
                    答错 {entry.wrongCount} 次 / 已作答 {entry.seenCount} 次
                  </p>
                  {entry.wrongSelections.length > 0 && (
                    <p className="insights-error-selection">
                      常误选：
                      {entry.wrongSelections
                        .map((selection) => `${selection.label} ×${selection.count}`)
                        .join('、')}
                    </p>
                  )}
                  {entry.correctAnswerLabel && (
                    <p className="insights-error-correct">
                      提交时正确选项：{entry.correctAnswerLabel}
                    </p>
                  )}
                  <InsightArrivalLink
                    target={insightErrorFocusTarget(entry)}
                    subject={entry.prompt}
                    onTargetClick={onTargetClick}
                  />
                </li>
              ))}
            </ol>
            {hiddenErrors > 0 && (
              <p className="insights-note">另有 {hiddenErrors} 道未列出。</p>
            )}
          </>
        )}
      </section>
    </section>
  );
}

function DueSection({ data }: { data: LearningInsights }) {
  const { due } = data;
  const visibleDays = due.upcomingDays.filter((day) => day.count > 0);

  return (
    <section
      className="insights-section"
      aria-labelledby="insights-due-title"
      data-insights-section="due"
    >
      <header className="insights-section-head">
        <h2 id="insights-due-title">接下来</h2>
      </header>
      {due.cardCount === 0 ? (
        <p className="insights-fact" data-insights-empty="no-cards">
          项目中还没有抽认卡。
        </p>
      ) : (
        <>
          {due.currentDue > 0 ? (
            <p className="insights-fact">
              当前有 {due.currentDue} 张卡片已到期（待复习 {due.reviewDue}、新卡片{' '}
              {due.newDue}）。
            </p>
          ) : (
            <p className="insights-fact">当前没有已到期的卡片。</p>
          )}
          {due.laterToday > 0 && (
            <p className="insights-fact">今天稍后另有 {due.laterToday} 张到期。</p>
          )}
          {due.upcomingTotal > 0 ? (
            <>
              <p className="insights-fact">
                明天起 7 个本地日历日按当前排程另有 {due.upcomingTotal} 张将到期：
              </p>
              <ul className="insights-upcoming-list" aria-label="未来七个本地日历日到期排程">
                {visibleDays.map((day) => (
                  <li key={day.key}>
                    <time dateTime={day.key}>{day.label}</time>
                    <span className="insights-upcoming-count">
                      <strong className="tabular">{day.count}</strong> 张
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="insights-fact">
              明天起 7 个本地日历日暂无按当前排程到期的卡片。
            </p>
          )}
          {due.suspendedCount > 0 && (
            <p className="insights-fact">
              另有 {due.suspendedCount} 张已暂停，未计入以上数字。
            </p>
          )}
          <p className="insights-note">以上是当前排程快照，不是未来预测。</p>
        </>
      )}
    </section>
  );
}

function MethodologyFooter() {
  return (
    <footer
      className="insights-methodology"
      aria-label="统计口径与限制"
      data-insights-section="methodology"
    >
      <h2 className="insights-methodology-title">统计口径与限制</h2>
      <ul className="insights-methodology-list">
        <li>
          范围：本周至今，按设备本地时间计算，从本地自然周周一 00:00 截至快照时刻；时区只取当前设备。
        </li>
        <li>
          复习：只统计当前数据中未标记为 Anki 导入的应用内评分；次数按评分事件计，卡片数按卡去重。编辑、暂停、建卡与导入不计入。旧版本未回填导入标记的遗留记录可能无法区分。
        </li>
        <li>评分是回忆难度的自评，不是对错或掌握度。</li>
        <li>删除卡片或删除项目后，相关记录会从当前账本中消失。</li>
        <li>
          测验：每份测验最多保留最近 {MAX_QUIZ_ATTEMPTS} 次作答并另保最高分；成绩与错题使用提交时题目快照，只覆盖仍保留的记录，数量是下界，不能代表完整长期趋势。
        </li>
        <li>
          接下来：按当前排程快照统计，不是未来预测；暂停卡片不计入，评分后会按新排程重新计算。
        </li>
      </ul>
    </footer>
  );
}

export function InsightsPage() {
  const router = useRouter();
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [data, setData] = useState<LearningInsights | null>(null);
  const [loadError, setLoadError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const mountedRef = useRef(true);
  const requestRef = useRef(0);
  const inFlightRef = useRef(false);
  const restoreDoneRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const loadInsights = useCallback(async () => {
    const request = ++requestRef.current;
    inFlightRef.current = true;
    setStatus('loading');
    setData(null);
    setLoadError('');
    try {
      const repo = await getWebRepository();
      const next = await repo.getLearningInsights();
      if (!mountedRef.current || request !== requestRef.current) return;
      inFlightRef.current = false;
      setData(next);
      setStatus('ready');
    } catch (cause) {
      if (!mountedRef.current || request !== requestRef.current) return;
      inFlightRef.current = false;
      setData(null);
      setLoadError(
        cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : '读取本地学习记录时出现问题。',
      );
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    try {
      window.sessionStorage.setItem(INSIGHTS_RETURN_FOCUS_KEY, '1');
    } catch {

    }
    void loadInsights();
    return () => {
      mountedRef.current = false;
      inFlightRef.current = false;
      requestRef.current += 1;
      let attempts = 0;
      const checkReturnMarkers = () => {
        try {
          const decision = insightsMarkerActionForPath(window.location.pathname);
          if (decision.settled) {
            if (!decision.keepFocusMarker) window.sessionStorage.removeItem(INSIGHTS_RETURN_FOCUS_KEY);
            if (!decision.keepReturnMarker) window.sessionStorage.removeItem(INSIGHTS_RETURN_ENTRY_KEY);
            return;
          }
        } catch {
          return;
        }
        attempts += 1;
        if (attempts < 16) {
          window.setTimeout(checkReturnMarkers, attempts === 1 ? 80 : 200);
        }
      };
      window.setTimeout(checkReturnMarkers, 0);
    };
  }, [loadInsights]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      headingRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (status !== 'ready' || !data || restoreDoneRef.current) return undefined;
    let rawMarker: string | null = null;
    try {
      rawMarker = window.sessionStorage.getItem(INSIGHTS_RETURN_ENTRY_KEY);
    } catch {
      rawMarker = null;
    }
    if (!rawMarker) {
      restoreDoneRef.current = true;
      return undefined;
    }
    let cancelled = false;
    const frame = window.requestAnimationFrame(() => {
      if (cancelled || !mountedRef.current) return;
      restoreDoneRef.current = true;
      let stored: string | null = null;
      try {
        stored = window.sessionStorage.getItem(INSIGHTS_RETURN_ENTRY_KEY);
        window.sessionStorage.removeItem(INSIGHTS_RETURN_ENTRY_KEY);
      } catch {

      }
      const marker = parseInsightsReturnMarker(stored);
      if (!marker) {
        setAnnouncement(INSIGHTS_RESTORE_MISSING_MESSAGE);
        headingRef.current?.focus({ preventScroll: true });
        return;
      }
      let target: HTMLElement | null = null;
      try {
        target = document.querySelector<HTMLElement>(
          `[data-insights-target-key="${CSS.escape(marker.key)}"]`,
        );
      } catch {
        target = null;
      }
      if (!target) {
        setAnnouncement(INSIGHTS_RESTORE_MISSING_MESSAGE);
        headingRef.current?.focus({ preventScroll: true });
        return;
      }
      window.scrollTo(0, marker.scrollY);
      target.focus({ preventScroll: true });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [status, data]);

  useEffect(() => {
    if (status === 'loading') return;
    const frame = window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body) headingRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [status]);

  function handleTargetClick(
    event: ReactMouseEvent<HTMLAnchorElement>,
    target: InsightEntryTarget,
  ) {
    if (event.defaultPrevented) return;
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    setAnnouncement('');
    try {
      window.sessionStorage.removeItem(INSIGHTS_RETURN_FOCUS_KEY);
      window.sessionStorage.setItem(
        INSIGHTS_RETURN_ENTRY_KEY,
        serializeInsightsReturnMarker({ key: target.key, scrollY: window.scrollY }),
      );
    } catch {

    }
  }

  function returnToProjects() {
    try {
      window.sessionStorage.setItem(INSIGHTS_RETURN_FOCUS_KEY, '1');
      window.sessionStorage.removeItem(INSIGHTS_RETURN_ENTRY_KEY);
    } catch {

    }
    router.push('/');
  }

  function retryLoad() {
    if (status === 'loading' || inFlightRef.current) return;
    void loadInsights();
  }

  const rangeText = data ? formatInsightRange(data.range) : '';

  return (
    <div className="insights-page" data-insights-page data-insights-state={status}>
      <header className="insights-header">
        <p className="insights-eyebrow">跨项目学习记录</p>
        <h1 id="insights-title" ref={headingRef} tabIndex={-1}>
          学习复盘
        </h1>
        <Button
          variant="text"
          className="insights-back"
          data-no-ripple
          onClick={returnToProjects}
        >
          返回项目
        </Button>
        {status === 'ready' && data && (
          <>
            <p className="insights-range" data-insights-range>
              本周至今 · {rangeText}
            </p>
            <p className="insights-scope">
              只统计这台设备上完成的学习记录，按设备本地时间。
            </p>
          </>
        )}
      </header>

      {status === 'loading' && <LoadingState label="正在读取学习记录…" cards={1} />}

      {status === 'error' && (
        <div className="insights-error-wrap" data-insights-error>
          <ErrorState
            title="无法读取学习记录"
            message={loadError || '读取本地学习记录时出现问题。'}
            retryLabel="重试读取"
            onRetry={retryLoad}
          />
        </div>
      )}

      {status === 'ready' && data && (
        <>
          <p className="sr-only" role="status" aria-live="polite" data-insights-announcement>
            {announcement}
          </p>
          <div className="insights-ledger">
            <section
              className="insights-section"
              aria-labelledby="insights-week-title"
              data-insights-section="week"
            >
              <header className="insights-section-head">
                <h2 id="insights-week-title">本周记录</h2>
              </header>
              <WeekRecord data={data} />
            </section>
            <RatingsSection data={data} />
            <AttentionSection data={data} onTargetClick={handleTargetClick} />
            <QuizSection data={data} onTargetClick={handleTargetClick} />
            <DueSection data={data} />
          </div>
          <MethodologyFooter />
        </>
      )}
    </div>
  );
}
