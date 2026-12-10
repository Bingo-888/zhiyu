import {
  action, empty, heading, html, link, notice, progressBar, report,
} from './ui.js';
import { executeProjectOperation } from './project-store.js';
import { dueCards, grades, intervalLabel, reviewChoices } from './cards.js';
import {
  cardsOfProject, deckCards, deckTaskPoint, isCardReviewed, nextDueCard, sortDecks,
} from './decks.js';

const PERCENT = 100;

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
  let cursor = 0;
  let shown = false;
  let rating = false;

  function focusPrimary() {
    content.querySelector('.study .primary, .study a')?.focus();
  }

  function render() {
    const card = snapshot[cursor];
    const done = Math.min(cursor, total);
    const taskPoint = deck ? deckTaskPoint(state, deck) : null;
    // 评分后 state.cards 已被项目操作层替换，完成页必须读最新调度而不是挂载时的快照。
    const currentCards = cardsOfProject(state, project.id);
    const title = deck ? deck.title : '复习到期卡片';
    const detail = deck
      ? '牌组任务点' + (taskPoint?.completedAt ? ' · 已完成' : '')
        + ' · 本轮 ' + total + ' 张到期卡片'
      : project.title + ' · 本轮 ' + total + ' 张到期卡片';

    let body;
    if (!card) {
      if (!total) {
        body = renderEmpty(project, deck, currentCards);
      } else {
        const next = projectNextDue(currentCards, deck);
        const doneText = '本轮共复习 ' + total + ' 张卡片。'
          + (deck && taskPoint?.completedAt ? '「' + deck.title + '」牌组任务点已完成。' : '')
          + (next ? '下一张卡预计 ' + intervalLabel(next.schedule.due) + ' 后到期。' : '');
        body = empty('本轮复习完成', doneText, 'check',
          link('返回卡片', 'project/' + encodedProject + '/cards', 'primary', 'cards'));
      }
    } else {
      const progress = total ? Math.round((done / total) * PERCENT) : 0;
      body = '<div class="study-progress"><span>已完成 ' + done + ' / ' + total + '</span>'
        + progressBar(progress, '本轮复习进度') + '</div>'
        + '<article class="surface flashcard">'
        + '<span class="deck-label">' + html(deckTitleById.get(card.deckId) || '牌组') + '</span>'
        + '<p class="question">' + html(card.front) + '</p>'
        + (shown ? '<p class="answer">' + html(card.back) + '</p>' : '')
        + '</article>';
      if (!shown) {
        body += action('显示答案', 'flip', 'primary');
      } else {
        const now = new Date();
        const choices = reviewChoices(card, now);
        body += '<div class="review-actions">' + grades.map(([grade, label]) =>
          '<button type="button" class="button ' + (grade === 3 ? 'primary' : '') + '"'
          + ' data-rating="' + grade + '">' + html(label)
          + '<small>' + html(intervalLabel(choices[grade].card.due, now)) + '</small></button>').join('')
          + '</div>';
      }
    }

    content.innerHTML = '<div class="page study-page">'
      + heading(title, detail, '', backToCards(project))
      + (card ? '<div class="study">' + body + '</div>' : body)
      + '</div>';

    if (!card) return;
    if (!shown) {
      content.querySelector('[data-command=flip]').onclick = () => {
        shown = true;
        render();
        focusPrimary();
      };
      return;
    }
    for (const button of content.querySelectorAll('[data-rating]')) {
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
          render();
          focusPrimary();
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

  render();
}
