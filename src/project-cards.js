import {
  empty, html, icon, iconButton, link, modal, notice, report,
} from './ui.js';
import { executeProjectOperation } from './project-store.js';
import {
  MAX_CARD_TEXT_LENGTH,
  MAX_DECK_TITLE_LENGTH,
  cardDueLabel,
  cardDueState,
  deckCards,
  deckProgress,
  sortDecks,
} from './decks.js';
import { dueCards } from './cards.js';

function cardsOf(state, projectId) {
  return (Array.isArray(state?.cards) ? state.cards : []).filter(card => card?.projectId === projectId);
}

function decksOf(state, projectId) {
  return sortDecks((Array.isArray(state?.decks) ? state.decks : [])
    .filter(deck => deck?.projectId === projectId));
}

function shortText(text, limit = 24) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > limit ? value.slice(0, limit) + '…' : value;
}

function cardActions(card) {
  const label = shortText(card.front);
  return iconButton('编辑卡片「' + label + '」', 'edit',
    'data-edit-card="' + html(card.id) + '"')
    + iconButton((card.suspended ? '恢复卡片「' : '暂停卡片「') + label + '」',
      card.suspended ? 'refresh' : 'clock', 'data-toggle-card="' + html(card.id) + '"')
    + iconButton('删除卡片「' + label + '」', 'trash',
      'data-delete-card="' + html(card.id) + '"', 'danger-icon');
}

function cardRow(card) {
  return '<div class="row card-row" data-card="' + html(card.id) + '">'
    + '<span class="row-title card-pair">'
    + '<strong>' + html(card.front) + '</strong>'
    + '<small>' + html(card.back) + '</small>'
    + '</span>'
    + '<span class="outline-state card-state" data-due="' + html(cardDueState(card)) + '">'
    + html(cardDueLabel(card)) + '</span>'
    + '<div class="row-actions">' + cardActions(card) + '</div>'
    + '</div>';
}

function deckGroup(deck, cards) {
  const deckCardList = deckCards(cards, deck.id);
  const progress = deckProgress(deck, deckCardList);
  const suspended = deckCardList.filter(card => card.suspended).length;
  const meta = '共 ' + progress.total + ' 张卡片'
    + (progress.reviewed ? ' · 已复习 ' + progress.reviewed + ' 张' : '')
    + (suspended ? ' · 已暂停 ' + suspended + ' 张' : '');
  const label = shortText(deck.title);
  return '<section class="surface padded deck-group" data-deck="' + html(deck.id) + '">'
    + '<div class="section-title"><div class="section-heading">'
    + '<span class="tile sm">' + icon('cards') + '</span>'
    + '<div><h2>' + html(deck.title) + '</h2><p>' + html(meta) + '</p></div>'
    + '</div><div class="actions">'
    + iconButton('在「' + label + '」中新增卡片', 'plus',
      'data-command="create-card" data-deck="' + html(deck.id) + '"')
    + iconButton('重命名牌组「' + label + '」', 'edit',
      'data-rename-deck="' + html(deck.id) + '"')
    + iconButton('删除牌组「' + label + '」', 'trash',
      'data-delete-deck="' + html(deck.id) + '"', 'danger-icon')
    + '</div></div>'
    + (deckCardList.length
      ? '<div class="card-list">' + deckCardList.map(cardRow).join('') + '</div>'
      : '<p class="muted smaller">这个牌组还没有卡片，点击「新增卡片」填写正面与背面。</p>')
    + '</section>';
}

export function projectCardsSection(project, state) {
  const decks = decksOf(state, project.id);
  const cards = cardsOf(state, project.id);
  if (!decks.length) {
    return '<section class="section project-cards">'
      + empty(
        '项目内还没有牌组',
        '在「目录」里给章节添加牌组任务点，会自动生成同名牌组；之后就能在这里添加、编辑和暂停卡片。',
        'cards',
        link('前往目录创建牌组任务点', 'project/' + encodeURIComponent(project.id) + '/outline', 'soft', 'toc'),
      )
      + '</section>';
  }
  const due = dueCards(cards).length;
  const summary = '共 ' + decks.length + ' 个牌组 · ' + cards.length + ' 张卡片'
    + (due ? ' · 待复习 ' + due + ' 张' : '') + '，复习功能即将接入。';
  return '<section class="section project-cards">'
    + '<div class="section-title"><div class="section-heading">'
    + '<span class="tile sm">' + icon('cards') + '</span>'
    + '<div><h2>项目牌组</h2><p>' + html(summary) + '</p></div>'
    + '</div></div>'
    + '<div class="deck-board">' + decks.map(deck => deckGroup(deck, cards)).join('') + '</div>'
    + '</section>';
}

function deckOptionsMarkup(decks, selectedId) {
  return decks.map(deck => '<option value="' + html(deck.id) + '"'
    + (deck.id === selectedId ? ' selected' : '') + '>' + html(deck.title) + '</option>').join('');
}

function cardFieldsMarkup(card) {
  return '<label>正面<textarea name="front" rows="3" maxlength="' + MAX_CARD_TEXT_LENGTH
    + '" required autocomplete="off" placeholder="问题或提示">' + html(card?.front || '') + '</textarea></label>'
    + '<label>背面<textarea name="back" rows="3" maxlength="' + MAX_CARD_TEXT_LENGTH
    + '" required autocomplete="off" placeholder="答案或解释">' + html(card?.back || '') + '</textarea></label>';
}

