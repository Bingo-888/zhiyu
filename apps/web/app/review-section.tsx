'use client';

import { useMemo, useState } from 'react';
import {
  deckCards,
  dueCards,
  FSRS_GRADES,
  intervalLabel,
  isCardReviewed,
  nextDueCard,
  reviewChoices,
  sortDecks,
  type Card,
  type Project,
  type ProjectRepository,
  type Workspace,
} from '@zhiyu/storage';

export function ReviewSection({
  project,
  data,
  deckId,
  run,
  onBackToCards,
}: {
  project: Project;
  data: Workspace;
  deckId?: string;
  run: (action?: (repo: ProjectRepository) => Promise<unknown>) => Promise<void>;
  onBackToCards: () => void;
}) {
  const decks = sortDecks(data.decks);
  const deck = deckId ? decks.find((d) => d.id === deckId) ?? null : null;
  const deckTitleById = useMemo(() => new Map(decks.map((d) => [d.id, d.title])), [decks]);

  const [snapshot] = useState<Card[]>(() => {
    const scope = deck ? deckCards(data.cards, deck.id) : data.cards;
    return dueCards(scope);
  });
  const [cursor, setCursor] = useState(0);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  if (deckId && !deck) {
    return (
      <article className="surface">
        <h2>找不到牌组</h2>
        <p className="muted smaller">该牌组可能已被删除或链接无效。</p>
        <button type="button" className="button primary" onClick={onBackToCards}>
          返回卡片
        </button>
      </article>
    );
  }

  const total = snapshot.length;
  const title = deck ? deck.title : '复习到期卡片';
  const taskPoint = deck ? data.tasks.find((t) => t.id === deck.taskPointId) : null;

  if (total === 0) {
    const scoped = deck ? deckCards(data.cards, deck.id) : data.cards;
    const suspendedUnreviewed = scoped.filter((c) => c.suspended && !isCardReviewed(c)).length;
    const next = nextDueCard(data.cards, deck?.id);
    const emptyTitle = scoped.length
      ? '没有到期的卡片'
      : deck
        ? '牌组里没有卡片'
        : '项目里没有卡片';
    const description = !scoped.length
      ? '这个牌组还没有卡片，先到卡片页添加或导入 Anki 卡片。'
      : suspendedUnreviewed
        ? `还有 ${suspendedUnreviewed} 张暂停的卡片没有复习，恢复后即可继续。`
        : next
          ? `下一张卡预计 ${intervalLabel(next.schedule.due)} 后到期。`
          : '新的到期卡片会在这里出现。';

    return (
      <article className="surface">
        <div className="bar">
          <h2>{title}</h2>
          <button type="button" className="button" onClick={onBackToCards}>
            返回卡片
          </button>
        </div>
        <h3>{emptyTitle}</h3>
        <p className="muted smaller">{description}</p>
      </article>
    );
  }

  const current = snapshot[cursor];
  const doneCount = Math.min(cursor, total);

  async function handleRate(rating: number) {
    if (!current || busy) return;
    setBusy(true);
    try {
      let completedTitle = '';
      await run(async (repo) => {
        const res = await repo.reviewCard(project.id, current.id, rating);
        if (res.taskPointCompleted) {
          completedTitle = res.deck?.title || deck?.title || '牌组';
        }
      });
      if (completedTitle) {
        setNotice(`「${completedTitle}」牌组任务点已完成`);
      }
      setCursor((c) => c + 1);
      setShown(false);
    } finally {
      setBusy(false);
    }
  }

  if (!current) {
    const next = nextDueCard(data.cards, deck?.id);
    const doneText =
      `本轮共复习 ${total} 张卡片。`
      + (deck && taskPoint?.completed ? `「${deck.title}」牌组任务点已完成。` : '')
      + (next ? `下一张卡预计 ${intervalLabel(next.schedule.due)} 后到期。` : '');

    return (
      <article className="surface">
        <div className="bar">
          <div>
            <h2>{title}</h2>
            <p className="muted smaller">已完成 {total} / {total}</p>
          </div>
        </div>
        {notice && (
          <p role="status" className="status-banner">
            {notice}
          </p>
        )}
        <h3>本轮复习完成</h3>
        <p className="muted smaller">{doneText}</p>
        <div>
          <button type="button" className="button primary" onClick={onBackToCards}>
            返回卡片
          </button>
        </div>
      </article>
    );
  }

  const now = new Date();
  const choices = shown ? reviewChoices(current, now) : null;

  return (
    <section className="review-stage">
      <article className="surface">
        <div className="bar">
          <div>
            <h2>{title}</h2>
            <p className="muted smaller">
              {deck ? `牌组任务点${taskPoint?.completed ? ' · 已完成' : ''} · ` : ''}
              已完成 {doneCount} / {total}
            </p>
          </div>
          <button type="button" className="button" onClick={onBackToCards}>
            返回卡片
          </button>
        </div>
        <progress value={doneCount} max={total} aria-label="本轮复习进度" />
        {notice && (
          <p role="status" className="status-banner">
            {notice}
          </p>
        )}
      </article>

      <article className="surface flashcard">
        <span className="muted smaller">{deckTitleById.get(current.deckId) || '牌组'}</span>
        <p className="flashcard-question">{current.front}</p>
        {shown && (
          <div className="flashcard-answer">
            <p>{current.back}</p>
            {current.basis && <small className="card-basis">依据：{current.basis}</small>}
          </div>
        )}
        <div className="review-actions">
          {!shown ? (
            <button type="button" className="button primary" onClick={() => setShown(true)}>
              显示答案
            </button>
          ) : (
            FSRS_GRADES.map(([grade, label]) => (
              <button
                key={grade}
                type="button"
                className={grade === 3 ? 'button primary' : 'button'}
                disabled={busy}
                onClick={() => void handleRate(grade)}
              >
                <span>{label}</span>
                <small>{choices ? intervalLabel(choices[grade].card.due, now) : ''}</small>
              </button>
            ))
          )}
        </div>
      </article>
    </section>
  );
}
