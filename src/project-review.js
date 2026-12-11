import {
  action, empty, heading, html, link, notice, progressBar, report,
} from './ui.js';
import { captureElementRect, createMotionScope } from './motion.js';
import {
  computeRevealGeometry, computeReviewProgress, computeStaggerDelays,
} from './motion-state.js';
import { executeProjectOperation } from './project-store.js';
import { dueCards, grades, intervalLabel, reviewChoices } from './cards.js';
import {
  cardsOfProject, deckCards, deckTaskPoint, isCardReviewed, nextDueCard, sortDecks,
} from './decks.js';

export function reviewRoute(projectId, deckId = '') {
  return 'project/' + encodeURIComponent(projectId) + '/review'
    + (deckId ? '/' + encodeURIComponent(deckId) : '');
}

function projectDecks(state, projectId) {
  return sortDecks((Array.isArray(state?.decks) ? state.decks : [])
    .filter(deck => deck?.projectId === projectId));
}

function projectNextDue(cards, deck = null) {
  return nextDueCard(cards, deck?.id);
}

function backToCards(project) {
  return link('返回卡片', 'project/' + encodeURIComponent(project.id) + '/cards', 'small', 'chevronLeft');
}

function renderEmpty(project, deck, cards) {
  const next = projectNextDue(cards, deck);
  const scoped = deck ? deckCards(cards, deck.id) : cards;
  const suspendedUnreviewed = scoped.filter(card => card.suspended && !isCardReviewed(card)).length;
  const title = scoped.length
    ? '没有到期的卡片'
    : (deck ? '牌组里没有卡片' : '项目里没有卡片');
  const description = !scoped.length
    ? '这个牌组还没有卡片，先到卡片页添加或导入 Anki 卡片。'
    : suspendedUnreviewed
      ? '还有 ' + suspendedUnreviewed + ' 张暂停的卡片没有复习，恢复后即可继续。'
      : next
        ? '下一张卡预计 ' + intervalLabel(next.schedule.due) + ' 后到期。'
        : '新的到期卡片会在这里出现。';
  return empty(
    title,
    description,
    'cards',
    link('返回卡片', 'project/' + encodeURIComponent(project.id) + '/cards', 'small', 'cards'),
  );
}

function flashcardMarkup(card, deckTitle) {
  return '<article class="surface flashcard">'
    + '<span class="deck-label">' + html(deckTitle || '牌组') + '</span>'
    + '<p class="question">' + html(card.front) + '</p>'
    + '</article>';
}

function ratingActionsMarkup(card) {
  const now = new Date();
  const choices = reviewChoices(card, now);
  return '<div class="review-actions">' + grades.map(([grade, label]) =>
    '<button type="button" class="button ' + (grade === 3 ? 'primary' : '') + '"'
    + ' data-rating="' + grade + '">' + html(label)
    + '<small>' + html(intervalLabel(choices[grade].card.due, now)) + '</small></button>').join('')
    + '</div>';
}

function headerDetail(project, deck, taskPoint, total) {
  return deck
    ? '牌组任务点' + (taskPoint?.completedAt ? ' · 已完成' : '')
      + ' · 本轮 ' + total + ' 张到期卡片'
    : project.title + ' · 本轮 ' + total + ' 张到期卡片';
}

/**
 * 项目内复习页：`#project/<id>/review` 复习项目全部到期卡片，
 * `#project/<id>/review/<deckId>` 只复习一个牌组。评分走 `card.review` 项目操作，
 * 牌组内所有卡片复习后由操作层完成任务点。
 */
