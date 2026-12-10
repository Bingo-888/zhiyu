import {
  action, empty, html, icon, iconButton, link, modal, notice, options, report,
} from './ui.js';
import { executeProjectOperation } from './project-store.js';
import {
  MAX_CARD_BASIS_LENGTH,
  MAX_CARD_TEXT_LENGTH,
  MAX_DECK_TITLE_LENGTH,
  cardDueLabel,
  cardDueState,
  cardsOfProject,
  deckCards,
  deckProgress,
  sortDecks,
} from './decks.js';
import { dueCards } from './cards.js';
import { flatChapters } from './outline.js';
import { ankiBlob, readAnkiFile } from './anki-io.js';
import { exportableProjectCards, importedProjectCards } from './project-anki.js';
import { saveFile } from './platform.js';
import { reviewRoute } from './project-review.js';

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
  // AI 生成的卡片会带「依据」：资料页码、电子书章节、视频时间点或章节标题。
  const basis = typeof card.basis === 'string' ? card.basis.trim() : '';
  return '<div class="row card-row" data-card="' + html(card.id) + '">'
    + '<span class="row-title card-pair">'
    + '<strong>' + html(card.front) + '</strong>'
    + '<small>' + html(card.back) + '</small>'
    + (basis ? '<small class="card-basis">依据：' + html(basis) + '</small>' : '')
    + '</span>'
    + '<span class="outline-state card-state" data-due="' + html(cardDueState(card)) + '">'
    + html(cardDueLabel(card)) + '</span>'
    + '<div class="row-actions">' + cardActions(card) + '</div>'
    + '</div>';
}

function deckGroup(deck, cards, project) {
  const deckCardList = deckCards(cards, deck.id);
  const progress = deckProgress(deck, deckCardList);
  const due = dueCards(deckCardList).length;
  const suspended = deckCardList.filter(card => card.suspended).length;
  const meta = '共 ' + progress.total + ' 张卡片'
    + (due ? ' · 待复习 ' + due + ' 张' : '')
    + (progress.reviewed ? ' · 已复习 ' + progress.reviewed + ' 张' : '')
    + (suspended ? ' · 已暂停 ' + suspended + ' 张' : '');
  const label = shortText(deck.title);
  return '<section class="surface padded deck-group" data-deck="' + html(deck.id) + '">'
    + '<div class="section-title"><div class="section-heading">'
    + '<span class="tile sm">' + icon('cards') + '</span>'
    + '<div><h2>' + html(deck.title) + '</h2><p>' + html(meta) + '</p></div>'
    + '</div><div class="actions">'
    + (due ? link('复习 ' + due + ' 张', reviewRoute(project.id, deck.id), 'small soft', 'clock') : '')
    + iconButton('在「' + label + '」中新增卡片', 'plus',
      'data-command="create-card" data-deck="' + html(deck.id) + '"')
    + iconButton('重命名牌组「' + label + '」', 'edit',
      'data-rename-deck="' + html(deck.id) + '"')
    + iconButton('删除牌组「' + label + '」', 'trash',
      'data-delete-deck="' + html(deck.id) + '"', 'danger-icon')
    + '</div></div>'
    + (deckCardList.length
      ? '<div class="card-list">' + deckCardList.map(cardRow).join('') + '</div>'
      : '<p class="muted smaller">这个牌组还没有卡片，点击「新增卡片」填写正面与背面，或导入 Anki 卡片。</p>')
    + '</section>';
}

