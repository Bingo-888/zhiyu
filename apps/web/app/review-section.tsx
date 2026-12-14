'use client';

import { useMemo, useState } from 'react';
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
    const next = nextDueCard(data.cards, deck?.id);
    const { title: emptyTitle, description } = reviewEmptySummary(scoped, deck, next);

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
    const doneText = reviewDoneSummary(total, deck, Boolean(taskPoint?.completed), next);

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