export function projectReviewView(content, project, state, rawDeckId, signal) {
  const decks = projectDecks(state, project.id);
  const deck = rawDeckId
    ? decks.find(item => item.id === rawDeckId) || null
    : null;
  const encodedProject = encodeURIComponent(project.id);

  if (rawDeckId && !deck) {
    content.innerHTML = '<div class="page study-page">'
      + heading('找不到牌组', '该牌组可能已被删除或链接无效。', '', backToCards(project))
      + empty('牌组不存在', '返回卡片页选择其他牌组。', 'cards',
        link('返回卡片', 'project/' + encodedProject + '/cards', 'primary', 'cards'))
      + '</div>';
    return;
  }

  const cards = cardsOfProject(state, project.id);
  const deckTitleById = new Map(decks.map(item => [item.id, item.title]));
  const scopeCards = deck ? deckCards(cards, deck.id) : cards;
  const snapshot = dueCards(scopeCards);
  const total = snapshot.length;
  const title = deck ? deck.title : '复习到期卡片';
  const initialTaskPoint = deck ? deckTaskPoint(state, deck) : null;

  if (!total) {
    content.innerHTML = '<div class="page study-page">'
      + heading(title, headerDetail(project, deck, initialTaskPoint, total), '', backToCards(project))
      + renderEmpty(project, deck, cards)
      + '</div>';
    return;
  }

  const scope = createMotionScope(signal);
  let cursor = 0;
  let shown = false;
  let rating = false;
  let lastProgressPercent = 0;

  content.innerHTML = '<div class="page study-page">'
    + heading(title, headerDetail(project, deck, initialTaskPoint, total), '', backToCards(project))
    + '<div class="study-stage" data-study-body>'
    + '<div class="study">'
    + '<div class="study-progress" data-study-progress>'
    + '<span data-progress-label>已完成 0 / ' + total + '</span>'
    + progressBar(0, '本轮复习进度')
    + '</div>'
    + '<div class="study-card-stage" data-study-card-stage>'
    + flashcardMarkup(snapshot[0], deckTitleById.get(snapshot[0].deckId))
    + '</div>'
    + '<div class="study-actions" data-study-actions>'
    + action('显示答案', 'flip', 'primary')
    + '</div>'
    + '</div>'
    + '</div>'
    + '</div>';

  const headingDetailEl = content.querySelector('.page-heading p');
  const studyBody = content.querySelector('[data-study-body]');
  const progressLabelEl = content.querySelector('[data-progress-label]');
  const progressBarEl = content.querySelector('[data-study-progress] .progress');
  const progressFillEl = progressBarEl?.querySelector('span');
  const cardStage = content.querySelector('[data-study-card-stage]');
  const actionsEl = content.querySelector('[data-study-actions]');

  function focusPrimary() {
    content.querySelector('.study .primary, .study a, .study-stage .empty a')?.focus({ preventScroll: true });
  }

  function createCardGhost(cardEl, rect, offset = { top: 0, left: 0 }) {
    if (!cardEl || !rect) return null;
    const ghost = cardEl.cloneNode(true);
    ghost.classList.add('study-card-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.top = offset.top + 'px';
    ghost.style.left = offset.left + 'px';
    ghost.style.width = rect.width + 'px';
    ghost.style.height = rect.height + 'px';
    return ghost;
  }

  function bindFlip() {
    const flipButton = actionsEl.querySelector('[data-command=flip]');
    if (!flipButton) return;
    flipButton.onclick = () => revealAnswer();
  }

  function bindRatings(card) {
    for (const button of actionsEl.querySelectorAll('[data-rating]')) {
      button.onclick = async () => {
        if (rating) return;
        rating = true;
        for (const control of content.querySelectorAll('.study button')) control.disabled = true;
        try {
          const outcome = await executeProjectOperation(state, {
            type: 'card.review',
            cardId: card.id,
            rating: Number(button.dataset.rating),
          });
          // 评分写入是异步的；导航离开后不能再渲染复习页或抢走焦点。
          if (signal?.aborted) return;
          if (outcome.taskPoint) {
            notice('「' + (deckTitleById.get(card.deckId) || deck?.title || '牌组') + '」牌组任务点已完成');
          }
          cursor += 1;
          shown = false;
          advanceAfterRating();
        } catch (error) {
          if (signal?.aborted) return;
          report(error);
          for (const control of content.querySelectorAll('.study button')) control.disabled = false;
        } finally {
          rating = false;
        }
      };
    }
  }

  function revealAnswer() {
    const card = snapshot[cursor];
    if (!card || shown || rating) return;
    scope.cancel();
    const reduced = scope.reduced();
    const cardEl = cardStage.querySelector('.flashcard');
    const deckEl = cardEl?.querySelector('.deck-label') || null;
    const frontEl = cardEl?.querySelector('.question') || null;
    const cardBefore = !reduced ? captureElementRect(cardEl) : null;
    const frontBefore = !reduced ? captureElementRect(frontEl) : null;

    shown = true;
    const answerEl = document.createElement('p');
    answerEl.className = 'answer';
    answerEl.textContent = String(card.back ?? '');
    cardEl?.appendChild(answerEl);

    actionsEl.innerHTML = ratingActionsMarkup(card);
    bindRatings(card);

    if (!reduced && cardEl) {
      const cardAfter = captureElementRect(cardEl);
      const frontAfter = captureElementRect(frontEl);
      const reveal = computeRevealGeometry(cardBefore, cardAfter, frontBefore, frontAfter, { reducedMotion: false });
      const tokens = scope.tokens();

      if (reveal.animateHeight) {
        cardEl.style.height = reveal.fromHeight + 'px';
        cardEl.style.overflow = 'hidden';
        scope.animate(
          cardEl,
          [{ height: reveal.fromHeight + 'px' }, { height: reveal.toHeight + 'px' }],
          { duration: tokens.durSpatial, easing: tokens.easeEmphasized },
          {
            onFinish: () => {
              cardEl.style.removeProperty('height');
              cardEl.style.removeProperty('overflow');
            },
          },
        );
      }

      if (reveal.animateFrontShift) {
        for (const node of [deckEl, frontEl].filter(Boolean)) {
          scope.animate(
            node,
            [{ transform: 'translateY(' + reveal.frontDeltaY + 'px)' }, { transform: 'none' }],
            { duration: tokens.durSpatial, easing: tokens.easeEmphasized },
          );
        }
      }

      scope.animate(
        answerEl,
        [
          { opacity: 0, transform: 'translateY(' + tokens.offsetSm + 'px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: tokens.durEnter, easing: tokens.easeDecel, fill: 'backwards' },
      );

      const buttons = [...actionsEl.querySelectorAll('.button')];
      const delays = computeStaggerDelays(buttons.length, {
        stepMs: 32,
        maxItems: buttons.length,
        reducedMotion: false,
      });
      buttons.forEach((btn, index) => {
        scope.animate(
          btn,
          [
            { opacity: 0, transform: 'translateY(' + tokens.offsetSm + 'px)' },
            { opacity: 1, transform: 'none' },
          ],
          {
            duration: tokens.durEnter,
            delay: delays[index],
            easing: tokens.easeDecel,
            fill: 'backwards',
          },
        );
      });
    }

    focusPrimary();
  }

  function advanceAfterRating() {
    scope.cancel();
    const reduced = scope.reduced();
    const tokens = !reduced ? scope.tokens() : null;
    const taskPoint = deck ? deckTaskPoint(state, deck) : null;
    if (headingDetailEl) {
      headingDetailEl.textContent = headerDetail(project, deck, taskPoint, total);
    }

    const outgoingCard = cardStage.querySelector('.flashcard');
    const outRect = !reduced ? captureElementRect(outgoingCard) : null;
    const nextCard = snapshot[cursor];

    if (!nextCard) {
      const studyRect = !reduced ? captureElementRect(studyBody) : null;
      const ghost = !reduced && outRect && studyRect
        ? createCardGhost(outgoingCard, outRect, {
          top: outRect.top - studyRect.top,
          left: outRect.left - studyRect.left,
        })
        : null;
      // 评分后 state.cards 已被项目操作层替换，完成页必须读最新调度而不是挂载时的快照。
      const currentCards = cardsOfProject(state, project.id);
      const next = projectNextDue(currentCards, deck);
      const doneText = '本轮共复习 ' + total + ' 张卡片。'
        + (deck && taskPoint?.completedAt ? '「' + deck.title + '」牌组任务点已完成。' : '')
        + (next ? '下一张卡预计 ' + intervalLabel(next.schedule.due) + ' 后到期。' : '');

      studyBody.innerHTML = empty('本轮复习完成', doneText, 'check',
        link('返回卡片', 'project/' + encodedProject + '/cards', 'primary', 'cards'));

      if (!reduced && tokens) {
        const doneCard = studyBody.querySelector('.empty');
        if (ghost) {
          studyBody.appendChild(ghost);
          scope.animate(
            ghost,
            [
              { opacity: 1, transform: 'none' },
              { opacity: 0, transform: 'translateX(-' + tokens.offsetLg + 'px)' },
            ],
            { duration: tokens.durExit, easing: tokens.easeAccel, fill: 'forwards' },
            { transient: ghost },
          );
        }
        if (doneCard) {
          scope.animate(
            doneCard,
            [
              { opacity: 0, transform: 'translateY(' + tokens.offsetSm + 'px)' },
              { opacity: 1, transform: 'none' },
            ],
            { duration: tokens.durSpatial, easing: tokens.easeDecel },
          );
        }
      }

      focusPrimary();
      return;
    }

    const ghost = !reduced && outRect ? createCardGhost(outgoingCard, outRect) : null;
    const done = Math.min(cursor, total);
    const prog = computeReviewProgress(done, total, {
      previousPercent: lastProgressPercent,
      reducedMotion: reduced,
    });
    lastProgressPercent = prog.percent;
    if (progressLabelEl) progressLabelEl.textContent = '已完成 ' + prog.done + ' / ' + prog.total;
    if (progressBarEl) {
      progressBarEl.setAttribute('aria-valuenow', String(prog.percent));
      progressBarEl.setAttribute('aria-valuetext', prog.percent + '%');
    }
    if (progressFillEl) progressFillEl.style.width = prog.percent + '%';

    cardStage.innerHTML = flashcardMarkup(nextCard, deckTitleById.get(nextCard.deckId));
    actionsEl.innerHTML = action('显示答案', 'flip', 'primary');
    bindFlip();

    if (!reduced && tokens) {
      const incomingCard = cardStage.querySelector('.flashcard');
      if (ghost) {
        cardStage.appendChild(ghost);
        scope.animate(
          ghost,
          [
            { opacity: 1, transform: 'none' },
            { opacity: 0, transform: 'translateX(-' + tokens.offsetLg + 'px)' },
          ],
          { duration: tokens.durExit, easing: tokens.easeAccel, fill: 'forwards' },
          { transient: ghost },
        );
      }
      if (incomingCard) {
        scope.animate(
          incomingCard,
          [
            { opacity: 0, transform: 'translateX(' + tokens.offsetLg + 'px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: tokens.durSpatial, easing: tokens.easeDecel },
        );
      }
      scope.animate(
        actionsEl,
        [{ opacity: 0 }, { opacity: 1 }],
        { duration: tokens.durEnter, easing: tokens.easeDecel },
      );
    }

    focusPrimary();
  }

  bindFlip();
}