export function openCardModal(project, state, refresh, { deck = null, card = null } = {}) {
  const decks = decksOf(state, project.id);
  const editing = Boolean(card);
  if (!decks.length) {
    notice('请先在「目录」中创建牌组任务点，再添加卡片');
    return;
  }
  const currentDeck = decks.find(item => item.id === card?.deckId)
    || decks.find(item => item.id === deck?.id)
    || decks[0];
  if (editing && !decks.some(item => item.id === card.deckId)) {
    notice('卡片所属的牌组已被删除');
    return;
  }
  const deckField = editing
    ? '<p class="muted smaller">所属牌组：' + html(currentDeck.title) + '</p>'
    : '<label>所属牌组<select name="deckId">' + deckOptionsMarkup(decks, currentDeck.id) + '</select></label>';
  modal(editing ? '编辑卡片' : '新增卡片', deckField + cardFieldsMarkup(card), editing ? '保存' : '新增',
    async data => {
      const front = String(data.get('front') || '');
      const back = String(data.get('back') || '');
      if (editing) {
        const op = { type: 'card.update', cardId: card.id };
        if (front.trim() !== card.front) op.front = front;
        if (back.trim() !== card.back) op.back = back;
        if (!Object.hasOwn(op, 'front') && !Object.hasOwn(op, 'back')) return;
        await executeProjectOperation(state, op);
        notice('已保存卡片');
      } else {
        const deckId = String(data.get('deckId') || '') || currentDeck.id;
        await executeProjectOperation(state, { type: 'card.create', deckId, front, back });
        notice('已添加卡片');
      }
      refresh();
    });
}

function findDeck(state, deckId) {
  return (Array.isArray(state?.decks) ? state.decks : []).find(deck => deck?.id === deckId) || null;
}

function findCard(state, cardId) {
  return (Array.isArray(state?.cards) ? state.cards : []).find(card => card?.id === cardId) || null;
}

function openRenameDeckModal(deck, state, refresh) {
  modal(
    '重命名牌组',
    '<label>牌组名称<input name="title" type="text" maxlength="' + MAX_DECK_TITLE_LENGTH
      + '" required autocomplete="off" value="' + html(deck.title) + '"></label>'
      + '<p class="muted smaller">目录里的牌组任务点会同步改名。</p>',
    '保存',
    async data => {
      await executeProjectOperation(state, {
        type: 'deck.rename',
        deckId: deck.id,
        title: String(data.get('title') || ''),
      });
      notice('已重命名牌组');
      refresh();
    },
  );
}

function openDeleteDeckModal(deck, state, refresh) {
  const count = deckCards(state?.cards, deck.id).length;
  modal(
    '删除牌组',
    '<p>确定删除牌组 <strong>' + html(deck.title) + '</strong> 吗？</p>'
    + '<p class="error-text">将同时删除目录中的牌组任务点'
    + (count ? '和 ' + count + ' 张卡片' : '') + '，且无法恢复。</p>',
    '删除',
    async () => {
      await executeProjectOperation(state, { type: 'deck.delete', deckId: deck.id });
      notice(count ? '已删除牌组、任务点和卡片' : '已删除牌组和任务点');
      refresh();
    },
    { danger: true },
  );
}

function openDeleteCardModal(card, state, refresh) {
  modal(
    '删除卡片',
    '<p>确定删除卡片 <strong>' + html(shortText(card.front, 40)) + '</strong> 吗？</p>'
    + '<p class="muted">删除后无法恢复，牌组和其他卡片不受影响。</p>',
    '删除',
    async () => {
      await executeProjectOperation(state, { type: 'card.delete', cardId: card.id });
      notice('已删除卡片');
      refresh();
    },
    { danger: true },
  );
}

async function toggleCard(card, state, refresh) {
  try {
    await executeProjectOperation(state, {
      type: 'card.suspend',
      cardId: card.id,
      suspended: !card.suspended,
    });
    notice(card.suspended ? '已恢复卡片' : '已暂停卡片');
    refresh();
  } catch (error) {
    report(error);
  }
}

export function bindProjectCards(root, project, state, refresh) {
  if (!root) return;
  const decks = decksOf(state, project.id);
  for (const button of root.querySelectorAll('[data-command="create-card"]')) {
    button.onclick = () => {
      const deck = decks.find(item => item.id === button.dataset.deck) || null;
      openCardModal(project, state, refresh, { deck });
    };
  }
  for (const button of root.querySelectorAll('[data-rename-deck]')) {
    button.onclick = () => {
      const deck = findDeck(state, button.dataset.renameDeck);
      if (deck) openRenameDeckModal(deck, state, refresh);
    };
  }
  for (const button of root.querySelectorAll('[data-delete-deck]')) {
    button.onclick = () => {
      const deck = findDeck(state, button.dataset.deleteDeck);
      if (deck) openDeleteDeckModal(deck, state, refresh);
    };
  }
  for (const button of root.querySelectorAll('[data-edit-card]')) {
    button.onclick = () => {
      const card = findCard(state, button.dataset.editCard);
      if (card) openCardModal(project, state, refresh, { card });
    };
  }
  for (const button of root.querySelectorAll('[data-toggle-card]')) {
    button.onclick = () => {
      const card = findCard(state, button.dataset.toggleCard);
      if (card) toggleCard(card, state, refresh);
    };
  }
  for (const button of root.querySelectorAll('[data-delete-card]')) {
    button.onclick = () => {
      const card = findCard(state, button.dataset.deleteCard);
      if (card) openDeleteCardModal(card, state, refresh);
    };
  }
}