export function projectCardsSection(project, state) {
  const decks = decksOf(state, project.id);
  const cards = cardsOfProject(state, project.id);
  if (!decks.length) {
    const hasChapters = flatChapters(state, project.id).length > 0;
    return '<section class="section project-cards">'
      + empty(
        '项目内还没有牌组',
        '在「目录」里给章节添加牌组任务点，会自动生成同名牌组；也可以直接从 Anki 导入一个牌组。',
        'cards',
        '<div class="actions">'
        + link('前往目录创建牌组任务点', 'project/' + encodeURIComponent(project.id) + '/outline', 'soft', 'toc')
        + (hasChapters ? action('从 Anki 导入', 'anki-import', 'soft', 'upload') : '')
        + '</div>',
      )
      + '</section>';
  }
  const due = dueCards(cards).length;
  const summary = '共 ' + decks.length + ' 个牌组 · ' + cards.length + ' 张卡片 · 待复习 ' + due + ' 张';
  return '<section class="section project-cards">'
    + '<div class="section-title"><div class="section-heading">'
    + '<span class="tile sm">' + icon('cards') + '</span>'
    + '<div><h2>项目牌组</h2><p>' + html(summary) + '</p></div>'
    + '</div><div class="actions">'
    + action('新增卡片', 'create-card', 'small', 'plus')
    + action('导入 Anki', 'anki-import', 'small', 'upload')
    + action('导出', 'anki-export', 'small', 'download')
    + '</div></div>'
    + '<div class="deck-board">' + decks.map(deck => deckGroup(deck, cards, project)).join('') + '</div>'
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
    + '" required autocomplete="off" placeholder="答案或解释">' + html(card?.back || '') + '</textarea></label>'
    // 只有 AI 生成的卡片带依据；编辑时可以修正引用的位置，或清空后隐藏依据行。
    + (card?.basis
      ? '<label>依据<input name="basis" type="text" maxlength="' + MAX_CARD_BASIS_LENGTH
        + '" autocomplete="off" value="' + html(card.basis) + '"></label>'
        + '<p class="muted smaller">AI 生成卡片时引用的资料位置，可以改成正确的页码、章节或时间点，'
        + '清空后不再显示依据。</p>'
      : '');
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
        if (data.has('basis')) {
          const basis = String(data.get('basis') || '').trim();
          if (basis !== (card.basis || '')) op.basis = basis;
        }
        if (!Object.hasOwn(op, 'front') && !Object.hasOwn(op, 'back') && !Object.hasOwn(op, 'basis')) return;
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

function exportName(project, scope, decks, format) {
  const title = scope === 'project'
    ? project.title
    : decks.find(deck => deck.id === scope)?.title || '牌组';
  const safe = String(title).replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 60) || 'zhiyu';
  return 'zhiyu-' + safe + '.' + format;
}

function chapterOptions(state, projectId) {
  return flatChapters(state, projectId).map(({ chapter, depth }) =>
    [chapter.id, '　'.repeat(Math.max(0, depth - 1)) + chapter.title]);
}

export function openAnkiImportModal(project, state, refresh) {
  const decks = decksOf(state, project.id);
  const chapters = chapterOptions(state, project.id);
  if (!decks.length && !chapters.length) {
    notice('请先在「目录」中创建章节，再导入 Anki 卡片');
    return;
  }
  const defaultDeck = decks[0]?.id || 'new';
  const deckOptions = decks.map(deck => '<option value="' + html(deck.id) + '"'
    + (deck.id === defaultDeck ? ' selected' : '') + '>'
    + html(deck.title + '（' + deckCards(state.cards, deck.id).length + ' 张）') + '</option>').join('');
  modal(
    '导入 Anki 卡片',
    '<label>Anki 文件<input name="file" type="file" accept=".apkg,.txt,.tsv,.csv" required></label>'
    + '<label>导入到<select name="destination">'
    + '<option value="new"' + (defaultDeck === 'new' ? ' selected' : '')
    + (chapters.length ? '' : ' disabled') + '>新建牌组…</option>'
    + deckOptions + '</select></label>'
    + '<div data-new-deck' + (defaultDeck === 'new' ? '' : ' hidden') + '>'
    + '<label>牌组名称<input name="title" type="text" maxlength="' + MAX_DECK_TITLE_LENGTH
    + '" autocomplete="off" value="导入牌组"></label>'
    + (chapters.length
      ? '<label>所属章节<select name="chapterId">' + options(chapters) + '</select></label>'
      : '<p class="error-text">请先在「目录」中创建章节，才能新建牌组。</p>')
    + '</div>'
    + '<p class="muted smaller">支持 .apkg 牌组包或 Anki 导出的制表符文本；重复卡片会自动跳过。</p>',
    '导入',
    async data => {
      const file = data.get('file');
      if (!(file instanceof File) || !file.size) throw new Error('请选择要导入的 Anki 文件');
      const imported = await readAnkiFile(file);
      if (!imported.length) throw new Error('没有找到可导入的问答卡');
      const destination = String(data.get('destination') || '');
      const existingDeck = destination === 'new' ? null : findDeck(state, destination);
      if (destination !== 'new' && !existingDeck) throw new Error('找不到目标牌组');
      const newTitle = destination === 'new' ? String(data.get('title') || '').trim() : '';
      const chapterId = destination === 'new' ? String(data.get('chapterId') || '') : '';
      if (destination === 'new' && !newTitle) throw new Error('请输入牌组名称');
      if (destination === 'new' && !chapterId) throw new Error('请选择牌组所属章节');

      // 先映射再建牌组：整份文件都是重复内容时不会留下空牌组。
      const mapped = importedProjectCards(imported,
        existingDeck ? deckCards(state.cards, existingDeck.id) : []);
      if (!mapped.cards.length) {
        notice('没有新的卡片可导入，已跳过 ' + mapped.duplicates + ' 张重复卡片');
        refresh?.();
        return;
      }
      let deck = existingDeck;
      if (!deck) {
        const created = await executeProjectOperation(state, {
          type: 'taskPoint.create',
          projectId: project.id,
          chapterId,
          taskType: 'deck',
          title: newTitle,
        });
        deck = created.deck;
      }
      const outcome = await executeProjectOperation(state, {
        type: 'card.import',
        deckId: deck.id,
        cards: mapped.cards,
      });
      notice('已导入 ' + outcome.cards.length + ' 张卡片'
        + (mapped.duplicates ? '，跳过 ' + mapped.duplicates + ' 张重复卡片' : ''));
      refresh?.();
    },
  );
  const dialog = document.getElementById('dialog');
  const destination = dialog.querySelector('[name="destination"]');
  const newDeck = dialog.querySelector('[data-new-deck]');
  const fileInput = dialog.querySelector('[name="file"]');
  const titleInput = dialog.querySelector('[name="title"]');
  if (destination && newDeck) {
    destination.onchange = () => { newDeck.hidden = destination.value !== 'new'; };
  }
  if (fileInput && titleInput) {
    fileInput.onchange = () => {
      const name = fileInput.files?.[0]?.name.replace(/\.[^.]+$/, '') || '';
      if (name && (!titleInput.value.trim() || titleInput.value === '导入牌组')) {
        titleInput.value = name.slice(0, MAX_DECK_TITLE_LENGTH);
      }
    };
  }
}

async function exportProjectAnki(project, state, scope, format) {
  const decks = decksOf(state, project.id);
  const projectCards = cardsOfProject(state, project.id);
  const cards = scope === 'project' ? projectCards : deckCards(projectCards, scope);
  const exportable = exportableProjectCards(cards, decks);
  if (!exportable.length) throw new Error('当前范围没有可导出的卡片');
  await saveFile(exportName(project, scope, decks, format), await ankiBlob(exportable, format));
}

export function openAnkiExportModal(project, state) {
  const decks = decksOf(state, project.id);
  const projectCards = cardsOfProject(state, project.id);
  if (!projectCards.length) {
    notice('当前项目没有可导出的卡片');
    return;
  }
  const scopes = [['project', '整个项目（' + projectCards.length + ' 张卡片）']]
    .concat(decks.map(deck => [deck.id, '牌组：' + deck.title
      + '（' + deckCards(projectCards, deck.id).length + ' 张卡片）']));
  modal(
    '导出 Anki 卡片',
    '<label>导出范围<select name="scope">' + options(scopes) + '</select></label>'
    + '<label>文件格式<select name="format">'
    + '<option value="apkg">Anki 牌组包 (.apkg)</option>'
    + '<option value="tsv">Anki 制表符文本 (.tsv)</option></select></label>'
    + '<p class="muted smaller">.apkg 保留牌组名称、暂停状态和复习历史；.tsv 只包含正反面、牌组和标签。</p>',
    '导出',
    async data => {
      await exportProjectAnki(project, state, String(data.get('scope') || 'project'),
        String(data.get('format') || 'apkg'));
    },
  );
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
  for (const button of root.querySelectorAll('[data-command="anki-import"]')) {
    button.onclick = () => openAnkiImportModal(project, state, refresh);
  }
  for (const button of root.querySelectorAll('[data-command="anki-export"]')) {
    button.onclick = () => openAnkiExportModal(project, state);
  }
}
